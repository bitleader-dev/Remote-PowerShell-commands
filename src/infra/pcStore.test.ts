import { assert, test } from 'orca/testing'
import { LOCALHOST_ID, PcStore, type KeyValue, type SecretStore } from './pcStore'

function memory() {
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
  return { storage, secrets, store: new PcStore(kv, sec) }
}

test('처음에는 localhost 하나만 있다', async () => {
  const { store } = memory()
  const list = await store.list()
  assert.deepEqual(list.map((p) => p.id), [LOCALHOST_ID])
  assert.equal(list[0].local, true)
})

test('PC 를 추가하면 목록에 나오고 비밀번호는 storage 에 없다', async () => {
  const { store, storage, secrets } = memory()
  const pc = await store.add({ name: '테스트 1', host: 'test-pc-01', user: 'tester', workDir: 'C:\\RenewTest' }, 'pw-값-1')
  const list = await store.list()
  assert.deepEqual(list.map((p) => p.id), [LOCALHOST_ID, pc.id])
  assert.equal(list[1].host, 'test-pc-01')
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

test('삭제하면 비밀번호도 지운다. localhost 는 지울 수 없다', async () => {
  const { store, secrets } = memory()
  const pc = await store.add({ name: 'a', host: 'h1', user: 'u', workDir: 'C:\\T' }, 'p1')
  await store.remove(pc.id)
  assert.deepEqual((await store.list()).map((p) => p.id), [LOCALHOST_ID])
  assert.equal(secrets.size, 0)
  await assert.rejects(store.remove(LOCALHOST_ID))
})

test('호스트·사용자 없이 추가하면 거부한다', async () => {
  const { store } = memory()
  await assert.rejects(store.add({ name: 'a', host: '', user: 'u', workDir: 'C:\\T' }, 'p'))
  await assert.rejects(store.add({ name: 'a', host: 'h', user: '', workDir: 'C:\\T' }, 'p'))
})
