import { assert, test } from 'orca/testing'
import { PsBridge } from './bridge'
import { connectTarget, ConnectFailure } from './remote'

const bridge = new PsBridge()

test('닿지 않는 호스트로 연결하면 unreachable 또는 winrm-off 로 실패한다', async () => {
  const started = Date.now()
  await assert.rejects(
    connectTarget(bridge, { host: '192.0.2.1', user: 'tester', password: 'x' }),
    (e: unknown) => e instanceof ConnectFailure && (e.kind === 'unreachable' || e.kind === 'winrm-off')
  )
  assert.ok(Date.now() - started < 20_000, '포트 확인은 짧은 시간 안에 끝나야 한다')
})

test('이름을 풀 수 없는 호스트는 unreachable', async () => {
  await assert.rejects(
    connectTarget(bridge, { host: 'renew-no-such-host.invalid', user: 'tester', password: 'x' }),
    (e: unknown) => e instanceof ConnectFailure && e.kind === 'unreachable'
  )
})

test('localhost 를 사용자 없이 고르면 세션 없이 로컬 대상이 된다', async () => {
  const r = await connectTarget(bridge, { host: 'localhost', user: '', password: '' })
  assert.equal(r.local, true)
  const ping = await bridge.request<{ target: string }>('ping', {})
  assert.equal(ping.target, 'localhost')
})

test('정리', async () => {
  await bridge.close()
})
