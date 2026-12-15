import { assert, test } from 'orca/testing'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'
import { parseSet } from '../domain/commandSet'
import { Runner, type PollResult } from '../domain/runner'
import { PsBridge } from './bridge'
import { PsExecutor } from './psExecutor'

const root = mkdtempSync(join(tmpdir(), 'remote-ps-usertask-test-'))
const bridge = new PsBridge()

function remotePsTasks(): string {
  const r = spawnSync('powershell.exe', ['-NoProfile', '-Command', "Get-ScheduledTask -TaskName 'RemotePs-*' -ErrorAction SilentlyContinue | ForEach-Object TaskName"], {
    encoding: 'utf8'
  })
  return r.stdout.trim()
}

test('runAs user 명령은 로그온 사용자의 대화형 예약 작업으로 돌고 끝나면 작업을 지운다', async () => {
  const script = "whoami; (Get-ScheduledTask -TaskName 'RemotePs-*' | Where-Object State -eq 'Running').TaskName"
  const r = parseSet(JSON.stringify({ version: 1, name: 't', commands: [{ id: 'c1', name: 'whoami', kind: 'ps', script, runAs: 'user', timeoutSec: 120 }] }))
  if (!r.ok) throw new Error(r.errors.join('; '))
  const runner = new Runner(r.set, new PsExecutor(bridge, { runId: `u${process.pid}`, workDir: root }), {
    now: Date.now,
    sleep: (ms) => new Promise((res) => setTimeout(res, ms)),
    pollMs: 500
  })
  await runner.start()
  const step = runner.state.steps[0]
  assert.equal(step.status, 'passed', `${step.reason} ${step.stderr}`)
  assert.ok(step.stdout.toLowerCase().includes(userInfo().username.toLowerCase()), step.stdout)
  assert.ok((step.account ?? '').toLowerCase().endsWith(`\\${userInfo().username.toLowerCase()}`), `실행 계정: ${step.account}`)
  assert.ok(step.stdout.includes('RemotePs-'), `예약 작업 안에서 돌아야 한다: ${step.stdout}`)
  assert.equal(remotePsTasks(), '', '예약 작업이 남지 않아야 한다')
})

async function pollAll(ex: PsExecutor, script: string): Promise<{ running: { ms: number; stdout?: string }[]; done: PollResult }> {
  const r = parseSet(JSON.stringify({ version: 1, name: 't', commands: [{ id: 'c1', name: 'stream', kind: 'ps', script, runAs: 'user', timeoutSec: 120 }] }))
  if (!r.ok) throw new Error(r.errors.join('; '))
  const h = await ex.start(r.set.commands[0], { index: 0 })
  const started = Date.now()
  const running: { ms: number; stdout?: string }[] = []
  for (;;) {
    const p = await ex.poll(h)
    if (p.state !== 'running') return { running, done: p }
    running.push({ ms: Date.now() - started, stdout: p.stdout })
    await new Promise((res) => setTimeout(res, 300))
  }
}

test('콘솔용 실행기(streamOutput)는 실행 중 poll 에 새 stdout 조각을 주고, done 의 stdout 은 전체다', async () => {
  const ex = new PsExecutor(bridge, { runId: `s${process.pid}`, workDir: root, streamOutput: true })
  const { running, done } = await pollAll(ex, "Write-Host 'first-line'; Start-Sleep -Seconds 5; 'second-line'")
  const first = running.find((c) => c.stdout?.includes('first-line'))
  assert.ok(first, JSON.stringify(running))
  assert.equal(done.state, 'done')
  if (done.state !== 'done') return
  const streamed = running.map((c) => c.stdout ?? '').join('')
  assert.ok(done.stdout.startsWith(streamed), JSON.stringify({ streamed, done: done.stdout }))
  assert.ok(done.stdout.indexOf('first-line') >= 0 && done.stdout.indexOf('first-line') < done.stdout.indexOf('second-line'), done.stdout)
  assert.equal(done.stdout.split('first-line').length, 2, 'done 의 stdout 에 앞 조각이 한 번만 있다')
})

test('streamOutput 없는 실행기(세트 실행)는 running 에 stdout 을 주지 않는다', async () => {
  const ex = new PsExecutor(bridge, { runId: `n${process.pid}`, workDir: root })
  const { running, done } = await pollAll(ex, "Write-Host 'first-line'; Start-Sleep -Seconds 3; 'second-line'")
  assert.ok(running.length > 0 && running.every((c) => c.stdout === undefined), JSON.stringify(running))
  assert.ok(done.state === 'done' && done.stdout.includes('first-line') && done.stdout.includes('second-line'))
})

test('정리', async () => {
  await bridge.close()
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
})
