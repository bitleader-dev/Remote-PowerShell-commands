import { assert, hostError, mockHost, mountWorker, test } from 'orca/testing'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Command } from './domain/commandSet'
import { appendTail, CONSOLE_MAX_CHARS, EMPTY_TAIL, tailText } from './domain/consoleLog'
import type { ExecHandle, Executor, PollResult } from './domain/runner'
import type { PcSession } from './infra/sessions'
import { ConnectFailure } from './infra/remote'
import * as main from './worker'

const root = mkdtempSync(join(tmpdir(), 'remote-ps-worker-test-'))
const results = join(root, 'results')
const workspace = join(root, 'ws')
mkdirSync(join(workspace, 'tests', 'node_modules'), { recursive: true })
writeFileSync(join(workspace, 'a.remoteps'), '{}')
writeFileSync(join(workspace, 'tests', 'b.remoteps'), '{}')
writeFileSync(join(workspace, 'tests', 'readme.md'), '')
writeFileSync(join(workspace, 'tests', 'node_modules', 'c.remoteps'), '{}')

class ExitExecutor implements Executor {
  constructor(private codes: Record<string, number>) {}
  async start(cmd: Command): Promise<ExecHandle> {
    return { id: cmd.id }
  }
  async poll(h: ExecHandle): Promise<PollResult> {
    const code = this.codes[h.id] ?? 0
    return { state: 'done', exitCode: code, stdout: `PowerShell 5.1 out ${h.id}`, stderr: code ? `err ${h.id}` : '' }
  }
  async cancel(): Promise<void> {}
  async reboot(): Promise<void> {}
  async waitReboot(): Promise<boolean> {
    return true
  }
}

const opened: string[] = []
const executorDirs: string[] = []
function fakeSession(codes: Record<string, number>): PcSession {
  return {
    executor: (_runId, workDir) => {
      executorDirs.push(workDir)
      return new ExitExecutor(codes)
    },
    files: null as never,
    tail: () => ({ read: async () => [] }),
    events: async () => [],
    smartAppControl: async () => 'off',
    setSmartAppControl: async () => 'off',
    console: null as never,
    close: async () => {},
    kill: async () => {}
  }
}

let t = Date.UTC(2026, 10, 24, 1, 0, 0)
main.configure({
  now: () => (t += 1000),
  sleep: async () => {},
  pollMs: 1,
  resultsRoot: async () => results,
  openSession: async (pc) => {
    opened.push(pc.id)
    return fakeSession({ c3: 1 })
  }
})

const smoke = readFileSync(new URL('./domain/fixtures/smoke.remoteps', import.meta.url), 'utf8')

const PC = 'test-ssh'
const sshStorage = () => ({ pcs: [{ id: PC, name: 'SSH 테스트', host: 'test-ssh', user: 'tester', workDir: 'C:\\RemotePs', transport: 'ssh', keyPath: 'C:\\k' }] })

async function waitFor<T>(fn: () => T | undefined, label: string): Promise<T> {
  for (let i = 0; i < 200; i++) {
    const v = fn()
    if (v !== undefined) return v
    await new Promise((r) => setTimeout(r, 5))
  }
  throw new Error(`기다림 초과: ${label}`)
}

test('PC 연결이 새로 열리거나 버려지면 pcs.changed 를 보낸다', async () => {
  const worker = await mountWorker(main, { host: mockHost() })
  const changed = () => worker.posts.filter((p) => p.event === 'pcs.changed').map((p) => (p.payload as { pcId: string }).pcId)
  const pc = (await worker.request('pcs.add', { pc: { name: '연결 알림', host: 'notify-pc', user: 'tester', workDir: 'C:\\RemotePs', transport: 'ssh', keyPath: 'C:\\k' } })) as { id: string }
  const afterAdd = changed().length
  await worker.request('logs.read', { pcId: pc.id, path: 'C:\\x.log' })
  assert.deepEqual(changed().slice(afterAdd), [pc.id])
  await worker.request('logs.read', { pcId: pc.id, path: 'C:\\x.log' })
  assert.deepEqual(changed().slice(afterAdd), [pc.id])
  await worker.deactivate()
})

test('연결이 없는 PC 를 추가·수정·삭제해도 pcs.changed 를 보내 패널이 목록을 다시 읽는다', async () => {
  const worker = await mountWorker(main, { host: mockHost() })
  const changed = () => worker.posts.filter((p) => p.event === 'pcs.changed').map((p) => (p.payload as { pcId: string }).pcId)
  const pc = (await worker.request('pcs.add', { pc: { name: 'CLI 추가', host: 'cli-pc', user: 'tester', workDir: 'C:\\RemotePs', transport: 'ssh', keyPath: 'C:\\k' } })) as { id: string }
  assert.deepEqual(changed(), [pc.id])
  await worker.request('pcs.update', { id: pc.id, patch: { name: 'CLI 수정' } })
  assert.deepEqual(changed(), [pc.id, pc.id])
  await worker.request('pcs.remove', { id: pc.id })
  assert.deepEqual(changed(), [pc.id, pc.id, pc.id])
  await worker.deactivate()
})

test('ping 은 매니페스트의 플러그인 판과 플러그인 폴더·llm.md 경로를 돌려준다', async () => {
  const manifest = JSON.parse(readFileSync(new URL('../orca-plugin.json', import.meta.url), 'utf8'))
  const root = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]$/, '')
  const worker = await mountWorker(main, { host: mockHost() })
  const r = (await worker.request('ping')) as { version: string; root: string; llmDoc: string }
  assert.deepEqual(r, { version: manifest.version, root, llmDoc: join(root, 'docs', 'llm.md') })
  assert.ok(existsSync(r.llmDoc), r.llmDoc)
  await worker.deactivate()
})

