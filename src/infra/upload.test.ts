import { assert, test } from 'orca/testing'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PsBridge } from './bridge'
import { FileOps } from './fileOps'
import { UploadJob, type UploadDeps, type UploadProgress } from './upload'

const root = mkdtempSync(join(tmpdir(), 'remote-ps-upload-test-'))
const src = join(root, 'build')
mkdirSync(join(src, 'sub', 'deep'), { recursive: true })
mkdirSync(join(src, 'empty'), { recursive: true })
writeFileSync(join(src, 'app.exe'), 'x'.repeat(1000))
writeFileSync(join(src, 'sub', '한글 파일.txt'), '내용')
writeFileSync(join(src, 'sub', 'deep', 'c.dat'), 'y'.repeat(300))

const bridge = new PsBridge()
const files = new FileOps(bridge)

function realDeps(progress: UploadProgress[]): UploadDeps {
  return {
    send: (local, remote) => files.upload(local, remote, { skipParent: true }),
    mkdirs: (paths) => files.mkdirs(paths),
    remove: (path) => files.remove(path),
    abort: () => bridge.kill(),
    onProgress: (p) => progress.push(p),
    sleep: async () => {}
  }
}

test('폴더를 올리면 하위 파일·빈 폴더까지 같은 구조로 만들고 진행 알림의 마지막은 done·n=N·바이트 100%', async () => {
  const progress: UploadProgress[] = []
  const dest = join(root, 'remote1', 'build')
  const r = await new UploadJob(src, dest, realDeps(progress)).start()
  assert.equal(r.state, 'done', r.message)
  assert.equal(readFileSync(join(dest, 'sub', '한글 파일.txt'), 'utf8'), '내용')
  assert.equal(statSync(join(dest, 'sub', 'deep', 'c.dat')).size, 300)
  assert.equal(statSync(join(dest, 'app.exe')).size, 1000)
  assert.ok(existsSync(join(dest, 'empty')), '빈 폴더')
  const last = progress[progress.length - 1]
  assert.deepEqual([last.state, last.doneFiles, last.totalFiles, last.doneBytes, last.totalBytes], ['done', 3, 3, 1306, 1306])
  const running = progress.filter((p) => p.state === 'running')
  assert.ok(running.length >= 3, `파일마다 알림: ${running.length}`)
  assert.ok(running.some((p) => p.current.endsWith('한글 파일.txt')), '지금 파일 이름')
})

test('폴더를 훑는 동안 다른 이벤트가 돈다 — start 직전에 건 setImmediate 가 mkdirs 호출 전에 실행된다', async () => {
  let ticked = false
  let tickedAtMkdirs: boolean | undefined
  setImmediate(() => (ticked = true))
  const r = await new UploadJob(src, join(root, 'remote-tick'), {
    send: async () => {},
    mkdirs: async () => {
      tickedAtMkdirs = ticked
    },
    remove: async () => {},
    abort: () => {},
    onProgress: () => {}
  }).start()
  assert.equal(r.state, 'done', r.message)
  assert.equal(tickedAtMkdirs, true)
})

test('파일 하나를 올리면 그 경로에 만든다', async () => {
  const progress: UploadProgress[] = []
  const dest = join(root, 'remote2', 'app.exe')
  const r = await new UploadJob(join(src, 'app.exe'), dest, realDeps(progress)).start()
  assert.equal(r.state, 'done', r.message)
  assert.equal(statSync(dest).size, 1000)
  assert.deepEqual([r.doneFiles, r.totalFiles], [1, 1])
})

test('없는 개발PC 경로는 error 와 그 경로를 말한다', async () => {
  const progress: UploadProgress[] = []
  const r = await new UploadJob(join(root, 'no-such'), join(root, 'remote3', 'x'), realDeps(progress)).start()
  assert.equal(r.state, 'error')
  assert.ok((r.message ?? '').includes('no-such'), r.message)
  assert.equal(progress[progress.length - 1].state, 'error')
})

function fakeDeps(o: { removeFails?: boolean } = {}) {
  const sent: string[] = []
  const removed: string[] = []
  const progress: UploadProgress[] = []
  let abortHanging: (() => void) | null = null
  let sleeps = 0
  const deps: UploadDeps = {
    send: (_local, remote) => {
      sent.push(remote)
      if (sent.length === 2) return new Promise((_res, rej) => (abortHanging = () => rej(new Error('bridge_exit'))))
      return Promise.resolve()
    },
    mkdirs: async () => {},
    remove: async (path) => {
      removed.push(path)
      if (o.removeFails) throw new Error('사용 중')
    },
    abort: () => abortHanging?.(),
    onProgress: (p) => progress.push(p),
    sleep: async () => {
      sleeps++
    }
  }
  return { deps, sent, removed, progress, sleeps: () => sleeps }
}

async function untilSent(sent: string[], n: number) {
  for (let i = 0; i < 200 && sent.length < n; i++) await new Promise((r) => setTimeout(r, 5))
}

test('취소하면 보내던 파일만 지우고 이미 올린 파일은 남기며 뒤 파일은 보내지 않고 cancelled', async () => {
  const f = fakeDeps()
  const job = new UploadJob(src, 'R:\\dest', f.deps)
  const done = job.start()
  await untilSent(f.sent, 2)
  await job.cancel()
  const r = await done
  assert.equal(r.state, 'cancelled')
  assert.equal(f.sent.length, 2, '세 번째 파일은 보내지 않는다')
  assert.deepEqual(f.removed, [f.sent[1]], '보내던 파일만 지운다')
  assert.equal(r.doneFiles, 1)
  assert.equal(f.progress[f.progress.length - 1].state, 'cancelled')
})

test('취소 뒤 보내던 파일 삭제가 계속 실패하면 세 번 시도하고 error 와 남은 원격 경로를 말한다', async () => {
  const f = fakeDeps({ removeFails: true })
  const job = new UploadJob(src, 'R:\\dest', f.deps)
  const done = job.start()
  await untilSent(f.sent, 2)
  await job.cancel()
  const r = await done
  assert.equal(r.state, 'error')
  assert.equal(f.removed.length, 3)
  assert.ok((r.message ?? '').includes(f.sent[1]), r.message)
})

test('정리', async () => {
  await bridge.close()
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
})
