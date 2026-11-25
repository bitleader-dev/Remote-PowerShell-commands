import { assert, test } from 'orca/testing'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { PcInfo } from './pcStore'
import {
  devSetupCommands,
  hostTrusted,
  missingDevSetup,
  parseServiceState,
  parseTrustedHosts,
  readDevEnv,
  readTrustedHosts,
  readWinRmState,
  runDevSetup,
  setWinRm,
  SETUP_DIR,
  spawnRunner,
  winRmCommand,
  type CommandSpec
} from './devSetup'

const root = mkdtempSync(join(tmpdir(), 'renew-devsetup-test-'))
const winrmPc: PcInfo = { id: 'w', name: 'w', host: 'test-pc-01', user: 'tester', workDir: 'C:\\T', transport: 'winrm', keyPath: '', local: false }
const sshPc: PcInfo = { id: 's', name: 's', host: 'ssh-pc-01', user: 'tester', workDir: 'C:\\T', transport: 'ssh', keyPath: join(root, 'k'), local: false }
const env = (o: Partial<{ trustedHosts: string; pwshPath: string | null; files: string[] }> = {}) => ({
  trustedHosts: o.trustedHosts ?? '',
  pwshPath: o.pwshPath === undefined ? 'C:\\pwsh.exe' : o.pwshPath,
  fileExists: (p: string) => (o.files ?? []).includes(p)
})

test('WinRM PC 의 호스트가 TrustedHosts 에 없으면 trustedhosts', () => {
  assert.deepEqual(missingDevSetup(winrmPc, env({ trustedHosts: 'other-pc' })), ['trustedhosts'])
})

test('정확히 일치·*·패턴이 맞으면 빠진 설정이 없다(대소문자 무시)', () => {
  assert.equal(hostTrusted('test-pc-01', 'a,TEST-PC-01'), true)
  assert.equal(hostTrusted('test-pc-01', '*'), true)
  assert.equal(hostTrusted('pc1.lab', '*.lab'), true)
  assert.equal(hostTrusted('pc1.lab', '*.corp'), false)
  assert.deepEqual(missingDevSetup(winrmPc, env({ trustedHosts: '*' })), [])
})

test('SSH PC 는 pwsh·개인키가 없으면 각각 pwsh·sshkey', () => {
  assert.deepEqual(missingDevSetup(sshPc, env({ pwshPath: null })), ['pwsh', 'sshkey'])
  assert.deepEqual(missingDevSetup(sshPc, env({ files: [sshPc.keyPath] })), [])
})

test('localhost 는 개발PC 설정이 필요 없다', () => {
  assert.deepEqual(missingDevSetup({ ...winrmPc, id: 'localhost', host: 'localhost', user: '', local: true }, env()), [])
})

test('PATH 에만 있는 pwsh 도 찾는다(연결과 같은 규칙)', () => {
  const pathDir = join(root, 'bin')
  mkdirSync(pathDir, { recursive: true })
  writeFileSync(join(pathDir, 'pwsh.exe'), '')
  const e = readDevEnv({ ProgramFiles: join(root, 'no-program-files'), PATH: pathDir })
  assert.equal(e.pwshPath, join(pathDir, 'pwsh.exe'))
  assert.deepEqual(missingDevSetup(sshPc, { ...e, fileExists: () => true }), [])
})

test('관리자 TrustedHosts 명령은 UAC·Bypass·-File·-Hosts 로 구성된다', () => {
  const [c] = devSetupCommands(winrmPc, ['trustedhosts'], 'D:\\Plug in\\setup')
  const text = [c.file, ...c.args].join(' ')
  for (const part of ['-Verb RunAs', "'-ExecutionPolicy','Bypass'", "'-File'", 'Add-DevTrustedHost.ps1', "'-Hosts','test-pc-01'"]) {
    assert.ok(text.includes(part), `${part} 없음: ${text}`)
  }
})

test('winget 명령은 winget 출처의 MSI(wix) 판을 동의 질문 없이 조용히 설치한다', () => {
  const [c] = devSetupCommands(sshPc, ['pwsh'], SETUP_DIR)
  const text = [c.file, ...c.args].join(' ')
  assert.ok(text.includes('install --id Microsoft.PowerShell --source winget --installer-type wix -e --silent --accept-source-agreements --accept-package-agreements'), text)
})

test('원격PC 준비 스크립트도 같은 winget 출처·MSI(wix) 판으로 설치한다', () => {
  const script = readFileSync(join(SETUP_DIR, 'Enable-RenewSsh.ps1'), 'utf8')
  assert.ok(script.includes('install --id Microsoft.PowerShell --source winget --installer-type wix -e --silent'), 'Enable-RenewSsh.ps1 설치 명령')
})

test('위험 문자가 든 호스트는 실행하지 않는다', () => {
  assert.throws(() => devSetupCommands({ ...winrmPc, host: "x';calc" }, ['trustedhosts'], SETUP_DIR), /쓸 수 없는 문자/)
})

test('시간 제한을 넘기면 시간 초과 오류', async () => {
  const run = async (_c: CommandSpec) => ({ code: null, timedOut: true, output: '' })
  await assert.rejects(runDevSetup(winrmPc, ['trustedhosts'], run), /시간 초과/)
})

