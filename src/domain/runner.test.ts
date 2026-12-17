import { assert, test } from 'orca/testing'
import { parseSet, type Command, type CommandSet } from './commandSet'
import { Runner, type Executor, type ExecHandle, type PollResult } from './runner'

type Script = PollResult[]

class FakeExecutor implements Executor {
  started: string[] = []
  cancelled: string[] = []
  reboots = 0
  rebootComesBack = true
  constructor(private scripts: Record<string, Script>, private clock: { t: number }) {}
  async start(cmd: Command): Promise<ExecHandle> {
    this.started.push(cmd.id)
    return { id: cmd.id }
  }
  async poll(h: ExecHandle): Promise<PollResult> {
    const s = this.scripts[h.id] ?? [{ state: 'done', exitCode: 0, stdout: '', stderr: '' }]
    return s.length > 1 ? (s.shift() as PollResult) : s[0]
  }
  async cancel(h: ExecHandle): Promise<void> {
    this.cancelled.push(h.id)
  }
  async reboot(): Promise<void> {
    this.reboots++
  }
  async waitReboot(): Promise<boolean> {
    this.clock.t += 60_000
    return this.rebootComesBack
  }
}

const done = (exitCode: number, stdout = ''): PollResult => ({ state: 'done', exitCode, stdout, stderr: exitCode ? 'err' : '' })
const running: PollResult = { state: 'running' }

function makeSet(over: Partial<CommandSet> = {}, cmds: object[] = []): CommandSet {
  const r = parseSet(JSON.stringify({ version: 1, name: 't', ...over, commands: cmds }))
  if (!r.ok) throw new Error(r.errors.join('; '))
  return r.set
}

const ps = (id: string, extra: object = {}) => ({ id, name: id, kind: 'ps', script: 'x', ...extra })

function setup(set: CommandSet, scripts: Record<string, Script>) {
  const clock = { t: 1_000_000 }
  const exec = new FakeExecutor(scripts, clock)
  const runner = new Runner(set, exec, {
    now: () => clock.t,
    sleep: async (ms) => {
      clock.t += ms
    },
    pollMs: 1000
  })
  return { runner, exec, clock }
}

test('모두 성공하면 순서대로 실행하고 completed', async () => {
  const { runner, exec } = setup(makeSet({}, [ps('a'), ps('b'), ps('c')]), {})
  await runner.start()
  assert.deepEqual(exec.started, ['a', 'b', 'c'])
  assert.equal(runner.state.state, 'completed')
  assert.deepEqual(runner.state.steps.map((s) => s.status), ['passed', 'passed', 'passed'])
})

test('비활성 명령은 실행하지 않는다', async () => {
  const { runner, exec } = setup(makeSet({}, [ps('a'), ps('b', { enabled: false }), ps('c')]), {})
  await runner.start()
  assert.deepEqual(exec.started, ['a', 'c'])
  assert.equal(runner.state.steps[1].status, 'disabled')
})

test('실패하면 세트 onError=stop 대로 멈춘다', async () => {
  const { runner, exec } = setup(makeSet({}, [ps('a'), ps('b'), ps('c')]), { b: [done(1)] })
  await runner.start()
  assert.deepEqual(exec.started, ['a', 'b'])
  assert.equal(runner.state.state, 'stopped')
  assert.equal(runner.state.steps[1].status, 'failed')
  assert.equal(runner.state.steps[1].reason, 'exit')
  assert.equal(runner.state.steps[1].exitCode, 1)
  assert.equal(runner.state.steps[2].status, 'pending')
})

test('세트 onError=continue 면 실패 뒤에도 계속한다', async () => {
  const { runner, exec } = setup(makeSet({ onError: 'continue' }, [ps('a'), ps('b'), ps('c')]), { b: [done(1)] })
  await runner.start()
  assert.deepEqual(exec.started, ['a', 'b', 'c'])
  assert.equal(runner.state.state, 'completed')
  assert.equal(runner.state.steps[1].status, 'failed')
})

test('명령의 onError 가 세트 값을 덮는다', async () => {
  const a = setup(makeSet({ onError: 'stop' }, [ps('a', { onError: 'continue' }), ps('b')]), { a: [done(1)] })
  await a.runner.start()
  assert.deepEqual(a.exec.started, ['a', 'b'])
  const b = setup(makeSet({ onError: 'continue' }, [ps('a', { onError: 'stop' }), ps('b')]), { a: [done(1)] })
  await b.runner.start()
  assert.deepEqual(b.exec.started, ['a'])
  assert.equal(b.runner.state.state, 'stopped')
})

test('이 명령부터 다시 — 실패한 명령부터 다시 돌고 앞 명령의 결과는 남는다', async () => {
  const { runner, exec } = setup(makeSet({}, [ps('a'), ps('b'), ps('c')]), { b: [done(1), done(0)] })
  await runner.start()
  const aEnded = runner.state.steps[0].endedAt
  await runner.retryFrom('b')
  assert.deepEqual(exec.started, ['a', 'b', 'b', 'c'])
  assert.equal(runner.state.state, 'completed')
  assert.equal(runner.state.steps[0].endedAt, aEnded)
  assert.equal(runner.state.steps[1].status, 'passed')
})

