import type { OrcaWorkerApi } from 'orca/worker'
import { readFileSync } from 'node:fs'
import { mkdir, readdir, unlink } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { effectiveRemoteDir, isRunAs, parseSet, RUN_AS, runKey, withRunAs, type Command, type CommandSet, type RunAs } from './domain/commandSet'
import { Runner, type RunState } from './domain/runner'
import {
  missingDevSetup,
  openFolder,
  readDevEnv,
  readWinRmState,
  runDevSetup,
  setWinRm,
  SETUP_DIR,
  type DevEnv,
  type DevSetupItem,
  type ServiceState
} from './infra/devSetup'
import {
  appendCapped,
  appendRecord,
  chunkLines,
  CONSOLE_MAX_CHARS,
  CONSOLE_MAX_HISTORY,
  CONSOLE_MAX_LINES,
  errorLine,
  inputLine,
  onceResultLines,
  remoteResultLines,
  type ConsoleLine
} from './domain/consoleLog'
import { docOpenGate, splitRemote } from './domain/remoteFolder'
import { viewCopyPath, writeViewCopy } from './infra/docView'
import { writeHelpCopy } from './infra/helpDoc'
import { forgetHostKey } from './infra/knownHosts'
import { pickLocalPath, type PickMode } from './infra/localPicker'
import { UploadJob, type UploadProgress } from './infra/upload'
import { PcStore, type PcInfo, type PcInput } from './infra/pcStore'
import { defaultResultsRoot, makeRunId, ResultStore } from './infra/results'
import { ConnectFailure } from './infra/remote'
import { openPcSession, type PcSession } from './infra/sessions'
import type { SacState } from './infra/smartAppControl'
import { buildTerminalCommand } from './infra/terminalCommand'

const UPLOAD_POST_MS = 250

const manifest = JSON.parse(readFileSync(new URL('../orca-plugin.json', import.meta.url), 'utf8')) as { version: string }

export interface Deps {
  now: () => number
  sleep: (ms: number) => Promise<void>
  pollMs: number
  resultsRoot: () => Promise<string>
  openSession: (pc: PcInfo, password: string | null) => Promise<PcSession>
  devEnv: () => Promise<DevEnv>
  runDevSetup: (pc: PcInfo, items: DevSetupItem[]) => Promise<void>
  openFolder: (path: string) => void
  winRmState: () => Promise<ServiceState>
  setWinRm: (on: boolean) => Promise<void>
  homeDir: () => string
  forgetHostKey: (host: string, knownHostsPath: string) => Promise<{ removed: boolean }>
  pickLocal: (mode: PickMode, initial: string) => Promise<string | null>
}

let overrides: Partial<Deps> = {}

export function configure(d: Partial<Deps>): void {
  overrides = d
}

const DEV_ENV_TTL_MS = 5_000
const SKIP_DIRS = new Set(['node_modules', 'bin', 'obj', 'packages'])
const MAX_DEPTH = 5

async function findSets(root: string, dir = root, depth = 0, out: string[] = []): Promise<string[]> {
  if (depth > MAX_DEPTH) return out
  for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    if (e.isDirectory()) {
      if (!e.name.startsWith('.') && !SKIP_DIRS.has(e.name)) await findSets(root, join(dir, e.name), depth + 1, out)
    } else if (e.name.toLowerCase().endsWith('.remoteps')) {
      out.push(relative(root, join(dir, e.name)).split(sep).join('/'))
    }
  }
  return out
}

const PLUGIN_ROOT = fileURLToPath(new URL('..', import.meta.url))

function isPluginFile(workspaceRoot: string, path: string): boolean {
  const r = relative(PLUGIN_ROOT, join(workspaceRoot, path))
  return !r.startsWith('..') && !isAbsolute(r)
}

const historyKey = (pcId: string) => `consoleHistory:${pcId}`

interface ConsoleLog {
  lines: ConsoleLine[]
  prompt: string
  seq: number
}

interface RunEntry {
  pc: PcInfo
  set: CommandSet
  setKey: string
  runId: string
  runner: Runner
  collectDir: string
}

export interface RunView extends RunState {
  runId: string
  pcId: string
  setName: string
  setKey: string
  steps: (RunState['steps'][number] & { name: string })[]
}

const STATE_LABEL: Record<RunState['state'], string> = {
  idle: '대기',
  running: '실행 중',
  stopped: '멈춤',
  completed: '완료',
  cancelled: '중지'
}