test('run.start 는 세트를 순서대로 돌려 진행을 post 하고, 끝나면 run.json·알림 1회·상태바를 남긴다', async () => {
  const host = mockHost({ storage: sshStorage() })
  const worker = await mountWorker(main, { host })
  const r = (await worker.request('run.start', { pcId: PC, setText: smoke })) as { ok: boolean; runId: string }
  assert.equal(r.ok, true)
  const final = await waitFor(
    () => worker.posts.find((p) => p.event === 'run.finished') as { payload: { run: { state: string; steps: { status: string; startedAt?: number }[] } } } | undefined,
    'run.finished'
  )
  assert.equal(final.payload.run.state, 'stopped')
  assert.deepEqual(final.payload.run.steps.map((s) => s.status), ['passed', 'passed', 'failed', 'pending'])
  assert.ok(worker.posts.some((p) => p.event === 'run.changed'))
  const dir = join(results, PC, r.runId)
  const json = JSON.parse(readFileSync(join(dir, 'run.json'), 'utf8'))
  assert.equal(json.state, 'stopped')
  assert.ok(json.steps[0].startedAt > 0 && json.steps[0].endedAt >= json.steps[0].startedAt)
  const notes = host.callsOf('notifications.show') as { title: string }[]
  assert.equal(notes.length, 1)
  assert.ok(notes[0].title.startsWith('원격 명령 · '), notes[0].title)
  const bars = host.callsOf('statusBar.update') as { id: string; text?: string }[]
  assert.ok(bars.length > 0 && bars.every((b) => b.id === 'remote-ps-status'))
  assert.ok(bars[bars.length - 1].text?.includes('2/4'), JSON.stringify(bars[bars.length - 1]))
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('run.start 는 remoteDir 없는 세트를 그 PC 의 작업 폴더에서, 적힌 세트는 그 폴더에서 돌린다', async () => {
  const storage = { pcs: [{ ...sshStorage().pcs[0], workDir: 'D:\\Changed' }] }
  const worker = await mountWorker(main, { host: mockHost({ storage }) })
  const base = { version: 1, name: '폴더', commands: [{ id: 'a', name: 'a', kind: 'ps', script: 'exit 0' }] }
  for (const [set, want] of [[base, 'D:\\Changed'], [{ ...base, remoteDir: 'E:\\Own' }, 'E:\\Own']] as const) {
    executorDirs.length = 0
    const r = (await worker.request('run.start', { pcId: PC, setText: JSON.stringify(set) })) as { ok: boolean }
    assert.equal(r.ok, true)
    await waitFor(() => (worker.posts.some((p) => p.event === 'run.finished') ? true : undefined), 'run.finished')
    worker.posts.length = 0
    assert.deepEqual(executorDirs, [want])
  }
  await worker.deactivate()
})

test('잘못된 세트는 실행하지 않고 오류 목록을 돌려준다', async () => {
  const worker = await mountWorker(main, { host: mockHost({ storage: sshStorage() }) })
  const r = (await worker.request('run.start', { pcId: PC, setText: '{"version":1}' })) as { ok: boolean; errors: string[] }
  assert.equal(r.ok, false)
  assert.ok(r.errors.length > 0)
  await worker.deactivate()
})

test('이 명령부터 다시·건너뛰고 계속', async () => {
  const worker = await mountWorker(main, { host: mockHost({ storage: sshStorage() }) })
  await worker.request('run.start', { pcId: PC, setText: smoke })
  await waitFor(() => worker.posts.find((p) => p.event === 'run.finished'), 'first finish')
  await worker.request('run.skip', { pcId: PC, id: 'c3' })
  const second = await waitFor(
    () => worker.posts.filter((p) => p.event === 'run.finished')[1] as { payload: { run: { state: string; steps: { status: string }[] } } } | undefined,
    'second finish'
  )
  assert.equal(second.payload.run.state, 'completed')
  assert.deepEqual(second.payload.run.steps.map((s) => s.status), ['passed', 'passed', 'skipped', 'passed'])
  const status = await worker.request('run.status', { pcId: PC })
  const undefinedKeys: string[] = []
  const scan = (v: unknown, at: string) => {
    if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) x === undefined ? undefinedKeys.push(`${at}.${k}`) : scan(x, `${at}.${k}`)
  }
  scan(status, 'run')
  assert.deepEqual(undefinedKeys, [], '끝난 실행의 run.status 에 값이 undefined 인 키가 있으면 Orca 가 JSON 이 아니라고 거부한다')
  await worker.deactivate()
})

test('terminal.open 은 비밀번호 없는 Enter-PSSession 명령으로 터미널을 만들고 포커스한다', async () => {
  const host = mockHost({
    secrets: { 'pc:test-pc-01:password': 'pw-test-only' },
    storage: { pcs: [{ id: 'test-pc-01', name: '테스트 1', host: 'test-pc-01', user: 'tester', workDir: 'C:\\RemotePs', local: false }] },
    results: {
      'workspace.readContext': { workspaceId: 'ws1', branch: 'main', displayName: 'ws', terminals: [] },
      'terminal.create': { terminalId: 't1' },
      'terminal.focus': { focused: true }
    }
  })
  const worker = await mountWorker(main, { host })
  await worker.request('terminal.open', { pcId: 'test-pc-01' })
  const [created] = host.callsOf('terminal.create') as { workspaceId: string; command: string; title: string }[]
  assert.equal(created.workspaceId, 'ws1')
  assert.equal(created.title, '원격 명령 테스트 1')
  assert.ok(created.command.includes("Enter-PSSession -ComputerName 'test-pc-01'"), created.command)
  assert.ok(!created.command.includes('pw-test-only'))
  assert.deepEqual(host.callsOf('terminal.focus'), [{ terminalId: 't1' }])
  await worker.deactivate()
})

test('sets.list 는 작업 폴더의 .remoteps 만 돌려주고 node_modules 는 건너뛴다. sets.open 은 editor.open 을 부른다', async () => {
  const host = mockHost({
    results: {
      'workspace.readContext': { workspaceId: 'ws1', branch: 'main', displayName: 'ws', terminals: [] },
      'workspace.list': { workspaces: [{ id: 'ws1', kind: 'folder', name: 'ws', path: workspace, branch: null, hostId: 'local' }], truncated: false },
      'editor.open': { opened: true }
    }
  })
  const worker = await mountWorker(main, { host })
  const r = (await worker.request('sets.list')) as { files: string[] }
  assert.deepEqual(r.files.sort(), ['a.remoteps', 'tests/b.remoteps'])
  await worker.request('sets.open', { path: 'tests/b.remoteps' })
  assert.deepEqual(host.callsOf('editor.open'), [{ workspaceId: 'ws1', path: 'tests/b.remoteps' }])
  await worker.deactivate()
})

test('sets.remove 는 작업 폴더의 세트 파일만 지우고, 목록에 없는 경로는 거부한다', async () => {
  writeFileSync(join(workspace, 'gone.remoteps'), '{}')
  const host = mockHost({
    results: {
      'workspace.readContext': { workspaceId: 'ws1', branch: 'main', displayName: 'ws', terminals: [] },
      'workspace.list': { workspaces: [{ id: 'ws1', kind: 'folder', name: 'ws', path: workspace, branch: null, hostId: 'local' }], truncated: false }
    }
  })
  const worker = await mountWorker(main, { host })
  await worker.request('sets.remove', { path: 'gone.remoteps' })
  assert.equal(existsSync(join(workspace, 'gone.remoteps')), false)
  await assert.rejects(worker.request('sets.remove', { path: 'tests/readme.md' }), /작업 폴더에 tests\/readme.md 가 없다/)
  await assert.rejects(worker.request('sets.remove', { path: '../ws/a.remoteps' }))
  assert.equal(existsSync(join(workspace, 'tests', 'readme.md')), true)
  assert.equal(existsSync(join(workspace, 'a.remoteps')), true)
  await worker.deactivate()
})

test('sets.open·sets.remove 는 포커스가 다른 작업 폴더여도 입력 workspaceId 의 폴더로 경로를 푼다', async () => {
  const other = join(root, 'ws-other')
  mkdirSync(other, { recursive: true })
  writeFileSync(join(workspace, 'same.remoteps'), '{}')
  writeFileSync(join(other, 'same.remoteps'), '{}')
  writeFileSync(join(other, 'a.remoteps'), '{}')
  const host = mockHost({
    results: {
      'workspace.readContext': { workspaceId: 'ws2', branch: 'main', displayName: 'other', terminals: [] },
      'workspace.list': {
        workspaces: [
          { id: 'ws1', kind: 'folder', name: 'ws', path: workspace, branch: null, hostId: 'local' },
          { id: 'ws2', kind: 'folder', name: 'other', path: other, branch: null, hostId: 'local' }
        ],
        truncated: false
      },
      'editor.open': { opened: true }
    }
  })
  const worker = await mountWorker(main, { host })
  await worker.request('sets.open', { path: 'tests/b.remoteps', workspaceId: 'ws1' })
  assert.deepEqual(host.callsOf('editor.open'), [{ workspaceId: 'ws1', path: 'tests/b.remoteps' }])
  await worker.request('sets.remove', { path: 'same.remoteps', workspaceId: 'ws1' })
  assert.equal(existsSync(join(workspace, 'same.remoteps')), false)
  assert.equal(existsSync(join(other, 'same.remoteps')), true)
  await assert.rejects(worker.request('sets.open', { path: 'a.remoteps', workspaceId: 'gone' }), /목록을 만든 작업 폴더가 닫혔다/)
  await assert.rejects(worker.request('sets.remove', { path: 'a.remoteps', workspaceId: 'gone' }), /작업 폴더/)
  assert.equal(existsSync(join(workspace, 'a.remoteps')), true)
  assert.equal(existsSync(join(other, 'a.remoteps')), true)
  assert.equal(host.callsOf('editor.open').length, 1)
  await worker.deactivate()
})

test('작업 폴더가 플러그인 폴더면 플러그인 파일(새 세트 템플릿 등)은 locked 로 내고 sets.remove 가 거부한다', async () => {
  const pluginRoot = fileURLToPath(new URL('..', import.meta.url))
  const host = mockHost({
    results: {
      'workspace.readContext': { workspaceId: 'ws1', branch: 'main', displayName: 'ws', terminals: [] },
      'workspace.list': { workspaces: [{ id: 'ws1', kind: 'folder', name: 'ws', path: pluginRoot, branch: null, hostId: 'local' }], truncated: false }
    }
  })
  const worker = await mountWorker(main, { host })
  const r = (await worker.request('sets.list')) as { files: string[]; locked: string[] }
  assert.ok(r.locked.includes('samples/new.remoteps'), JSON.stringify(r))
  assert.deepEqual(r.locked, r.files)
  await assert.rejects(worker.request('sets.remove', { path: 'samples/new.remoteps' }), /이 플러그인의 파일이라 지울 수 없다/)
  assert.equal(existsSync(join(pluginRoot, 'samples', 'new.remoteps')), true)
  await worker.deactivate()
})

function helpHost(hostId: string, workspaceId: string | null = 'ws1') {
  return mockHost({
    results: {
      'workspace.readContext': workspaceId ? { workspaceId, branch: 'main', displayName: 'ws', terminals: [] } : null,
      'workspace.list': { workspaces: [{ id: 'ws1', kind: 'folder', name: 'ws', path: workspace, branch: null, hostId }], truncated: false },
      'editor.open': { opened: true }
    }
  })
}

const helpSource = readFileSync(new URL('../docs/help.md', import.meta.url), 'utf8')

test('help.open 은 도움말을 작업 폴더 .orca/remote-ps-help 에 복사하고 탭으로 연다', async () => {
  const host = helpHost('local')
  const worker = await mountWorker(main, { host })
  const r = (await worker.request('help.open')) as { ok: boolean; path: string }
  assert.deepEqual(r, { ok: true, path: '.orca/remote-ps-help/help.md' })
  assert.equal(readFileSync(join(workspace, '.orca', 'remote-ps-help', 'help.md'), 'utf8'), helpSource)
  assert.equal(readFileSync(join(workspace, '.orca', 'remote-ps-help', '.gitignore'), 'utf8').trim(), '*')
  assert.deepEqual(host.callsOf('editor.open'), [{ workspaceId: 'ws1', path: '.orca/remote-ps-help/help.md' }])
  await worker.deactivate()
})

test('help.open 은 사본을 다시 열 때 원본으로 덮어쓴다', async () => {
  mkdirSync(join(workspace, '.orca', 'remote-ps-help'), { recursive: true })
  writeFileSync(join(workspace, '.orca', 'remote-ps-help', 'help.md'), '사용자가 고친 사본')
  const worker = await mountWorker(main, { host: helpHost('local') })
  await worker.request('help.open')
  assert.equal(readFileSync(join(workspace, '.orca', 'remote-ps-help', 'help.md'), 'utf8'), helpSource)
  await worker.deactivate()
})

test('help.open 은 열린 작업 폴더가 없으면 안내 오류를 낸다', async () => {
  const worker = await mountWorker(main, { host: helpHost('local', null) })
  await assert.rejects(worker.request('help.open'), /열린 작업 폴더가 없다/)
  await worker.deactivate()
})

test('help.open 은 원격 작업 폴더에는 사본을 만들지 않는다', async () => {
  const host = helpHost('ssh:remote-1')
  const worker = await mountWorker(main, { host })
  await assert.rejects(worker.request('help.open'), /원격 작업 폴더/)
  assert.equal(host.callsOf('editor.open').length, 0)
  await worker.deactivate()
})

function docHost(hostId: string, workspaceId: string | null = 'ws1') {
  return mockHost({
    storage: sshStorage(),
    results: {
      'workspace.readContext': workspaceId ? { workspaceId, branch: 'main', displayName: 'ws', terminals: [] } : null,
      'workspace.list': { workspaces: [{ id: 'ws1', kind: 'folder', name: 'ws', path: workspace, branch: null, hostId }], truncated: false },
      'editor.open': { opened: true }
    }
  })
}

function docSession(entries: { name: string; dir: boolean; size: number; modified: number }[], bytes: Buffer, downloads: string[]) {
  main.configure({
    now: () => (t += 1000),
    sleep: async () => {},
    pollMs: 1,
    resultsRoot: async () => results,
    openSession: async () => ({
      ...fakeSession({}),
      files: {
        list: async () => entries,
        download: async (remote: string, local: string) => {
          downloads.push(remote)
          writeFileSync(local, bytes)
        }
      } as never
    })
  })
}

test('folders.openDoc 은 문서 파일을 .orca/remote-ps-view 에 UTF-8 사본으로 받아 탭으로 연다', async () => {
  const downloads: string[] = []
  docSession([{ name: 'app.log', dir: false, size: 20, modified: 0 }], Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('한글 로그', 'utf16le')]), downloads)
  const host = docHost('local')
  const worker = await mountWorker(main, { host })
  const r = (await worker.request('folders.openDoc', { pcId: PC, path: 'C:\\Logs\\app.log' })) as { ok: boolean; path: string }
  assert.deepEqual(r, { ok: true, path: `.orca/remote-ps-view/${PC}/C/Logs/app.log` })
  assert.deepEqual(downloads, ['C:\\Logs\\app.log'])
  assert.equal(readFileSync(join(workspace, r.path), 'utf8'), '한글 로그')
  assert.deepEqual(host.callsOf('editor.open'), [{ workspaceId: 'ws1', path: r.path }])
  await worker.deactivate()
})

test('folders.openDoc 은 문서 아님·10MB 초과·폴더·없는 파일·작업 폴더 없음·원격 작업 폴더를 거절하고 탭을 열지 않는다', async () => {
  const entries = [
    { name: 'b.bin', dir: false, size: 4, modified: 0 },
    { name: 'big.log', dir: false, size: 10485761, modified: 0 },
    { name: 'sub.txt', dir: true, size: 0, modified: 0 },
    { name: 'ok.txt', dir: false, size: 3, modified: 0 }
  ]
  const downloads: string[] = []
  docSession(entries, Buffer.from('abc'), downloads)
  const cases: [ReturnType<typeof docHost>, string, RegExp][] = [
    [docHost('local'), 'C:\\Logs\\b.bin', /문서 파일이 아니라/],
    [docHost('local'), 'C:\\Logs\\big.log', /10MB/],
    [docHost('local'), 'C:\\Logs\\sub.txt', /폴더/],
    [docHost('local'), 'C:\\Logs\\none.txt', /없다/],
    [docHost('local'), 'C:\\Logs\\..\\x.txt', /경로/],
    [docHost('local', null), 'C:\\Logs\\ok.txt', /열린 작업 폴더가 없다/],
    [docHost('ssh:remote-1'), 'C:\\Logs\\ok.txt', /원격 작업 폴더/]
  ]
  for (const [host, path, err] of cases) {
    const worker = await mountWorker(main, { host })
    await assert.rejects(worker.request('folders.openDoc', { pcId: PC, path }), err, path)
    assert.equal(host.callsOf('editor.open').length, 0, path)
    await worker.deactivate()
  }
  assert.deepEqual(downloads, [])
})

test('history.list 는 저장된 실행을 최신순으로 돌려준다', async () => {
  const worker = await mountWorker(main, { host: mockHost({ storage: sshStorage() }) })
  const list = (await worker.request('history.list')) as { runId: string }[]
  const dirs = readdirSync(join(results, PC))
  assert.equal(list.length, dirs.length)
  assert.ok(list.length >= 2)
  await worker.deactivate()
})