test('건너뛰고 계속 — 실패한 명령을 skipped 로 두고 다음부터 돈다', async () => {
  const { runner, exec } = setup(makeSet({}, [ps('a'), ps('b'), ps('c')]), { b: [done(1)] })
  await runner.start()
  await runner.skipAndContinue('b')
  assert.deepEqual(exec.started, ['a', 'b', 'c'])
  assert.equal(runner.state.steps[1].status, 'skipped')
  assert.equal(runner.state.state, 'completed')
})

test('중지하면 실행 중 명령을 취소하고 cancelled', async () => {
  const { runner, exec } = setup(makeSet({}, [ps('a'), ps('b')]), { a: [running] })
  const p = runner.start()
  await Promise.resolve()
  runner.stop()
  await p
  assert.deepEqual(exec.cancelled, ['a'])
  assert.equal(runner.state.state, 'cancelled')
  assert.equal(runner.state.steps[0].status, 'cancelled')
  assert.deepEqual(exec.started, ['a'])
})

test('중지할 때 취소가 실패해도 cancelled 로 끝나고 취소 실패 메시지를 남긴다', async () => {
  const { runner, exec } = setup(makeSet({}, [ps('a'), ps('b')]), { a: [running] })
  exec.cancel = async () => {
    throw new Error('연결이 끊겼다')
  }
  const p = runner.start()
  await Promise.resolve()
  runner.stop()
  await p
  assert.equal(runner.state.state, 'cancelled')
  assert.equal(runner.state.steps[0].status, 'cancelled')
  assert.ok(runner.state.steps[0].stderr.includes('연결이 끊겼다'), runner.state.steps[0].stderr)
})

test('시간 초과 취소가 실패해도 timeout 실패로 끝난다', async () => {
  const { runner, exec } = setup(makeSet({}, [ps('a', { timeoutSec: 5 }), ps('b')]), { a: [running] })
  exec.cancel = async () => {
    throw new Error('연결이 끊겼다')
  }
  await runner.start()
  assert.equal(runner.state.steps[0].status, 'failed')
  assert.equal(runner.state.steps[0].reason, 'timeout')
  assert.ok(runner.state.steps[0].stderr.includes('연결이 끊겼다'), runner.state.steps[0].stderr)
  assert.equal(runner.state.state, 'stopped')
})

test('상태 읽기가 예외를 내면 error 실패로 끝나고 onError 대로 간다', async () => {
  const { runner, exec } = setup(makeSet({ onError: 'continue' }, [ps('a'), ps('b')]), {})
  const poll = exec.poll.bind(exec)
  exec.poll = async (h) => {
    if (h.id === 'a') throw new Error('브리지가 응답하지 않는다')
    return poll(h)
  }
  await runner.start()
  assert.equal(runner.state.steps[0].status, 'failed')
  assert.equal(runner.state.steps[0].reason, 'error')
  assert.ok(runner.state.steps[0].stderr.includes('브리지가 응답하지 않는다'))
  assert.equal(runner.state.steps[1].status, 'passed')
  assert.equal(runner.state.state, 'completed')
})

test('재부팅 대기가 예외를 내면 error 실패로 끝난다', async () => {
  const { runner, exec } = setup(makeSet({}, [{ id: 'r', name: 'r', kind: 'reboot' }, ps('b')]), {})
  exec.waitReboot = async () => {
    throw new Error('부팅 시각을 읽지 못했다')
  }
  await runner.start()
  assert.equal(runner.state.steps[0].status, 'failed')
  assert.equal(runner.state.steps[0].reason, 'error')
  assert.ok(runner.state.steps[0].stderr.includes('부팅 시각'))
  assert.equal(runner.state.state, 'stopped')
})

test('타임아웃이 지나면 취소하고 timeout 실패', async () => {
  const { runner, exec } = setup(makeSet({}, [ps('a', { timeoutSec: 5 }), ps('b')]), { a: [running] })
  await runner.start()
  assert.deepEqual(exec.cancelled, ['a'])
  assert.equal(runner.state.steps[0].status, 'failed')
  assert.equal(runner.state.steps[0].reason, 'timeout')
  assert.equal(runner.state.state, 'stopped')
})

test('타임아웃 0 이면 오래 걸려도 끝날 때까지 기다린다', async () => {
  const longRun: PollResult[] = [...Array(5000).fill(running), done(0)]
  const { runner, exec, clock } = setup(makeSet({}, [ps('a', { timeoutSec: 0 })]), { a: longRun })
  const t0 = clock.t
  await runner.start()
  assert.ok(clock.t - t0 >= 4_000_000)
  assert.deepEqual(exec.cancelled, [])
  assert.equal(runner.state.steps[0].status, 'passed')
  assert.equal(runner.state.state, 'completed')
})

