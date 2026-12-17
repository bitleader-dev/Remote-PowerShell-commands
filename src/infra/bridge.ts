import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { existsSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { childEnv } from './childEnv'

export type BridgeExe = 'powershell' | 'pwsh'

export interface BridgeOptions {
  log?: (line: string) => void
  scriptPath?: string
  exe?: BridgeExe
  pwshPath?: string
}

export function findPwsh(env: NodeJS.ProcessEnv = process.env): string | null {
  const dirs = [join(env.ProgramFiles ?? 'C:\\Program Files', 'PowerShell', '7'), ...(env.PATH ?? env.Path ?? '').split(delimiter).filter(Boolean)]
  for (const dir of dirs) {
    const candidate = join(dir, 'pwsh.exe')
    if (existsSync(candidate)) return candidate
  }
  return null
}

export class BridgeError extends Error {
  constructor(
    readonly code: string,
    message: string
  ) {
    super(message)
  }
}

interface Pending {
  resolve: (v: unknown) => void
  reject: (e: Error) => void
  timer?: ReturnType<typeof setTimeout>
}

const SECRET_KEY = /pass(word)?|secret|token|credential/i
const DEFAULT_SCRIPT = fileURLToPath(new URL('../../ps/bridge.ps1', import.meta.url))

export function redact(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redact)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, SECRET_KEY.test(k) ? '***' : redact(v)]))
  }
  return value
}

const MAX_TIMER_MS = 2_147_483_647

export function timerDelay(ms: number): number | undefined {
  if (!(ms > 0) || ms === Infinity) return undefined
  return Math.min(ms, MAX_TIMER_MS)
}

export class PsBridge {
  private proc: ChildProcessWithoutNullStreams | null = null
  private pending = new Map<number, Pending>()
  private seq = 0
  private readonly log: (line: string) => void
  private readonly scriptPath: string
  private readonly exe: BridgeExe
  private readonly pwshPath: string | undefined

  constructor(opts: BridgeOptions = {}) {
    this.log = opts.log ?? (() => {})
    this.scriptPath = opts.scriptPath ?? DEFAULT_SCRIPT
    this.exe = opts.exe ?? 'powershell'
    this.pwshPath = opts.pwshPath
  }

  get alive(): boolean {
    return this.proc !== null
  }

  private executable(): string {
    if (this.exe === 'powershell') return 'powershell.exe'
    const path = this.pwshPath ?? findPwsh()
    if (!path || !existsSync(path)) throw new BridgeError('pwsh-missing', `PowerShell 7(pwsh.exe)을 찾지 못했다: ${path ?? 'ProgramFiles·PATH'}`)
    return path
  }

  private ensure(): ChildProcessWithoutNullStreams {
    if (this.proc) return this.proc
    const exe = this.executable()
    const env = childEnv()
    for (const k of Object.keys(env)) if (k.toLowerCase() === 'psmodulepath') delete env[k]
    const proc = spawn(
      exe,
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', this.scriptPath],
      { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env }
    )
    proc.stdout.setEncoding('utf8')
    proc.stderr.setEncoding('utf8')
    createInterface({ input: proc.stdout }).on('line', (line) => this.onLine(line))
    createInterface({ input: proc.stderr }).on('line', (line) => this.log(`[bridge stderr] ${line}`))
    proc.stdin.on('error', (e) => this.log(`[bridge] stdin ${e.message}`))
    proc.on('error', (e) => {
      this.log(`[bridge] ${e.message}`)
      if (proc.pid !== undefined) return
      if (this.proc === proc) this.proc = null
      this.rejectPending(new BridgeError('bridge_spawn', `브리지 프로세스를 띄우지 못했다: ${e.message}`))
    })
    proc.on('exit', (code) => {
      this.log(`[bridge] exited ${code}`)
      if (this.proc === proc) this.proc = null
      this.rejectPending(new BridgeError('bridge_exit', `브리지 프로세스가 끝났다(exit ${code})`))
    })
    this.proc = proc
    return proc
  }

  private rejectPending(error: BridgeError): void {
    for (const [id, p] of this.pending) {
      if (p.timer) clearTimeout(p.timer)
      p.reject(error)
      this.pending.delete(id)
    }
  }

  private onLine(line: string): void {
    let msg: { id?: number; ok?: boolean; result?: unknown; error?: { code: string; message: string } }
    try {
      msg = JSON.parse(line)
    } catch {
      this.log(`[bridge stdout] ${line}`)
      return
    }
    const p = msg.id === undefined || msg.id === null ? undefined : this.pending.get(msg.id)
    if (!p) {
      this.log(`[bridge] unmatched reply ${line.slice(0, 200)}`)
      return
    }
    this.pending.delete(msg.id as number)
    if (p.timer) clearTimeout(p.timer)
    if (msg.ok) p.resolve(msg.result)
    else p.reject(new BridgeError(msg.error?.code ?? 'error', msg.error?.message ?? 'unknown error'))
  }

  request<T = unknown>(op: string, args: object, timeoutMs = 120_000): Promise<T> {
    let proc: ChildProcessWithoutNullStreams
    try {
      proc = this.ensure()
    } catch (e) {
      return Promise.reject(e)
    }
    const id = ++this.seq
    this.log(`[bridge] -> ${op} ${JSON.stringify(redact(args))}`)
    return new Promise<T>((resolve, reject) => {
      const entry: Pending = { resolve: resolve as (v: unknown) => void, reject }
      const delay = timerDelay(timeoutMs)
      if (delay !== undefined)
        entry.timer = setTimeout(() => {
          this.pending.delete(id)
          reject(new BridgeError('timeout', `${op} 가 ${timeoutMs}ms 안에 응답하지 않았다`))
        }, delay)
      this.pending.set(id, entry)
      proc.stdin.write(JSON.stringify({ id, op, args }) + '\n', 'utf8')
    })
  }

  async kill(): Promise<void> {
    const proc = this.proc
    if (!proc) return
    const exited = new Promise<void>((resolve) => proc.once('exit', () => resolve()))
    if (proc.pid !== undefined) spawn('taskkill.exe', ['/PID', String(proc.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => proc.kill())
    else proc.kill()
    await exited
  }

  async close(): Promise<void> {
    const proc = this.proc
    if (!proc) return
    await new Promise<void>((resolve) => {
      const force = setTimeout(() => {
        if (this.proc === proc) void this.kill()
      }, 3000)
      proc.once('exit', () => {
        clearTimeout(force)
        resolve()
      })
      proc.stdin.end()
    })
  }
}
