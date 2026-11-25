import { assert, test } from 'orca/testing'
import { spawnSync } from 'node:child_process'
import { parsePicked, pickCommand, pickLocalPath } from './localPicker'

function parseErrors(script: string): string {
  const b64 = Buffer.from(script, 'utf8').toString('base64')
  const check = `$e=$null; [void][System.Management.Automation.Language.Parser]::ParseInput([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64}')), [ref]$null, [ref]$e); $e.Count`
  return spawnSync('powershell.exe', ['-NoProfile', '-Command', check], { encoding: 'utf8' }).stdout.trim()
}

test('폴더 선택은 FolderBrowserDialog, 파일 선택은 OpenFileDialog 를 맨 앞에 띄우는 STA PowerShell 명령이다', () => {
  const folder = pickCommand('folder', 'C:\\Temp')
  const file = pickCommand('file', 'C:\\Temp\\a.zip')
  assert.equal(folder.file, 'powershell.exe')
  assert.ok(folder.args.includes('-STA'))
  const fs = folder.args[folder.args.length - 1]
  const ff = file.args[file.args.length - 1]
  assert.ok(fs.includes('FolderBrowserDialog') && !fs.includes('OpenFileDialog'), fs)
  assert.ok(ff.includes('OpenFileDialog'), ff)
  assert.ok(fs.includes('TopMost'), '개발PC 창 뒤에 숨지 않게 맨 앞')
})

test('시작 경로에 작은따옴표가 있어도 PowerShell 문법이 깨지지 않는다', () => {
  for (const mode of ['folder', 'file'] as const) {
    const c = pickCommand(mode, "D:\\O'Brien dir\\x")
    assert.equal(parseErrors(c.args[c.args.length - 1]), '0', mode)
  }
})

test('출력의 마지막 줄을 고른 경로로, 빈 출력은 취소로 읽는다', () => {
  assert.equal(parsePicked('C:\\Temp\\build\r\n'), 'C:\\Temp\\build')
  assert.equal(parsePicked('\r\n'), null)
  assert.equal(parsePicked(''), null)
})

test('pickLocalPath 는 실행기 출력으로 경로를 돌려주고, 실패하면 그 문장으로 거부한다', async () => {
  assert.equal(await pickLocalPath('folder', '', async () => ({ code: 0, timedOut: false, output: 'D:\\빌드\r\n' })), 'D:\\빌드')
  assert.equal(await pickLocalPath('file', '', async () => ({ code: 0, timedOut: false, output: '' })), null)
  await assert.rejects(pickLocalPath('file', '', async () => ({ code: 1, timedOut: false, output: 'boom' })), /선택 창을 띄우지 못했다/)
})