test('3010 이면 재부팅하고 다시 붙으면 다음 명령으로 간다', async () => {
  const { runner, exec } = setup(makeSet({}, [ps('a', { successExitCodes: [0, 3010] }), ps('b')]), { a: [done(3010)] })
  await runner.start()
  assert.equal(exec.reboots, 1)
  assert.deepEqual(exec.started, ['a', 'b'])
  assert.equal(runner.state.steps[0].status, 'passed')
  assert.equal(runner.state.steps[0].rebooted, true)
  assert.equal(runner.state.state, 'completed')
})

test('실행기가 알려 준 실행 계정을 그 명령 결과에 싣는다', async () => {
  const asSystem: PollResult = { state: 'done', exitCode: 0, stdout: '', stderr: '', account: 'NT AUTHORITY\\SYSTEM' }
  const { runner } = setup(makeSet({}, [ps('a'), ps('b')]), { a: [asSystem] })
  await runner.start()
  assert.equal(runner.state.steps[0].account, 'NT AUTHORITY\\SYSTEM')
  assert.equal(runner.state.steps[1].account, undefined)
})

test('resumeAfterReboot=false 면 재부팅 뒤 멈춘다', async () => {
  const { runner, exec } = setup(makeSet({ resumeAfterReboot: false }, [ps('a', { successExitCodes: [0, 3010] }), ps('b')]), { a: [done(3010)] })
  await runner.start()
  assert.equal(exec.reboots, 1)
  assert.deepEqual(exec.started, ['a'])
  assert.equal(runner.state.state, 'stopped')
  assert.equal(runner.state.steps[0].status, 'passed')
})

test('kind reboot 명령은 재부팅을 걸고 기다린다. 돌아오지 않으면 실패', async () => {
  const ok = setup(makeSet({}, [{ id: 'r', name: 'r', kind: 'reboot' }, ps('b')]), {})
  await ok.runner.start()
  assert.equal(ok.exec.reboots, 1)
  assert.deepEqual(ok.exec.started, ['b'])
  const lost = setup(makeSet({}, [{ id: 'r', name: 'r', kind: 'reboot' }, ps('b')]), {})
  lost.exec.rebootComesBack = false
  await lost.runner.start()
  assert.equal(lost.runner.state.steps[0].status, 'failed')
  assert.equal(lost.runner.state.steps[0].reason, 'lost')
  assert.equal(lost.runner.state.state, 'stopped')
})

test('재부팅 요청이 거부되면(개발PC) 예외 없이 error 실패로 멈춘다', async () => {
  const { runner, exec } = setup(makeSet({}, [ps('a', { successExitCodes: [0, 3010] }), ps('b')]), { a: [done(3010)] })
  exec.reboot = async () => {
    throw new Error('개발PC는 재부팅하지 않는다')
  }
  await runner.start()
  assert.equal(runner.state.steps[0].status, 'failed')
  assert.equal(runner.state.steps[0].reason, 'error')
  assert.ok(runner.state.steps[0].stderr.includes('재부팅'))
  assert.equal(runner.state.state, 'stopped')
})

test('실행 중 연결이 끊기면 재접속을 기다린 뒤 결과를 다시 읽는다', async () => {
  const { runner } = setup(makeSet({}, [ps('a'), ps('b')]), { a: [running, { state: 'lost' }, done(0)] })
  await runner.start()
  assert.equal(runner.state.steps[0].status, 'passed')
  assert.equal(runner.state.state, 'completed')
})

test('명령별 시작·종료와 전체 시작·종료를 주입된 시각으로 기록한다', async () => {
  const { runner } = setup(makeSet({}, [ps('a'), ps('b')]), { a: [running, running, done(0)] })
  await runner.start()
  const [a, b] = runner.state.steps
  assert.equal(runner.state.startedAt, 1_000_000)
  assert.equal(a.startedAt, 1_000_000)
  assert.equal(a.endedAt, 1_002_000)
  assert.equal(b.startedAt, 1_002_000)
  assert.equal(b.endedAt, 1_002_000)
  assert.equal(runner.state.endedAt, 1_002_000)
})

test('출력 검증이 실패하면 output 실패', async () => {
  const { runner } = setup(makeSet({}, [ps('a', { expectOutput: 'OK' })]), { a: [done(0, 'NG')] })
  await runner.start()
  assert.equal(runner.state.steps[0].status, 'failed')
  assert.equal(runner.state.steps[0].reason, 'output')
  assert.equal(runner.state.steps[0].stdout, 'NG')
})

test('상태가 바뀔 때마다 onChange 로 알린다', async () => {
  const clock = { t: 0 }
  const seen: string[] = []
  const runner = new Runner(makeSet({}, [ps('a')]), new FakeExecutor({}, clock), {
    now: () => clock.t,
    sleep: async () => {},
    pollMs: 1,
    onChange: (s) => seen.push(`${s.state}:${s.steps[0].status}`)
  })
  await runner.start()
  assert.ok(seen.includes('running:running'), seen.join(','))
  assert.equal(seen[seen.length - 1], 'completed:passed')
})
