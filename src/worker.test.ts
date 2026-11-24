import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { readFileSync } from 'node:fs'
import * as main from './worker'

test('ping 은 매니페스트의 플러그인 판을 돌려준다', async () => {
  const manifest = JSON.parse(readFileSync(new URL('../orca-plugin.json', import.meta.url), 'utf8'))
  const worker = await mountWorker(main, { host: mockHost() })
  assert.deepEqual(await worker.request('ping'), { version: manifest.version })
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})
