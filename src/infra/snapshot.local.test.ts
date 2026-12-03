import { assert, test } from 'orca/testing'
import { PsBridge } from './bridge'
import { takeSnapshot } from './snapshotOps'

const bridge = new PsBridge()

test('localhost 실제 수집 결과에 모델·BIOS 버전·UUID·OS 빌드가 채워진다', async () => {
  const s = await takeSnapshot(bridge, 'C:\\Windows\\System32\\notepad.exe')
  for (const key of ['model', 'manufacturer', 'biosVersion', 'uuid', 'osBuild', 'secureBoot', 'fileVersion']) {
    assert.ok(typeof s[key] === 'string' && s[key].trim() !== '', `${key}: ${JSON.stringify(s[key])}`)
  }
})

test('exe 경로가 없거나 파일이 없으면 fileVersion 을 넣지 않는다', async () => {
  assert.equal((await takeSnapshot(bridge)).fileVersion, undefined)
  assert.equal((await takeSnapshot(bridge, 'C:\\remote-ps-no-such.exe')).fileVersion, undefined)
})

test('정리', async () => {
  await bridge.close()
})