test('logs.fetch 는 원격 로그 파일을 결과 폴더의 fetched 아래로 내려받는다', async () => {
  const downloads: { remote: string; local: string }[] = []
  main.configure({
    now: () => (t += 1000),
    sleep: async () => {},
    pollMs: 1,
    resultsRoot: async () => results,
    openSession: async () => ({ ...fakeSession({}), files: { download: async (remote: string, local: string) => void downloads.push({ remote, local }) } as never })
  })
  const worker = await mountWorker(main, { host: mockHost({ storage: sshStorage() }) })
  const r = (await worker.request('logs.fetch', { pcId: PC, path: 'C:\\RemotePs\\log\\app.log' })) as { local: string }
  assert.equal(downloads.length, 1)
  assert.equal(downloads[0].remote, 'C:\\RemotePs\\log\\app.log')
  assert.equal(downloads[0].local, r.local)
  assert.ok(r.local.startsWith(join(results, PC, 'fetched')) && r.local.endsWith('app.log'), r.local)
  await worker.deactivate()
})

test('console.evalUser 는 한 줄을 사용자 세션(runAs user) 명령으로 실행해 출력과 종료코드를 돌려준다', async () => {
  const started: Command[] = []
  main.configure({
    now: () => (t += 1000),
    sleep: async () => {},
    pollMs: 1,
    resultsRoot: async () => results,
    openSession: async () => ({
      ...fakeSession({}),
      executor: () =>
        ({
          start: async (cmd: Command) => {
            started.push(cmd)
            return { id: cmd.id }
          },
          poll: async () => ({ state: 'done', exitCode: 0, stdout: 'toast shown', stderr: '' }),
          cancel: async () => {},
          reboot: async () => {},
          waitReboot: async () => true
        }) as Executor
    })
  })
  const worker = await mountWorker(main, { host: mockHost({ storage: sshStorage() }) })
  const r = (await worker.request('console.evalUser', { pcId: PC, code: '.\\Test-Toast.ps1' })) as { output: string; exitCode: number }
  assert.equal(started.length, 1)
  assert.equal(started[0].runAs, 'user')
  assert.equal(started[0].script, '.\\Test-Toast.ps1')
  assert.deepEqual([r.output, r.exitCode], ['toast shown', 0])
  await worker.deactivate()
})

function recordingSession(started: Command[]) {
  return async () => ({
    ...fakeSession({}),
    executor: () =>
      ({
        start: async (cmd: Command) => {
          started.push(cmd)
          return { id: cmd.id }
        },
        poll: async () => ({ state: 'done', exitCode: 0, stdout: 'nt authority\\system', stderr: '' }),
        cancel: async () => {},
        reboot: async () => {},
        waitReboot: async () => true
      }) as Executor
  })
}

const mixedSet = JSON.stringify({
  version: 1,
  name: '계정 덮어쓰기',
  commands: [
    { id: 'a', name: 'a', kind: 'ps', script: 'whoami' },
    { id: 'b', name: 'b', kind: 'ps', script: 'whoami', runAs: 'user' },
    { id: 'c', name: 'c', kind: 'copy', source: 'C:\\src' }
  ]
})

test('run.start 의 runAs 는 그 실행의 ps 명령 실행 계정을 모두 덮어쓰고 다른 종류는 건드리지 않는다', async () => {
  const started: Command[] = []
  main.configure({ now: () => (t += 1000), sleep: async () => {}, pollMs: 1, resultsRoot: async () => results, openSession: recordingSession(started) })
  const worker = await mountWorker(main, { host: mockHost({ storage: sshStorage() }) })
  const r = (await worker.request('run.start', { pcId: PC, setText: mixedSet, runAs: 'system' })) as { ok: boolean }
  assert.equal(r.ok, true)
  await waitFor(() => worker.posts.find((p) => p.event === 'run.finished'), 'run.finished')
  assert.deepEqual(
    started.map((c) => [c.id, c.kind, c.runAs]),
    [
      ['a', 'ps', 'system'],
      ['b', 'ps', 'system'],
      ['c', 'copy', 'remote']
    ]
  )
  await worker.deactivate()
})

test('run.start 의 runAs 가 remote·user·system 밖이면 실행하지 않고 오류를 돌려준다', async () => {
  const started: Command[] = []
  main.configure({ now: () => (t += 1000), sleep: async () => {}, pollMs: 1, resultsRoot: async () => results, openSession: recordingSession(started) })
  const worker = await mountWorker(main, { host: mockHost({ storage: sshStorage() }) })
  const r = (await worker.request('run.start', { pcId: PC, setText: mixedSet, runAs: 'admin' })) as { ok: boolean; errors: string[] }
  assert.equal(r.ok, false)
  assert.ok(r.errors.length > 0)
  assert.deepEqual(started, [])
  await worker.deactivate()
})

test('console.evalSystem 은 한 줄을 SYSTEM(runAs system) 명령으로 실행해 출력과 종료코드를 돌려준다', async () => {
  const started: Command[] = []
  main.configure({ now: () => (t += 1000), sleep: async () => {}, pollMs: 1, resultsRoot: async () => results, openSession: recordingSession(started) })
  const worker = await mountWorker(main, { host: mockHost({ storage: sshStorage() }) })
  const r = (await worker.request('console.evalSystem', { pcId: PC, code: 'whoami' })) as { output: string; exitCode: number }
  assert.deepEqual(
    started.map((c) => [c.runAs, c.script]),
    [['system', 'whoami']]
  )
  assert.deepEqual([r.output, r.exitCode], ['nt authority\\system', 0])
  await worker.deactivate()
})

test('사용자 세션 콘솔 명령은 console.interrupt 로 취소된다', async () => {
  let cancels = 0
  let cancelled = false
  main.configure({
    now: () => (t += 1),
    sleep: () => new Promise((r) => setTimeout(r, 5)),
    pollMs: 1,
    resultsRoot: async () => results,
    openSession: async () => ({
      ...fakeSession({}),
      console: { open: async () => ({ prompt: '' }), eval: async () => ({ output: '', error: '', prompt: '', stopped: false }), opened: () => false, interrupt: async () => {}, close: async () => {} },
      executor: () =>
        ({
          start: async (cmd: Command) => ({ id: cmd.id }),
          poll: async () => (cancelled ? { state: 'done', exitCode: -1, stdout: '', stderr: '' } : { state: 'running' }),
          cancel: async () => {
            cancels++
            cancelled = true
          },
          reboot: async () => {},
          waitReboot: async () => true
        }) as Executor
    })
  })
  const worker = await mountWorker(main, { host: mockHost({ storage: sshStorage() }) })
  const pending = worker.request('console.evalUser', { pcId: PC, code: 'Start-Sleep 600' }) as Promise<{ stopped: boolean }>
  await new Promise((r) => setTimeout(r, 30))
  await worker.request('console.interrupt', { pcId: PC })
  const r = await pending
  assert.equal(cancels, 1)
  assert.equal(r.stopped, true)
  await worker.deactivate()
})

function consoleHost() {
  return mockHost({
    storage: { pcs: [...sshStorage().pcs, { id: 'test-ssh-2', name: 'SSH 테스트 2', host: 'test-ssh-2', user: 'tester', workDir: 'C:\\RemotePs', transport: 'ssh', keyPath: 'C:\\k' }] }
  })
}

function fakeConsoleSession(
  opts: { evalGate?: Promise<void>; evalEntered?: () => void; evalError?: string; userLost?: boolean; chunks?: string[]; userStream?: { chunk: string; finished: () => boolean; capped?: boolean } } = {}
): PcSession {
  let prompt = ''
  let userPolls = 0
  const userPoll = (): PollResult => {
    if (opts.userLost) return { state: 'lost' }
    const s = opts.userStream
    if (!s) return { state: 'done', exitCode: 3, stdout: 'u-out', stderr: '' }
    userPolls++
    if (userPolls === 1) return { state: 'running', stdout: s.chunk }
    if (!s.finished()) return { state: 'running', stdout: '' }
    if (!s.capped) return { state: 'done', exitCode: 3, stdout: `${s.chunk}u-out`, stderr: '' }
    const tail = appendTail(appendTail(EMPTY_TAIL, s.chunk), 'u-out')
    return { state: 'done', exitCode: 3, stdout: tailText(tail), outputChars: tail.total, stderr: '' }
  }
  return {
    ...fakeSession({}),
    console: {
      open: async () => {
        prompt = '[pc]: PS C:\\Users\\tester> '
        return { prompt }
      },
      eval: async (code: string, onOutput?: (text: string) => void) => {
        for (const c of opts.chunks ?? []) onOutput?.(c)
        opts.evalEntered?.()
        await opts.evalGate
        if (opts.evalError) throw new Error(opts.evalError)
        const tail = [...(opts.chunks ?? []), `out ${code}\r\n`].reduce((t, c) => appendTail(t, c), EMPTY_TAIL)
        return { output: tailText(tail), outputChars: tail.total, error: '', prompt: '[pc]: PS C:\\Work> ', stopped: false }
      },
      opened: () => prompt !== '',
      interrupt: async () => {},
      close: async () => {
        prompt = ''
      }
    },
    executor: () =>
      ({
        start: async (cmd: Command) => ({ id: cmd.id }),
        poll: async () => userPoll(),
        cancel: async () => {},
        reboot: async () => {},
        waitReboot: async () => true
      }) as Executor
  }
}

type ConsoleState = { open: boolean; prompt: string; lines: { text: string; cls: string }[]; history: string[]; seq: number; running: boolean }
type ConsoleTail = { lines: { text: string; cls: string }[]; seq: number; running: boolean; prompt: string }

test('console.state 는 세션이 없으면 열지 않고 빈 기록·open false 를 돌려준다', async () => {
  const before = opened.length
  main.configure({ now: () => (t += 1), sleep: async () => {}, pollMs: 1, resultsRoot: async () => results, openSession: async (pc) => (opened.push(pc.id), fakeConsoleSession()) })
  const worker = await mountWorker(main, { host: consoleHost() })
  const s = (await worker.request('console.state', { pcId: PC })) as ConsoleState
  assert.deepEqual(s, { open: false, prompt: '', lines: [], history: [], seq: 0, running: false })
  assert.equal(opened.length, before, '세션을 새로 열지 않는다')
  await worker.deactivate()
})

test('console.eval 은 입력·결과 줄을 PC 별 기록에 남기고 결과 줄을 lines 로 돌려주며, clear·close 가 기록을 비운다', async () => {
  main.configure({ now: () => (t += 1), sleep: async () => {}, pollMs: 1, resultsRoot: async () => results, openSession: async () => fakeConsoleSession() })
  const worker = await mountWorker(main, { host: consoleHost() })
  await worker.request('console.open', { pcId: PC })
  const r = (await worker.request('console.eval', { pcId: PC, code: '$x = 1', typed: true })) as { lines: { text: string; cls: string }[]; prompt: string }
  assert.deepEqual(r.lines, [{ text: 'out $x = 1', cls: '' }])
  const s = (await worker.request('console.state', { pcId: PC })) as ConsoleState
  assert.equal(s.open, true)
  assert.equal(s.prompt, '[pc]: PS C:\\Work> ')
  assert.deepEqual(s.lines, [
    { text: 'PS C:\\Users\\tester> $x = 1', cls: 'in' },
    { text: 'out $x = 1', cls: '' }
  ])
  assert.deepEqual(s.history, ['$x = 1'])
  const other = (await worker.request('console.state', { pcId: 'test-ssh-2' })) as ConsoleState
  assert.deepEqual(other.lines, [], '다른 PC 의 기록과 섞이지 않는다')
  await worker.request('console.clear', { pcId: PC })
  const cleared = (await worker.request('console.state', { pcId: PC })) as ConsoleState
  assert.deepEqual(cleared.lines, [])
  assert.deepEqual(cleared.history, ['$x = 1'], '지우기는 화면 줄만 비운다')
  await worker.request('console.eval', { pcId: PC, code: 'dir' })
  await worker.request('console.close', { pcId: PC })
  const closed = (await worker.request('console.state', { pcId: PC })) as ConsoleState
  assert.deepEqual({ open: closed.open, lines: closed.lines }, { open: false, lines: [] })
  await worker.deactivate()
})

