import { assert, test } from 'orca/testing'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseSet } from '../domain/commandSet'
import { Runner } from '../domain/runner'
import { PsBridge } from './bridge'
import { FileOps } from './fileOps'
import { PsExecutor } from './psExecutor'

const root = mkdtempSync(join(tmpdir(), 'remote-ps-files-test-'))
const src = join(root, 'src')
const dest = join(root, 'dest')
mkdirSync(join(src, 'sub'), { recursive: true })
writeFileSync(join(src, 'app.exe.config'), '<config/>')
writeFileSync(join(src, 'sub', '한글 파일.txt'), '내용')
writeFileSync(join(src, 'run.ps1'), "'run'")

const bridge = new PsBridge()
const files = new FileOps(bridge)

test('폴더를 복사하면 모든 파일의 해시가 일치한다', async () => {
  const r = await files.copyAndVerify(src, dest)
  assert.equal(r.files, 3)
  assert.deepEqual(r.mismatches, [])
  assert.equal(readFileSync(join(dest, 'sub', '한글 파일.txt'), 'utf8'), '내용')
})

test('대상 파일 하나를 바꾸거나 지우면 불일치 목록에 나온다', async () => {
  writeFileSync(join(dest, 'run.ps1'), "'changed'")
  rmSync(join(dest, 'app.exe.config'))
  const r = await files.verify(src, dest)
  const byPath = Object.fromEntries(r.mismatches.map((m) => [m.path, m.reason]))
  assert.deepEqual(byPath, { 'app.exe.config': 'missing', 'run.ps1': 'hash' })
})

test('목록·폴더 만들기·지우기', async () => {
  await files.mkdir(join(dest, 'logs'))
  const list = await files.list(dest)
  const names = list.map((e) => `${e.dir ? 'D' : 'F'}:${e.name}`).sort()
  assert.deepEqual(names, ['D:logs', 'D:sub', 'F:run.ps1'])
  const sub = list.find((e) => e.name === 'run.ps1')
  assert.ok(sub && sub.size > 0 && sub.modified > 0)
  await files.remove(join(dest, 'logs'))
  assert.equal(existsSync(join(dest, 'logs')), false)
})

test('mkdirs 는 한 번의 요청으로 중첩·빈 폴더를 만든다', async () => {
  const a = join(dest, 'mk', 'a', 'b')
  const e = join(dest, 'mk', 'empty')
  await files.mkdirs([a, e])
  assert.ok(existsSync(a) && existsSync(e))
})

test('올리기·내려받기', async () => {
  const up = join(root, 'up.txt')
  writeFileSync(up, 'upload')
  await files.upload(up, join(dest, 'up.txt'))
  assert.equal(readFileSync(join(dest, 'up.txt'), 'utf8'), 'upload')
  const down = join(root, 'down', 'up.txt')
  await files.download(join(dest, 'up.txt'), down)
  assert.equal(readFileSync(down, 'utf8'), 'upload')
})

test('실행기의 copy 명령은 복사 뒤 해시 결과로 통과·실패를 가른다', async () => {
  const r = parseSet(
    JSON.stringify({
      version: 1,
      name: 't',
      commands: [
        { id: 'c1', name: '복사', kind: 'copy', source: src, dest: join(root, 'dest2') },
        { id: 'c2', name: '없는 원본', kind: 'copy', source: join(root, 'nope'), dest: join(root, 'dest3') }
      ],
      onError: 'continue'
    })
  )
  if (!r.ok) throw new Error(r.errors.join('; '))
  const runner = new Runner(r.set, new PsExecutor(bridge, { runId: 'copy', workDir: root }), {
    now: Date.now,
    sleep: (ms) => new Promise((res) => setTimeout(res, ms)),
    pollMs: 50
  })
  await runner.start()
  const [ok, bad] = runner.state.steps
  assert.equal(ok.status, 'passed')
  assert.ok(ok.stdout.startsWith('3/3 해시 일치'), ok.stdout)
  assert.equal(bad.status, 'failed')
  assert.ok(bad.stderr.length > 0)
})

test('없는 경로 목록은 not_found 오류', async () => {
  await assert.rejects(files.list(join(root, 'nope')), (e: Error & { code?: string }) => e.code === 'not_found')
})

test('정리', async () => {
  await bridge.close()
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
})
