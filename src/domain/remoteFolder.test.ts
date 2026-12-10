import { assert, test } from 'orca/testing'
import { isRemoteAbsPath, joinRemote, parentWithin, sameRemotePath } from './remoteFolder'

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