test('입력칸 표지(typed) 없이 온 console.eval* 는 화면 줄에만 남고 이전 명령에는 쌓이지 않는다', async () => {
  main.configure({ now: () => (t += 1), sleep: async () => {}, pollMs: 1, resultsRoot: async () => results, openSession: async () => fakeConsoleSession() })
  const worker = await mountWorker(main, { host: consoleHost() })
  await worker.request('console.open', { pcId: PC })
  await worker.request('console.eval', { pcId: PC, code: 'typed-cmd', typed: true })
  await worker.request('console.eval', { pcId: PC, code: 'cli-cmd' })
  await worker.request('console.evalUser', { pcId: PC, code: 'cli-user' })
  await worker.request('console.evalSystem', { pcId: PC, code: 'cli-system' })
  const s = (await worker.request('console.state', { pcId: PC })) as ConsoleState
  assert.deepEqual(s.history, ['typed-cmd'])
  assert.ok(s.lines.some((l) => l.text.endsWith('cli-cmd')), 'CLI 호출도 화면 줄에는 남는다')
  await worker.deactivate()
})

test('입력칸 이전 명령은 저장소에 PC 별 최근 100개로 남아 재기동·새 세션 뒤에도 돌아오고, PC 를 지우면 함께 지워진다', async () => {
  main.configure({ now: () => (t += 1), sleep: async () => {}, pollMs: 1, resultsRoot: async () => results, openSession: async () => fakeConsoleSession() })
  const key = `consoleHistory:${PC}`
  const host = mockHost({ storage: { ...consoleHost().data().storage, [key]: ['saved-1'] } as never })
  const worker = await mountWorker(main, { host })
  await worker.request('console.evalUser', { pcId: PC, code: 'first', typed: true })
  assert.deepEqual(host.data().storage[key], ['saved-1', 'first'], '불러오기 전 첫 명령이 저장된 목록을 덮지 않는다')
  for (let i = 0; i < 100; i++) await worker.request('console.evalUser', { pcId: PC, code: `c${i}`, typed: true })
  const capped = host.data().storage[key] as string[]
  assert.deepEqual([capped.length, capped[0], capped.at(-1)], [100, 'c0', 'c99'], '101개째부터 가장 오래된 것이 빠진다')
  await worker.request('console.evalUser', { pcId: 'test-ssh-2', code: 'other', typed: true })
  assert.deepEqual(host.data().storage['consoleHistory:test-ssh-2'], ['other'], 'PC 마다 따로 쌓인다')
  assert.deepEqual(host.data().storage[key], capped, '다른 PC 의 명령이 섞이지 않는다')
  await worker.request('console.open', { pcId: PC })
  await worker.request('console.close', { pcId: PC })
  assert.deepEqual(((await worker.request('console.state', { pcId: PC })) as ConsoleState).history, capped, '새 세션은 이전 명령을 남긴다')
  await worker.deactivate()

  const host2 = mockHost({ storage: structuredClone(host.data().storage) as never })
  const w2 = await mountWorker(main, { host: host2 })
  assert.deepEqual(((await w2.request('console.state', { pcId: PC })) as ConsoleState).history, capped, '재기동 뒤 저장소에서 돌아온다')
  await w2.request('pcs.remove', { id: PC })
  assert.equal(key in host2.data().storage, false, 'PC 를 지우면 저장 키도 지운다')
  await w2.deactivate()
})

test('저장소 읽기가 실패하면 저장된 이전 명령을 덮어쓰지 않고, 다음 접근 때 다시 읽는다', async () => {
  main.configure({ now: () => (t += 1), sleep: async () => {}, pollMs: 1, resultsRoot: async () => results, openSession: async () => fakeConsoleSession() })
  const key = `consoleHistory:${PC}`
  let failReads = true
  const saved: Record<string, unknown> = { ...consoleHost().data().storage, [key]: ['saved-1'] }
  const host = mockHost({
    storage: saved as never,
    results: {
      'storage.get': ({ key: k }: { key: string }) => {
        if (failReads && k === key) throw hostError('io', '읽기 실패')
        return { value: (saved[k] ?? null) as never }
      }
    }
  })
  const worker = await mountWorker(main, { host })
  await worker.request('console.evalUser', { pcId: PC, code: 'lost', typed: true })
  assert.deepEqual(host.data().storage[key], ['saved-1'], '읽기 실패 뒤 쓰기로 저장 목록을 덮지 않는다')
  failReads = false
  assert.deepEqual(((await worker.request('console.state', { pcId: PC })) as ConsoleState).history, ['saved-1'], '다음 접근 때 다시 읽는다')
  await worker.deactivate()
})

test('console.eval 이 도는 중에도 state 에 입력 줄이 있고, 예외면 오류 줄이 남는다', async () => {
  let release = () => {}
  const gate = new Promise<void>((r) => (release = r))
  let entered = () => {}
  const inEval = new Promise<void>((r) => (entered = r))
  main.configure({ now: () => (t += 1), sleep: async () => {}, pollMs: 1, resultsRoot: async () => results, openSession: async () => fakeConsoleSession({ evalGate: gate, evalEntered: entered }) })
  const worker = await mountWorker(main, { host: consoleHost() })
  await worker.request('console.open', { pcId: PC })
  const pending = worker.request('console.eval', { pcId: PC, code: 'Start-Sleep 60' })
  await inEval
  const mid = (await worker.request('console.state', { pcId: PC })) as ConsoleState
  assert.deepEqual(mid.lines, [{ text: 'PS C:\\Users\\tester> Start-Sleep 60', cls: 'in' }])
  release()
  await pending
  await worker.deactivate()

  main.configure({ now: () => (t += 1), sleep: async () => {}, pollMs: 1, resultsRoot: async () => results, openSession: async () => fakeConsoleSession({ evalError: '세션이 끊겼다' }) })
  const w2 = await mountWorker(main, { host: consoleHost() })
  await w2.request('console.open', { pcId: PC })
  await assert.rejects(w2.request('console.eval', { pcId: PC, code: 'dir' }))
  const s = (await w2.request('console.state', { pcId: PC })) as ConsoleState
  assert.deepEqual(s.lines.at(-1), { text: '세션이 끊겼다', cls: 'er' })
  await w2.deactivate()
})

test('console.eval 이 도는 중 받은 출력 조각이 console.tail 에 나오고, 끝난 뒤 기록에 입력·출력 줄이 한 번씩만 있다', async () => {
  let release = () => {}
  const gate = new Promise<void>((r) => (release = r))
  let entered = () => {}
  const inEval = new Promise<void>((r) => (entered = r))
  main.configure({
    now: () => (t += 1),
    sleep: async () => {},
    pollMs: 1,
    resultsRoot: async () => results,
    openSession: async () => fakeConsoleSession({ evalGate: gate, evalEntered: entered, chunks: ['Downloading a.zip …\r\n'] })
  })
  const worker = await mountWorker(main, { host: consoleHost() })
  await worker.request('console.open', { pcId: PC })
  const pending = worker.request('console.eval', { pcId: PC, code: 'Get-LGUpdate' }) as Promise<{ output: string; lines: { text: string; cls: string }[] }>
  await inEval
  const mid = (await worker.request('console.tail', { pcId: PC, after: 0 })) as ConsoleTail
  assert.deepEqual(mid.lines, [
    { text: 'PS C:\\Users\\tester> Get-LGUpdate', cls: 'in' },
    { text: 'Downloading a.zip …', cls: '' }
  ])
  assert.deepEqual([mid.seq, mid.running], [2, true])
  assert.equal(((await worker.request('console.state', { pcId: PC })) as ConsoleState).running, true)
  release()
  const r = await pending
  assert.equal(r.output, 'Downloading a.zip …\r\nout Get-LGUpdate\r\n', 'CLI 응답 output 은 전체다')
  const end = (await worker.request('console.tail', { pcId: PC, after: mid.seq })) as ConsoleTail
  assert.deepEqual(end, { lines: [{ text: 'out Get-LGUpdate', cls: '' }], seq: 3, running: false, prompt: '[pc]: PS C:\\Work> ' })
  const s = (await worker.request('console.state', { pcId: PC })) as ConsoleState
  assert.deepEqual(s.lines.map((l) => l.text), ['PS C:\\Users\\tester> Get-LGUpdate', 'Downloading a.zip …', 'out Get-LGUpdate'])
  await worker.deactivate()
})

test('console.evalSystem 이 도는 중 출력 조각이 console.tail 에 나오고, 끝난 뒤 한 번만 있으며 응답 output 은 전체다', async () => {
  let finished = false
  main.configure({
    now: () => (t += 1),
    sleep: () => new Promise((r) => setTimeout(r, 2)),
    pollMs: 1,
    resultsRoot: async () => results,
    openSession: async () => fakeConsoleSession({ userStream: { chunk: 'Downloading sys.zip …\r\n', finished: () => finished } })
  })
  const worker = await mountWorker(main, { host: consoleHost() })
  const pending = worker.request('console.evalSystem', { pcId: PC, code: 'Get-LGUpdate' }) as Promise<{ output: string; exitCode: number }>
  let mid: ConsoleTail | undefined
  for (let i = 0; i < 200 && !mid; i++) {
    const tl = (await worker.request('console.tail', { pcId: PC, after: 0 })) as ConsoleTail
    if (tl.lines.length >= 2) mid = tl
    else await new Promise((r) => setTimeout(r, 5))
  }
  if (!mid) {
    finished = true
    await pending
    await worker.deactivate()
    assert.fail('실행 중 조각이 기록에 오지 않았다')
  }
  assert.deepEqual(mid.lines, [
    { text: '[SYSTEM] Get-LGUpdate', cls: 'in' },
    { text: 'Downloading sys.zip …', cls: '' }
  ])
  assert.equal(mid.running, true)
  finished = true
  const r = await pending
  assert.deepEqual([r.output, r.exitCode], ['Downloading sys.zip …\r\nu-out', 3], 'CLI 응답 output 은 전체다')
  const end = (await worker.request('console.tail', { pcId: PC, after: mid.seq })) as ConsoleTail
  assert.deepEqual([end.lines, end.running], [[{ text: 'u-out', cls: '' }, { text: 'exit 3', cls: 'er' }], false])
  await worker.deactivate()
})

test('seq 는 지우기·새 세션·2000줄 잘림 뒤에도 줄지 않고, console.tail 은 after 뒤에 더해져 남은 줄만 준다', async () => {
  main.configure({ now: () => (t += 1), sleep: async () => {}, pollMs: 1, resultsRoot: async () => results, openSession: async () => fakeConsoleSession() })
  const worker = await mountWorker(main, { host: consoleHost() })
  await worker.request('console.open', { pcId: PC })
  await worker.request('console.eval', { pcId: PC, code: 'a' })
  assert.equal(((await worker.request('console.state', { pcId: PC })) as ConsoleState).seq, 2)
  await worker.request('console.clear', { pcId: PC })
  assert.equal(((await worker.request('console.state', { pcId: PC })) as ConsoleState).seq, 2, '지우기 뒤에도 그대로')
  await worker.request('console.eval', { pcId: PC, code: 'b' })
  const tb = (await worker.request('console.tail', { pcId: PC, after: 2 })) as ConsoleTail
  assert.deepEqual([tb.lines.map((l) => l.text), tb.seq], [['PS C:\\Work> b', 'out b'], 4])
  await worker.request('console.close', { pcId: PC })
  assert.equal(((await worker.request('console.state', { pcId: PC })) as ConsoleState).seq, 4, '새 세션 뒤에도 그대로')
  await worker.request('console.open', { pcId: PC })
  for (let i = 0; i < 1001; i++) await worker.request('console.eval', { pcId: PC, code: `c${i}` })
  const all = (await worker.request('console.tail', { pcId: PC, after: 4 })) as ConsoleTail
  assert.deepEqual([all.seq, all.lines.length, all.lines.at(-1)?.text], [2006, 2000, 'out c1000'], '잘린 앞줄은 주지 않는다')
  const none = (await worker.request('console.tail', { pcId: PC, after: all.seq })) as ConsoleTail
  assert.deepEqual(none.lines, [])
  await worker.deactivate()
})

