import { assert, test } from 'orca/testing'
import { spawnSync } from 'node:child_process'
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
  const quoted = [path, ...args].map((a) => `'${a.replace(/'/g, "''")}'`)
  const command = `[Console]::OutputEncoding = [Text.Encoding]::UTF8; & ${quoted.join(' ')}; exit $LASTEXITCODE`
  return spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', command], { encoding: 'utf8' })
}

const admin = isAdmin()

for (const [name, args] of [
  ['Enable-RenewRemote.ps1', []],
  ['Enable-RenewRemote.ps1', ['-Undo']],
  ['Add-DevTrustedHost.ps1', ['-Hosts', 'test-pc-01']],
  ['Add-DevTrustedHost.ps1', ['-Undo']]
] as const) {
  test(`비관리자 셸에서 ${name} ${args.join(' ')} 는 아무것도 바꾸지 않고 종료코드 2`, () => {
    if (admin) {
      assert.ok(true, '관리자 셸이라 시스템 변경을 피하려고 건너뜀')
      return
    }
    const r = runScript(name, [...args])
    assert.equal(r.status, 2, r.stdout + r.stderr)
    assert.ok((r.stdout + r.stderr).includes('관리자'), r.stdout + r.stderr)
  })
}
