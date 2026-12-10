import { assert, test } from 'orca/testing'
import { docOpenGate, isRemoteAbsPath, joinRemote, parentWithin, sameRemotePath } from './remoteFolder'

test('docOpenGate 는 문서 확장자(대소문자 무관)·10MB 이하 파일만 연다', () => {
  for (const name of ['a.txt', 'APP.LOG', 'web.config', 'x.Xml', 'run.ps1', 'set.yaml']) assert.deepEqual(docOpenGate({ name, dir: false, size: 10 }), { ok: true }, name)
  assert.deepEqual(docOpenGate({ name: 'big.log', dir: false, size: 10485760 }), { ok: true })
  const big = docOpenGate({ name: 'big.log', dir: false, size: 10485761 })
  assert.ok(!big.ok && big.reason.includes('10MB'), JSON.stringify(big))
  for (const name of ['b.bin', 'setup.exe', 'noext', 'a.txt.zip']) {
    const r = docOpenGate({ name, dir: false, size: 10 })
    assert.ok(!r.ok && r.reason.includes('문서 파일이 아니라'), name)
  }
  assert.equal(docOpenGate({ name: 'logs.txt', dir: true, size: 0 }).ok, false)
})

test('joinRemote 는 끝 구분자를 모두 지우고 \\ 하나로 잇는다', () => {
  assert.equal(joinRemote('C:\\a\\\\', 'x'), 'C:\\a\\x')
  assert.equal(joinRemote('C:\\a/', 'x'), 'C:\\a\\x')
  assert.equal(joinRemote('C:\\a', 'x'), 'C:\\a\\x')
})

test('sameRemotePath 는 대소문자·끝 구분자·/ 와 \\ 차이를 무시한다', () => {
  assert.equal(sameRemotePath('C:\\Logs', 'c:\\logs\\'), true)
  assert.equal(sameRemotePath('C:/Logs/App', 'c:\\LOGS\\app'), true)
  assert.equal(sameRemotePath('C:\\Logs', 'C:\\Logs2'), false)
})

test('isRemoteAbsPath 는 드라이브 절대 경로만 받고 . · .. 구간·UNC·상대 경로를 거절한다', () => {
  for (const ok of ['C:\\', 'D:\\Logs\\app', 'e:/data']) assert.equal(isRemoteAbsPath(ok), true, ok)
  for (const bad of ['C:\\..\\..\\x', 'C:\\Logs\\.\\a', '\\\\srv\\share', 'Logs\\a', '', 'C:']) assert.equal(isRemoteAbsPath(bad), false, bad)
})

test('parentWithin 은 등록 폴더에서 멈춘다', () => {
  assert.equal(parentWithin('C:\\Logs', 'C:\\Logs\\a'), 'C:\\Logs')
  assert.equal(parentWithin('C:\\Logs', 'C:\\Logs\\a\\b'), 'C:\\Logs\\a')
  assert.equal(parentWithin('C:\\Logs', 'C:\\Logs'), null)
  assert.equal(parentWithin('C:\\Logs\\', 'c:\\logs'), null)
  assert.equal(parentWithin('C:\\', 'C:\\x'), 'C:\\')
})
