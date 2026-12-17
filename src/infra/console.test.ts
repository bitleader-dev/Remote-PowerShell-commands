import { assert, test } from 'orca/testing'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CONSOLE_MAX_OUTPUT, OUTPUT_DROPPED } from '../domain/consoleLog'
import { PsConsole } from './console'
import { ConnectFailure } from './remote'

const root = mkdtempSync(join(tmpdir(), 'remote-ps-console-test-'))
const con = new PsConsole()

test('로컬 콘솔을 열면 프롬프트에 현재 폴더가 나온다', async () => {
  const r = await con.open({ host: 'localhost', user: '', password: '' })
  assert.ok(r.prompt.includes('PS '), r.prompt)
})

test('변수는 명령 사이에 유지된다', async () => {
  await con.eval('$remotePsA = 41 + 1')
  const r = await con.eval('$remotePsA')
  assert.equal(r.output.trim(), '42')
})

test('현재 폴더도 유지되고 프롬프트에 반영된다', async () => {
  await con.eval(`Set-Location -LiteralPath '${root}'`)
  const r = await con.eval('(Get-Location).Path')
  assert.equal(r.output.trim().toLowerCase(), root.toLowerCase())
  assert.ok(r.prompt.toLowerCase().includes(root.toLowerCase()), r.prompt)
})

test('Orca 워커처럼 ProgramData 가 빠진 환경에서 띄운 브리지에도 ProgramData 가 있다(ssh.exe 가 쓴다)', async () => {
  const saved = process.env.ProgramData
  delete process.env.ProgramData
  const fresh = new PsConsole()
  try {
    await fresh.open({ host: 'localhost', user: '', password: '' })
    const r = await fresh.eval('$env:ProgramData')
    assert.ok(/ProgramData$/i.test(r.output.trim()), r.output)
  } finally {
    if (saved !== undefined) process.env.ProgramData = saved
    await fresh.close()
  }
})

test('오류는 error 로 돌려준다', async () => {
  const r = await con.eval("Get-Item -LiteralPath 'Z:\\remote-ps-no-such'")
  assert.ok(r.error.length > 0)
})

test('Write-Host 줄은 명령이 끝나기 전에 onOutput 으로 오고, 조각을 이은 것이 최종 output 이다', async () => {
  const started = Date.now()
  const chunks: { ms: number; text: string }[] = []
  const r = await con.eval("Write-Host 'host-line'; Start-Sleep -Seconds 3; 'out-line'", (text) => chunks.push({ ms: Date.now() - started, text }))
  const host = chunks.find((c) => c.text.includes('host-line'))
  assert.ok(host && host.ms < 2500, JSON.stringify(chunks))
  assert.ok(!host.text.includes('out-line'), '끝나기 전 조각에 뒤 출력이 섞이지 않는다')
  assert.ok(r.output.indexOf('host-line') >= 0 && r.output.indexOf('host-line') < r.output.indexOf('out-line'), r.output)
  assert.equal(chunks.map((c) => c.text).join(''), r.output)
})

test('상한(15만 자) 넘는 출력 명령의 output 은 생략 표시 줄로 시작하고 뒤쪽 상한만큼만 담으며 마지막 줄과 전체 길이를 담는다', async () => {
  let streamed = 0
  const r = await con.eval('1..150000 | ForEach-Object { "cap-line-$_" }', (text) => (streamed += text.length))
  assert.ok(r.output.startsWith(OUTPUT_DROPPED), r.output.slice(0, 80))
  assert.ok(r.output.length <= OUTPUT_DROPPED.length + CONSOLE_MAX_OUTPUT, String(r.output.length))
  assert.ok(r.output.trimEnd().endsWith('cap-line-150000'), r.output.slice(-80))
  assert.equal(r.outputChars, streamed)
  assert.ok(streamed > CONSOLE_MAX_OUTPUT, String(streamed))
})

test('경고·자세한 출력도 output 에 있다', async () => {
  const r = await con.eval("Write-Warning 'warn-line'; Write-Verbose 'verbose-line' -Verbose")
  assert.ok(r.output.includes('warn-line') && r.output.includes('verbose-line'), r.output)
})

test('긴 명령은 중단하면 몇 초 안에 끝난다', async () => {
  const started = Date.now()
  const pending = con.eval('Start-Sleep -Seconds 60; "끝"')
  await new Promise((res) => setTimeout(res, 800))
  await con.interrupt()
  const r = await pending
  assert.ok(Date.now() - started < 10_000, `${Date.now() - started}ms`)
  assert.equal(r.stopped, true)
  assert.ok(!r.output.includes('끝'))
  const after = await con.eval('$remotePsA')
  assert.equal(after.output.trim(), '42', '중단 뒤에도 세션 상태가 남는다')
})

test('SSH 콘솔을 22번 포트가 닫힌 localhost 로 열면 ssh-off', async () => {
  const keyPath = join(root, 'remote-ps_ed25519')
  writeFileSync(keyPath, 'not-a-real-key')
  const ssh = new PsConsole({ exe: 'pwsh' })
  try {
    await assert.rejects(
      ssh.open({ host: 'localhost', user: 'tester', password: '', transport: 'ssh', keyPath }),
      (e: unknown) => e instanceof ConnectFailure && e.kind === 'ssh-off'
    )
  } finally {
    await ssh.close()
  }
})

test('opened 는 열기 전 false, 연 뒤 true, 닫은 뒤 false 다', async () => {
  const c = new PsConsole()
  try {
    assert.equal(c.opened, false)
    await c.open({ host: 'localhost', user: '', password: '' })
    assert.equal(c.opened, true)
  } finally {
    await c.close()
  }
  assert.equal(c.opened, false)
})

test('정리', async () => {
  await con.close()
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
})
