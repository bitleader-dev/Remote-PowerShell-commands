import { assert, test } from 'orca/testing'
import { describeSnapshot, diffSnapshots, type DeviceSnapshot } from './snapshot'

const before: DeviceSnapshot = { model: '16Z90', biosVersion: '1.02', secureBoot: 'On', osBuild: '26100', fileVersion: '3.1.4' }

test('바뀐 항목만 돌려준다', () => {
  const after = { ...before, biosVersion: '1.05', fileVersion: '3.1.5' }
  assert.deepEqual(diffSnapshots(before, after), [
    { key: 'biosVersion', before: '1.02', after: '1.05' },
    { key: 'fileVersion', before: '3.1.4', after: '3.1.5' }
  ])
})

test('한쪽에만 있는 항목도 변경으로 본다', () => {
  assert.deepEqual(diffSnapshots({ model: 'a' }, { model: 'a', fileVersion: '1' }), [{ key: 'fileVersion', before: '', after: '1' }])
})

test('같으면 빈 목록', () => {
  assert.deepEqual(diffSnapshots(before, { ...before }), [])
})

test('설명 문자열은 값과 변경 줄을 담고, 기준이 없으면 변경 줄이 없다', () => {
  const first = describeSnapshot(before)
  assert.ok(first.includes('biosVersion: 1.02'))
  assert.ok(!first.includes('[변경'))
  const second = describeSnapshot({ ...before, biosVersion: '1.05' }, before)
  assert.ok(second.includes('[변경] biosVersion: 1.02 → 1.05'), second)
  assert.ok(describeSnapshot(before, before).includes('[변경 없음]'))
})