export default function activate(orca: OrcaWorkerApi): void {
  const deps: Deps = {
    now: Date.now,
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    pollMs: 1000,
    resultsRoot: async () => {
      const configured = (await orca.settings.get('resultsDir')) as string | undefined
      return configured && configured.trim() ? configured.trim() : defaultResultsRoot(process.env, homedir())
    },
    openSession: (pc, password) => openPcSession(pc, password, (line) => orca.log(line)),
    devEnv: () => readDevEnv(),
    runDevSetup: (pc, items) => runDevSetup(pc, items),
    openFolder,
    winRmState: readWinRmState,
    setWinRm: (on) => setWinRm(on),
    homeDir: homedir,
    forgetHostKey: (host, knownHostsPath) => forgetHostKey(host, knownHostsPath),
    pickLocal: (mode, initial) => pickLocalPath(mode, initial),
    ...overrides
  }
  const pcs = new PcStore(orca.storage as never, orca.secrets)
  const sessions = new Map<string, PcSession>()
  const opening = new Map<string, Promise<PcSession>>()
  const sacStates = new Map<string, SacState>()
  const runs = new Map<string, RunEntry>()
  const userConsoles = new Map<string, { cancel: () => Promise<void>; stopped: boolean }>()
  const consoleLogs = new Map<string, ConsoleLog>()
  const consoleRuns = new Map<string, number>()
  const histories = new Map<string, Promise<string[]>>()
  const historyWrites = new Map<string, Promise<void>>()
  const uploads = new Map<string, UploadJob | null>()
  closeAllSessions = async () => {
    const open = [...sessions.values()]
    sessions.clear()
    const jobs = [...uploads.values()].filter((j): j is UploadJob => j !== null)
    await Promise.all([...jobs.map((j) => j.cancel().catch(() => undefined)), ...open.map((s) => s.kill().catch(() => undefined))])
  }
  const cancelRequested = new Set<string>()
  const starting = new Set<string>()

  function busy(pcId: string): boolean {
    return starting.has(pcId) || runs.get(pcId)?.runner.state.state === 'running'
  }

  function requireNotBusy(pcId: string, what: string): void {
    if (busy(pcId)) throw new Error(`실행 중에는 ${what} 할 수 없다 — 실행이 끝나거나 중지한 뒤 다시 한다`)
  }

  async function requirePc(pcId: string): Promise<PcInfo> {
    const pc = await pcs.get(pcId)
    if (!pc) throw new Error(`PC ${pcId} 가 없다`)
    return pc
  }

  async function workspaceOf(workspaceId?: string) {
    const id = workspaceId ?? (await orca.host.call('workspace.readContext', {}))?.workspaceId
    if (!id) return { id: null, ws: undefined }
    const { workspaces } = await orca.host.call('workspace.list', {})
    return { id, ws: workspaces.find((w) => w.id === id) }
  }

  async function openNew(pcId: string): Promise<PcSession> {
    const pc = await requirePc(pcId)
    const s = await deps.openSession(pc, await pcs.password(pc.id))
    sacStates.set(pcId, await s.smartAppControl().catch((e: Error): SacState => {
      orca.log(`스마트 앱 컨트롤 읽기 실패 ${pcId}: ${e.message}`)
      return 'unknown'
    }))
    sessions.set(pcId, s)
    orca.panels.post('pcs.changed', { pcId })
    return s
  }

  async function session(pcId: string): Promise<PcSession> {
    const existing = sessions.get(pcId) ?? opening.get(pcId)
    if (existing) return existing
    const pending = openNew(pcId)
    opening.set(pcId, pending)
    try {
      return await pending
    } finally {
      opening.delete(pcId)
    }
  }

  function connectFailure(e: unknown): { ok: false; kind: string; message: string } {
    if (e instanceof ConnectFailure) return { ok: false, kind: e.kind, message: e.message }
    return { ok: false, kind: 'error', message: (e as Error).message }
  }

  async function dropSession(pcId: string): Promise<void> {
    await opening.get(pcId)?.catch(() => undefined)
    const s = sessions.get(pcId)
    if (!s) return
    sessions.delete(pcId)
    sacStates.delete(pcId)
    orca.panels.post('pcs.changed', { pcId })
    await s.close().catch(() => undefined)
  }

  function view(e: RunEntry): RunView {
    return {
      ...e.runner.state,
      runId: e.runId,
      pcId: e.pc.id,
      setName: e.set.name,
      setKey: e.setKey,
      steps: e.runner.state.steps.map((s, i) => ({ ...s, name: e.set.commands[i].name }))
    }
  }

  function counts(e: RunEntry) {
    const steps = e.runner.state.steps.filter((s) => s.status !== 'disabled')
    return {
      total: steps.length,
      passed: steps.filter((s) => s.status === 'passed').length,
      failed: steps.filter((s) => s.status === 'failed').length
    }
  }

  async function updateStatusBar(e: RunEntry): Promise<void> {
    const c = counts(e)
    const state = e.runner.state.state
    const tone = state === 'running' ? 'accent' : state === 'completed' && c.failed === 0 ? 'success' : state === 'idle' ? 'neutral' : 'warning'
    await orca.host
      .call('statusBar.update', { id: 'remote-ps-status', text: `${e.pc.name} · ${c.passed}/${c.total} ${STATE_LABEL[state]}`, tone })
      .catch((err: Error) => orca.log(`statusBar.update: ${err.message}`))
  }

  async function finish(e: RunEntry): Promise<void> {
    const v = view(e)
    const store = new ResultStore(await deps.resultsRoot())
    const record = await store.write({
      runId: e.runId,
      pcId: e.pc.id,
      pcName: e.pc.name,
      host: e.pc.host,
      setName: e.set.name,
      state: v.state,
      startedAt: v.startedAt,
      endedAt: v.endedAt,
      steps: v.steps.map((s, i) => ({ ...s, kind: e.set.commands[i].kind }))
    })
    const c = counts(e)
    await orca.host
      .call('notifications.show', { title: `원격 명령 · ${e.set.name}`, body: `${e.pc.name}: ${STATE_LABEL[v.state]} — 통과 ${c.passed} · 실패 ${c.failed} / ${c.total}` })
      .catch((err: Error) => orca.log(`notifications.show: ${err.message}`))
    await updateStatusBar(e)
    orca.panels.post('run.finished', { pcId: e.pc.id, run: view(e), dir: record.dir })
  }

  function launch(e: RunEntry, go: () => Promise<void>): void {
    void go()
      .then(() => finish(e))
      .catch((err: Error) => {
        orca.log(`run ${e.runId} 실패: ${err.stack ?? err.message}`)
        orca.panels.post('run.error', { pcId: e.pc.id, runId: e.runId, message: err.message })
      })
  }

  function requireIdleRun(pcId: string): RunEntry {
    const e = runs.get(pcId)
    if (!e) throw new Error('이 PC 에 실행 기록이 없다')
    if (busy(pcId)) throw new Error('실행 중이다')
    return e
  }

  orca.panels.handle('ping', async () => ({
    version: manifest.version,
    root: resolve(PLUGIN_ROOT),
    llmDoc: join(PLUGIN_ROOT, 'docs', 'llm.md')
  }))

  let devEnvCache: { at: number; env: Promise<DevEnv> } | null = null
  function cachedDevEnv(): Promise<DevEnv> {
    const now = deps.now()
    if (!devEnvCache || now - devEnvCache.at >= DEV_ENV_TTL_MS) devEnvCache = { at: now, env: deps.devEnv() }
    return devEnvCache.env
  }

  orca.panels.handle('pcs.list', async () => {
    const env = await cachedDevEnv()
    return (await pcs.list()).map((p) => ({
      ...p,
      connected: sessions.has(p.id),
      ...(sacStates.has(p.id) ? { smartAppControl: sacStates.get(p.id) } : {}),
      running: busy(p.id),
      devSetup: missingDevSetup(p, env)
    }))
  })
  orca.panels.handle('dev.winrmState', async () => ({ winrm: await deps.winRmState() }))
  orca.panels.handle('pcs.winrm', async ({ on }: { on: boolean }) => {
    await deps.setWinRm(on)
    return { ok: true, winrm: await deps.winRmState() }
  })
  orca.panels.handle('pcs.smartAppControl', async ({ id, on }: { id: string; on: boolean }) => {
    if (busy(id)) return { ok: false, message: '실행 중에는 스마트 앱 컨트롤을 바꿀 수 없다 — 실행이 끝나거나 중지한 뒤 다시 한다' }
    const s = sessions.get(id)
    if (!s) return { ok: false, message: '연결된 PC 가 아니다 — 먼저 연결한다' }
    let state: SacState
    try {
      state = await s.setSmartAppControl(on)
    } catch (e) {
      sacStates.set(id, await s.smartAppControl().catch((): SacState => 'unknown'))
      orca.panels.post('pcs.changed', { pcId: id })
      return { ok: false, message: `스마트 앱 컨트롤을 바꾸지 못했다 — ${(e as Error).message}` }
    }
    sacStates.set(id, state)
    orca.panels.post('pcs.changed', { pcId: id })
    if (state === (on ? 'on' : 'off')) return { ok: true, smartAppControl: state, applied: true }
    return {
      ok: true,
      smartAppControl: state,
      applied: false,
      message: '요청한 상태가 바로 적용되지 않았다 — 재부팅 뒤 적용되거나, 이 Windows 빌드에서는 다시 켜지지 않을 수 있다'
    }
  })
  orca.panels.handle('pcs.devSetup', async ({ id }: { id: string }) => {
    const pc = await requirePc(id)
    devEnvCache = null
    const missing = missingDevSetup(pc, await deps.devEnv())
    if (missing.length) await deps.runDevSetup(pc, missing)
    return { ok: true, devSetup: missingDevSetup(pc, await deps.devEnv()) }
  })
  orca.panels.handle('local.pick', async ({ mode, initial }: { mode: PickMode; initial?: string }) => ({
    path: await deps.pickLocal(mode === 'folder' ? 'folder' : 'file', initial ?? '')
  }))
  orca.panels.handle('pcs.defaultKeyPath', async () => ({ path: join(deps.homeDir(), '.ssh', 'remote-ps_ed25519') }))
  orca.panels.handle('setup.openFolder', async () => {
    deps.openFolder(SETUP_DIR)
    return { ok: true, path: SETUP_DIR }
  })
  orca.panels.handle('results.openFolder', async () => {
    const path = await deps.resultsRoot()
    await mkdir(path, { recursive: true })
    deps.openFolder(path)
    return { ok: true, path }
  })
  orca.panels.handle('pcs.add', async ({ pc, password }: { pc: PcInput; password?: string }) => {
    const added = await pcs.add(pc, password ?? '')
    orca.panels.post('pcs.changed', { pcId: added.id })
    return added
  })
  orca.panels.handle('pcs.update', async ({ id, patch, password }: { id: string; patch: Partial<PcInput>; password?: string }) => {
    requireNotBusy(id, 'PC 를 수정')
    await dropSession(id)
    const updated = await pcs.update(id, patch, password)
    orca.panels.post('pcs.changed', { pcId: id })
    return updated
  })
  orca.panels.handle('pcs.remove', async ({ id }: { id: string }) => {
    requireNotBusy(id, 'PC 를 삭제')
    await dropSession(id)
    await pcs.remove(id)
    consoleLogs.delete(id)
    await forget(id)
    orca.panels.post('pcs.changed', { pcId: id })
    return { ok: true }
  })
  orca.panels.handle('pcs.connectAll', async () =>
    Promise.all(
      (await pcs.list()).map(async (p) => {
        try {
          await session(p.id)
          return { id: p.id, ok: true }
        } catch (e) {
          return { id: p.id, ...connectFailure(e) }
        }
      })
    )
  )
  orca.panels.handle('pcs.test', async ({ id }: { id: string }) => {
    if (busy(id)) return { ok: false, kind: 'error', message: '실행 중에는 연결 확인을 할 수 없다 — 실행이 끝나거나 중지한 뒤 다시 한다' }
    await dropSession(id)
    try {
      await session(id)
      return { ok: true }
    } catch (e) {
      return connectFailure(e)
    }
  })

  orca.panels.handle('pcs.forgetHostKey', async ({ id }: { id: string }) => {
    const pc = await requirePc(id)
    if (pc.transport !== 'ssh') throw new Error(`${pc.name} 은 SSH PC 가 아니라 지울 호스트 키 기록이 없다`)
    requireNotBusy(id, '호스트 키 기록 지우기를')
    const { removed } = await deps.forgetHostKey(pc.host, join(deps.homeDir(), '.ssh', 'known_hosts'))
    return { ok: true, removed }
  })
  orca.panels.handle('run.start', async ({ pcId, setText, allowSmartAppControl, runAs }: { pcId: string; setText: string; allowSmartAppControl?: boolean; runAs?: unknown }) => {
    if (runAs !== undefined && !isRunAs(runAs)) return { ok: false, errors: [`runAs 는 ${RUN_AS.join('|')} 중 하나여야 한다 (받은 값 ${JSON.stringify(runAs)})`] }
    const parsed = parseSet(setText)
    if (!parsed.ok) return { ok: false, errors: parsed.errors }
    const set = runAs === undefined ? parsed.set : withRunAs(parsed.set, runAs)
    if (busy(pcId)) return { ok: false, errors: ['이 PC 에서 이미 실행 중이다'] }
    starting.add(pcId)
    orca.panels.post('pcs.changed', { pcId })
    try {
      const pc = await requirePc(pcId)
      let s: PcSession
      try {
        s = await session(pcId)
      } catch (e) {
        return { ok: false, errors: [(e as Error).message] }
      }
      if (sacStates.get(pcId) === 'on' && !allowSmartAppControl) {
        return { ok: false, smartAppControl: 'on', errors: [`${pc.name}: 스마트 앱 컨트롤이 켜져 있다 — 서명 없는 실행 파일·스크립트가 막힐 수 있다`] }
      }
      const runId = makeRunId(deps.now())
      const collectDir = new ResultStore(await deps.resultsRoot()).runDir(pcId, runId)
      const entry: RunEntry = { pc, set, setKey: runKey(parsed.set), runId, collectDir, runner: undefined as never }
      entry.runner = new Runner(set, s.executor(runId, effectiveRemoteDir(set, pc.workDir), collectDir), {
        now: deps.now,
        sleep: deps.sleep,
        pollMs: deps.pollMs,
        onChange: () => {
          orca.panels.post('run.changed', { pcId, run: view(entry) })
          void updateStatusBar(entry)
        }
      })
      runs.set(pcId, entry)
      launch(entry, () => entry.runner.start())
      return { ok: true, runId }
    } finally {
      starting.delete(pcId)
      orca.panels.post('pcs.changed', { pcId })
    }
  })
  orca.panels.handle('run.status', async ({ pcId }: { pcId: string }) => {
    const e = runs.get(pcId)
    return e ? view(e) : null
  })
  orca.panels.handle('run.stop', async ({ pcId }: { pcId: string }) => {
    runs.get(pcId)?.runner.stop()
    return { ok: true }
  })
  orca.panels.handle('run.retryFrom', async ({ pcId, id }: { pcId: string; id: string }) => {
    const e = requireIdleRun(pcId)
    launch(e, () => e.runner.retryFrom(id))
    return { ok: true }
  })
  orca.panels.handle('run.skip', async ({ pcId, id }: { pcId: string; id: string }) => {
    const e = requireIdleRun(pcId)
    launch(e, () => e.runner.skipAndContinue(id))
    return { ok: true }
  })

  orca.panels.handle('files.list', async ({ pcId, path }: { pcId: string; path: string }) => (await session(pcId)).files.list(path))
  orca.panels.handle('files.mkdir', async ({ pcId, path }: { pcId: string; path: string }) => {
    await (await session(pcId)).files.mkdir(path)
    return { ok: true }
  })
  orca.panels.handle('files.remove', async ({ pcId, path }: { pcId: string; path: string }) => {
    await (await session(pcId)).files.remove(path)
    return { ok: true }
  })
  orca.panels.handle('files.upload', async ({ pcId, local, remote }: { pcId: string; local: string; remote: string }) => {
    if (uploads.has(pcId)) throw new Error('이 PC 에 올리는 중이다 — 끝나거나 취소한 뒤 다시 올린다')
    uploads.set(pcId, null)
    try {
      const s = await session(pcId)
      const transfer = await s.openTransfer()
      let lastPost = 0
      let pending: UploadProgress | null = null
      let timer: ReturnType<typeof setTimeout> | undefined
      const post = (p: UploadProgress) => {
        lastPost = Date.now()
        pending = null
        orca.panels.post('files.progress', { pcId, ...p })
      }
      const job = new UploadJob(local, remote, {
        send: (l, r) => transfer.upload(l, r),
        mkdirs: (paths) => transfer.mkdirs(paths),
        remove: (path) => s.files.remove(path),
        abort: () => transfer.kill(),
        onProgress: (p) => {
          if (p.state !== 'running') {
            clearTimeout(timer)
            post(p)
            return
          }
          const wait = UPLOAD_POST_MS - (Date.now() - lastPost)
          if (wait <= 0) return post(p)
          pending = p
          timer ??= setTimeout(() => {
            timer = undefined
            if (pending) post(pending)
          }, wait)
        }
      })
      uploads.set(pcId, job)
      const finished = job.start()
      if (cancelRequested.delete(pcId)) void job.cancel()
      void finished.finally(() => {
        uploads.delete(pcId)
        void transfer.close().catch(() => undefined)
      })
    } catch (e) {
      uploads.delete(pcId)
      cancelRequested.delete(pcId)
      throw e
    }
    return { ok: true, started: true }
  })
  orca.panels.handle('files.uploadCancel', async ({ pcId }: { pcId: string }) => {
    if (!uploads.has(pcId)) return { ok: true, running: false }
    const job = uploads.get(pcId)
    if (job) await job.cancel()
    else cancelRequested.add(pcId)
    return { ok: true, running: true }
  })
  orca.panels.handle('files.download', async ({ pcId, remote, local }: { pcId: string; remote: string; local: string }) => {
    await (await session(pcId)).files.download(remote, local)
    return { ok: true }
  })

  orca.panels.handle('logs.read', async ({ pcId, path }: { pcId: string; path: string }) => ({ lines: await (await session(pcId)).tail(path).read() }))
  orca.panels.handle('logs.fetch', async ({ pcId, path }: { pcId: string; path: string }) => {
    const name = path.split(/[\\/]/).pop() || 'log'
    const local = join(new ResultStore(await deps.resultsRoot()).runDir(pcId, 'fetched'), `${makeRunId(deps.now())}-${name}`)
    await (await session(pcId)).files.download(path, local)
    return { local }
  })
  orca.panels.handle('logs.events', async ({ pcId, logName, sinceMs, max }: { pcId: string; logName: string; sinceMs: number; max: number }) =>
    (await session(pcId)).events({ logName, sinceMs, max })
  )

  function consoleLog(pcId: string): ConsoleLog {
    return consoleLogs.get(pcId) ?? { lines: [], prompt: '', seq: 0 }
  }
  function record(pcId: string, lines: ConsoleLine[], prompt?: string): void {
    const log = consoleLog(pcId)
    consoleLogs.set(pcId, { lines: appendRecord(log.lines, lines, CONSOLE_MAX_LINES, CONSOLE_MAX_CHARS), prompt: prompt ?? log.prompt, seq: log.seq + lines.length })
  }
  function cacheHistory(pcId: string, list: Promise<string[]>): Promise<string[]> {
    histories.set(pcId, list)
    list.catch(() => {
      if (histories.get(pcId) === list) histories.delete(pcId)
    })
    return list
  }
  function history(pcId: string): Promise<string[]> {
    return (
      histories.get(pcId) ??
      cacheHistory(
        pcId,
        orca.storage.get(historyKey(pcId)).then((v) => (Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string') : []))
      )
    )
  }
  function afterWrites(pcId: string, write: () => Promise<void>): Promise<void> {
    const next = (historyWrites.get(pcId) ?? Promise.resolve()).then(write)
    historyWrites.set(pcId, next.catch(() => undefined))
    return next
  }
  async function remember(pcId: string, code: string): Promise<void> {
    const next = cacheHistory(
      pcId,
      history(pcId).then((list) => appendCapped(list, [code], CONSOLE_MAX_HISTORY))
    )
    await afterWrites(pcId, async () => orca.storage.set(historyKey(pcId), (await next) as never)).catch((e) =>
      orca.log(`이전 명령 저장 실패 (${pcId}): ${(e as Error).message}`)
    )
  }
  async function forget(pcId: string): Promise<void> {
    histories.delete(pcId)
    await afterWrites(pcId, () => orca.storage.delete(historyKey(pcId)))
  }
  type EvalArgs = { pcId: string; code: string; typed?: boolean }
  async function recorded<T>(
    { pcId, code, typed }: EvalArgs,
    runAs: RunAs,
    run: (onOutput: (text: string) => void) => Promise<T>,
    result: (r: T, streamed?: number) => ConsoleLine[],
    promptAfter?: (r: T) => string
  ): Promise<T & { lines: ConsoleLine[] }> {
    record(pcId, [inputLine(runAs, consoleLog(pcId).prompt, code)])
    if (typed) await remember(pcId, code)
    let streamed = 0
    const onOutput = (text: string) => {
      streamed += text.length
      record(pcId, chunkLines(text))
    }
    consoleRuns.set(pcId, (consoleRuns.get(pcId) ?? 0) + 1)
    try {
      const r = await run(onOutput)
      record(pcId, result(r, streamed), promptAfter?.(r))
      return { ...r, lines: result(r) }
    } catch (e) {
      record(pcId, [errorLine((e as Error).message)])
      throw e
    } finally {
      const left = (consoleRuns.get(pcId) ?? 1) - 1
      if (left > 0) consoleRuns.set(pcId, left)
      else consoleRuns.delete(pcId)
    }
  }

  orca.panels.handle('console.state', async ({ pcId }: { pcId: string }) => {
    const list = await history(pcId).catch(() => [])
    const open = sessions.get(pcId)?.console?.opened() ?? false
    const log = consoleLog(pcId)
    return { open, prompt: open ? log.prompt : '', lines: log.lines, history: list, seq: log.seq, running: consoleRuns.has(pcId) }
  })
  orca.panels.handle('console.tail', ({ pcId, after }: { pcId: string; after: number }) => {
    const log = consoleLog(pcId)
    const added = Math.min(log.lines.length, Math.max(0, log.seq - after))
    return { lines: log.lines.slice(log.lines.length - added), seq: log.seq, running: consoleRuns.has(pcId), prompt: log.prompt }
  })
  orca.panels.handle('console.clear', ({ pcId }: { pcId: string }) => {
    consoleLogs.set(pcId, { ...consoleLog(pcId), lines: [] })
    return { ok: true }
  })
  orca.panels.handle('console.open', async ({ pcId }: { pcId: string }) => {
    const r = await (await session(pcId)).console.open()
    record(pcId, [], r.prompt)
    return r
  })
  orca.panels.handle('console.eval', (a: EvalArgs) =>
    recorded(a, 'remote', async (onOutput) => (await session(a.pcId)).console.eval(a.code, onOutput), remoteResultLines, (r) => r.prompt)
  )
  async function evalOnce(pcId: string, code: string, runAs: Exclude<RunAs, 'remote'>, onOutput: (text: string) => void) {
    const label = runAs === 'system' ? 'SYSTEM' : '사용자 세션'
    const pc = await requirePc(pcId)
    const s = await session(pcId)
    const exec = s.executor(`console-${makeRunId(deps.now())}`, pc.workDir, '', true)
    const cmd: Command = {
      id: 'console',
      name: 'console',
      description: '',
      kind: 'ps',
      script: code,
      runAs,
      successExitCodes: [0],
      timeoutSec: 120,
      onError: 'stop',
      enabled: true
    }
    const handle = await exec.start(cmd, { index: 0 })
    const job = { cancel: () => exec.cancel(handle), stopped: false }
    userConsoles.set(pcId, job)
    try {
      const deadline = deps.now() + cmd.timeoutSec * 1000
      for (;;) {
        const r = await exec.poll(handle)
        if (r.state === 'done') return { output: r.stdout, outputChars: r.outputChars, error: r.stderr, exitCode: r.exitCode, stopped: job.stopped }
        if (r.state === 'lost') throw new Error('원격PC 연결이 끊겼다')
        if (r.stdout) onOutput(r.stdout)
        if (deps.now() >= deadline) {
          await exec.cancel(handle)
          throw new Error(`${label} 명령이 ${cmd.timeoutSec}초 안에 끝나지 않아 중단했다`)
        }
        await deps.sleep(500)
      }
    } finally {
      if (userConsoles.get(pcId) === job) userConsoles.delete(pcId)
    }
  }
  orca.panels.handle('console.evalUser', (a: EvalArgs) => recorded(a, 'user', (onOutput) => evalOnce(a.pcId, a.code, 'user', onOutput), onceResultLines))
  orca.panels.handle('console.evalSystem', (a: EvalArgs) => recorded(a, 'system', (onOutput) => evalOnce(a.pcId, a.code, 'system', onOutput), onceResultLines))
  orca.panels.handle('console.interrupt', async ({ pcId }: { pcId: string }) => {
    const job = userConsoles.get(pcId)
    if (job) {
      job.stopped = true
      await job.cancel()
      return { ok: true }
    }
    await (await session(pcId)).console.interrupt()
    return { ok: true }
  })
  orca.panels.handle('console.close', async ({ pcId }: { pcId: string }) => {
    await sessions.get(pcId)?.console.close()
    consoleLogs.set(pcId, { lines: [], prompt: '', seq: consoleLog(pcId).seq })
    return { ok: true }
  })

  orca.panels.handle('terminal.open', async ({ pcId }: { pcId: string }) => {
    const pc = await requirePc(pcId)
    const ctx = await orca.host.call('workspace.readContext', {})
    if (!ctx?.workspaceId) throw new Error('열린 작업 폴더가 없어 터미널을 만들 수 없다')
    const command = buildTerminalCommand({ host: pc.host, user: pc.user, transport: pc.transport, keyPath: pc.keyPath })
    const { terminalId } = await orca.host.call('terminal.create', { workspaceId: ctx.workspaceId, title: `원격 명령 ${pc.name}`, command })
    await orca.host.call('terminal.focus', { terminalId })
    return { terminalId }
  })

  orca.panels.handle('sets.list', async () => {
    const { id, ws } = await workspaceOf()
    if (!ws) return { workspaceId: id, root: null, files: [] }
    const files = (await findSets(ws.path)).sort()
    return { workspaceId: ws.id, root: ws.path, files, locked: files.filter((f) => isPluginFile(ws.path, f)) }
  })
  orca.panels.handle('sets.remove', async ({ path, workspaceId }: { path: string; workspaceId?: string }) => {
    const { id, ws } = await workspaceOf(workspaceId)
    if (!id) throw new Error('열린 작업 폴더가 없다')
    if (!ws || !(await findSets(ws.path)).includes(path)) throw new Error(`작업 폴더에 ${path} 가 없다`)
    if (isPluginFile(ws.path, path)) throw new Error(`${path} 는 이 플러그인의 파일이라 지울 수 없다`)
    await unlink(join(ws.path, path))
    return { ok: true }
  })
  orca.panels.handle('sets.open', async ({ path, workspaceId }: { path: string; workspaceId?: string }) => {
    const { id, ws } = await workspaceOf(workspaceId)
    if (!id) throw new Error('열린 작업 폴더가 없다')
    if (!ws) throw new Error('목록을 만든 작업 폴더가 닫혔다. 목록을 새로 고친 뒤 다시 누른다.')
    await orca.host.call('editor.open', { workspaceId: ws.id, path })
    return { ok: true }
  })

  orca.panels.handle('help.open', async () => {
    const { ws } = await workspaceOf()
    if (!ws) throw new Error('열린 작업 폴더가 없다. Orca 에서 작업 폴더를 연 뒤 다시 누른다.')
    if (ws.hostId !== 'local') throw new Error('원격 작업 폴더에는 도움말 사본을 만들 수 없다. 개발PC의 작업 폴더를 연 뒤 다시 누른다.')
    const path = await writeHelpCopy(ws.path)
    await orca.host.call('editor.open', { workspaceId: ws.id, path })
    return { ok: true, path }
  })

  orca.panels.handle('folders.openDoc', async ({ pcId, path }: { pcId: string; path: string }) => {
    const { ws } = await workspaceOf()
    if (!ws) throw new Error('열린 작업 폴더가 없다. Orca 에서 작업 폴더를 연 뒤 다시 누른다.')
    if (ws.hostId !== 'local') throw new Error('원격 작업 폴더에는 문서 사본을 만들 수 없다. 개발PC의 작업 폴더를 연 뒤 다시 누른다.')
    viewCopyPath(pcId, path)
    const s = await session(pcId)
    const { parent, name } = splitRemote(path)
    const entry = (await s.files.list(parent)).find((e) => e.name.toLowerCase() === name.toLowerCase())
    if (!entry) throw new Error(`원격에 ${path} 가 없다`)
    const gate = docOpenGate(entry)
    if (!gate.ok) throw new Error(gate.reason)
    const rel = await writeViewCopy(ws.path, pcId, path, (local) => s.files.download(path, local))
    await orca.host.call('editor.open', { workspaceId: ws.id, path: rel })
    return { ok: true, path: rel }
  })

  orca.panels.handle('history.list', async () => new ResultStore(await deps.resultsRoot()).list())
  orca.panels.handle('history.get', async ({ pcId, runId }: { pcId: string; runId: string }) => (await new ResultStore(await deps.resultsRoot()).get(pcId, runId)) ?? null)
}

let closeAllSessions: () => Promise<void> = async () => {}

export async function deactivate(): Promise<void> {
  await closeAllSessions()
}
