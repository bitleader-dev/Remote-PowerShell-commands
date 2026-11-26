import { assert, test } from 'orca/testing'
import { spawnSync } from 'node:child_process'
import { PsBridge } from './bridge'
import { readSmartAppControl, sacStateOf } from './smartAppControl'

test('레지스트리 값 0·1·2 는 끔·켬·평가, 값이 없거나 모르는 값이면 미지원', () => {
  assert.deepEqual([0, 1, 2, null, 3].map(sacStateOf), ['off', 'on', 'eval', 'unsupported', 'unsupported'])
})

function regValue(): number | null {
  const r = spawnSync('reg', ['query', 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\CI\\Policy', '/v', 'VerifiedAndReputablePolicyState'], { encoding: 'utf8' })
  const m = /VerifiedAndReputablePolicyState\s+REG_DWORD\s+0x([0-9a-f]+)/i.exec(r.stdout ?? '')
  return m ? parseInt(m[1], 16) : null
}

const bridge = new PsBridge()

test('개발PC 실제 브리지 sac.state 는 reg query 로 따로 읽은 값과 같은 상태를 낸다', async () => {
  const v = regValue()
  const expected = v === 0 ? 'off' : v === 1 ? 'on' : v === 2 ? 'eval' : 'unsupported'
  assert.equal(await readSmartAppControl(bridge), expected)
})

test('정리', async () => {
  await bridge.close()
})
