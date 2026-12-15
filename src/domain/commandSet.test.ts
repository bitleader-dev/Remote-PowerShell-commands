import { assert, test } from 'orca/testing'
import { readFileSync } from 'node:fs'
import {
  addCommand,
  addFolder,
  effectiveRemoteDir,
  moveCommand,
  parseSet,
  removeCommand,
  removeFolder,
  runKey,
  serializeSet,
  updateCommand,
  type CommandSet
} from './commandSet'

const minimal = JSON.stringify({
  version: 1,
  name: '스모크',
  commands: [
    { id: 'a', name: '첫째', kind: 'ps', script: 'exit 0' },
    { id: 'b', name: '둘째', kind: 'ps', script: 'exit 1', successExitCodes: [0, 3010], onError: 'continue' },
    { id: 'c', name: '셋째', kind: 'reboot', enabled: false }
  ]
})

function parsed(text: string): CommandSet {
  const r = parseSet(text)
  if (!r.ok) throw new Error('parse failed: ' + r.errors.join('; '))
  return r.set
}

test('빠진 선택 필드에 기본값을 채운다', () => {
  const set = parsed(minimal)
  assert.equal(set.onError, 'stop')
  assert.equal(set.resumeAfterReboot, true)
  assert.equal(set.remoteDir, undefined)
  const a = set.commands[0]
  assert.deepEqual(
    { runAs: a.runAs, codes: a.successExitCodes, timeout: a.timeoutSec, onError: a.onError, enabled: a.enabled, desc: a.description },
    { runAs: 'remote', codes: [0], timeout: 0, onError: 'inherit', enabled: true, desc: '' }
  )
  assert.deepEqual(set.commands[1].successExitCodes, [0, 3010])
  assert.equal(set.commands[1].onError, 'continue')
  assert.equal(set.commands[2].enabled, false)
})

test('runAs 는 remote·user·system 을 받고 그 밖의 값은 오류다', () => {
  const one = (runAs: unknown) => parseSet(JSON.stringify({ version: 1, name: 't', commands: [{ id: 'a', name: 'a', kind: 'ps', script: 'x', runAs }] }))
  const system = one('system')
  assert.ok(system.ok && system.set.commands[0].runAs === 'system', JSON.stringify(system))
  const bad = one('admin')
  assert.ok(!bad.ok && bad.errors.some((e) => e.includes('runAs')), JSON.stringify(bad))
})

test('timeoutSec 는 0(무제한) 이상의 정수만 받는다', () => {
  const one = (t: unknown) => parseSet(JSON.stringify({ version: 1, name: 't', commands: [{ id: 'a', name: 'a', kind: 'ps', script: 'x', timeoutSec: t }] }))
  const zero = one(0)
  assert.ok(zero.ok && zero.set.commands[0].timeoutSec === 0)
  const thirty = one(30)
  assert.ok(thirty.ok && thirty.set.commands[0].timeoutSec === 30)
  for (const bad of [-1, '10', 1.5]) {
    const r = one(bad)
    assert.equal(r.ok, false)
    assert.ok(!r.ok && r.errors.some((e) => e.includes('0 이상의 정수') && e.includes('0 = 무제한')), String(bad))
  }
})

test('JSON 이 아니면 오류를 돌려준다', () => {
  const r = parseSet('{ not json')
  assert.equal(r.ok, false)
})

test('필수 필드 누락·중복 id·알 수 없는 kind·kind 별 필수값을 모두 오류로 모은다', () => {
  const r = parseSet(
    JSON.stringify({
      version: 1,
      name: '',
      commands: [
        { id: 'x', name: 'ps 인데 script 없음', kind: 'ps' },
        { id: 'x', name: '중복', kind: 'ps', script: 'exit 0' },
        { id: 'y', name: '모름', kind: 'teleport' },
        { id: 'z', name: '복사 원본 없음', kind: 'copy' },
        { name: 'id 없음', kind: 'reboot' },
        { id: 'w', name: '코드 틀림', kind: 'ps', script: 'x', successExitCodes: ['0'] }
      ]
    })
  )
  assert.equal(r.ok, false)
  if (r.ok) return
  const joined = r.errors.join('\n')
  for (const needle of ['name', 'script', '중복', 'teleport', 'source', 'id', 'successExitCodes']) {
    assert.ok(joined.includes(needle), `오류 목록에 ${needle} 이(가) 없음:\n${joined}`)
  }
  assert.ok(r.errors.length >= 7, `오류 ${r.errors.length}개:\n${joined}`)
})

