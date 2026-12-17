import { addFolder, isRunAs, runKey, type Command, type CommandSet, type RunAs } from '../../src/domain/commandSet'
import { appendCapped, CONSOLE_MAX_HISTORY, RUN_AS_TAG } from '../../src/domain/consoleLog'
import { parentWithin, sameRemotePath } from '../../src/domain/remoteFolder'
import type { FailReason, RunState, StepState } from '../../src/domain/runner'

export type RunSnapshot = RunState & { runId: string; setKey?: string }

export function ownsRun(run: RunSnapshot, ownRunId: string | null, set: CommandSet | null): boolean {
  if (ownRunId !== null) return run.runId === ownRunId
  return set !== null && run.setKey === runKey(set)
}

export interface ItemModel {
  id: string
  no: number | null
  name: string
  description: string
  command: string
  status: string
  start: string
  end: string
  duration: string
  exit: string
  failCard?: { detail: string; actions: ('retryFrom' | 'skip' | 'showLog')[] }
}

export interface ViewModel {
  header: { runnable: number; stateLabel: string; progress: string; start: string; end: string; elapsed: string; running: boolean; percent: number }
  items: ItemModel[]
}

const pad = (n: number) => String(n).padStart(2, '0')

export interface UploadSnapshot {
  state: 'running' | 'done' | 'cancelled' | 'error'
  doneFiles: number
  totalFiles: number
  doneBytes: number
  totalBytes: number
  current: string
  message?: string
}

export type RunLine = { text: string; cls: string; no?: number }

export function filterRunLines(lines: RunLine[], no: number | null): RunLine[] {
  return no === null ? lines : lines.filter((l) => l.no === no)
}

export function withRemoteDirInput(set: CommandSet, text: string): CommandSet {
  const { remoteDir: _old, ...rest } = set
  const dir = text.trim()
  return dir ? { ...rest, remoteDir: dir } : rest
}

export function sortEntries<T extends { name: string; dir: boolean }>(rows: T[]): T[] {
  return rows.slice().sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name))
}

export type FolderAddStep = { kind: 'error'; message: string } | { kind: 'check'; path: string }

const FOLDER_ADD_ERRORS = {
  invalid: '원격 경로는 C:\\Logs 처럼 드라이브부터 적고, . · .. 구간은 쓸 수 없다',
  duplicate: '이미 등록한 폴더다'
} as const

export function folderAddStep(set: CommandSet, pcId: string, text: string): FolderAddStep {
  const path = text.trim()
  if (!pcId) return { kind: 'error', message: '원격PC 를 먼저 등록·선택한다' }
  if (!path) return { kind: 'error', message: '등록할 원격 경로를 적는다' }
  const r = addFolder(set, path)
  return r.ok ? { kind: 'check', path } : { kind: 'error', message: FOLDER_ADD_ERRORS[r.reason] }
}

export function folderPathAfterPcChange(set: CommandSet | null, folderSel: number): string {
  return set?.folders?.[folderSel] ?? ''
}

export type Tab = 'commands' | 'files' | 'folders' | 'history'
export type LogSource = 'run' | 'file' | 'Application' | 'System'

export interface ViewState {
  tab: Tab
  filesPath: string
  folderSel: number
  folderPath: string
  logSource: LogSource
  logPath: string
}

const TABS: readonly Tab[] = ['commands', 'files', 'folders', 'history']
const LOG_SOURCES: readonly LogSource[] = ['run', 'file', 'Application', 'System']