test('console.eval 출력이 커도 console.state 기록 글자 합이 상한(30만 자) 이하이고 seq 는 더한 줄 수만큼 는다', async () => {
  const chunks = Array.from({ length: 4 }, (_, i) => `${String(i).repeat(900_000)}\r\n`)
  main.configure({ now: () => (t += 1), sleep: async () => {}, pollMs: 1, resultsRoot: async () => results, openSession: async () => fakeConsoleSession({ chunks }) })
  const worker = await mountWorker(main, { host: consoleHost() })
  await worker.request('console.open', { pcId: PC })
  await worker.request('console.eval', { pcId: PC, code: 'big' })
  const s = (await worker.request('console.state', { pcId: PC })) as ConsoleState
  assert.equal(s.seq, 6, '입력 1 + 조각 4 + 결과 1')
  assert.ok(s.lines.reduce((n, l) => n + l.text.length, 0) <= CONSOLE_MAX_CHARS, String(s.lines.reduce((n, l) => n + l.text.length, 0)))
  assert.equal(s.lines.at(-1)?.text, 'out big')
  await worker.deactivate()
})

test('한글 출력이 커도 console.eval·console.state·console.tail 응답은 Orca 응답 한도 1 MiB 안이다', async () => {
  const chunks = Array.from({ length: 4 }, () => `${'가'.repeat(400_000)}\r\n`)
  main.configure({ now: () => (t += 1), sleep: async () => {}, pollMs: 1, resultsRoot: async () => results, openSession: async () => fakeConsoleSession({ chunks }) })
  const worker = await mountWorker(main, { host: consoleHost() })
  await worker.request('console.open', { pcId: PC })
  const bytes = (v: unknown) => Buffer.byteLength(JSON.stringify(v), 'utf8')
  const r = await worker.request('console.eval', { pcId: PC, code: 'big' })
  const s = await worker.request('console.state', { pcId: PC })
  const tl = await worker.request('console.tail', { pcId: PC, after: 0 })
  assert.deepEqual(
    [bytes(r), bytes(s), bytes(tl)].map((n) => n < 1_048_576),
    [true, true, true],
    [bytes(r), bytes(s), bytes(tl)].join(',')
  )
  await worker.deactivate()
})

test('console.evalUser 가 상한을 넘게 흘려보낸 뒤 끝난 응답에만 있는 마지막 조각이 기록에 정확히 한 번 있다', async () => {
  const chunk = 'x'.repeat(1_500_000)
  main.configure({
    now: () => (t += 1),
    sleep: async () => {},
    pollMs: 1,
    resultsRoot: async () => results,
    openSession: async () => fakeConsoleSession({ userStream: { chunk, finished: () => true, capped: true } })
  })
  const worker = await mountWorker(main, { host: consoleHost() })
  await worker.request('console.evalUser', { pcId: PC, code: 'big' })
  const s = (await worker.request('console.state', { pcId: PC })) as ConsoleState
  assert.deepEqual(
    s.lines.filter((l) => l.text.includes('u-out')).map((l) => l.text),
    ['u-out']
  )
  assert.equal(s.lines.at(-1)?.text, 'exit 3')
  await worker.deactivate()
})

test('console.evalUser 는 [사용자 세션] 입력 줄과 결과 줄을 기록하고, 연결이 끊기면 오류 줄을 남긴다', async () => {
  main.configure({ now: () => (t += 1), sleep: async () => {}, pollMs: 1, resultsRoot: async () => results, openSession: async () => fakeConsoleSession() })
  const worker = await mountWorker(main, { host: consoleHost() })
  const r = (await worker.request('console.evalUser', { pcId: PC, code: 'whoami', typed: true })) as { lines: { text: string; cls: string }[] }
  assert.deepEqual(r.lines, [
    { text: 'u-out', cls: '' },
    { text: 'exit 3', cls: 'er' }
  ])
  const s = (await worker.request('console.state', { pcId: PC })) as ConsoleState
  assert.deepEqual(s.lines[0], { text: '[사용자 세션] whoami', cls: 'in' })
  assert.deepEqual(s.history, ['whoami'])
  await worker.deactivate()

  main.configure({ now: () => (t += 1), sleep: async () => {}, pollMs: 1, resultsRoot: async () => results, openSession: async () => fakeConsoleSession({ userLost: true }) })
  const w2 = await mountWorker(main, { host: consoleHost() })
  await assert.rejects(w2.request('console.evalSystem', { pcId: PC, code: 'whoami' }))
  const s2 = (await w2.request('console.state', { pcId: PC })) as ConsoleState
  assert.deepEqual(s2.lines, [
    { text: '[SYSTEM] whoami', cls: 'in' },
    { text: '원격PC 연결이 끊겼다', cls: 'er' }
  ])
  await w2.deactivate()
})

test('pcs.add·pcs.list 는 비밀번호를 secrets 에만 둔다', async () => {
  const host = mockHost()
  const worker = await mountWorker(main, { host })
  await worker.request('pcs.add', { pc: { name: '테스트 2', host: 'test-pc-02', user: 'tester', workDir: 'C:\\RemotePs' }, password: 'pw-test-2' })
  const list = (await worker.request('pcs.list')) as { id: string }[]
  assert.deepEqual(list.map((p) => p.id), ['test-pc-02'])
  assert.ok(!JSON.stringify(host.data().storage).includes('pw-test-2'))
  assert.ok(JSON.stringify(host.data().secrets).includes('pw-test-2'))
  await worker.deactivate()
})

test('pcs.add 는 SSH PC 를 비밀번호 없이 받는다', async () => {
  const host = mockHost()
  const worker = await mountWorker(main, { host })
  await worker.request('pcs.add', { pc: { name: 'SSH', host: 'ssh-pc-01', user: 'tester', workDir: 'C:\\RemotePs', transport: 'ssh', keyPath: 'C:\\keys\\remote-ps_ed25519' } })
  const list = (await worker.request('pcs.list')) as { id: string; transport: string; keyPath: string }[]
  assert.equal(list[0].transport, 'ssh')
  assert.equal(list[0].keyPath, 'C:\\keys\\remote-ps_ed25519')
  assert.equal(Object.keys(host.data().secrets ?? {}).length, 0)
  await worker.deactivate()
})

function configureDev(o: { trusted: () => string; run?: (pc: { id: string }, items: string[]) => Promise<void>; opened?: string[] }) {
  main.configure({
    now: () => (t += 1000),
    sleep: async () => {},
    pollMs: 1,
    resultsRoot: async () => results,
    openSession: async () => fakeSession({}),
    devEnv: async () => ({ trustedHosts: o.trusted(), pwshPath: 'C:\\pwsh.exe', fileExists: () => true }),
    runDevSetup: async (pc, items) => o.run?.(pc, items),
    openFolder: (path) => void o.opened?.push(path)
  })
}

const devStorage = { pcs: [{ id: 'test-pc-01', name: '테스트 1', host: 'test-pc-01', user: 'tester', workDir: 'C:\\RemotePs', transport: 'winrm', keyPath: '', local: false }] }

test('pcs.list 는 PC마다 빠진 개발PC 설정을 싣는다', async () => {
  configureDev({ trusted: () => 'other-pc' })
  const worker = await mountWorker(main, { host: mockHost({ storage: devStorage }) })
  const list = (await worker.request('pcs.list')) as { id: string; devSetup: string[] }[]
  assert.deepEqual(list.map((p) => [p.id, p.devSetup]), [['test-pc-01', ['trustedhosts']]])
  await worker.deactivate()
})

function configureDevClock(clock: { now: number }, reads: { n: number }, trusted: () => string) {
  main.configure({
    now: () => clock.now,
    sleep: async () => {},
    pollMs: 1,
    resultsRoot: async () => results,
    openSession: async () => fakeSession({}),
    devEnv: async () => {
      reads.n++
      return { trustedHosts: trusted(), pwshPath: 'C:\\pwsh.exe', fileExists: () => true }
    },
    runDevSetup: async () => {}
  })
}

test('pcs.list 는 5초 안에 다시 불리면 개발PC 조회를 다시 하지 않고, 5초가 지나면 다시 읽는다', async () => {
  const clock = { now: 1_000_000 }
  const reads = { n: 0 }
  configureDevClock(clock, reads, () => 'other-pc')
  const worker = await mountWorker(main, { host: mockHost({ storage: devStorage }) })
  await worker.request('pcs.list')
  clock.now += 4_000
  await worker.request('pcs.list')
  assert.equal(reads.n, 1)
  clock.now += 2_000
  await worker.request('pcs.list')
  assert.equal(reads.n, 2)
  await worker.deactivate()
})

test('pcs.devSetup 을 실행하면 보관한 개발PC 조회를 버리고 다음 pcs.list 가 새로 읽는다', async () => {
  const clock = { now: 1_000_000 }
  const reads = { n: 0 }
  let trusted = 'other-pc'
  configureDevClock(clock, reads, () => trusted)
  const worker = await mountWorker(main, { host: mockHost({ storage: devStorage }) })
  const before = (await worker.request('pcs.list')) as { devSetup: string[] }[]
  assert.deepEqual(before[0].devSetup, ['trustedhosts'])
  trusted = '*'
  await worker.request('pcs.devSetup', { id: 'test-pc-01' })
  const after = (await worker.request('pcs.list')) as { devSetup: string[] }[]
  assert.deepEqual(after[0].devSetup, [])
  await worker.deactivate()
})

test('pcs.devSetup 은 빠진 것만 실행하고 다시 점검한 값을 돌려준다', async () => {
  let trusted = ''
  const ran: string[][] = []
  configureDev({ trusted: () => trusted, run: async (_pc, items) => { ran.push(items); trusted = 'test-pc-01' } })
  const worker = await mountWorker(main, { host: mockHost({ storage: devStorage }) })
  const r = (await worker.request('pcs.devSetup', { id: 'test-pc-01' })) as { ok: boolean; devSetup: string[] }
  assert.deepEqual(ran, [['trustedhosts']])
  assert.deepEqual(r, { ok: true, devSetup: [] })
  await worker.deactivate()
})

test('pcs.devSetup 실행이 실패하면 그 문장으로 거부한다', async () => {
  configureDev({ trusted: () => '', run: async () => { throw new Error('TrustedHosts 등록: 관리자 권한 확인을 취소됨') } })
  const worker = await mountWorker(main, { host: mockHost({ storage: devStorage }) })
  await assert.rejects(worker.request('pcs.devSetup', { id: 'test-pc-01' }), /취소됨/)
  await worker.deactivate()
})

test('setup.openFolder 는 플러그인 setup 폴더를 연다', async () => {
  const opened: string[] = []
  configureDev({ trusted: () => '', opened })
  const worker = await mountWorker(main, { host: mockHost() })
  const r = (await worker.request('setup.openFolder')) as { ok: boolean; path: string }
  assert.equal(r.ok, true)
  assert.ok(/[\\/]setup$/.test(r.path), r.path)
  assert.deepEqual(opened, [r.path])
  await worker.deactivate()
})

test('results.openFolder 는 결과 폴더를 만들고 연다', async () => {
  const opened: string[] = []
  const fresh = join(root, 'results-open', 'nested')
  main.configure({ resultsRoot: async () => fresh, openFolder: (path) => void opened.push(path) })
  const worker = await mountWorker(main, { host: mockHost() })
  const r = (await worker.request('results.openFolder')) as { ok: boolean; path: string }
  assert.deepEqual(r, { ok: true, path: fresh })
  assert.ok(existsSync(fresh))
  assert.deepEqual(opened, [fresh])
  await worker.deactivate()
})

