import { assert, test } from 'orca/testing'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'
import { parseSet } from '../domain/commandSet'
import { CONSOLE_MAX_OUTPUT, OUTPUT_DROPPED } from '../domain/consoleLog'
import { Runner, type PollResult } from '../domain/runner'
import { PsBridge, timerDelay } from './bridge'
import { PsExecutor } from './psExecutor'

const work = mkdtempSync(join(tmpdir(), 'remote-ps-bridge-test-'))
const logs: string[] = []
const bridge = new PsBridge({ log: (line) => logs.push(line) })
let runSeq = 0

test('요청 제한 시간 — 0 이하·무한대는 제한 없음, 타이머 상한을 넘으면 상한으로 줄인다', () => {
  assert.equal(timerDelay(0), undefined)
  assert.equal(timerDelay(-5), undefined)
  assert.equal(timerDelay(Infinity), undefined)
  assert.equal(timerDelay(5000), 5000)
  assert.equal(timerDelay(3e9), 2_147_483_647)
})

function command(script: string, extra: object = {}) {
  const r = parseSet(JSON.stringify({ version: 1, name: 't', commands: [{ id: 'c1', name: 'c1', kind: 'ps', script, ...extra }] }))
  if (!r.ok) throw new Error(r.errors.join('; '))
  return r.set
}

async function runToEnd(script: string): Promise<PollResult> {
  const set = command(script)
  const exec = new PsExecutor(bridge, { runId: `r${++runSeq}`, workDir: work })
  const h = await exec.start(set.commands[0], { index: 0 })
  for (let i = 0; i < 300; i++) {
    const r = await exec.poll(h)
    if (r.state !== 'running') return r
    await new Promise((res) => setTimeout(res, 100))
  }
  throw new Error('300회 폴링 안에 끝나지 않음')
}

test('pwsh 로 띄운 브리지는 PowerShell 7 로 응답한다', async () => {
  const pwsh = new PsBridge({ exe: 'pwsh' })
  try {
    const r = await pwsh.request<{ psVersion: string }>('ping', {})
    assert.ok(r.psVersion.startsWith('7.'), r.psVersion)
  } finally {
    await pwsh.close()
  }
})

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

test('브리지가 ping 에 응답한다', async () => {
  const r = await bridge.request<{ pong: boolean; psVersion: string }>('ping', {})
  assert.equal(r.pong, true)
  assert.ok(r.psVersion.startsWith('5.'), r.psVersion)
})

test('exit 0 명령의 표준출력(한글 포함)을 돌려준다', async () => {
  const r = await runToEnd("Write-Output '안녕 remote-ps'")
  assert.equal(r.state, 'done')
  if (r.state !== 'done') return
  assert.equal(r.exitCode, 0)
  assert.ok(r.stdout.includes('안녕 remote-ps'), JSON.stringify(r.stdout))
})

test('끝난 명령 결과에 그 명령을 실제로 돌린 계정을 싣는다', async () => {
  const r = await runToEnd('exit 0')
  assert.equal(r.state, 'done')
  if (r.state !== 'done') return
  assert.equal((r.account ?? '').toLowerCase(), `${process.env.USERDOMAIN}\\${userInfo().username}`.toLowerCase())
})

test('exit 3 은 종료코드 3', async () => {
  const r = await runToEnd('exit 3')
  assert.equal(r.state === 'done' && r.exitCode, 3)
})

test('Write-Error 와 exit 1 은 stderr 와 종료코드 1', async () => {
  const r = await runToEnd("Write-Error '의도한 실패'; exit 1")
  assert.equal(r.state, 'done')
  if (r.state !== 'done') return
  assert.equal(r.exitCode, 1)
  assert.ok(r.stderr.includes('의도한 실패'), JSON.stringify(r.stderr))
})

