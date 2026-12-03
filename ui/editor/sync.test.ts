import { assert, mockEditorHost, test } from 'orca/testing'
import { readFileSync } from 'node:fs'
import { parseSet } from '../../src/domain/commandSet'
import { decodeDoc, editSet, startSync } from './sync'

const sample = readFileSync(new URL('../../src/domain/fixtures/smoke.remoteps', import.meta.url), 'utf8')

function reparsed(text: string | undefined) {
  const r = parseSet(text ?? '')
  if (!r.ok) throw new Error(r.errors.join('; '))
  return r.set
}

test('순서 이동·명령 등록·수정이 파일 텍스트에 반영된다', async () => {
  const host = mockEditorHost({ text: sample })
  const doc = await startSync()
  assert.equal(doc.value.set?.commands.length, 4)
  editSet(doc, (s) => ({ ...s, commands: [s.commands[3], ...s.commands.slice(0, 3)] }))
  editSet(doc, (s) => ({ ...s, commands: [...s.commands, { ...s.commands[0], id: 'c9', name: '새 명령', description: '추가함' }] }))
  editSet(doc, (s) => ({ ...s, onError: 'continue', commands: s.commands.map((c) => (c.id === 'c1' ? { ...c, timeoutSec: 99 } : c)) }))
  await host.flush()
  const saved = reparsed(host.text)
  assert.deepEqual(saved.commands.map((c) => c.id), ['c4', 'c1', 'c2', 'c3', 'c9'])
  assert.equal(saved.commands[4].description, '추가함')
  assert.equal(saved.commands[1].timeoutSec, 99)
  assert.equal(saved.onError, 'continue')
  doc.dispose()
  host.dispose()
})

test('빈 파일은 「새 원격 명령 세트」 로 만들라고 안내한다', () => {
  const d = decodeDoc('  \n')
  assert.equal(d.set, null)
  assert.deepEqual(d.errors, ['빈 파일이다. 「새 원격 명령 세트」 로 만들거나 세트 JSON 을 붙여 넣는다.'])
})

test('JSON 이 깨진 파일은 오류를 보이고 편집을 막는다(파일을 덮지 않는다)', async () => {
  const host = mockEditorHost({ text: '{ broken' })
  const doc = await startSync()
  assert.equal(doc.value.set, null)
  assert.ok(doc.value.errors.length > 0)
  editSet(doc, (s) => s)
  await host.flush()
  assert.equal(host.text, '{ broken')
  doc.dispose()
  host.dispose()
})

test('바깥에서 파일이 바뀌면 새 세트로 바뀐다', async () => {
  const host = mockEditorHost({ text: sample })
  const doc = await startSync()
  const seen: number[] = []
  doc.onReplace((v) => seen.push(v.set?.commands.length ?? -1))
  const next = reparsed(sample)
  next.commands = next.commands.slice(0, 2)
  host.replace(JSON.stringify(next))
  await host.flush()
  assert.deepEqual(seen, [2])
  doc.dispose()
  host.dispose()
})
