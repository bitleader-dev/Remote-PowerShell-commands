import { assert, test } from 'orca/testing'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'
import { parseSet } from '../domain/commandSet'
import { Runner } from '../domain/runner'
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

test('정리', async () => {
  await bridge.close()
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
})
