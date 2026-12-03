import { assert, test } from 'orca/testing'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test as nodeTest } from 'node:test'
import { fileURLToPath } from 'node:url'

function isAdmin(): boolean {
  const r = spawnSync('powershell.exe', [
    '-NoProfile',
    '-Command',
    '([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)'
  ])
  return r.stdout.toString().trim() === 'True'
}

function runScript(name: string, args: string[]) {
  const path = fileURLToPath(new URL(`./${name}`, import.meta.url))
  const quoted = [path, ...args].map((a) => (/^-[A-Za-z]+$/.test(a) ? a : `'${a.replace(/'/g, "''")}'`))
  const command = `[Console]::OutputEncoding = [Text.Encoding]::UTF8; & ${quoted.join(' ')}; exit $LASTEXITCODE`
  return spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', command], { encoding: 'utf8' })
}

const admin = isAdmin()

for (const [name, args] of [
  ['Enable-RemotePsWinRM.ps1', []],
  ['Enable-RemotePsWinRM.ps1', ['-Undo']],
  ['Add-DevTrustedHost.ps1', ['-Hosts', 'test-pc-01']],
  ['Add-DevTrustedHost.ps1', ['-Undo']],
  ['Enable-RemotePsSsh.ps1', ['-PublicKey', 'ssh-ed25519 AAAATESTONLY remote-ps']],
  ['Enable-RemotePsSsh.ps1', ['-Undo']],
  ['Install-RemotePsPwsh.ps1', ['-Target', 'C:\\remote-ps-no-such-dir\\pwsh.exe']]
] as const) {
  const title = `비관리자 셸에서 ${name} ${args.join(' ')} 는 아무것도 바꾸지 않고 종료코드 2`
  const run = () => {
    const r = runScript(name, [...args])
    assert.equal(r.status, 2, r.stdout + r.stderr)
    assert.ok((r.stdout + r.stderr).includes('관리자'), r.stdout + r.stderr)
  }
  if (admin) nodeTest(title, { skip: '관리자 셸 — 시스템 설정을 바꾸지 않으려고 실행하지 않음' }, run)
  else test(title, run)
}

const keyDir = mkdtempSync(join(tmpdir(), 'remote-ps-sshkey-test-'))

test('New-RemotePsSshKey.ps1 은 ed25519 키를 만들고 공개키를 출력한다', () => {
  const key = join(keyDir, 'k')
  const r = runScript('New-RemotePsSshKey.ps1', ['-Path', key])
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.ok(existsSync(key) && existsSync(`${key}.pub`))
  assert.ok(r.stdout.includes('ssh-ed25519 '), r.stdout)
})

test('New-RemotePsSshKey.ps1 은 있는 키를 덮지 않는다', () => {
  const key = join(keyDir, 'k')
  const before = statSync(key).mtimeMs
  const pub = readFileSync(`${key}.pub`, 'utf8')
  const r = runScript('New-RemotePsSshKey.ps1', ['-Path', key])
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(statSync(key).mtimeMs, before)
  assert.ok(r.stdout.includes(pub.trim()), r.stdout)
})

function textOp(op: string, text: string, line: string): { text: string; changed: boolean } {
  const lib = fileURLToPath(new URL('./RemotePsSsh.Text.ps1', import.meta.url))
  const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64')
  const dec = (s: string) => `[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64(s)}'))`
  const command = `[Console]::OutputEncoding = [Text.Encoding]::UTF8; . '${lib.replace(/'/g, "''")}'; ${op} -Text (${dec(text)}) -Line (${dec(line)}) | ConvertTo-Json -Compress`
  const r = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', command], { encoding: 'utf8' })
  assert.equal(r.status, 0, r.stdout + r.stderr)
  const out = JSON.parse(r.stdout) as { Text: string; Changed: boolean }
  return { text: out.Text, changed: out.Changed }
}

const SUBSYSTEM = 'Subsystem powershell c:/progra~1/powershell/7/pwsh.exe -sshs -NoLogo'
const CONFIG = '# sshd_config\r\nSubsystem\tsftp\tsftp-server.exe\r\n\r\nMatch Group administrators\r\n       AuthorizedKeysFile __PROGRAMDATA__/ssh/administrators_authorized_keys\r\n'

test('서브시스템 줄은 Match 블록 앞에 한 번만 들어간다', () => {
  const once = textOp('Add-ConfigLine', CONFIG, SUBSYSTEM)
  assert.equal(once.changed, true)
  const lines = once.text.split('\r\n')
  assert.ok(lines.indexOf(SUBSYSTEM) >= 0 && lines.indexOf(SUBSYSTEM) < lines.indexOf('Match Group administrators'), once.text)
  const twice = textOp('Add-ConfigLine', once.text, SUBSYSTEM)
  assert.equal(twice.changed, false)
  assert.equal(twice.text.split(SUBSYSTEM).length - 1, 1)
})

