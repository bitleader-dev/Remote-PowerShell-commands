import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { findPwsh } from './bridge'
import { childEnv } from './childEnv'
import type { PcInfo } from './pcStore'

export type DevSetupItem = 'trustedhosts' | 'pwsh' | 'sshkey'
export interface DevEnv {
  trustedHosts: string
  pwshPath: string | null
  fileExists(path: string): boolean
}
export interface CommandSpec {
  item: DevSetupItem | 'winrm'
  file: string
  args: string[]
  timeoutMs: number
}
export type CommandRunner = (c: CommandSpec) => Promise<{ code: number | null; timedOut: boolean; output: string }>

export const SETUP_DIR = fileURLToPath(new URL('../../setup', import.meta.url))

const SAFE_HOST = /^[A-Za-z0-9._:\[\]-]+$/
const WSMAN_CLIENT_KEY = 'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\WSMAN\\Client'
const LABELS: Record<CommandSpec['item'], string> = { trustedhosts: 'TrustedHosts 등록', pwsh: 'PowerShell 7 설치', sshkey: 'SSH 키 생성', winrm: 'WinRM 서비스' }

export function hostTrusted(host: string, trustedHosts: string): boolean {
  const name = host.trim().toLowerCase()
  return trustedHosts
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
    .some((entry) => new RegExp(`^${entry.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`).test(name))
}

export function missingDevSetup(pc: PcInfo, env: DevEnv): DevSetupItem[] {
  if (pc.transport === 'ssh') {
    const items: DevSetupItem[] = []
    if (!env.pwshPath) items.push('pwsh')
    if (!pc.keyPath || !env.fileExists(pc.keyPath)) items.push('sshkey')
    return items
  }
  return hostTrusted(pc.host, env.trustedHosts) ? [] : ['trustedhosts']
}

const QUERY_TIMEOUT_MS = 15_000

export async function readTrustedHosts(): Promise<string> {
  const r = await spawnRunner({ file: 'reg.exe', args: ['query', WSMAN_CLIENT_KEY, '/v', 'trusted_hosts'], timeoutMs: QUERY_TIMEOUT_MS })
  return r.code === 0 ? parseTrustedHosts(r.output) : ''
}

export function parseTrustedHosts(regOutput: string): string {
  const line = regOutput.split(/\r?\n/).find((l) => /^\s*trusted_hosts\s+REG_/i.test(l))
  return line ? line.replace(/^\s*trusted_hosts\s+REG_\w+\s*/i, '').trim() : ''
}

export async function readDevEnv(vars: NodeJS.ProcessEnv = process.env): Promise<DevEnv> {
  return { trustedHosts: await readTrustedHosts(), pwshPath: findPwsh(vars), fileExists: existsSync }
}

const psQuote = (s: string) => `'${s.replace(/'/g, "''")}'`

function elevated(item: CommandSpec['item'], innerArgs: string[], timeoutMs: number): CommandSpec {
  const argList = innerArgs.map(psQuote).join(',')
  return {
    item,
    file: 'powershell.exe',
    args: ['-NoProfile', '-NonInteractive', '-Command', `$p = Start-Process powershell.exe -Verb RunAs -Wait -PassThru -ArgumentList ${argList}; exit $p.ExitCode`],
    timeoutMs
  }
}

export function devSetupCommands(pc: PcInfo, items: DevSetupItem[], dir: string = SETUP_DIR): CommandSpec[] {
  return items.map((item): CommandSpec => {
    if (item === 'trustedhosts') {
      if (!SAFE_HOST.test(pc.host)) throw new Error(`호스트 이름에 쓸 수 없는 문자가 있다: ${pc.host}`)
      const script = join(dir, 'Add-DevTrustedHost.ps1')
      return elevated(item, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', `"${script}"`, '-Hosts', pc.host], 120_000)
    }
    if (item === 'pwsh') {
      const script = join(dir, 'Install-RemotePsPwsh.ps1')
      return elevated(item, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', `"${script}"`], 1_200_000)
    }
    if (!pc.keyPath) throw new Error('SSH 개인키 파일 경로가 비었다')
    const command = `[Console]::OutputEncoding = [Text.Encoding]::UTF8; & ${psQuote(join(dir, 'New-RemotePsSshKey.ps1'))} -Path ${psQuote(pc.keyPath)}; exit $LASTEXITCODE`
    return {
      item,
      file: 'powershell.exe',
      args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', command],
      timeoutMs: 60_000
    }
  })
}

export const spawnRunner = (c: Pick<CommandSpec, 'file' | 'args' | 'timeoutMs'>): ReturnType<CommandRunner> =>
  new Promise((resolve) => {
    const proc = spawn(c.file, c.args, { windowsHide: true, env: childEnv() })
    let output = ''
    let timedOut = false
    proc.stdout.on('data', (d) => (output += d.toString()))
    proc.stderr.on('data', (d) => (output += d.toString()))
    const timer = setTimeout(() => {
      timedOut = true
      proc.kill()
    }, c.timeoutMs)
    proc.on('error', (e) => {
      clearTimeout(timer)
      resolve({ code: null, timedOut: false, output: `${output}${e.message}` })
    })
    proc.on('close', (code) => {
      clearTimeout(timer)
      resolve({ code, timedOut, output })
    })
  })

function assertSucceeded(c: CommandSpec, r: Awaited<ReturnType<CommandRunner>>): void {
  const label = LABELS[c.item]
  if (r.timedOut) throw new Error(`${label}: 시간 초과(${Math.round(c.timeoutMs / 1000)}초)`)
  if (r.code !== 0) {
    if (/취소|cancel/i.test(r.output)) throw new Error(`${label}: 관리자 권한 확인을 취소됨`)
    throw new Error(`${label}: 실패(종료코드 ${r.code ?? '없음'})\n${r.output.trim().split(/\r?\n/).slice(-3).join('\n')}`)
  }
}

export async function runDevSetup(pc: PcInfo, items: DevSetupItem[], run: CommandRunner = spawnRunner): Promise<void> {
  for (const c of devSetupCommands(pc, items)) assertSucceeded(c, await run(c))
}

export type ServiceState = 'running' | 'stopped' | 'starting' | 'stopping' | 'unknown'
const SERVICE_STATES: Record<string, ServiceState> = { '1': 'stopped', '2': 'starting', '3': 'stopping', '4': 'running' }

export function parseServiceState(scOutput: string): ServiceState {
  const m = /:\s*(\d)\s+(?:STOPPED|START_PENDING|STOP_PENDING|RUNNING)\b/.exec(scOutput)
  return (m && SERVICE_STATES[m[1]]) || 'unknown'
}

export async function readWinRmState(): Promise<ServiceState> {
  const r = await spawnRunner({ file: 'sc.exe', args: ['query', 'WinRM'], timeoutMs: QUERY_TIMEOUT_MS })
  return r.code === 0 ? parseServiceState(r.output) : 'unknown'
}

export function winRmCommand(on: boolean): CommandSpec {
  return elevated('winrm', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', on ? 'Start-Service WinRM' : 'Stop-Service WinRM -Force'], 60_000)
}

export async function setWinRm(on: boolean, run: CommandRunner = spawnRunner): Promise<void> {
  const c = winRmCommand(on)
  assertSucceeded(c, await run(c))
}

export function openFolder(path: string): void {
  spawn('explorer.exe', [path], { detached: true, stdio: 'ignore', windowsHide: false }).unref()
}
