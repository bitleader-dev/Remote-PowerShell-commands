import { assert, test } from 'orca/testing'
import { childEnv } from './childEnv'

const WORKER_ENV = { SystemDrive: 'C:', USERPROFILE: 'C:\\Users\\tester', USERNAME: 'tester', PATH: 'C:\\WINDOWS' }

test('Orca 워커처럼 빠진 Windows 폴더 변수를 채운다', () => {
  const env = childEnv(WORKER_ENV)
  assert.equal(env.ProgramData, 'C:\\ProgramData')
  assert.equal(env.ALLUSERSPROFILE, 'C:\\ProgramData')
  assert.equal(env.ProgramFiles, 'C:\\Program Files')
  assert.equal(env.APPDATA, 'C:\\Users\\tester\\AppData\\Roaming')
  assert.equal(env.LOCALAPPDATA, 'C:\\Users\\tester\\AppData\\Local')
  assert.equal(env.PATH, 'C:\\WINDOWS')
})

test('이미 있는 값은 대소문자가 달라도 덮지 않는다', () => {
  const env = childEnv({ ...WORKER_ENV, PROGRAMDATA: 'D:\\PD', LocalAppData: 'D:\\LAD' })
  assert.equal(env.PROGRAMDATA, 'D:\\PD')
  assert.equal(env.LocalAppData, 'D:\\LAD')
  assert.equal(Object.keys(env).filter((k) => k.toLowerCase() === 'programdata').length, 1)
  assert.equal(Object.keys(env).filter((k) => k.toLowerCase() === 'localappdata').length, 1)
})
