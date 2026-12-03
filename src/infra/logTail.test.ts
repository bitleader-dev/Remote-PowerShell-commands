import { assert, test } from 'orca/testing'
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PsBridge } from './bridge'
import { LogTail, readEvents } from './logTail'

const root = mkdtempSync(join(tmpdir(), 'remote-ps-tail-test-'))
const bridge = new PsBridge()

test('처음 읽으면 끝까지 읽고, 덧붙인 줄만 다음에 돌려준다', async () => {
  const file = join(root, 'app.log')
  writeFileSync(file, '첫 줄\n둘째 줄\n')
  const tail = new LogTail(bridge, file)
  assert.deepEqual(await tail.read(), ['첫 줄', '둘째 줄'])
  assert.deepEqual(await tail.read(), [])
  appendFileSync(file, '셋째 줄\n넷째')
  assert.deepEqual(await tail.read(), ['셋째 줄'], '줄바꿈이 없는 마지막 조각은 다음까지 기다린다')
  appendFileSync(file, ' 줄\n')
  assert.deepEqual(await tail.read(), ['넷째 줄'])
})

test('겹쳐 부른 읽기도 같은 줄을 두 번 돌려주지 않는다(느린 원격에서 폴링이 겹칠 때)', async () => {
  const file = join(root, 'overlap.log')
  writeFileSync(file, '오류 한 줄\n')
  const tail = new LogTail(bridge, file)
  const [a, b, c] = await Promise.all([tail.read(), tail.read(), tail.read()])
  assert.deepEqual([...a, ...b, ...c], ['오류 한 줄'])
})

test('파일이 짧아지면(회전·잘림) 처음부터 다시 읽는다', async () => {
  const file = join(root, 'rot.log')
  writeFileSync(file, 'aaaaaaaaaa\nbbbbbbbbbb\n')
  const tail = new LogTail(bridge, file)
  await tail.read()
  writeFileSync(file, 'new\n')
  assert.deepEqual(await tail.read(), ['new'])
  assert.equal(tail.resets, 1)
})

test('UTF-16 LE(BOM) 로그도 읽는다', async () => {
  const file = join(root, 'u16.log')
  writeFileSync(file, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('유니코드 줄\r\n', 'utf16le')]))
  const tail = new LogTail(bridge, file)
  assert.deepEqual(await tail.read(), ['유니코드 줄'])
})

test('없는 파일은 빈 결과로 기다린다', async () => {
  const tail = new LogTail(bridge, join(root, 'later.log'))
  assert.deepEqual(await tail.read(), [])
  writeFileSync(join(root, 'later.log'), 'now\n')
  assert.deepEqual(await tail.read(), ['now'])
})

test('이벤트 로그를 시각 이후로 최대 N개 읽는다', async () => {
  const events = await readEvents(bridge, { logName: 'Application', sinceMs: Date.now() - 7 * 24 * 3600_000, max: 3 })
  assert.ok(events.length <= 3)
  for (const e of events) {
    assert.ok(typeof e.time === 'number' && typeof e.level === 'string' && typeof e.message === 'string', JSON.stringify(e))
  }
})

test('정리', async () => {
  await bridge.close()
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
})