test('pcs.defaultKeyPath 는 개발PC 사용자 폴더의 .ssh\\remote-ps_ed25519 를 돌려준다', async () => {
  main.configure({ homeDir: () => 'C:\\Users\\tester' })
  const worker = await mountWorker(main, { host: mockHost() })
  const r = (await worker.request('pcs.defaultKeyPath')) as { path: string }
  assert.equal(r.path, 'C:\\Users\\tester\\.ssh\\remote-ps_ed25519')
  await worker.deactivate()
})

function uploadSession(o: { hang?: boolean }) {
  const sent: string[] = []
  const removed: string[] = []
  let killed = 0
  let release: (() => void) | null = null
  const session = {
    ...fakeSession({}),
    files: { remove: async (p: string) => void removed.push(p) },
    openTransfer: async () => ({
      upload: (_l: string, r: string) => {
        sent.push(r)
        return o.hang ? new Promise<void>((_res, rej) => (release = () => rej(new Error('bridge_exit')))) : Promise.resolve()
      },
      mkdirs: async () => {},
      kill: async () => {
        killed++
        release?.()
      },
      close: async () => {}
    }),
    kill: async () => {}
  } as unknown as PcSession
  return { session, sent, removed, killed: () => killed }
}

const uploadSrc = join(results, 'upload-src')
mkdirSync(join(uploadSrc, 'sub'), { recursive: true })
writeFileSync(join(uploadSrc, 'a.txt'), 'aaa')
writeFileSync(join(uploadSrc, 'sub', 'b.txt'), 'bb')

type ProgressPost = { pcId: string; state: string; doneFiles: number; totalFiles: number }
const progressPosts = (worker: { posts: readonly { event: string; payload?: unknown }[] }) =>
  worker.posts.filter((p) => p.event === 'files.progress').map((p) => p.payload as ProgressPost)

test('올리는 중에 워커를 내리면(deactivate) 전송 브리지도 끝낸다', async () => {
  const u = uploadSession({ hang: true })
  main.configure({ openSession: async () => u.session })
  const worker = await mountWorker(main, { host: mockHost({ storage: devStorage }) })
  await worker.request('files.upload', { pcId: 'test-pc-01', local: uploadSrc, remote: 'C:\\R\\upload-src' })
  await waitFor(() => (u.sent.length > 0 ? true : undefined), 'upload started')
  assert.equal(u.killed(), 0)
  await worker.deactivate()
  assert.equal(u.killed(), 1)
})

test('files.upload 는 바로 돌아오고 진행을 files.progress 로 보내며 마지막은 done', async () => {
  const u = uploadSession({})
  main.configure({ openSession: async () => u.session })
  const worker = await mountWorker(main, { host: mockHost({ storage: devStorage }) })
  assert.deepEqual(await worker.request('files.upload', { pcId: 'test-pc-01', local: uploadSrc, remote: 'C:\\R\\upload-src' }), { ok: true, started: true })
  const last = await waitFor(() => progressPosts(worker).find((p) => p.state === 'done'), 'done post')
  assert.deepEqual([last.pcId, last.doneFiles, last.totalFiles], ['test-pc-01', 2, 2])
  assert.equal(u.sent.length, 2)
  await worker.deactivate()
})

test('파일이 많아도 진행 알림은 몰아 보내지 않고(0.25초 간격) 끝 상태 알림은 반드시 보낸다', async () => {
  const many = join(results, 'upload-many')
  mkdirSync(many, { recursive: true })
  for (let i = 0; i < 200; i++) writeFileSync(join(many, `f${i}.txt`), 'x')
  const u = uploadSession({})
  main.configure({ openSession: async () => u.session })
  const worker = await mountWorker(main, { host: mockHost({ storage: devStorage }) })
  await worker.request('files.upload', { pcId: 'test-pc-01', local: many, remote: 'C:\\R\\many' })
  const last = await waitFor(() => progressPosts(worker).find((p) => p.state === 'done'), 'done post')
  assert.equal(last.doneFiles, 200)
  assert.equal(u.sent.length, 200)
  assert.ok(progressPosts(worker).length <= 20, `알림 ${progressPosts(worker).length}개`)
  await worker.deactivate()
})

test('files.uploadCancel 은 진행 중 전송을 끊고 cancelled 를 보낸다', async () => {
  const u = uploadSession({ hang: true })
  main.configure({ openSession: async () => u.session })
  const worker = await mountWorker(main, { host: mockHost({ storage: devStorage }) })
  await worker.request('files.upload', { pcId: 'test-pc-01', local: uploadSrc, remote: 'C:\\R\\upload-src' })
  await waitFor(() => (u.sent.length ? true : undefined), 'first send')
  await worker.request('files.uploadCancel', { pcId: 'test-pc-01' })
  await waitFor(() => progressPosts(worker).find((p) => p.state === 'cancelled'), 'cancelled post')
  assert.equal(u.killed(), 1)
  assert.deepEqual(u.removed, [u.sent[0]])
  await worker.deactivate()
})

test('전송 연결을 여는 동안 누른 취소도 올리기를 멈춘다', async () => {
  const u = uploadSession({})
  let opened: (() => void) | null = null
  const slow = {
    ...u.session,
    openTransfer: async () => {
      await new Promise<void>((r) => (opened = r))
      return u.session.openTransfer()
    }
  } as PcSession
  main.configure({ openSession: async () => slow })
  const worker = await mountWorker(main, { host: mockHost({ storage: devStorage }) })
  const started = worker.request('files.upload', { pcId: 'test-pc-01', local: uploadSrc, remote: 'C:\\R\\slow' })
  await waitFor(() => (opened ? true : undefined), 'opening')
  await worker.request('files.uploadCancel', { pcId: 'test-pc-01' })
  ;(opened as unknown as () => void)()
  await started
  await waitFor(() => progressPosts(worker).find((p) => p.state === 'cancelled'), 'cancelled post')
  assert.equal(progressPosts(worker).some((p) => p.state === 'done'), false)
  assert.ok(u.sent.length < 2, `보낸 파일 ${u.sent.length}`)
  await worker.deactivate()
})

test('같은 PC 에 올리는 중이면 새 올리기를 거부한다', async () => {
  const u = uploadSession({ hang: true })
  main.configure({ openSession: async () => u.session })
  const worker = await mountWorker(main, { host: mockHost({ storage: devStorage }) })
  await worker.request('files.upload', { pcId: 'test-pc-01', local: uploadSrc, remote: 'C:\\R\\x' })
  await assert.rejects(worker.request('files.upload', { pcId: 'test-pc-01', local: uploadSrc, remote: 'C:\\R\\y' }), /올리는 중/)
  await worker.request('files.uploadCancel', { pcId: 'test-pc-01' })
  await waitFor(() => progressPosts(worker).find((p) => p.state === 'cancelled'), 'cancelled post')
  await worker.deactivate()
})

test('local.pick 은 개발PC 선택 창 결과를 돌려준다(취소면 null)', async () => {
  const asked: [string, string][] = []
  let answer: string | null = 'D:\\빌드\\out'
  main.configure({ pickLocal: async (mode, initial) => { asked.push([mode, initial]); return answer } })
  const worker = await mountWorker(main, { host: mockHost() })
  assert.deepEqual(await worker.request('local.pick', { mode: 'folder', initial: 'D:\\빌드' }), { path: 'D:\\빌드\\out' })
  answer = null
  assert.deepEqual(await worker.request('local.pick', { mode: 'file', initial: '' }), { path: null })
  assert.deepEqual(asked, [['folder', 'D:\\빌드'], ['file', '']])
  await worker.deactivate()
})

function configureWinRm(o: { state: () => string; set?: (on: boolean) => Promise<void> }) {
  main.configure({
    now: () => (t += 1000),
    sleep: async () => {},
    pollMs: 1,
    resultsRoot: async () => results,
    openSession: async () => fakeSession({}),
    devEnv: async () => ({ trustedHosts: '*', pwshPath: 'C:\\pwsh.exe', fileExists: () => true }),
    winRmState: async () => o.state() as never,
    setWinRm: async (on) => o.set?.(on)
  })
}

test('dev.winrmState 는 개발PC WinRM 서비스 상태를 돌려주고 pcs.list 행에는 WinRM 상태가 없다', async () => {
  let state = 'stopped'
  configureWinRm({ state: () => state })
  const worker = await mountWorker(main, { host: mockHost({ storage: devStorage }) })
  assert.deepEqual(await worker.request('dev.winrmState'), { winrm: 'stopped' })
  state = 'running'
  assert.deepEqual(await worker.request('dev.winrmState'), { winrm: 'running' })
  const list = (await worker.request('pcs.list')) as { id: string; winrm?: string }[]
  assert.deepEqual(list.map((p) => [p.id, 'winrm' in p]), [['test-pc-01', false]])
  await worker.deactivate()
})

test('pcs.winrm 은 켜기/끄기를 실행하고 다시 읽은 상태를 돌려준다', async () => {
  let state = 'stopped'
  const sets: boolean[] = []
  configureWinRm({ state: () => state, set: async (on) => { sets.push(on); state = on ? 'running' : 'stopped' } })
  const worker = await mountWorker(main, { host: mockHost() })
  assert.deepEqual(await worker.request('pcs.winrm', { on: true }), { ok: true, winrm: 'running' })
  assert.deepEqual(await worker.request('pcs.winrm', { on: false }), { ok: true, winrm: 'stopped' })
  assert.deepEqual(sets, [true, false])
  await worker.deactivate()
})

test('pcs.winrm 실행이 실패하면 그 문장으로 거부한다', async () => {
  configureWinRm({ state: () => 'stopped', set: async () => { throw new Error('WinRM 서비스: 관리자 권한 확인을 취소됨') } })
  const worker = await mountWorker(main, { host: mockHost() })
  await assert.rejects(worker.request('pcs.winrm', { on: true }), /WinRM 서비스: 관리자 권한 확인을 취소됨/)
  await worker.deactivate()
})

function holdSession(closes: string[], id = 'hold'): PcSession {
  let cancelled = false
  const giveUp = Date.now() + 5000
  return {
    ...fakeSession({}),
    executor: () =>
      ({
        start: async (cmd: Command) => ({ id: cmd.id }),
        poll: async () => (cancelled || Date.now() > giveUp ? { state: 'done', exitCode: -1, stdout: '', stderr: '' } : { state: 'running' }),
        cancel: async () => {
          cancelled = true
        },
        reboot: async () => {},
        waitReboot: async () => true
      }) as Executor,
    close: async () => {
      closes.push(id)
    }
  }
}

function gatedOpen(make: () => PcSession) {
  const waiters: (() => void)[] = []
  const gate = {
    opens: 0,
    fail: false,
    release: null as (() => void) | null
  }
  main.configure({
    now: () => (t += 1),
    sleep: () => new Promise((r) => setTimeout(r, 2)),
    pollMs: 1,
    openSession: async () => {
      gate.opens++
      await new Promise<void>((r) => {
        waiters.push(r)
        gate.release = () => {
          gate.release = null
          waiters.splice(0).forEach((w) => w())
        }
      })
      if (gate.fail) throw new Error('연결 실패')
      return make()
    }
  })
  return gate
}

const changedCount = (worker: { posts: { event: string }[] }) => worker.posts.filter((p) => p.event === 'pcs.changed').length

