import { assert, test } from 'orca/testing'
import { judge } from './judge'

const base = { successExitCodes: [0, 3010] }

test('성공 종료코드 목록에 있으면 통과', () => {
  assert.deepEqual(judge(base, 0, ''), { ok: true })
  assert.deepEqual(judge(base, 3010, ''), { ok: true })
})

test('목록에 없는 종료코드는 exit 실패', () => {
  assert.deepEqual(judge(base, 1, ''), { ok: false, reason: 'exit' })
  assert.deepEqual(judge({ successExitCodes: [0] }, 3010, ''), { ok: false, reason: 'exit' })
})

test('expectOutput 이 있으면 출력에 그 문자열이 있어야 통과', () => {
  const cmd = { successExitCodes: [0], expectOutput: 'Compare OK' }
  assert.deepEqual(judge(cmd, 0, 'line\nCompare OK\n'), { ok: true })
  assert.deepEqual(judge(cmd, 0, 'Compare FAIL'), { ok: false, reason: 'output' })
})

test('종료코드가 틀리면 출력이 맞아도 exit 실패', () => {
  assert.deepEqual(judge({ successExitCodes: [0], expectOutput: 'x' }, 2, 'x'), { ok: false, reason: 'exit' })
})