function parseObject(raw: string | null): Record<string, unknown> {
  try {
    const v: unknown = JSON.parse(raw ?? '')
    return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

function text(v: unknown): string {
  return typeof v === 'string' ? v : ''
}

export function restoreView(raw: string | null, ctx: { pcId: string; folders: readonly string[] }): ViewState {
  const v = parseObject(raw)
  const folder = text(v.folder)
  const folderSel = folder ? ctx.folders.findIndex((f) => sameRemotePath(f, folder)) : -1
  const sub = text(v.folderPath)
  const root = ctx.folders[folderSel] ?? ''
  const inside = folderSel >= 0 && (sameRemotePath(sub, root) || parentWithin(root, sub) !== null)
  return {
    tab: TABS.find((t) => t === v.tab) ?? 'commands',
    filesPath: text(v.filesPc) === ctx.pcId ? text(v.filesPath) : '',
    folderSel,
    folderPath: inside ? sub : root,
    logSource: LOG_SOURCES.find((s) => s === v.logSource) ?? 'run',
    logPath: text(v.logPath)
  }
}

export function pickPcId(saved: string | null, ids: string[]): string {
  return saved && ids.includes(saved) ? saved : (ids[0] ?? '')
}

export const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string)

export type SacEvent =
  | { kind: 'response'; pcName: string; ok: boolean; smartAppControl?: string }
  | { kind: 'confirm' }
  | { kind: 'cancel' }
  | { kind: 'pc-change' }

export function sacStep(warning: string | null, ev: SacEvent): { warning: string | null; retry: { allowSmartAppControl: true } | null } {
  if (ev.kind === 'response') return { warning: !ev.ok && ev.smartAppControl === 'on' ? ev.pcName : null, retry: null }
  if (ev.kind === 'confirm' && warning !== null) return { warning: null, retry: { allowSmartAppControl: true } }
  return { warning: null, retry: null }
}

export function sacWarningCard(pcName: string): string {
  return `<div class="card errors"><div class="row"><b class="err">⚠ ${esc(pcName)}: 스마트 앱 컨트롤이 켜져 있다</b></div>
    <div class="mute">서명 없는 실행 파일·스크립트가 막힐 수 있다.</div>
    <div class="row"><span class="sp"></span><button data-act="sac-cancel">취소</button><button class="p" data-act="start-sac">그래도 실행</button></div></div>`
}

export const RUN_AS_VIEW: Record<RunAs, { option: string; tag: string; consoleOption: string; call: 'console.eval' | 'console.evalUser' | 'console.evalSystem'; hint: string }> = {
  remote: { option: '원격 세션(관리자)', tag: RUN_AS_TAG.remote, consoleOption: '원격 세션(관리자)', call: 'console.eval', hint: '원격 세션(관리자): 변수·현재 폴더가 명령 사이에 유지된다.' },
  user: {
    option: '사용자 세션(토스트 확인용)',
    tag: RUN_AS_TAG.user,
    consoleOption: '사용자 세션',
    call: 'console.evalUser',
    hint: '사용자 세션: 로그온 사용자의 예약 작업으로 한 줄씩 실행한다. 변수·현재 폴더는 유지되지 않는다(작업 폴더에서 시작).'
  },
  system: {
    option: 'SYSTEM(Intune 등 서비스 계정 확인용)',
    tag: RUN_AS_TAG.system,
    consoleOption: 'SYSTEM',
    call: 'console.evalSystem',
    hint: 'SYSTEM: SYSTEM 계정 예약 작업으로 한 줄씩 실행한다. 변수·현재 폴더는 유지되지 않는다(작업 폴더에서 시작).'
  }
}

export function runAsOf(value: string): RunAs {
  return isRunAs(value) ? value : 'remote'
}

export function singleFlight(fn: () => Promise<void>): () => Promise<void> {
  let busy = false
  return async () => {
    if (busy) return
    busy = true
    try {
      await fn()
    } finally {
      busy = false
    }
  }
}

export function addHistory(list: readonly string[], code: string): string[] {
  return appendCapped(list, [code], CONSOLE_MAX_HISTORY)
}

export const NO_PC_NOTICE = '원격PC가 없다 — 사이드바 패널 「＋ PC」 에서 원격PC를 추가한다'

export function targetGate(pcCount: number): { notice: string; disabled: boolean } {
  return pcCount > 0 ? { notice: '', disabled: false } : { notice: NO_PC_NOTICE, disabled: true }
}

export const TIMEOUT_INPUT_ERROR = '0 이상의 정수(초)만 — 0 = 무제한'

export function parseTimeoutInput(text: string): { ok: true; value: number } | { ok: false; error: string } {
  const t = text.trim()
  if (t === '') return { ok: true, value: 0 }
  return /^\d+$/.test(t) ? { ok: true, value: Number(t) } : { ok: false, error: TIMEOUT_INPUT_ERROR }
}

export function uploadStatus(p: UploadSnapshot): { percent: number; text: string; busy: boolean } {
  const percent = p.state === 'done' ? 100 : p.totalBytes > 0 ? Math.floor((p.doneBytes / p.totalBytes) * 100) : 0
  const count = `${p.doneFiles}/${p.totalFiles}`
  if (p.state === 'running') return { percent, text: p.current ? `${count} · ${p.current}` : count, busy: true }
  if (p.state === 'done') return { percent, text: `올리기 완료 · ${count}`, busy: false }
  if (p.state === 'cancelled') return { percent, text: `취소됨 · ${count} 올림`, busy: false }
  return { percent, text: `오류 · ${p.message ?? ''}`, busy: false }
}

export function rightPaneRows(folded: { console: boolean; log: boolean }): string {
  if (folded.console && folded.log) return 'auto 0 auto 1fr'
  if (folded.console) return 'auto 0 minmax(0, 1fr)'
  if (folded.log) return 'minmax(0, 1fr) 0 auto'
  return ''
}

export function formatClock(ms: number | undefined): string {
  if (ms === undefined) return '—'
  const d = new Date(ms)
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`
}

const STATE_LABEL: Record<RunState['state'], string> = { idle: '대기', running: '실행 중', stopped: '멈춤', completed: '완료', cancelled: '중지' }

const REASON_LABEL: Record<FailReason, string> = {
  exit: '종료코드 불일치',
  output: '출력 검증 실패',
  timeout: '타임아웃',
  lost: '연결 끊김(재접속 실패)',
  error: '실행 오류'
}

function describeCommand(c: Command): string {
  if (c.kind === 'ps') return c.script ?? ''
  if (c.kind === 'copy') return `${c.source ?? ''} → ${c.dest || '(원격 작업 폴더)'}`
  if (c.kind === 'collect') return `${c.source ?? ''} → 결과 폴더 zip`
  if (c.kind === 'snapshot') return c.exePath ? `장치 스냅샷 · ${c.exePath}` : '장치 스냅샷'
  return '원격PC 재부팅 후 재접속'
}

function firstLine(text: string): string {
  return text.split(/\r?\n/).map((l) => l.trim()).find((l) => l !== '' && !l.startsWith('+')) ?? ''
}

function failDetail(c: Command, s: StepState): string {
  const parts = [REASON_LABEL[s.reason ?? 'error']]
  if (s.exitCode !== undefined) parts.push(`exit ${s.exitCode} · 기대 ${c.successExitCodes.join(', ')}`)
  if (s.reason === 'output' && c.expectOutput) parts.push(`출력에 "${c.expectOutput}" 없음`)
  const err = firstLine(s.stderr)
  if (err) parts.push(`stderr: ${err}`)
  return parts.join(' · ')
}

export function buildModel(set: CommandSet, run: RunSnapshot | null, now: number): ViewModel {
  let no = 0
  const steps = run?.steps ?? []
  const items: ItemModel[] = set.commands.map((c, i) => {
    const s = steps[i]?.id === c.id ? steps[i] : undefined
    const status = s?.status ?? (c.enabled ? 'pending' : 'disabled')
    const started = s?.startedAt
    const ended = s?.endedAt ?? (status === 'running' || status === 'rebooting' ? now : undefined)
    const item: ItemModel = {
      id: c.id,
      no: c.enabled ? ++no : null,
      name: c.name,
      description: c.description,
      command: describeCommand(c),
      status,
      start: formatClock(started),
      end: formatClock(s?.endedAt),
      duration: started !== undefined && ended !== undefined ? formatDuration(ended - started) : '',
      exit: s?.exitCode !== undefined ? `exit ${s.exitCode}` : ''
    }
    if (s && status === 'failed') item.failCard = { detail: failDetail(c, s), actions: ['retryFrom', 'skip', 'showLog'] }
    return item
  })
  const runnable = set.commands.filter((c) => c.enabled).length
  const finished = steps.filter((s) => s.status === 'passed' || s.status === 'skipped').length
  const running = run?.state === 'running'
  const end = run?.endedAt ?? (running ? now : undefined)
  return {
    header: {
      runnable,
      stateLabel: run ? STATE_LABEL[run.state] : '대기',
      progress: `${finished}/${runnable}`,
      start: formatClock(run?.startedAt),
      end: formatClock(run?.endedAt),
      elapsed: run?.startedAt !== undefined && end !== undefined ? formatDuration(end - run.startedAt) : '',
      running,
      percent: runnable ? Math.round((finished / runnable) * 100) : 0
    },
    items
  }
}
