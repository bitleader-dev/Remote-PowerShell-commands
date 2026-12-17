import { assert, test } from 'orca/testing'
import { spawnSync } from 'node:child_process'
import { PsBridge } from './bridge'
import { sacStateOf, setSmartAppControl } from './smartAppControl'

test('실제 상태가 없으면 레지스트리 값 0·1·2 는 끔·켬·평가, 값이 없거나 모르는 값이면 미지원', () => {
  assert.deepEqual([0, 1, 2, null, 3].map((v) => sacStateOf(v, null)), ['off', 'on', 'eval', 'unsupported', 'unsupported'])
})

test('Defender 실제 상태가 있으면 레지스트리 값보다 그것을 따른다', () => {
  assert.deepEqual(
    [sacStateOf(1, 'Off'), sacStateOf(0, 'On'), sacStateOf(1, 'Eval'), sacStateOf(2, 'Unknown')],
    ['off', 'on', 'eval', 'eval']
  )
})

function defenderState(): string | null {
  const r = spawnSync('powershell.exe', ['-NoProfile', '-Command', '(Get-MpComputerStatus).SmartAppControlState'], { encoding: 'utf8' })
  const s = (r.stdout ?? '').trim()
  return s || null
}

const bridge = new PsBridge()

test('개발PC 실제 브리지 sac.state 의 effective 는 Get-MpComputerStatus 로 따로 읽은 실제 상태와 같다', async () => {
  const r = await bridge.request<{ value: number | null; effective?: string | null }>('sac.state', {}, 30_000)
  assert.equal(r.effective ?? null, defenderState())
})

test('개발PC(로컬 대상)에서는 sac.set 을 local_sac 로 거부하고 값을 바꾸지 않는다', async () => {
  const before = await bridge.request<{ value: number | null }>('sac.state', {}, 30_000)
  await assert.rejects(setSmartAppControl(bridge, true), (e: Error & { code?: string }) => e.code === 'local_sac')
  const after = await bridge.request<{ value: number | null }>('sac.state', {}, 30_000)
  assert.equal(after.value, before.value)
})

test('정리', async () => {
  await bridge.close()
})