test('UAC 를 취소하면 취소됨 오류', async () => {
  const run = async (_c: CommandSpec) => ({ code: 1, timedOut: false, output: 'Start-Process : 작업이 사용자에 의해 취소되었습니다.' })
  await assert.rejects(runDevSetup(winrmPc, ['trustedhosts'], run), /관리자 권한 확인을 취소됨/)
})

test('reg.exe 출력에서 trusted_hosts 값을 읽는다', () => {
  const out = '\r\nHKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\WSMAN\\Client\r\n    trusted_hosts    REG_SZ    test-pc-01,*.lab\r\n\r\n'
  assert.equal(parseTrustedHosts(out), 'test-pc-01,*.lab')
  assert.equal(parseTrustedHosts(''), '')
})

test('관리자 실행 명령은 PowerShell 문법으로 해석된다', () => {
  const [c] = devSetupCommands(winrmPc, ['trustedhosts'], "D:\\O'Brien dir\\setup")
  const script = c.args[c.args.length - 1]
  const b64 = Buffer.from(script, 'utf8').toString('base64')
  const check = `$e=$null; [void][System.Management.Automation.Language.Parser]::ParseInput([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64}')), [ref]$null, [ref]$e); $e.Count`
  const r = spawnSync('powershell.exe', ['-NoProfile', '-Command', check], { encoding: 'utf8' })
  assert.equal(r.stdout.trim(), '0', r.stdout + r.stderr)
})

test('실제 reg.exe 조회는 값이 없으면 빈 문자열을 돌려준다', () => {
  const r = spawnSync(
    'powershell.exe',
    ['-NoProfile', '-Command', "[string](Get-ItemProperty 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\WSMAN\\Client' -Name trusted_hosts -ErrorAction SilentlyContinue).trusted_hosts"],
    { encoding: 'utf8' }
  )
  assert.equal(readTrustedHosts(), r.stdout.trim())
})

const FOLDER_VARS = ['ProgramData', 'ALLUSERSPROFILE', 'ProgramFiles', 'APPDATA', 'LOCALAPPDATA']

test('Orca 워커처럼 ProgramData 등이 빠진 환경에서도 New-RenewSshKey.ps1 로 키를 만들고 출력은 한글로 읽힌다', async () => {
  const saved = Object.fromEntries(FOLDER_VARS.map((k) => [k, process.env[k]]))
  for (const k of FOLDER_VARS) delete process.env[k]
  const outputs: string[] = []
  try {
    await runDevSetup(sshPc, ['sshkey'], async (c) => {
      const r = await spawnRunner(c)
      outputs.push(r.output)
      return r
    })
  } finally {
    for (const k of FOLDER_VARS) if (saved[k] !== undefined) process.env[k] = saved[k]
  }
  assert.ok(existsSync(sshPc.keyPath) && existsSync(`${sshPc.keyPath}.pub`), outputs.join('\n'))
  assert.ok(outputs.join('').includes('키를 만들었다'), outputs.join('\n'))
})

test('sc.exe STATE 숫자로 WinRM 상태를 가른다', () => {
  const out = (n: number, word: string) => `\r\nSERVICE_NAME: WinRM\r\n        TYPE               : 20  WIN32_SHARE_PROCESS\r\n        STATE              : ${n}  ${word}\r\n`
  assert.equal(parseServiceState(out(1, 'STOPPED')), 'stopped')
  assert.equal(parseServiceState(out(2, 'START_PENDING')), 'starting')
  assert.equal(parseServiceState(out(3, 'STOP_PENDING')), 'stopping')
  assert.equal(parseServiceState(out(4, 'RUNNING')), 'running')
  assert.equal(parseServiceState(''), 'unknown')
  assert.equal(parseServiceState('SERVICE_NAME: WinRM\r\n        유형               : 20  WIN32_SHARE_PROCESS\r\n        상태               : 4  RUNNING\r\n'), 'running')
})

test('WinRM 켜기/끄기 명령은 UAC·Bypass 로 Start-Service/Stop-Service 를 부른다', () => {
  const on = [winRmCommand(true).file, ...winRmCommand(true).args].join(' ')
  const off = [winRmCommand(false).file, ...winRmCommand(false).args].join(' ')
  for (const part of ['-Verb RunAs', "'-ExecutionPolicy','Bypass'", 'Start-Service WinRM']) assert.ok(on.includes(part), `${part}: ${on}`)
  assert.ok(off.includes('Stop-Service WinRM -Force'), off)
  assert.ok(!off.includes('Start-Service'), off)
})

test('WinRM 토글이 시간을 넘기면 시간 초과, UAC 를 취소하면 취소됨', async () => {
  await assert.rejects(setWinRm(true, async () => ({ code: null, timedOut: true, output: '' })), /WinRM 서비스: 시간 초과/)
  await assert.rejects(setWinRm(false, async () => ({ code: 1, timedOut: false, output: '작업이 취소되었습니다.' })), /WinRM 서비스: 관리자 권한 확인을 취소됨/)
})

test('실제 WinRM 상태 읽기는 Get-Service 와 같다', () => {
  const r = spawnSync('powershell.exe', ['-NoProfile', '-Command', '[string](Get-Service WinRM).Status'], { encoding: 'utf8' })
  const map: Record<string, string> = { Running: 'running', Stopped: 'stopped', StartPending: 'starting', StopPending: 'stopping' }
  assert.equal(readWinRmState(), map[r.stdout.trim()] ?? 'unknown')
})

test('정리', () => {
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
})
