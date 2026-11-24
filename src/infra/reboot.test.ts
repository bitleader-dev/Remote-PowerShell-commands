import { assert, test } from 'orca/testing'
import { waitForReboot, type Probe } from './reboot'

function scripted(seq: Array<{ up: boolean; bootTime?: number }>) {
  let calls = 0
  const probe: Probe = async () => {
    calls++
    return seq.length > 1 ? (seq.shift() as { up: boolean; bootTime?: number }) : seq[0]
  }
  return { probe, calls: () => calls }
}

function clock() {
  const c = { t: 0 }
  return { c, now: () => c.t, sleep: async (ms: number) => void (c.t += ms) }
}

test('끊김 → 끊김 → 연결(부팅 시각 바뀜) 이면 재접속 성공', async () => {
  const { now, sleep } = clock()
  const s = scripted([{ up: false }, { up: false }, { up: true, bootTime: 2000 }])
  assert.equal(await waitForReboot(s.probe, { before: 1000, now, sleep, intervalMs: 5000, timeoutMs: 600_000 }), true)
  assert.equal(s.calls(), 3)
})

test('연결은 되지만 부팅 시각이 그대로면 아직 재부팅 전으로 보고 기다린다', async () => {
  const { now, sleep } = clock()
  const s = scripted([{ up: true, bootTime: 1000 }, { up: true, bootTime: 1000 }, { up: false }, { up: true, bootTime: 5000 }])
  assert.equal(await waitForReboot(s.probe, { before: 1000, now, sleep, intervalMs: 5000, timeoutMs: 600_000 }), true)
  assert.equal(s.calls(), 4)
})

test('상한 시간 안에 돌아오지 않으면 false', async () => {
  const { now, sleep, c } = clock()
  const s = scripted([{ up: false }])
  assert.equal(await waitForReboot(s.probe, { before: 1000, now, sleep, intervalMs: 5000, timeoutMs: 60_000 }), false)
  assert.ok(c.t >= 60_000)
})

test('probe 가 예외를 던져도 끊김으로 보고 계속 기다린다', async () => {
  const { now, sleep } = clock()
  let n = 0
  const probe: Probe = async () => {
    n++
    if (n < 3) throw new Error('connection refused')
    return { up: true, bootTime: 9 }
  }
  assert.equal(await waitForReboot(probe, { before: 1, now, sleep, intervalMs: 1000, timeoutMs: 60_000 }), true)
})
