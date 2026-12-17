import { assert, test } from 'orca/testing'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { forgetHostKey } from './knownHosts'

const dir = mkdtempSync(join(tmpdir(), 'remote-ps-known-hosts-'))
const KEY_A = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIGo0QWJjZGVmZ2hpamtsbW5vcHFyc3R1dnd4eXowMTIz'
const KEY_B = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIJm9AbcdefghijklmnopqrstuvwxyzABCDEFGHIJKLM'

function knownHosts(name: string): string {
  const path = join(dir, name)
  writeFileSync(path, `old-pc ${KEY_A}\nother-pc ${KEY_B}\n`)
  return path
}

test('그 호스트의 기록만 지우고 다른 호스트 기록은 남기며 removed:true 를 돌려준다', async () => {
  const path = knownHosts('forget')
  assert.deepEqual(await forgetHostKey('old-pc', path), { removed: true })
  const lines = readFileSync(path, 'utf8').split(/\r?\n/).filter(Boolean)
  assert.deepEqual(lines, [`other-pc ${KEY_B}`])
})

test('기록에 없는 호스트면 파일을 그대로 두고 removed:false 를 돌려준다', async () => {
  const path = knownHosts('absent')
  assert.deepEqual(await forgetHostKey('no-such-pc', path), { removed: false })
  assert.equal(readFileSync(path, 'utf8'), `old-pc ${KEY_A}\nother-pc ${KEY_B}\n`)
})

test('known_hosts 파일이 없으면 만들지 않고 removed:false 를 돌려준다', async () => {
  const path = join(dir, 'missing')
  assert.deepEqual(await forgetHostKey('old-pc', path), { removed: false })
  assert.equal(existsSync(path), false)
})

test('ssh-keygen 이 그 밖의 이유로 실패하면 출력과 함께 오류로 거부한다', async () => {
  await assert.rejects(
    forgetHostKey('old-pc', 'C:\\x', async () => ({ code: 1, timedOut: false, output: 'something broke' })),
    /something broke/
  )
})

test('정리', () => {
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
})