test('공개키는 끝에 한 번만 더해진다', () => {
  const key = 'ssh-ed25519 AAAATESTONLY remote-ps'
  const once = textOp('Add-KeyLine', 'ssh-ed25519 AAAAOTHER other\r\n', key)
  assert.equal(once.changed, true)
  assert.deepEqual(once.text.split('\r\n').filter(Boolean), ['ssh-ed25519 AAAAOTHER other', key])
  const twice = textOp('Add-KeyLine', once.text, key)
  assert.equal(twice.changed, false)
})

test('되돌리기는 넣은 줄만 빼고 원래 줄은 남긴다', () => {
  const added = textOp('Add-ConfigLine', CONFIG, SUBSYSTEM).text
  const undone = textOp('Remove-AddedLine', added, SUBSYSTEM)
  assert.equal(undone.changed, true)
  assert.equal(undone.text, CONFIG)
})

test('Enable-RemotePsSsh.ps1 은 공개키 파일이 없으면 관리자 확인 전에 그 경로를 말하고 종료코드 1', () => {
  const r = runScript('Enable-RemotePsSsh.ps1', ['-PublicKeyFile', join(keyDir, 'no-such.pub')])
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.ok(r.stdout.includes('공개키 파일을 찾지 못했다'), r.stdout + r.stderr)
})

test('Enable-RemotePsSsh.ps1 은 따옴표째 넘어온 공개키 파일 경로도 읽는다(Get-Content -Raw 오류 없음)', () => {
  const pub = `${join(keyDir, 'k')}.pub`
  const r = runScript('Enable-RemotePsSsh.ps1', ['-PublicKeyFile', ` "${pub}" `])
  assert.ok(!/Raw|NamedParameterNotFound/.test(r.stdout + r.stderr), r.stdout + r.stderr)
  assert.equal(r.status, admin ? 0 : 2, r.stdout + r.stderr)
})

test('Install-RemotePsPwsh.ps1 은 대상 pwsh.exe 가 이미 있으면 관리자 없이도 아무것도 하지 않고 0', () => {
  const target = join(keyDir, 'pwsh.exe')
  writeFileSync(target, '')
  const r = runScript('Install-RemotePsPwsh.ps1', ['-Target', target])
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.ok(r.stdout.includes('이미 있다'), r.stdout)
})

test('Install-RemotePsPwsh.ps1 은 winget 출처 MSI(wix) 판을 먼저 시도하고, 안 되면 MSI 가 있는 최신 정식 릴리스를 GitHub 에서 받는다', () => {
  const script = readFileSync(fileURLToPath(new URL('./Install-RemotePsPwsh.ps1', import.meta.url)), 'utf8')
  assert.ok(script.includes('install --id Microsoft.PowerShell --source winget --installer-type wix -e --silent'), 'winget 명령')
  assert.ok(script.includes('api.github.com/repos/PowerShell/PowerShell/releases'), 'GitHub 릴리스 대체 경로')
  assert.ok(/prerelease/.test(script) && /win-\$arch\.msi/.test(script), '정식 릴리스의 MSI 자산만 고른다')
})

test('Enable-RemotePsSsh.ps1 은 PowerShell 7 설치를 Install-RemotePsPwsh.ps1 에 맡기고, 되돌릴 때 받아 둔 MSI 로 제거한다', () => {
  const script = readFileSync(fileURLToPath(new URL('./Enable-RemotePsSsh.ps1', import.meta.url)), 'utf8')
  assert.ok(script.includes("Install-RemotePsPwsh.ps1"), 'Install-RemotePsPwsh.ps1 호출')
  assert.ok(script.includes('/x'), 'msiexec /x 로 제거')
})

function ruleCovers(profile: string, categories: string[]): boolean {
  const lib = fileURLToPath(new URL('./RemotePsSsh.Text.ps1', import.meta.url))
  const cats = categories.map((c) => `'${c}'`).join(',')
  const command = `. '${lib.replace(/'/g, "''")}'; Test-RuleCoversNetwork -RuleProfile '${profile}' -Categories @(${cats})`
  const r = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', command], { encoding: 'utf8' })
  assert.equal(r.status, 0, r.stdout + r.stderr)
  return r.stdout.trim() === 'True'
}

test('방화벽 규칙은 지금 연결된 네트워크 종류를 모두 덮을 때만 이미 열린 것으로 본다', () => {
  assert.equal(ruleCovers('Private', ['Public']), false, '개인 전용 규칙 + 공용 네트워크 (실제 보고된 상황)')
  assert.equal(ruleCovers('Private', ['Private']), true)
  assert.equal(ruleCovers('Any', ['Public']), true)
  assert.equal(ruleCovers('Domain, Private', ['Private', 'DomainAuthenticated']), true)
  assert.equal(ruleCovers('Domain, Private', ['Private', 'Public']), false)
})

test('Enable-RemotePsSsh.ps1 은 이 판정으로 규칙을 고르고, 새로 만드는 규칙은 모든 네트워크(Any)에 연다', () => {
  const script = readFileSync(fileURLToPath(new URL('./Enable-RemotePsSsh.ps1', import.meta.url)), 'utf8')
  assert.ok(script.includes('Test-RuleCoversNetwork'), '판정 사용')
  assert.ok(/New-NetFirewallRule[^\n]*-Profile Any/.test(script), '-Profile Any')
})

test('정리', () => {
  rmSync(keyDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
})
