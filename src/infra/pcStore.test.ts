import { assert, test } from 'orca/testing'
import { PcStore, type KeyValue, type SecretStore } from './pcStore'

function memory(env: Record<string, string | undefined> = {}) {
  const storage = new Map<string, unknown>()
  const secrets = new Map<string, string>()
  const kv: KeyValue = {
    get: async (k) => (storage.has(k) ? (structuredClone(storage.get(k)) as never) : null),
    set: async (k, v) => void storage.set(k, structuredClone(v))
  }
  const sec: SecretStore = {
    get: async (k) => secrets.get(k) ?? null,
    set: async (k, v) => void secrets.set(k, v),
    delete: async (k) => void secrets.delete(k)
  }
  return { storage, secrets, store: new PcStore(kv, sec, env) }
}

const ENV = { USERPROFILE: 'C:\\Users\\tester' }

test('SSH 키 경로의 환경변수는 풀어서 저장한다(이름은 대소문자 무관)', async () => {
  const { store, storage } = memory(ENV)
  const pc = await store.add({ name: 's', host: 'h', user: 'u', workDir: 'C:\\T', transport: 'ssh', keyPath: '%USERPROFILE%\\.ssh\\remote-ps_ed25519' }, '')
  assert.equal(pc.keyPath, 'C:\\Users\\tester\\.ssh\\remote-ps_ed25519')
  assert.ok(JSON.stringify(storage.get('pcs')).includes('C:\\\\Users\\\\tester\\\\.ssh'), JSON.stringify(storage.get('pcs')))
  const next = await store.update(pc.id, { keyPath: '%userprofile%\\.ssh\\other' })
  assert.equal(next.keyPath, 'C:\\Users\\tester\\.ssh\\other')
})

test('정의되지 않은 환경변수는 그대로 둔다', async () => {
  const { store } = memory(ENV)
  const pc = await store.add({ name: 's', host: 'h', user: 'u', workDir: 'C:\\T', transport: 'ssh', keyPath: '%REMOTE_PS_NO_SUCH%\\k' }, '')
  assert.equal(pc.keyPath, '%REMOTE_PS_NO_SUCH%\\k')
})

test('처음에는 목록이 비었다', async () => {
  const { store } = memory()
  assert.deepEqual(await store.list(), [])
})

test('옛 저장분의 localhost 항목은 목록·조회에 나오지 않는다', async () => {
  const { store, storage } = memory()
  storage.set('pcs', [
    { id: 'localhost', name: '개발PC (localhost)', host: 'localhost', user: '', workDir: 'D:\\Old', local: true },
    { id: 'old-pc', name: 'old', host: 'old-pc', user: 'u', workDir: 'C:\\T', local: false }
  ])
  assert.deepEqual((await store.list()).map((p) => p.id), ['old-pc'])
  assert.equal(await store.get('localhost'), undefined)
})

test('호스트가 localhost 인 PC 를 더해도 id 는 localhost 가 아니다', async () => {
  const { store } = memory()
  const pc = await store.add({ name: 'l', host: 'localhost', user: 'u', workDir: 'C:\\T' }, 'p')
  assert.equal(pc.id, 'localhost-2')
})

test('PC 를 추가하면 목록에 나오고 비밀번호는 storage 에 없다', async () => {
  const { store, storage, secrets } = memory()
  const pc = await store.add({ name: '테스트 1', host: 'test-pc-01', user: 'tester', workDir: 'C:\\RemotePs' }, 'pw-값-1')
  const list = await store.list()
  assert.deepEqual(list.map((p) => p.id), [pc.id])
  assert.equal(list[0].host, 'test-pc-01')
  assert.equal(await store.password(pc.id), 'pw-값-1')
  assert.ok(!JSON.stringify([...storage.entries()]).includes('pw-값-1'))
  assert.equal(secrets.size, 1)
})

test('수정은 비밀번호를 주면 바꾸고 안 주면 둔다', async () => {
  const { store } = memory()
  const pc = await store.add({ name: 'a', host: 'h1', user: 'u', workDir: 'C:\\T' }, 'p1')
  await store.update(pc.id, { host: 'h2' })
  assert.equal((await store.get(pc.id))?.host, 'h2')
  assert.equal(await store.password(pc.id), 'p1')
  await store.update(pc.id, {}, 'p2')
  assert.equal(await store.password(pc.id), 'p2')
})

test('삭제하면 비밀번호도 지운다', async () => {
  const { store, secrets } = memory()
  const pc = await store.add({ name: 'a', host: 'h1', user: 'u', workDir: 'C:\\T' }, 'p1')
  await store.remove(pc.id)
  assert.deepEqual(await store.list(), [])
  assert.equal(secrets.size, 0)
})

test('호스트·사용자 없이 추가하면 거부한다', async () => {
  const { store } = memory()
  await assert.rejects(store.add({ name: 'a', host: '', user: 'u', workDir: 'C:\\T' }, 'p'))
  await assert.rejects(store.add({ name: 'a', host: 'h', user: '', workDir: 'C:\\T' }, 'p'))
})

test('연결 방식이 없는 옛 저장분은 WinRM 으로 읽는다', async () => {
  const { store, storage } = memory()
  storage.set('pcs', [{ id: 'old-pc', name: 'old', host: 'old-pc', user: 'u', workDir: 'C:\\T', local: false }])
  const pc = await store.get('old-pc')
  assert.equal(pc?.transport, 'winrm')
  assert.equal(pc?.keyPath, '')
})

test('SSH PC 는 키 경로를 저장하고 비밀번호를 저장하지 않는다', async () => {
  const { store, secrets } = memory()
  const pc = await store.add({ name: 's', host: 'ssh-pc', user: 'u', workDir: 'C:\\T', transport: 'ssh', keyPath: 'C:\\keys\\remote-ps_ed25519' }, '')
  assert.equal((await store.get(pc.id))?.transport, 'ssh')
  assert.equal((await store.get(pc.id))?.keyPath, 'C:\\keys\\remote-ps_ed25519')
  assert.equal(secrets.size, 0)
})

test('SSH PC 의 키 경로가 비면 거부한다', async () => {
  const { store } = memory()
  await assert.rejects(store.add({ name: 's', host: 'h', user: 'u', workDir: 'C:\\T', transport: 'ssh', keyPath: ' ' }, ''))
})

test('WinRM 에서 SSH 로 바꾸면 저장된 비밀번호를 지운다', async () => {
  const { store, secrets } = memory()
  const pc = await store.add({ name: 'a', host: 'h1', user: 'u', workDir: 'C:\\T' }, 'p1')
  await store.update(pc.id, { transport: 'ssh', keyPath: 'C:\\keys\\k' })
  assert.equal((await store.get(pc.id))?.transport, 'ssh')
  assert.equal(secrets.size, 0)
})

test('SSH 에서 WinRM 으로 바꿀 때 비밀번호가 없으면 거부한다', async () => {
  const { store } = memory()
  const pc = await store.add({ name: 's', host: 'h', user: 'u', workDir: 'C:\\T', transport: 'ssh', keyPath: 'C:\\keys\\k' }, '')
  await assert.rejects(store.update(pc.id, { transport: 'winrm' }))
  const next = await store.update(pc.id, { transport: 'winrm' }, 'p2')
  assert.equal(next.transport, 'winrm')
  assert.equal(await store.password(pc.id), 'p2')
})