test('remoteDir 이 없거나 빈 세트는 PC 작업 폴더를 쓰고, 적힌 세트는 그 값을 쓴다', () => {
  const blank = parsed(JSON.stringify({ ...JSON.parse(minimal), remoteDir: '  ' }))
  const own = parsed(JSON.stringify({ ...JSON.parse(minimal), remoteDir: 'E:\\Own' }))
  assert.equal(blank.remoteDir, undefined)
  assert.equal(effectiveRemoteDir(parsed(minimal), 'D:\\Changed'), 'D:\\Changed')
  assert.equal(effectiveRemoteDir(blank, 'D:\\Changed'), 'D:\\Changed')
  assert.equal(effectiveRemoteDir(own, 'D:\\Changed'), 'E:\\Own')
})

test('remoteDir 이 없는 세트를 직렬화하면 remoteDir 키가 없다', () => {
  const text = serializeSet(parsed(minimal))
  assert.equal('remoteDir' in JSON.parse(text), false)
})

const withFolders = (folders: unknown) => JSON.stringify({ version: 1, name: 'f', folders, commands: [] })

test('folders 경로 목록은 파싱·직렬화 왕복이 같고, 없거나 빈 목록이면 직렬화에 folders 키가 없다', () => {
  const set = parsed(withFolders(['C:\\Logs', 'D:\\Data']))
  assert.deepEqual(set.folders, ['C:\\Logs', 'D:\\Data'])
  assert.deepEqual(JSON.parse(serializeSet(set)).folders, ['C:\\Logs', 'D:\\Data'])
  assert.deepEqual(parsed(serializeSet(set)), set)
  assert.equal('folders' in JSON.parse(serializeSet(parsed(withFolders([])))), false)
  assert.equal('folders' in JSON.parse(serializeSet(parsed(minimal))), false)
})

test('옛 {pcId,path} 항목은 경로로 읽히고, 같은 경로(대소문자·끝 \\ 무시)는 처음 것 하나만 남는다', () => {
  assert.deepEqual(parsed(withFolders([{ pcId: 'pc-1', path: 'C:\\Logs' }, { pcId: 'pc-2', path: 'C:\\Logs' }, { pcId: 'pc-2', path: 'D:\\Data' }])).folders, ['C:\\Logs', 'D:\\Data'])
  assert.deepEqual(parsed(withFolders(['C:\\Logs', 'c:\\logs\\', { pcId: 'x', path: 'C:\\LOGS' }])).folders, ['C:\\Logs'])
})

test('folders 형식이 틀리면 오류다', () => {
  for (const folders of ['C:\\Logs', [3], [{ pcId: 'pc-1' }], [{ pcId: 'pc-1', path: 3 }], ['C:\\..\\x'], ['\\\\srv\\s'], ['Logs'], [{ pcId: 'pc-1', path: 'Logs' }]]) {
    const r = parseSet(withFolders(folders))
    assert.equal(r.ok, false, JSON.stringify(folders))
  }
})

test('addFolder 는 끝에 붙이고, 같은 경로나 경로 규칙 위반은 거절한다', () => {
  const base = parsed(withFolders(['C:\\Logs']))
  const added = addFolder(base, 'D:\\Data')
  assert.deepEqual(added.ok && added.set.folders, ['C:\\Logs', 'D:\\Data'])
  assert.deepEqual(addFolder(base, 'c:\\logs\\'), { ok: false, reason: 'duplicate' })
  assert.deepEqual(addFolder(base, 'C:\\Logs\\..\\Windows'), { ok: false, reason: 'invalid' })
  const first = addFolder(parsed(minimal), 'C:\\Logs')
  assert.deepEqual(first.ok && first.set.folders, ['C:\\Logs'])
})