test('명령은 작업 폴더에서 돈다', async () => {
  const r = await runToEnd('(Get-Location).Path')
  assert.ok(r.state === 'done' && r.stdout.trim().toLowerCase() === work.toLowerCase(), JSON.stringify(r))
})

test('취소하면 실행 중 프로세스 트리가 끝난다', async () => {
  const set = command('Start-Sleep -Seconds 60')
  const exec = new PsExecutor(bridge, { runId: `r${++runSeq}`, workDir: work })
  const h = await exec.start(set.commands[0], { index: 0 })
  await new Promise((res) => setTimeout(res, 1500))
  assert.equal((await exec.poll(h)).state, 'running')
  const pid = exec.pidOf(h)
  assert.ok(pid !== undefined && alive(pid), '취소 전에는 래퍼 프로세스가 살아 있어야 한다')
  await exec.cancel(h)
  await new Promise((res) => setTimeout(res, 500))
  assert.equal(alive(pid as number), false)
})

test('실행기와 묶으면 타임아웃이 지난 명령을 timeout 실패로 끝낸다', async () => {
  const set = command('Start-Sleep -Seconds 30', { timeoutSec: 2 })
  const exec = new PsExecutor(bridge, { runId: `r${++runSeq}`, workDir: work })
  const runner = new Runner(set, exec, { now: Date.now, sleep: (ms) => new Promise((r) => setTimeout(r, ms)), pollMs: 300 })
  await runner.start()
  assert.equal(runner.state.steps[0].status, 'failed')
  assert.equal(runner.state.steps[0].reason, 'timeout')
})

test('요청에 든 비밀번호는 브리지 로그에 남지 않는다', async () => {
  const before = logs.length
  await bridge.request('ping', { user: 'tester', password: 'Sup3r-Secret-값' })
  const added = logs.slice(before).join('\n')
  assert.ok(added.includes('ping'), '요청이 로그에 남아야 마스킹을 잴 수 있다')
  assert.ok(!logs.join('\n').includes('Sup3r-Secret-값'), added)
})

test('kill 은 응답하지 않는 브리지의 대기 요청을 수 초 안에 bridge_exit 로 거부한다', async () => {
  const silent = join(work, 'silent.ps1')
  writeFileSync(silent, 'while ($true) { $null = [Console]::In.ReadLine() }')
  const stuck = new PsBridge({ scriptPath: silent })
  const pending = stuck.request('ping', {}, 60_000)
  pending.catch(() => {})
  try {
    await new Promise((r) => setTimeout(r, 1500))
    const started = Date.now()
    await stuck.kill()
    await assert.rejects(pending, (e: unknown) => (e as { code?: string }).code === 'bridge_exit')
    assert.ok(Date.now() - started < 5000, `${Date.now() - started}ms`)
    assert.equal(stuck.alive, false)
  } finally {
    await stuck.close()
  }
})

test('close 가 끝나지 않는 브리지를 강제로 끝낼 때 브리지가 띄운 자식 프로세스도 함께 끝낸다', async () => {
  const stubborn = join(work, 'stubborn.ps1')
  writeFileSync(stubborn, "$c = Start-Process powershell.exe -ArgumentList '-NoProfile','-Command','Start-Sleep 60' -WindowStyle Hidden -PassThru\n[Console]::Out.WriteLine(\"child=$($c.Id)\")\nwhile ($true) { Start-Sleep -Milliseconds 100 }")
  const lines: string[] = []
  const b = new PsBridge({ scriptPath: stubborn, log: (l) => lines.push(l) })
  b.request('ping', {}, 60_000).catch(() => {})
  let child: number | undefined
  for (let i = 0; i < 100 && child === undefined; i++) {
    await new Promise((r) => setTimeout(r, 100))
    const m = lines.join('\n').match(/child=(\d+)/)
    if (m) child = Number(m[1])
  }
  assert.ok(child !== undefined && alive(child), lines.join('\n'))
  await b.close()
  await new Promise((r) => setTimeout(r, 500))
  assert.equal(alive(child as number), false)
})