test('연결이 열리는 중 같은 PC 의 run.start·retryFrom·skip 은 거부되고 연결은 한 번만 열린다', async () => {
  const closes: string[] = []
  const gate = gatedOpen(() => holdSession(closes))
  const worker = await mountWorker(main, { host: mockHost({ storage: sshStorage() }) })
  const first = worker.request('run.start', { pcId: PC, setText: smoke }) as Promise<{ ok: boolean }>
  await waitFor(() => (gate.release ? true : undefined), 'opening')
  const second = (await Promise.race([
    worker.request('run.start', { pcId: PC, setText: smoke }),
    new Promise((r) => setTimeout(() => r({ ok: 'pending' }), 300))
  ])) as { ok: boolean; errors?: string[] }
  assert.equal(second.ok, false)
  assert.match(second.errors?.join(' ') ?? '', /이미 실행 중/)
  gate.release!()
  assert.equal((await first).ok, true)
  assert.equal(gate.opens, 1)
  await worker.request('run.stop', { pcId: PC })
  await waitFor(() => worker.posts.find((p) => p.event === 'run.finished'), 'finished')

  await worker.request('pcs.update', { id: PC, patch: {} })
  const again = worker.request('run.start', { pcId: PC, setText: smoke }) as Promise<{ ok: boolean }>
  await waitFor(() => (gate.release ? true : undefined), 'opening again')
  await assert.rejects(worker.request('run.retryFrom', { pcId: PC, id: 'c1' }), /실행 중/)
  await assert.rejects(worker.request('run.skip', { pcId: PC, id: 'c1' }), /실행 중/)
  gate.release!()
  assert.equal((await again).ok, true)
  await worker.request('run.stop', { pcId: PC })
  await waitFor(() => worker.posts.filter((p) => p.event === 'run.finished').length === 2 || undefined, 'finished again')
  await worker.deactivate()
})

test('연결이 열리는 중 pcs.list 는 그 PC 를 실행 중으로 보이고, 시작 중 표시를 잡을 때 pcs.changed 를 보낸다', async () => {
  const gate = gatedOpen(() => holdSession([]))
  const worker = await mountWorker(main, { host: mockHost({ storage: sshStorage() }) })
  const before = changedCount(worker)
  const started = worker.request('run.start', { pcId: PC, setText: smoke }) as Promise<{ ok: boolean }>
  await waitFor(() => (gate.release ? true : undefined), 'opening')
  const rows = (await worker.request('pcs.list')) as { id: string; running: boolean }[]
  assert.equal(rows.find((r) => r.id === PC)?.running, true)
  assert.ok(changedCount(worker) > before, '시작 중 표시를 잡을 때 pcs.changed 가 없다')
  gate.release!()
  await started
  await worker.request('run.stop', { pcId: PC })
  await waitFor(() => worker.posts.find((p) => p.event === 'run.finished'), 'finished')
  await worker.deactivate()
})

test('연결 실패로 끝난 run.start 는 시작 중 표시를 풀고 pcs.changed 를 보내며, 다시 run.start 할 수 있다', async () => {
  const gate = gatedOpen(() => holdSession([]))
  const worker = await mountWorker(main, { host: mockHost({ storage: sshStorage() }) })
  gate.fail = true
  const failed = worker.request('run.start', { pcId: PC, setText: smoke }) as Promise<{ ok: boolean }>
  await waitFor(() => (gate.release ? true : undefined), 'opening')
  const before = changedCount(worker)
  gate.release!()
  assert.equal((await failed).ok, false)
  assert.ok(changedCount(worker) > before, '시작 중 표시를 풀 때 pcs.changed 가 없다')
  const rows = (await worker.request('pcs.list')) as { id: string; running: boolean }[]
  assert.equal(rows.find((r) => r.id === PC)?.running, false)
  gate.fail = false
  const again = worker.request('run.start', { pcId: PC, setText: smoke }) as Promise<{ ok: boolean }>
  await waitFor(() => (gate.release ? true : undefined), 'opening again')
  gate.release!()
  assert.equal((await again).ok, true)
  await worker.request('run.stop', { pcId: PC })
  await waitFor(() => worker.posts.find((p) => p.event === 'run.finished'), 'finished')
  await worker.deactivate()
})

test('실행 중인 PC 의 pcs.test·pcs.update·pcs.remove 는 세션을 닫지 않고 거부되며, 실행이 끝나면 pcs.test 가 다시 연결한다', async () => {
  const closes: string[] = []
  main.configure({ now: () => (t += 1), sleep: () => new Promise((r) => setTimeout(r, 2)), pollMs: 1, openSession: async () => holdSession(closes) })
  const worker = await mountWorker(main, { host: mockHost({ storage: sshStorage() }) })
  assert.equal(((await worker.request('run.start', { pcId: PC, setText: smoke })) as { ok: boolean }).ok, true)
  const test1 = (await worker.request('pcs.test', { id: PC })) as { ok: boolean; message?: string }
  assert.equal(test1.ok, false)
  assert.match(test1.message ?? '', /실행 중/)
  await assert.rejects(worker.request('pcs.update', { id: PC, patch: { name: '바뀜' } }), /실행 중/)
  await assert.rejects(worker.request('pcs.remove', { id: PC }), /실행 중/)
  assert.deepEqual(closes, [])
  const rows = (await worker.request('pcs.list')) as { id: string; name: string }[]
  assert.equal(rows.find((r) => r.id === PC)?.name, 'SSH 테스트')
  await new Promise((r) => setTimeout(r, 30))
  assert.equal(((await worker.request('run.status', { pcId: PC })) as { state: string }).state, 'running')
  await worker.request('run.stop', { pcId: PC })
  const done = await waitFor(() => worker.posts.find((p) => p.event === 'run.finished'), 'finished')
  assert.equal((done.payload as { run: { state: string } }).run.state, 'cancelled')
  assert.equal(((await worker.request('pcs.test', { id: PC })) as { ok: boolean }).ok, true)
  assert.deepEqual(closes, ['hold'])
  await worker.deactivate()
})

test('pcs.test 는 연결 실패를 kind·message 로 돌려준다(ConnectFailure 는 그 kind, 그 밖은 error)', async () => {
  main.configure({ openSession: async () => { throw new ConnectFailure('auth', '거부됨') } })
  const worker = await mountWorker(main, { host: mockHost({ storage: sshStorage() }) })
  const auth = (await worker.request('pcs.test', { id: PC })) as { ok: boolean; kind: string; message: string }
  assert.equal(auth.ok, false)
  assert.equal(auth.kind, 'auth')
  assert.match(auth.message, /거부됨/)
  await worker.deactivate()
  main.configure({ openSession: async () => { throw new Error('그 밖의 실패') } })
  const other = await mountWorker(main, { host: mockHost({ storage: sshStorage() }) })
  assert.deepEqual(await other.request('pcs.test', { id: PC }), { ok: false, kind: 'error', message: '그 밖의 실패' })
  await other.deactivate()
})

test('pcs.forgetHostKey 는 SSH PC 의 호스트와 <home>\\.ssh\\known_hosts 로 지우고 removed 를 돌려준다', async () => {
  const calls: [string, string][] = []
  main.configure({
    homeDir: () => 'C:\\Users\\tester',
    forgetHostKey: async (host, path) => {
      calls.push([host, path])
      return { removed: true }
    }
  })
  const worker = await mountWorker(main, { host: mockHost({ storage: sshStorage() }) })
  assert.deepEqual(await worker.request('pcs.forgetHostKey', { id: PC }), { ok: true, removed: true })
  assert.deepEqual(calls, [['test-ssh', join('C:\\Users\\tester', '.ssh', 'known_hosts')]])
  await worker.deactivate()
})

test('pcs.forgetHostKey 는 WinRM PC 를 지우지 않고 거부한다', async () => {
  const calls: string[] = []
  main.configure({ forgetHostKey: async (host) => (calls.push(host), { removed: true }) })
  const worker = await mountWorker(main, { host: mockHost({ storage: devStorage }) })
  await assert.rejects(worker.request('pcs.forgetHostKey', { id: 'test-pc-01' }), /SSH/)
  assert.deepEqual(calls, [])
  await worker.deactivate()
})

test('실행 중인 PC 의 pcs.forgetHostKey 는 지우지 않고 거부한다', async () => {
  const calls: string[] = []
  main.configure({
    now: () => (t += 1),
    sleep: () => new Promise((r) => setTimeout(r, 2)),
    pollMs: 1,
    openSession: async () => holdSession([]),
    forgetHostKey: async (host) => (calls.push(host), { removed: true })
  })
  const worker = await mountWorker(main, { host: mockHost({ storage: sshStorage() }) })
  assert.equal(((await worker.request('run.start', { pcId: PC, setText: smoke })) as { ok: boolean }).ok, true)
  await assert.rejects(worker.request('pcs.forgetHostKey', { id: PC }), /실행 중/)
  assert.deepEqual(calls, [])
  await worker.request('run.stop', { pcId: PC })
  await waitFor(() => worker.posts.find((p) => p.event === 'run.finished'), 'finished')
  await worker.deactivate()
})

test('연결을 여는 중에 같은 PC 연결을 또 부르면 연결은 한 번만 열리고 같은 연결을 쓴다', async () => {
  const gate = gatedOpen(() => holdSession([]))
  const worker = await mountWorker(main, { host: mockHost({ storage: sshStorage() }) })
  const started = worker.request('run.start', { pcId: PC, setText: smoke }) as Promise<{ ok: boolean }>
  await waitFor(() => (gate.release ? true : undefined), 'opening')
  const read = worker.request('logs.read', { pcId: PC, path: 'C:\\x.log' })
  await new Promise((r) => setTimeout(r, 20))
  gate.release!()
  await read
  assert.equal((await started).ok, true)
  assert.equal(gate.opens, 1)
  await worker.request('run.stop', { pcId: PC })
  await waitFor(() => worker.posts.find((p) => p.event === 'run.finished'), 'finished')
  await worker.deactivate()
})

const threePcs = () => ({
  pcs: ['pc-a', 'pc-b', 'pc-c'].map((id, i) => ({ id, name: `PC ${i + 1}`, host: id, user: 'tester', workDir: 'C:\\RemotePs', transport: 'ssh', keyPath: 'C:\\k' }))
})

test('pcs.connectAll 은 모든 PC 연결을 열고, 한 PC 실패는 그 PC 결과에만 남는다', async () => {
  const opens: string[] = []
  main.configure({
    openSession: async (pc) => {
      opens.push(pc.id)
      if (pc.id === 'pc-b') throw new ConnectFailure('unreachable', '응답 없음')
      return fakeSession({})
    }
  })
  const worker = await mountWorker(main, { host: mockHost({ storage: threePcs() }) })
  const r = (await worker.request('pcs.connectAll')) as { id: string; ok: boolean; kind?: string; message?: string }[]
  assert.deepEqual(r.map((x) => [x.id, x.ok, x.kind]), [['pc-a', true, undefined], ['pc-b', false, 'unreachable'], ['pc-c', true, undefined]])
  assert.match(r[1].message ?? '', /응답 없음/)
  assert.deepEqual([...opens].sort(), ['pc-a', 'pc-b', 'pc-c'])
  const rows = (await worker.request('pcs.list')) as { id: string; connected: boolean }[]
  assert.deepEqual(rows.map((x) => [x.id, x.connected]), [['pc-a', true], ['pc-b', false], ['pc-c', true]])
  await worker.deactivate()
})

test('pcs.connectAll 은 이미 열린 연결을 다시 열지도 닫지도 않는다', async () => {
  const opens: string[] = []
  const closes: string[] = []
  main.configure({
    openSession: async (pc) => {
      opens.push(pc.id)
      return { ...fakeSession({}), close: async () => { closes.push(pc.id) } }
    }
  })
  const worker = await mountWorker(main, { host: mockHost({ storage: threePcs() }) })
  await worker.request('logs.read', { pcId: 'pc-a', path: 'C:\\x.log' })
  const r = (await worker.request('pcs.connectAll')) as { id: string; ok: boolean }[]
  assert.equal(r.every((x) => x.ok), true)
  assert.deepEqual([...opens].sort(), ['pc-a', 'pc-b', 'pc-c'])
  assert.deepEqual(closes, [])
  await worker.deactivate()
})