test('removeFolder 는 그 줄을 빼고, 마지막을 빼면 folders 키가 사라진다', () => {
  const two = parsed(withFolders(['C:\\A', 'C:\\B']))
  const one = removeFolder(two, 0)
  assert.deepEqual(one.folders, ['C:\\B'])
  assert.equal('folders' in removeFolder(one, 0), false)
})

test('runKey 는 folders 만 다른 두 세트에서 같고, 명령이 다르면 다르다', () => {
  const a = parsed(minimal)
  const b = parsed(serializeSet({ ...a, folders: ['C:\\Logs'] }))
  assert.equal(runKey(a), runKey(b))
  assert.notEqual(runKey(a), runKey({ ...a, name: '다른 이름' }))
})

test('runKey 는 편집기에서 고친 세트와 그 글을 다시 파싱한 세트에서 같다', () => {
  const added = addCommand(parsed(minimal), { name: '넷째', kind: 'ps', script: 'Get-Date', expectOutput: 'ok' })
  const edited = updateCommand(added, 'a', { expectOutput: 'done', exePath: 'C:\\a.exe' })
  assert.equal(runKey(edited), runKey(parsed(serializeSet(edited))))
})

test('직렬화 후 다시 파싱하면 같은 세트가 된다', () => {
  const set = parsed(minimal)
  assert.deepEqual(parsed(serializeSet(set)), set)
})

test('명령을 추가하면 끝에 붙고 새 id 는 기존과 겹치지 않는다', () => {
  const set = parsed(minimal)
  const next = addCommand(set, { name: '넷째', kind: 'ps', script: 'Get-Date' })
  assert.equal(next.commands.length, 4)
  const added = next.commands[3]
  assert.equal(added.name, '넷째')
  assert.ok(!['a', 'b', 'c'].includes(added.id))
  assert.equal(set.commands.length, 3, '원본 세트는 바뀌지 않는다')
})

test('명령 수정은 그 명령만 바꾸고 id 는 유지한다', () => {
  const set = parsed(minimal)
  const next = updateCommand(set, 'b', { name: '바뀐 둘째', description: '설명', timeoutSec: 30 })
  assert.equal(next.commands[1].id, 'b')
  assert.equal(next.commands[1].name, '바뀐 둘째')
  assert.equal(next.commands[1].description, '설명')
  assert.equal(next.commands[1].timeoutSec, 30)
  assert.deepEqual(next.commands[0], set.commands[0])
})

test('명령 삭제', () => {
  const next = removeCommand(parsed(minimal), 'b')
  assert.deepEqual(next.commands.map((c) => c.id), ['a', 'c'])
})

test('순서 이동 — 위·아래·임의 위치, 범위 밖은 끝으로 고정', () => {
  const set = parsed(minimal)
  assert.deepEqual(moveCommand(set, 'c', 0).commands.map((c) => c.id), ['c', 'a', 'b'])
  assert.deepEqual(moveCommand(set, 'a', 1).commands.map((c) => c.id), ['b', 'a', 'c'])
  assert.deepEqual(moveCommand(set, 'a', 99).commands.map((c) => c.id), ['b', 'c', 'a'])
  assert.deepEqual(moveCommand(set, 'b', -5).commands.map((c) => c.id), ['b', 'a', 'c'])
})

test('새 세트 틀과 smoke 세트 파일은 파싱된다', () => {
  for (const url of ['../../samples/new.remoteps', './fixtures/smoke.remoteps']) {
    const r = parseSet(readFileSync(new URL(url, import.meta.url), 'utf8'))
    assert.ok(r.ok, `${url}: ${r.ok ? '' : r.errors.join('; ')}`)
  }
})