async function streamToEnd(script: string): Promise<{ chunks: string[]; done: Extract<PollResult, { state: 'done' }> }> {
  const exec = new PsExecutor(bridge, { runId: `r${++runSeq}`, workDir: work, streamOutput: true })
  const h = await exec.start(command(script).commands[0], { index: 0 })
  const chunks: string[] = []
  const deadline = Date.now() + 120_000
  while (Date.now() < deadline) {
    const r = await exec.poll(h)
    if (r.state === 'done') return { chunks, done: r }
    if (r.state === 'running' && r.stdout) chunks.push(r.stdout)
    await new Promise((res) => setTimeout(res, 200))
  }
  throw new Error('120초 안에 끝나지 않음')
}

test('스트리밍 실행에서 줄바꿈 없는 3MB 출력이 끝나고 최종 stdout 이 표시 줄 + 상한(15만 자) 이하이며 끝 글자와 전체 길이를 담는다', async () => {
  const { chunks, done } = await streamToEnd("[Console]::Out.Write('q' * 3000000); [Console]::Out.Flush(); Start-Sleep -Milliseconds 1500; [Console]::Out.Write('END')")
  assert.equal(done.exitCode, 0, done.stderr)
  assert.ok(done.stdout.startsWith(OUTPUT_DROPPED), done.stdout.slice(0, 60))
  assert.ok(done.stdout.length <= OUTPUT_DROPPED.length + CONSOLE_MAX_OUTPUT, String(done.stdout.length))
  assert.ok(done.stdout.trimEnd().endsWith('END'), JSON.stringify(done.stdout.slice(-20)))
  const streamed = chunks.join('').length
  assert.ok((done.outputChars ?? 0) >= streamed)
  assert.ok((done.outputChars ?? 0) - streamed <= OUTPUT_DROPPED.length + CONSOLE_MAX_OUTPUT, `${done.outputChars} - ${streamed}`)
  assert.ok(chunks.every((c) => c.length <= OUTPUT_DROPPED.length + CONSOLE_MAX_OUTPUT), chunks.map((c) => c.length).join(','))
})

test('스트리밍 실행에서 줄 단위 출력 조각을 이으면 원래 출력과 같다', async () => {
  const { chunks, done } = await streamToEnd('1..5 | ForEach-Object { "s-$_"; Start-Sleep -Milliseconds 300 }')
  const all = ['s-1', 's-2', 's-3', 's-4', 's-5'].join('\r\n') + '\r\n'
  assert.equal(done.stdout, all)
  assert.ok(chunks.length >= 1)
  assert.ok(all.startsWith(chunks.join('')), JSON.stringify(chunks))
})

test('띄울 수 없는 실행 파일(폴더 경로)로 요청하면 bridge_spawn 으로 바로 거부되고 다시 띄울 수 있는 상태다', async () => {
  const broken = new PsBridge({ exe: 'pwsh', pwshPath: work })
  const started = Date.now()
  await assert.rejects(broken.request('ping', {}, 60_000), (e: unknown) => (e as { code?: string }).code === 'bridge_spawn')
  assert.ok(Date.now() - started < 5000, `${Date.now() - started}ms`)
  assert.equal(broken.alive, false)
})

test('close 가 정상 종료로 끝나면 강제 종료 타이머를 남기지 않는다', async () => {
  const b = new PsBridge()
  await b.request('ping', {})
  const timers = () => process.getActiveResourcesInfo().filter((r) => r === 'Timeout').length
  const before = timers()
  await b.close()
  assert.equal(timers(), before)
})

test('알 수 없는 연산은 unknown_op 오류', async () => {
  await assert.rejects(bridge.request('no.such.op', {}), (e: Error & { code?: string }) => e.code === 'unknown_op')
})

test('정리', async () => {
  await bridge.close()
  rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
})
