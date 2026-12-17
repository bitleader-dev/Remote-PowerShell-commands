import { assert, test } from 'orca/testing'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { defaultResultsRoot, makeRunId, ResultStore, type RunRecord } from './results'

const root = mkdtempSync(join(tmpdir(), 'remote-ps-results-test-'))
const store = new ResultStore(root)

function record(runId: string, startedAt: number): Omit<RunRecord, 'dir'> {
  return {
    runId,
    pcId: 'test-pc-01',
    pcName: '테스트 1',
    host: 'test-pc-01',
    setName: '스모크',
    state: 'completed',
    startedAt,
    endedAt: startedAt + 5000,
    steps: [{ id: 'c1', name: '첫째', kind: 'ps', status: 'passed', startedAt, endedAt: startedAt + 5000, exitCode: 0, stdout: '출력', stderr: '' }]
  }
}

test('runId 는 로컬 시각 yyyyMMdd-HHmmss', () => {
  const ms = new Date(2026, 10, 24, 9, 5, 7).getTime()
  assert.equal(makeRunId(ms), '20261124-090507')
})

test('기록하면 run.json 과 명령별 출력 파일이 PC·runId 폴더에 생긴다', async () => {
  const rec = await store.write(record('20261124-090507', 1000))
  assert.equal(rec.dir, join(root, 'test-pc-01', '20261124-090507'))
  const json = JSON.parse(readFileSync(join(rec.dir, 'run.json'), 'utf8'))
  assert.equal(json.setName, '스모크')
  assert.equal(json.steps[0].stdout, undefined, 'run.json 에는 출력 본문 대신 파일 이름을 둔다')
  assert.equal(readFileSync(join(rec.dir, json.steps[0].stdoutFile), 'utf8'), '출력')
  assert.equal(existsSync(join(rec.dir, '1-c1.err.txt')), false, '빈 stderr 는 파일을 만들지 않는다')
})

test('목록은 시작 시각 내림차순이고 한 건을 다시 읽으면 출력도 돌아온다', async () => {
  await store.write(record('20261124-100000', 5000))
  const list = await store.list()
  assert.deepEqual(list.map((r) => r.runId), ['20261124-100000', '20261124-090507'])
  const one = await store.get('test-pc-01', '20261124-090507')
  assert.equal(one?.steps[0].stdout, '출력')
})

test('손상된 run.json 이 있어도 나머지를 최신순으로 돌려준다', async () => {
  const r = mkdtempSync(join(tmpdir(), 'remote-ps-results-bad-'))
  try {
    const s = new ResultStore(r)
    await s.write(record('20261124-110000', 1000))
    await s.write(record('20261124-130000', 3000))
    const bad = join(r, 'test-pc-01', '20261124-120000')
    mkdirSync(bad, { recursive: true })
    writeFileSync(join(bad, 'run.json'), '{ 반쯤 쓴')
    assert.deepEqual((await s.list()).map((x) => x.runId), ['20261124-130000', '20261124-110000'])
  } finally {
    rmSync(r, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
  }
})

test('limit 보다 많으면 최신 limit 건만, runId 가 아닌 폴더(fetched)는 건너뛴다', async () => {
  const r = mkdtempSync(join(tmpdir(), 'remote-ps-results-limit-'))
  try {
    const s = new ResultStore(r)
    for (const [i, id] of ['20261124-090000', '20261124-100000', '20261124-110000'].entries()) await s.write({ ...record(id, 1000 * (i + 1)), pcId: `pc-${i % 2}` })
    mkdirSync(join(r, 'pc-0', 'fetched'), { recursive: true })
    writeFileSync(join(r, 'pc-0', 'fetched', 'x.log'), 'log')
    assert.deepEqual((await s.list(2)).map((x) => x.runId), ['20261124-110000', '20261124-100000'])
    assert.deepEqual((await s.list()).map((x) => x.runId), ['20261124-110000', '20261124-100000', '20261124-090000'])
  } finally {
    rmSync(r, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
  }
})

test('기본 결과 폴더는 LOCALAPPDATA 가 없어도(Orca 워커 환경) 사용자 AppData\\Local 아래다', () => {
  assert.equal(defaultResultsRoot({ LOCALAPPDATA: 'D:\\L' }, 'C:\\Users\\u'), join('D:\\L', 'RemotePs', 'results'))
  assert.equal(defaultResultsRoot({ TEMP: 'C:\\T' }, 'C:\\Users\\u'), join('C:\\Users\\u', 'AppData', 'Local', 'RemotePs', 'results'))
})

test('없는 폴더면 빈 목록', async () => {
  assert.deepEqual(await new ResultStore(join(root, 'nope')).list(), [])
})

test('정리', () => {
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
})