test('워커를 내리면(deactivate) 열린 원격 연결의 브리지 프로세스를 바로 끝낸다 — 정상 종료를 기다리면 Orca 의 2초 한도를 넘겨 ssh.exe 가 고아로 남는다', async () => {
  const kills: string[] = []
  const closes: string[] = []
  main.configure({
    now: () => (t += 1),
    sleep: async () => {},
    pollMs: 1,
    openSession: async (pc) => ({
      ...fakeSession({}),
      close: async () => {
        closes.push(pc.id)
        await new Promise((r) => setTimeout(r, 60_000))
      },
      kill: async () => {
        kills.push(pc.id)
      }
    })
  })
  const worker = await mountWorker(main, { host: mockHost({ storage: sshStorage() }) })
  assert.equal(((await worker.request('pcs.test', { id: PC })) as { ok: boolean }).ok, true)
  assert.deepEqual(kills, [])
  const started = Date.now()
  await worker.deactivate()
  assert.deepEqual([kills, closes], [[PC], []])
  assert.ok(Date.now() - started < 2000, `deactivate ${Date.now() - started}ms`)
})

test('연결하면 pcs.list 에 스마트 앱 컨트롤 상태가 실리고, 연결이 닫히면 빠진다', async () => {
  main.configure({ now: () => (t += 1), sleep: async () => {}, pollMs: 1, openSession: async () => ({ ...fakeSession({}), smartAppControl: async () => 'on' }) })
  const worker = await mountWorker(main, { host: mockHost({ storage: sshStorage() }) })
  const sac = async () => ((await worker.request('pcs.list')) as { id: string; smartAppControl?: string }[]).find((r) => r.id === PC)?.smartAppControl
  assert.equal(await sac(), undefined)
  assert.equal(((await worker.request('pcs.test', { id: PC })) as { ok: boolean }).ok, true)
  assert.equal(await sac(), 'on')
  await worker.request('pcs.update', { id: PC, patch: {} })
  assert.equal(await sac(), undefined)
  await worker.deactivate()
})

test('스마트 앱 컨트롤 읽기가 실패해도 연결은 성공하고 상태는 unknown 이다', async () => {
  main.configure({
    now: () => (t += 1),
    sleep: async () => {},
    pollMs: 1,
    openSession: async () => ({
      ...fakeSession({}),
      smartAppControl: async () => {
        throw new Error('레지스트리 읽기 실패')
      }
    })
  })
  const worker = await mountWorker(main, { host: mockHost({ storage: sshStorage() }) })
  assert.equal(((await worker.request('pcs.test', { id: PC })) as { ok: boolean }).ok, true)
  const row = ((await worker.request('pcs.list')) as { id: string; connected: boolean; smartAppControl?: string }[]).find((r) => r.id === PC)
  assert.deepEqual([row?.connected, row?.smartAppControl], [true, 'unknown'])
  await worker.deactivate()
})

function sacToggleSession(result: (on: boolean) => 'on' | 'eval' | 'off', calls: boolean[]): PcSession {
  return {
    ...fakeSession({}),
    smartAppControl: async () => 'eval',
    setSmartAppControl: async (on: boolean) => {
      calls.push(on)
      return result(on)
    }
  }
}

type SacToggle = { ok: boolean; smartAppControl?: string; applied?: boolean; message?: string }
const sacOf = async (worker: { request(m: string, d?: unknown): Promise<unknown> }) =>
  ((await worker.request('pcs.list')) as { id: string; smartAppControl?: string }[]).find((r) => r.id === PC)?.smartAppControl

test('pcs.smartAppControl 은 연결된 PC 의 상태를 바꾸고 다시 읽은 상태로 pcs.list 를 갱신한다 — 요청한 상태면 applied', async () => {
  const calls: boolean[] = []
  main.configure({ now: () => (t += 1), sleep: async () => {}, pollMs: 1, openSession: async () => sacToggleSession((on) => (on ? 'on' : 'off'), calls) })
  const worker = await mountWorker(main, { host: mockHost({ storage: sshStorage() }) })
  assert.equal(((await worker.request('pcs.test', { id: PC })) as { ok: boolean }).ok, true)
  assert.equal(await sacOf(worker), 'eval')
  const changedBefore = worker.posts.filter((p) => p.event === 'pcs.changed').length
  const off = (await worker.request('pcs.smartAppControl', { id: PC, on: false })) as SacToggle
  assert.deepEqual([off.ok, off.smartAppControl, off.applied, off.message], [true, 'off', true, undefined])
  assert.equal(await sacOf(worker), 'off')
  assert.ok(worker.posts.filter((p) => p.event === 'pcs.changed').length > changedBefore, 'pcs.changed 를 게시해야 한다')
  const on = (await worker.request('pcs.smartAppControl', { id: PC, on: true })) as SacToggle
  assert.deepEqual([on.ok, on.smartAppControl, on.applied], [true, 'on', true])
  assert.deepEqual(calls, [false, true])
  await worker.deactivate()
})

test('pcs.smartAppControl 뒤 실제 상태가 요청과 다르면 applied:false 와 재부팅·빌드 안내를 내고 실제 상태를 싣는다', async () => {
  const calls: boolean[] = []
  main.configure({ now: () => (t += 1), sleep: async () => {}, pollMs: 1, openSession: async () => sacToggleSession(() => 'off', calls) })
  const worker = await mountWorker(main, { host: mockHost({ storage: sshStorage() }) })
  await worker.request('pcs.test', { id: PC })
  const r = (await worker.request('pcs.smartAppControl', { id: PC, on: true })) as SacToggle
  assert.deepEqual([r.ok, r.smartAppControl, r.applied], [true, 'off', false])
  assert.match(r.message ?? '', /재부팅/)
  assert.equal(await sacOf(worker), 'off')
  await worker.deactivate()
})

test('pcs.smartAppControl 쓰기가 실패해도 상태를 다시 읽어 pcs.list 를 갱신하고 ok:false 와 오류를 낸다', async () => {
  let state: 'eval' | 'off' = 'eval'
  main.configure({
    now: () => (t += 1),
    sleep: async () => {},
    pollMs: 1,
    openSession: async () => ({
      ...fakeSession({}),
      smartAppControl: async () => state,
      setSmartAppControl: async () => {
        state = 'off'
        throw new Error('CiTool 시간 초과')
      }
    })
  })
  const worker = await mountWorker(main, { host: mockHost({ storage: sshStorage() }) })
  await worker.request('pcs.test', { id: PC })
  const r = (await worker.request('pcs.smartAppControl', { id: PC, on: false })) as SacToggle
  assert.equal(r.ok, false)
  assert.match(r.message ?? '', /CiTool 시간 초과/)
  assert.equal(await sacOf(worker), 'off')
  await worker.deactivate()
})

test('pcs.smartAppControl 은 연결되지 않은 PC 면 새로 연결하지 않고 거부한다', async () => {
  const calls: boolean[] = []
  let opens = 0
  main.configure({
    now: () => (t += 1),
    sleep: async () => {},
    pollMs: 1,
    openSession: async () => {
      opens++
      return sacToggleSession((on) => (on ? 'on' : 'off'), calls)
    }
  })
  const worker = await mountWorker(main, { host: mockHost({ storage: sshStorage() }) })
  const r = (await worker.request('pcs.smartAppControl', { id: PC, on: false })) as SacToggle
  assert.equal(r.ok, false)
  assert.match(r.message ?? '', /연결/)
  assert.deepEqual([opens, calls], [0, []])
  await worker.deactivate()
})

test('pcs.smartAppControl 은 실행 중인 PC 면 거부하고 상태를 바꾸지 않는다', async () => {
  const calls: boolean[] = []
  let finish = false
  main.configure({
    now: () => (t += 1),
    sleep: () => new Promise((r) => setTimeout(r, 2)),
    pollMs: 1,
    resultsRoot: async () => results,
    openSession: async () => ({
      ...sacToggleSession((on) => (on ? 'on' : 'off'), calls),
      executor: () =>
        ({
          start: async (cmd: Command) => ({ id: cmd.id }),
          poll: async () => (finish ? { state: 'done', exitCode: 0, stdout: '', stderr: '' } : { state: 'running' }),
          cancel: async () => {
            finish = true
          },
          reboot: async () => {},
          waitReboot: async () => true
        }) as Executor
    })
  })
  const worker = await mountWorker(main, { host: mockHost({ storage: sshStorage() }) })
  try {
    assert.equal(((await worker.request('run.start', { pcId: PC, setText: smoke })) as { ok: boolean }).ok, true)
    const r = (await worker.request('pcs.smartAppControl', { id: PC, on: false })) as SacToggle
    assert.equal(r.ok, false)
    assert.match(r.message ?? '', /실행 중/)
    assert.deepEqual(calls, [])
  } finally {
    finish = true
    await waitFor(() => worker.posts.find((p) => p.event === 'run.finished'), 'finished')
    await worker.deactivate()
  }
})

function sacRunSession(state: 'on' | 'eval' | 'off', started: string[]): PcSession {
  return {
    ...fakeSession({}),
    smartAppControl: async () => state,
    executor: () =>
      ({
        start: async (cmd: Command) => {
          started.push(cmd.id)
          return { id: cmd.id }
        },
        poll: async () => ({ state: 'done', exitCode: 0, stdout: '', stderr: '' }),
        cancel: async () => {},
        reboot: async () => {},
        waitReboot: async () => true
      }) as Executor
  }
}

test('스마트 앱 컨트롤이 켜진 PC 의 run.start 는 확인 표시 없이 거부되고 명령을 시작하지 않으며, 표시가 있으면 시작한다', async () => {
  const started: string[] = []
  main.configure({ now: () => (t += 1), sleep: async () => {}, pollMs: 1, resultsRoot: async () => results, openSession: async () => sacRunSession('on', started) })
  const worker = await mountWorker(main, { host: mockHost({ storage: sshStorage() }) })
  const refused = (await worker.request('run.start', { pcId: PC, setText: smoke })) as { ok: boolean; smartAppControl?: string; errors?: string[] }
  assert.deepEqual([refused.ok, refused.smartAppControl], [false, 'on'])
  assert.match(refused.errors?.join(' ') ?? '', /스마트 앱 컨트롤/)
  assert.equal(await worker.request('run.status', { pcId: PC }), null)
  assert.deepEqual(started, [])
  const allowed = (await worker.request('run.start', { pcId: PC, setText: smoke, allowSmartAppControl: true })) as { ok: boolean }
  assert.equal(allowed.ok, true)
  await waitFor(() => worker.posts.find((p) => p.event === 'run.finished'), 'finished')
  assert.ok(started.length > 0, '표시가 있으면 명령이 시작돼야 한다')
  await worker.deactivate()
})

test('스마트 앱 컨트롤이 평가·끔인 PC 의 run.start 는 표시 없이 시작한다', async () => {
  for (const state of ['eval', 'off'] as const) {
    const started: string[] = []
    main.configure({ now: () => (t += 1), sleep: async () => {}, pollMs: 1, resultsRoot: async () => results, openSession: async () => sacRunSession(state, started) })
    const worker = await mountWorker(main, { host: mockHost({ storage: sshStorage() }) })
    assert.equal(((await worker.request('run.start', { pcId: PC, setText: smoke })) as { ok: boolean }).ok, true, state)
    await waitFor(() => worker.posts.find((p) => p.event === 'run.finished'), `finished ${state}`)
    assert.ok(started.length > 0, state)
    await worker.deactivate()
  }
})

test('정리', () => {
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
})
