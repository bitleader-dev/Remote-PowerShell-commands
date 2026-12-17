import { addCommand, addFolder, effectiveRemoteDir, moveCommand, removeCommand, removeFolder, RUN_AS, updateCommand, type Command, type CommandKind, type CommandSet, type RunAs } from '../../src/domain/commandSet'
import { docOpenGate, joinRemote, parentWithin } from '../../src/domain/remoteFolder'
import { css } from './style'
import { editSet, startSync, type SetSession } from './sync'
import { CONSOLE_MAX_CHARS, CONSOLE_MAX_LINES, consolePrompt, frontDrop, type ConsoleLine } from '../../src/domain/consoleLog'
import { addHistory, buildModel, esc, singleFlight, filterRunLines, folderAddStep, folderPathAfterPcChange, formatClock, formatDuration, ownsRun, parseTimeoutInput, pickPcId, restoreView, rightPaneRows, RUN_AS_VIEW, runAsOf, sacStep, sacWarningCard, sortEntries, targetGate, type LogSource, type SacEvent, type Tab, uploadStatus, withRemoteDirInput, type RunLine, type RunSnapshot, type UploadSnapshot } from './view'

interface PcRow {
  id: string
  name: string
  host: string
  user: string
  workDir: string
  connected: boolean
  running: boolean
}

interface FileRow {
  name: string
  dir: boolean
  size: number
  modified: number
}

interface HistoryRow {
  runId: string
  pcId: string
  pcName: string
  setName: string
  state: string
  startedAt?: number
  endedAt?: number
  dir: string
  steps: { id: string; name: string; status: string; startedAt?: number; endedAt?: number; exitCode?: number; reason?: string; stdout: string; stderr: string }[]
}

const plugin = orca.plugin
const request = <T>(name: string, input?: unknown, timeoutMs?: number) =>
  plugin.request(name as never, input as never, (timeoutMs ? { timeoutMs } : undefined) as never) as unknown as Promise<T>

const $ = <T extends HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector(sel) as T

const state = {
  doc: null as unknown as SetSession,
  pcs: [] as PcRow[],
  pcId: localStorage.getItem('remoteps.pc') ?? '',
  run: null as RunSnapshot | null,
  ownRunId: null as string | null,
  starting: false,
  sacWarning: null as string | null,
  tab: 'commands' as Tab,
  editing: null as Command | 'new' | null,
  notice: '',
  confirmDelete: '',
  filesPath: '',
  files: [] as FileRow[],
  filesError: '',
  localPath: '',
  uploads: new Map<string, UploadSnapshot>(),
  folderAddPath: '',
  folderSel: -1,
  folderPath: '',
  folderStale: false,
  folderEntries: [] as FileRow[],
  folderError: '',
  folderLoading: false,
  history: [] as HistoryRow[],
  historyDetail: null as HistoryRow | null,
  consoleOpenFor: '',
  consoleBusy: false,
  consoleMode: runAsOf(localStorage.getItem('remoteps.conMode') ?? ''),
  consoleHistory: [] as string[],
  consoleIndex: -1,
  logSource: 'run' as LogSource,
  logPath: '',
  logLines: [] as { text: string; cls: string }[],
  runLines: [] as RunLine[],
  logCmd: null as number | null,
  logLevel: 'all',
  logSearch: '',
  follow: true,
  lastSteps: new Map<string, string>(),
  liveTail: '',
  eventsSince: 0
}

function set(): CommandSet | null {
  return state.doc.value.set
}

function pc(): PcRow | undefined {
  return state.pcs.find((p) => p.id === state.pcId)
}

function pcWorkDir(): string {
  return pc()?.workDir ?? 'C:\\RemotePs'
}

function running(): boolean {
  return state.run?.state === 'running'
}

function stepSac(ev: SacEvent): void {
  state.sacWarning = sacStep(state.sacWarning, ev).warning
  renderLeft()
}

async function startRun(extra: { allowSmartAppControl?: true }): Promise<void> {
  state.runLines = []
  state.ownRunId = null
  state.starting = true
  renderLeft()
  try {
    const r = await request<{ ok: boolean; runId?: string; smartAppControl?: string; errors?: string[] }>('run.start', { pcId: state.pcId, setText: state.doc.value.text, ...extra }, 90_000)
    if (r.ok && r.runId) state.ownRunId = r.runId
    state.sacWarning = sacStep(state.sacWarning, { kind: 'response', pcName: pc()?.name ?? state.pcId, ok: r.ok, smartAppControl: r.smartAppControl }).warning
    if (!r.ok && state.sacWarning === null) notify((r.errors ?? []).join(' / '))
  } finally {
    state.starting = false
    renderLeft()
  }
}

function notify(text: string): void {
  state.notice = text
  renderTop()
}

async function guarded(fn: () => Promise<unknown>): Promise<void> {
  try {
    await fn()
  } catch (e) {
    notify((e as Error).message)
  }
}

function mount(): void {
  const style = document.createElement('style')
  style.textContent = css
  document.head.append(style)
  document.body.innerHTML = `
  <div class="app">
    <div class="top" id="top"></div>
    <div class="notice" id="notice" hidden></div>
    <div class="main">
      <div class="left">
        <div class="tabs" id="tabs"></div>
        <div class="body" id="leftBody"></div>
      </div>
      <div class="vsplit" id="vsplit"></div>
      <div class="right">
        <div class="pane">
          <div class="ph">
            <button class="s fold" data-act="fold" data-pane="console" id="foldConsole" title="PowerShell 창 접기/펼치기">▾</button><b>PowerShell</b><span class="mono mute" id="conTarget"></span><span class="sp"></span>
            <select id="conMode" title="사용자 세션·SYSTEM 은 예약 작업으로 한 줄씩 실행한다(변수·현재 폴더 유지 안 됨)">${RUN_AS.map((r) => `<option value="${r}">${RUN_AS_VIEW[r].consoleOption}</option>`).join('')}</select>
            <button class="s" data-act="con-interrupt">Ctrl+C</button>
            <button class="s" data-act="con-clear">지우기</button>
            <button class="s" data-act="con-new">새 세션</button>
            <button class="s p" data-act="terminal">⧉ 터미널로 열기</button>
          </div>
          <div class="term" id="term"></div>
          <div class="cmdline" id="cmdline"><div class="mono prompt" id="conPrompt">PS&gt;</div><div class="cmdrow"><input id="conInput" placeholder="명령 입력 후 Enter (↑↓ 이전 명령)" autocomplete="off"><button class="s" data-act="con-run">실행</button></div></div>
        </div>
        <div class="hsplit" id="hsplit"></div>
        <div class="pane">
          <div class="ph">
            <button class="s fold" data-act="fold" data-pane="log" id="foldLog" title="로그 창 접기/펼치기">▾</button><b>로그</b>
            <select id="logSource">
              <option value="run">실행 출력</option>
              <option value="file">로그 파일</option>
              <option value="Application">이벤트 로그 (Application)</option>
              <option value="System">이벤트 로그 (System)</option>
            </select>
            <select id="logCmd" title="실행 출력에서 볼 명령"></select>
            <input id="logPath" class="mono" placeholder="원격 로그 파일 경로" style="flex:1;min-width:140px" hidden>
            <select id="logLevel"><option value="all">전체</option><option value="warn">WARN 이상</option><option value="error">ERROR</option></select>
            <input id="logSearch" placeholder="검색" style="width:80px">
            <label><input type="checkbox" id="follow" checked> 따라가기</label>
            <button class="s" data-act="log-clear">지우기</button>
            <button class="s" data-act="log-fetch">회수</button>
          </div>
          <div class="log" id="log"></div>
        </div>
      </div>
    </div>
  </div>`
  wireSplitters()
  wireRight()
  applyFold()
  document.body.addEventListener('click', onClick)
  document.body.addEventListener('change', onChange)
  document.body.addEventListener('dblclick', (e) => void guarded(() => onDblClick(e)))
  wireDrag()
}

function renderTop(): void {
  const s = set()
  const p = pc()
  const gate = targetGate(state.pcs.length)
  const options = state.pcs
    .map((x) => `<option value="${esc(x.id)}" ${x.id === state.pcId ? 'selected' : ''}>${esc(x.name)} (${esc(x.host)})</option>`)
    .join('')
  $('#top').innerHTML = `
    <b>${esc(s?.name ?? '원격 명령 세트')}</b><span class="mute">${esc(s?.description ?? '')}</span><span class="sp"></span>
    <span class="dot ${p?.running ? 'busy' : p?.connected ? 'on' : ''}"></span>
    <select data-change="pc" ${running() || gate.disabled ? 'disabled' : ''}>${options}</select>
    <button class="s" data-act="pc-test" ${gate.disabled || running() ? 'disabled' : ''}>연결 확인</button>
    <button class="s" data-act="help" title="연결 설정 도움말을 탭으로 연다">도움말</button>`
  const notice = $('#notice')
  notice.hidden = !state.notice && !gate.notice
  notice.innerHTML = state.notice
    ? `<span class="warn">${esc(state.notice)}</span> <button class="s" data-act="notice-close">닫기</button>`
    : gate.notice
      ? `<span class="warn">${esc(gate.notice)}</span>`
      : ''
  $('#conTarget').textContent = p ? p.host : ''
}

const savedView = localStorage.getItem('remoteps.view')
let viewRestored = false

function saveView(): void {
  if (!viewRestored) return
  const { tab, filesPath, folderPath, logSource, logPath } = state
  localStorage.setItem('remoteps.view', JSON.stringify({ tab, filesPath, filesPc: state.pcId, folder: set()?.folders?.[state.folderSel] ?? '', folderPath, logSource, logPath }))
}

async function applyView(): Promise<void> {
  const v = restoreView(savedView, { pcId: state.pcId, folders: set()?.folders ?? [] })
  Object.assign(state, { tab: v.tab, filesPath: v.filesPath, folderSel: v.folderSel, folderPath: v.folderPath, logSource: v.logSource, logPath: v.logPath, folderStale: v.folderPath !== '' })
  viewRestored = true
  $<HTMLSelectElement>('#logSource').value = v.logSource
  $<HTMLInputElement>('#logPath').hidden = v.logSource !== 'file'
  $<HTMLInputElement>('#logPath').value = v.logPath
  renderLeft()
  renderLog()
  if (!state.pcId) return
  if (state.tab === 'files') await listFiles()
  if (state.tab === 'folders' && state.folderPath) await loadFolder()
  if (state.tab === 'history') await loadHistory()
}

function renderTabs(): void {
  saveView()
  const tabs: [Tab, string][] = [
    ['commands', '명령'],
    ['files', '파일'],
    ['folders', '원격 폴더'],
    ['history', '이력']
  ]
  $('#tabs').innerHTML = tabs.map(([id, label]) => `<button data-tab="${id}" class="${state.tab === id ? 'on' : ''}">${label}</button>`).join('')
}

function renderLeft(): void {
  renderTabs()
  if (state.tab === 'commands') renderCommands()
  else if (state.tab === 'files') renderFiles()
  else if (state.tab === 'folders') renderFolders()
  else renderHistory()
}

function renderCommands(): void {
  const s = set()
  const body = $('#leftBody')
  if (!s) {
    body.innerHTML = `<div class="card errors"><b class="err">세트 파일을 읽을 수 없다</b><ul>${state.doc.value.errors.map((e) => `<li class="mono">${esc(e)}</li>`).join('')}</ul><div class="mute">편집기 위 「Source」 로 전환해 JSON 을 고친다.</div></div>`
    return
  }
  const m = buildModel(s, state.run, Date.now())
  const busy = running()
  const ro = state.doc.readOnly || busy
  const h = m.header
  const items = m.items
    .map((it) => {
      const cmd = s.commands.find((c) => c.id === it.id) as Command
      const statusLabel: Record<string, string> = { pending: '대기', disabled: '제외', running: '실행 중', rebooting: '재부팅 대기', passed: '완료', failed: '실패', skipped: '건너뜀', cancelled: '중지' }
      const times = it.start !== '—' ? `<div class="sub times mono"><span>시작 <b>${it.start}</b></span><span>종료 <b>${it.end}</b></span><span data-tick="${esc(it.id)}">${it.duration}</span><span class="${it.status === 'failed' ? 'err' : 'ok'}">${esc(it.exit)}</span></div>` : ''
      const fail = it.failCard
        ? `<div class="fail"><div class="mono">${esc(it.failCard.detail)}</div><div class="row"><span class="sp"></span>
            <button class="s" data-act="show-log" data-id="${it.id}">로그 위치로</button>
            <button class="s" data-act="retry" data-id="${it.id}" ${busy ? 'disabled' : ''}>이 명령부터 다시</button>
            <button class="s" data-act="skip" data-id="${it.id}" ${busy ? 'disabled' : ''}>건너뛰고 계속</button></div></div>`
        : ''
      const del = state.confirmDelete === it.id ? `<button class="s d" data-act="del-confirm" data-id="${it.id}">삭제 확인</button>` : `<button class="s" data-act="del" data-id="${it.id}" ${ro ? 'disabled' : ''} title="삭제">✕</button>`
      return `<li class="${it.status}" ${ro ? '' : 'data-drag'} data-id="${it.id}">
        <div class="head"><span class="grip">⠿</span><input type="checkbox" data-change="enabled" data-id="${it.id}" ${cmd.enabled ? 'checked' : ''} ${ro ? 'disabled' : ''}>
          <span class="no">${it.no ?? '–'}</span><span class="name" title="${esc(it.name)}">${esc(it.name)}</span>
          <span class="pill ${it.status}">${statusLabel[it.status] ?? it.status}</span>
          <button class="s" data-act="edit" data-id="${it.id}" ${ro ? 'disabled' : ''} title="수정">✎</button>${del}</div>
        ${it.description ? `<div class="sub mute">${esc(it.description)}</div>` : ''}
        <div class="sub mono" style="color:#b9c2cc">${esc(it.command)}${RUN_AS_VIEW[cmd.runAs].tag ? ` <span class="pill">${RUN_AS_VIEW[cmd.runAs].tag}</span>` : ''}</div>
        ${times}${fail}</li>`
    })
    .join('')
  body.innerHTML = `${state.sacWarning !== null ? sacWarningCard(state.sacWarning) : ''}
    <div class="card">
      <div class="row"><b>명령 세트</b><span class="mute">원격 작업 폴더</span><input class="mono" data-change="remoteDir" value="${esc(s.remoteDir ?? '')}" placeholder="${esc(pcWorkDir())}" ${ro ? 'disabled' : ''} style="flex:1"><button data-act="new" ${ro ? 'disabled' : ''}>＋ 명령</button></div>
      <div class="row"><span class="mute">오류 시</span>
        <select data-change="onError" ${ro ? 'disabled' : ''}><option value="stop" ${s.onError === 'stop' ? 'selected' : ''}>멈춤</option><option value="continue" ${s.onError === 'continue' ? 'selected' : ''}>건너뛰고 계속</option></select>
        <label><input type="checkbox" data-change="resume" ${s.resumeAfterReboot ? 'checked' : ''} ${ro ? 'disabled' : ''}> 재부팅 후 이어서</label>
        <span class="sp"></span>
        <button class="d" data-act="stop" ${busy ? '' : 'disabled'}>■ 중지</button>
        <button class="p" data-act="start" ${busy || state.starting || h.runnable === 0 || targetGate(state.pcs.length).disabled ? 'disabled' : ''}>▶ 실행 (${h.runnable})</button></div>
      <div class="row"><div class="bar ${esc(state.run?.state ?? '')}"><i style="width:${h.percent}%"></i></div><span>${h.progress} · ${h.stateLabel}</span></div>
      <div class="row mono"><span class="mute">전체</span> 시작 <b>${h.start}</b> · 종료 <b>${h.end}</b> · 소요 <b data-tick="">${h.elapsed || '—'}</b></div>
    </div>
    <div id="form"></div>
    <ul class="q" id="list">${items || '<li class="mute">명령이 없다. 「＋ 명령」 으로 등록한다.</li>'}</ul>`
  renderForm()
}

const KIND_LABEL: Record<CommandKind, string> = { ps: 'PowerShell 명령', copy: '빌드 산출물 복사(해시 검증)', snapshot: '장치 스냅샷', collect: '로그 회수(zip)', reboot: '재부팅' }

function tickTimes(): void {
  const s = set()
  if (!s) return
  const m = buildModel(s, state.run, Date.now())
  const durations = new Map(m.items.map((it) => [it.id, it.duration]))
  for (const el of document.querySelectorAll<HTMLElement>('#leftBody [data-tick]')) {
    const id = el.dataset.tick ?? ''
    el.textContent = id ? (durations.get(id) ?? '') : m.header.elapsed || '—'
  }
}

function renderForm(): void {
  const host = document.getElementById('form')
  if (!host) return
  const e = state.editing
  if (!e) {
    host.innerHTML = ''
    return
  }
  const c: Partial<Command> = e === 'new' ? { kind: 'ps', runAs: 'remote', successExitCodes: [0], timeoutSec: 0, onError: 'inherit' } : e
  const kind = (c.kind ?? 'ps') as CommandKind
  const field = (label: string, name: string, value: unknown, mono = false, placeholder = '') =>
    `<label>${label}</label><input name="${name}" class="${mono ? 'mono' : ''}" value="${esc(value ?? '')}" placeholder="${esc(placeholder)}">`
  const kindFields: Record<CommandKind, string> = {
    ps: `<label>PowerShell 명령</label><textarea name="script" class="mono" rows="3">${esc(c.script ?? '')}</textarea>`,
    copy: field('개발PC 원본 폴더', 'source', c.source, true, 'D:\\...\\bin\\Release') + field('대상 폴더(비우면 원격 작업 폴더)', 'dest', c.dest, true),
    collect: field('회수할 원격 폴더', 'source', c.source, true, 'C:\\RemotePs\\log'),
    snapshot: field('파일 버전을 볼 exe(선택)', 'exePath', c.exePath, true, 'C:\\RemotePs\\app.exe'),
    reboot: '<div class="mute">원격PC를 재부팅하고 다시 접속될 때까지 기다린다.</div>'
  }
  host.innerHTML = `<div class="card form" style="border-color:var(--pri)">
    <div class="row"><b>${e === 'new' ? '명령 등록' : '명령 수정'}</b><span class="sp"></span><button data-act="form-cancel">취소</button><button class="p" data-act="form-save">${e === 'new' ? '추가' : '저장'}</button></div>
    ${field('이름', 'name', c.name)}
    <label>설명</label><textarea name="description" rows="2">${esc(c.description ?? '')}</textarea>
    <label>종류</label><select name="kind" data-change="form-kind">${(Object.keys(KIND_LABEL) as CommandKind[]).map((k) => `<option value="${k}" ${k === kind ? 'selected' : ''}>${KIND_LABEL[k]}</option>`).join('')}</select>
    ${kindFields[kind]}
    <div class="grid2">
      <div>${field('성공 종료코드', 'successExitCodes', (c.successExitCodes ?? [0]).join(', '), true)}</div>
      <div>${field('타임아웃(초, 0 = 무제한)', 'timeoutSec', c.timeoutSec ?? 0, true, '0 = 무제한')}</div>
      <div><label>실행 위치</label><select name="runAs">${RUN_AS.map((r) => `<option value="${r}" ${(c.runAs ?? 'remote') === r ? 'selected' : ''}>${RUN_AS_VIEW[r].option}</option>`).join('')}</select></div>
      <div><label>오류 시</label><select name="onError"><option value="inherit" ${c.onError === 'inherit' ? 'selected' : ''}>세트 설정 따름</option><option value="stop" ${c.onError === 'stop' ? 'selected' : ''}>멈춤</option><option value="continue" ${c.onError === 'continue' ? 'selected' : ''}>계속</option></select></div>
    </div>
    ${field('출력 검증(선택 — 이 문자열이 출력에 있어야 통과)', 'expectOutput', c.expectOutput, true)}
  </div>`
}

function markTimeoutField(): boolean {
  const input = $('#form').querySelector('[name="timeoutSec"]') as HTMLInputElement | null
  if (!input) return true
  const clear = () => {
    input.classList.remove('invalid')
    if (input.nextElementSibling?.classList.contains('field-err')) input.nextElementSibling.remove()
  }
  clear()
  const r = parseTimeoutInput(input.value)
  if (r.ok) return true
  input.classList.add('invalid')
  const msg = document.createElement('div')
  msg.className = 'field-err err'
  msg.textContent = r.error
  input.after(msg)
  input.oninput = () => {
    clear()
    input.oninput = null
  }
  input.focus()
  return false
}

function readForm(): Partial<Command> & { name: string; kind: CommandKind } {
  const form = $('#form')
  const v = (n: string) => ((form.querySelector(`[name="${n}"]`) as HTMLInputElement | null)?.value ?? '').trim()
  const kind = v('kind') as CommandKind
  const codes = v('successExitCodes')
    .split(/[,\s]+/)
    .filter(Boolean)
    .map((x) => Number(x))
  if (!v('name')) throw new Error('이름을 적는다')
  if (codes.length === 0 || codes.some((n) => !Number.isInteger(n))) throw new Error('성공 종료코드는 정수 목록이다(예: 0, 3010)')
  const timeout = parseTimeoutInput(v('timeoutSec'))
  if (!timeout.ok) throw new Error(timeout.error)
  const out: Partial<Command> & { name: string; kind: CommandKind } = {
    name: v('name'),
    description: v('description'),
    kind,
    successExitCodes: codes,
    timeoutSec: timeout.value,
    runAs: runAsOf(v('runAs')),
    onError: v('onError') as Command['onError'],
    expectOutput: v('expectOutput') || undefined,
    script: undefined,
    source: undefined,
    dest: undefined,
    exePath: undefined
  }
  if (kind === 'ps') {
    if (!v('script')) throw new Error('PowerShell 명령을 적는다')
    out.script = v('script')
  }
  if (kind === 'copy' || kind === 'collect') {
    if (!v('source')) throw new Error(kind === 'copy' ? '원본 폴더를 적는다' : '회수할 폴더를 적는다')
    out.source = v('source')
  }
  if (kind === 'copy' && v('dest')) out.dest = v('dest')
  if (kind === 'snapshot' && v('exePath')) out.exePath = v('exePath')
  return out
}

function stripUndefined<T extends object>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T
}

function renderFiles(): void {
  const s = set()
  if (!state.filesPath) state.filesPath = s ? effectiveRemoteDir(s, pcWorkDir()) : pcWorkDir()
  saveView()
  const rows = sortEntries(state.files)
    .map((f) => {
      const del = state.confirmDelete === `f:${f.name}` ? `<button class="s d" data-act="file-del-confirm" data-name="${esc(f.name)}">삭제 확인</button>` : `<button class="s" data-act="file-del" data-name="${esc(f.name)}">삭제</button>`
      return `<tr><td>${f.dir ? `📁 <a href="#" data-act="file-open" data-name="${esc(f.name)}">${esc(f.name)}</a>` : esc(f.name)}</td>
        <td class="mono mute">${f.dir ? '' : f.size.toLocaleString()}</td><td class="mono mute">${f.modified ? new Date(f.modified).toLocaleString() : ''}</td>
        <td>${f.dir ? '' : `<button class="s" data-act="file-down" data-name="${esc(f.name)}">내려받기</button> <button class="s" data-act="file-tail" data-name="${esc(f.name)}">로그로 보기</button>`} ${del}</td></tr>`
    })
    .join('')
  const up = state.uploads.get(state.pcId) ?? null
  const st = up ? uploadStatus(up) : null
  const upBar =
    up && st
      ? `<div class="row"><div class="bar ${up.state === 'done' ? 'completed' : up.state === 'running' ? '' : 'stopped'}"><i style="width:${st.percent}%"></i></div><span class="mono mute">${st.percent}%</span>${st.busy ? '<button class="s d" data-act="file-upload-cancel" title="올리기를 바로 멈춘다(보내던 파일은 지우고 이미 올린 파일은 남긴다)">취소</button>' : ''}</div>
      <div class="mono mute">${esc(st.text)}</div>`
      : ''
  $('#leftBody').innerHTML = `
    <div class="card">
      <div class="row"><span class="mute">원격 경로</span><input class="mono" data-change="filesPath" value="${esc(state.filesPath)}" style="flex:1"><button data-act="file-up-dir" title="한 단계 위 폴더로">상위</button><button class="p" data-act="file-list" title="원격 경로의 파일·폴더를 본다">목록</button></div>
      <div class="row"><span class="mute">개발PC 경로</span><input class="mono" data-change="localPath" value="${esc(state.localPath)}" placeholder="올릴 파일·폴더, 또는 내려받을 폴더" style="flex:1"><button data-act="file-pick" data-mode="file" title="개발PC 파일을 선택 창에서 고른다">파일</button><button data-act="file-pick" data-mode="folder" title="개발PC 폴더를 선택 창에서 고른다">폴더</button><button data-act="file-upload" title="개발PC 경로의 파일·폴더를 원격 경로로 올린다" ${st?.busy ? 'disabled' : ''}>올리기</button></div>
      <div class="row"><input data-change="newDir" id="newDir" placeholder="새 폴더 이름 — 원격 경로 안에 만든다" style="flex:1"><button data-act="file-mkdir" title="원격 경로 안에 이 이름의 폴더를 만든다">새 폴더</button></div>
      ${upBar}
      ${state.filesError ? `<div class="err mono">${esc(state.filesError)}</div>` : ''}
    </div>
    <table class="files">${rows || '<tr><td class="mute">「목록」 을 누른다</td></tr>'}</table>`
}

function renderHistory(): void {
  const d = state.historyDetail
  if (d) {
    const steps = d.steps
      .map(
        (s, i) => `<tr><td>${i + 1}</td><td>${esc(s.name)}</td><td><span class="pill ${s.status}">${esc(s.status)}</span></td>
        <td class="mono">${formatClock(s.startedAt)}</td><td class="mono">${formatClock(s.endedAt)}</td>
        <td class="mono">${s.startedAt && s.endedAt ? formatDuration(s.endedAt - s.startedAt) : ''}</td><td class="mono">${s.exitCode ?? ''}</td></tr>
        ${s.stdout || s.stderr ? `<tr><td></td><td colspan="6"><pre class="mono" style="margin:0;max-height:120px;overflow:auto">${esc(s.stdout)}${s.stderr ? `\n<span class="err">${esc(s.stderr)}</span>` : ''}</pre></td></tr>` : ''}`
      )
      .join('')
    $('#leftBody').innerHTML = `<div class="row"><button data-act="hist-back">← 목록</button><b>${esc(d.setName)}</b><span class="mute">${esc(d.pcName)} · ${esc(d.state)}</span></div>
      <div class="mono mute">${esc(d.dir)}</div>
      <table class="hist"><tr class="mute"><td>#</td><td>명령</td><td>상태</td><td>시작</td><td>종료</td><td>소요</td><td>exit</td></tr>${steps}</table>`
    return
  }
  const rows = state.history
    .map((h) => {
      const passed = h.steps.filter((s) => s.status === 'passed').length
      const failed = h.steps.filter((s) => s.status === 'failed').length
      return `<tr data-act="hist-open" data-pc="${esc(h.pcId)}" data-run="${esc(h.runId)}"><td class="mono">${h.startedAt ? new Date(h.startedAt).toLocaleString() : ''}</td>
        <td>${esc(h.pcName)}</td><td>${esc(h.setName)}</td><td>${esc(h.state)}</td><td class="ok">${passed}</td><td class="err">${failed}</td>
        <td class="mono">${h.startedAt && h.endedAt ? formatDuration(h.endedAt - h.startedAt) : ''}</td></tr>`
    })
    .join('')
  $('#leftBody').innerHTML = `<div class="row"><b>실행 이력</b><span class="sp"></span><button data-act="hist-refresh">새로고침</button></div>
    <table class="hist"><tr class="mute"><td>시작</td><td>PC</td><td>세트</td><td>결과</td><td>통과</td><td>실패</td><td>소요</td></tr>${rows || '<tr><td class="mute" colspan="7">기록이 없다</td></tr>'}</table>`
}

function renderFolders(): void {
  saveView()
  const s = set()
  const body = $('#leftBody')
  if (!s) {
    body.innerHTML = `<div class="card errors"><b class="err">세트 파일을 읽을 수 없다</b><div class="mute">「명령」 탭에서 오류를 확인한다.</div></div>`
    return
  }
  const ro = state.doc.readOnly
  const folders = s.folders ?? []
  const list = folders
    .map((f, i) => {
      const del =
        state.confirmDelete === `rf:${i}`
          ? `<button class="s d" data-act="folder-del-confirm" data-index="${i}">삭제 확인</button>`
          : `<button class="s" data-act="folder-del" data-index="${i}" ${ro ? 'disabled' : ''}>삭제</button>`
      return `<tr class="pick ${i === state.folderSel ? 'sel' : ''}" data-act="folder-pick" data-index="${i}"><td class="mono">${esc(f)}</td><td style="text-align:right">${del}</td></tr>`
    })
    .join('')
  const cur = folders[state.folderSel]
  let content = `<div class="mute">${folders.length ? '위 목록에서 폴더를 고른다' : '등록한 원격 폴더가 없다'}</div>`
  if (cur) {
    const up = parentWithin(cur, state.folderPath)
    const rows = sortEntries(state.folderEntries)
      .map(
        (f) => `<tr class="entry" data-dbl="${f.dir ? 'dir' : 'file'}" data-name="${esc(f.name)}" title="${f.dir ? '더블클릭으로 들어간다' : '문서 파일은 더블클릭으로 새 탭에 연다'}"><td>${f.dir ? '📁 ' : ''}${esc(f.name)}</td>
        <td class="mono mute">${f.dir ? '' : f.size.toLocaleString()}</td><td class="mono mute">${f.modified ? new Date(f.modified).toLocaleString() : ''}</td></tr>`
      )
      .join('')
    const status = state.folderLoading ? '불러오는 중…' : state.folderError ? '' : '빈 폴더'
    content = `<div class="row"><span class="mono" style="flex:1">${esc(state.folderPath)}</span><button data-act="folder-up" ${up === null ? 'disabled' : ''} title="한 단계 위 폴더로(등록 폴더까지)">상위</button><button data-act="folder-refresh" title="이 폴더를 다시 읽는다">새로고침</button></div>
      ${state.folderError ? `<div class="err mono">${esc(state.folderError)}</div>` : ''}
      <table class="files">${(!state.folderLoading && rows) || (status ? `<tr><td class="mute">${status}</td></tr>` : '')}</table>`
  }
  body.innerHTML = `
    <div class="card">
      <div class="row"><input class="mono" data-change="folderAddPath" value="${esc(state.folderAddPath)}" placeholder="등록할 원격 폴더 경로 (예 C:\\Logs)" style="flex:1"><button class="p" data-act="folder-add" ${ro ? 'disabled' : ''} title="상단에서 고른 원격PC 에서 그 경로를 조회해 폴더가 있으면 세트에 등록한다">등록</button></div>
      <table class="files">${list || '<tr><td class="mute">등록한 원격 폴더가 없다</td></tr>'}</table>
    </div>
    ${content}`
}

async function loadFolder(): Promise<void> {
  const f = set()?.folders?.[state.folderSel]
  if (!f) return
  state.folderStale = false
  state.folderLoading = true
  state.folderError = ''
  state.folderEntries = []
  renderFolders()
  try {
    state.folderEntries = await request<FileRow[]>('files.list', { pcId: state.pcId, path: state.folderPath })
  } catch (e) {
    state.folderError = (e as Error).message
  } finally {
    state.folderLoading = false
  }
  if (state.tab === 'folders') renderFolders()
}

async function pickFolder(index: number): Promise<void> {
  const f = set()?.folders?.[index]
  if (!f) return
  state.folderSel = index
  state.folderPath = f
  await loadFolder()
}

async function onDblClick(e: MouseEvent): Promise<void> {
  const row = (e.target as HTMLElement).closest('[data-dbl]') as HTMLElement | null
  if (!row || state.tab !== 'folders') return
  const name = row.dataset.name ?? ''
  if (row.dataset.dbl === 'dir') {
    state.folderPath = joinRemote(state.folderPath, name)
    await loadFolder()
    return
  }
  const f = set()?.folders?.[state.folderSel]
  const entry = state.folderEntries.find((x) => x.name === name)
  if (!f || !entry) return
  const gate = docOpenGate(entry)
  if (!gate.ok) throw new Error(gate.reason)
  await request('folders.openDoc', { pcId: state.pcId, path: joinRemote(state.folderPath, name) }, 120_000)
}

async function listFiles(): Promise<void> {
  state.filesError = ''
  try {
    state.files = await request<FileRow[]>('files.list', { pcId: state.pcId, path: state.filesPath })
  } catch (e) {
    state.files = []
    state.filesError = (e as Error).message
  }
  renderFiles()
}

function onRunUpdate(run: RunSnapshot | null): void {
  state.run = run
  const s = set()
  if (run && s) {
    for (const [i, step] of run.steps.entries()) {
      const prev = state.lastSteps.get(`${run.runId}:${step.id}`)
      if (prev === step.status) continue
      state.lastSteps.set(`${run.runId}:${step.id}`, step.status)
      const name = s.commands[i]?.name ?? step.id
      const at = formatClock(step.endedAt ?? step.startedAt ?? Date.now())
      if (step.status === 'running') {
        queueRun(() => pushRun(`${at} [${i + 1}] 시작 ${name}`, 'mute', i + 1))
        state.liveTail = s.commands[i]?.kind === 'ps' ? joinRemote(joinRemote(joinRemote(effectiveRemoteDir(s, pcWorkDir()), '.runs'), run.runId), String(i)) : ''
      } else if (['passed', 'failed', 'skipped', 'cancelled'].includes(step.status)) {
        const dur = step.startedAt && step.endedAt ? formatDuration(step.endedAt - step.startedAt) : ''
        const summary = `${at} [${i + 1}] ${step.status} ${step.exitCode !== undefined ? `exit ${step.exitCode} ` : ''}(${dur})${step.reason ? ` ${step.reason}` : ''}`
        const live = state.liveTail
        state.liveTail = ''
        queueRun(async () => {
          if (live) await flushLive(live, i + 1)
          else {
            if (step.status !== 'skipped') for (const line of step.stdout.split(/\r?\n/).filter(Boolean)) pushRun(`${at} [${i + 1}] ${line}`, classify(line), i + 1)
            for (const line of step.stderr.split(/\r?\n/).filter(Boolean)) pushRun(`${at} [${i + 1}] ${line}`, 'err', i + 1)
          }
          pushRun(summary, step.status === 'passed' ? 'ok' : 'err', i + 1)
        })
      } else if (step.status === 'rebooting') queueRun(() => pushRun(`${at} [${i + 1}] 재부팅 — 재접속 대기`, 'run', i + 1))
    }
    if (run.state !== 'running') queueRun(() => pushRun(`${formatClock(run.endedAt)} 세트 ${run.state}`, run.state === 'completed' ? 'ok' : 'warn'))
  }
  renderTop()
  if (state.tab === 'commands' && !state.editing) renderCommands()
}

function acceptRun(run: RunSnapshot, adopt = state.starting): boolean {
  if (state.ownRunId === null && !adopt) return false
  if (!ownsRun(run, state.ownRunId, set())) return false
  state.ownRunId = run.runId
  return true
}

let runLog: Promise<void> = Promise.resolve()

function queueRun(fn: () => void | Promise<void>): void {
  runLog = runLog.then(fn)
}

function pushRun(text: string, cls: string, no?: number): void {
  const last = state.runLines[state.runLines.length - 1]
  if (last?.text === text) return
  state.runLines.push({ text, cls, no })
  if (state.runLines.length > 5000) state.runLines.splice(0, 1000)
  if (state.logSource === 'run') renderLog()
}

function levelMatch(text: string): boolean {
  if (state.logLevel === 'error') return /error|fail|exception|실패|오류/i.test(text)
  if (state.logLevel === 'warn') return /warn|error|fail|exception|실패|오류|경고/i.test(text)
  return true
}

function classify(text: string): string {
  if (/error|fail|exception|실패|오류/i.test(text)) return 'err'
  if (/warn|경고/i.test(text)) return 'warn'
  return ''
}

function fillLogCmd(): void {
  const sel = $<HTMLSelectElement>('#logCmd')
  sel.hidden = state.logSource !== 'run'
  const names = state.run ? state.run.steps.map((st) => (st as { name?: string }).name ?? st.id) : (set()?.commands.map((c) => c.name) ?? [])
  const options = [['', '전체 명령'], ...names.map((n, i) => [String(i + 1), `${i + 1}. ${n}`])]
  const sig = options.map((o) => o.join('=')).join('|')
  if (state.logCmd !== null && state.logCmd > names.length) state.logCmd = null
  if (sel.dataset.sig !== sig) {
    sel.innerHTML = options.map(([v, t]) => `<option value="${v}">${esc(t)}</option>`).join('')
    sel.dataset.sig = sig
  }
  sel.value = state.logCmd === null ? '' : String(state.logCmd)
}

function renderLog(): void {
  saveView()
  fillLogCmd()
  const lines = state.logSource === 'run' ? filterRunLines(state.runLines, state.logCmd) : state.logLines
  const q = state.logSearch.toLowerCase()
  const el = $('#log')
  el.innerHTML = lines
    .filter((l) => levelMatch(l.text) && (!q || l.text.toLowerCase().includes(q)))
    .slice(-3000)
    .map((l) => `<div class="${l.cls}">${esc(l.text)}</div>`)
    .join('')
  if (state.follow) el.scrollTop = el.scrollHeight
}

let logTimer: ReturnType<typeof setInterval> | undefined

function restartLogPolling(): void {
  if (logTimer) clearInterval(logTimer)
  logTimer = setInterval(() => void pollLogOnce(), 1500)
}

async function readLive(dir: string, no: number): Promise<void> {
  for (const [file, cls] of [
    ['out.txt', ''],
    ['err.txt', 'err']
  ] as const) {
    const r = await request<{ lines: string[] }>('logs.read', { pcId: state.pcId, path: joinRemote(dir, file) })
    for (const line of r.lines) pushRun(`${formatClock(Date.now())} [${no}] ${line}`, cls || classify(line), no)
  }
}

async function flushLive(dir: string, no: number): Promise<void> {
  await readLive(dir, no).catch((e: Error) => notify(`로그 읽기 실패: ${e.message}`))
}

async function pollLog(): Promise<void> {
  try {
    if (state.liveTail && running()) {
      const s = set()
      const no = (state.run?.current ?? 0) + 1
      if (s) await readLive(state.liveTail, no)
    }
    if (state.logSource === 'file' && state.logPath) {
      const r = await request<{ lines: string[] }>('logs.read', { pcId: state.pcId, path: state.logPath })
      if (r.lines.length) {
        for (const line of r.lines) pushLog(line, classify(line))
        renderLog()
      }
    }
    if (state.logSource === 'Application' || state.logSource === 'System') {
      const since = state.eventsSince || Date.now() - 3600_000
      const events = await request<{ time: number; level: string; id: number; provider: string; message: string }[]>('logs.events', {
        pcId: state.pcId,
        logName: state.logSource,
        sinceMs: since,
        max: 200
      })
      const fresh = events.filter((e) => e.time > state.eventsSince).sort((a, b) => a.time - b.time)
      if (fresh.length) {
        state.eventsSince = fresh[fresh.length - 1].time
        for (const e of fresh) pushLog(`${formatClock(e.time)} [${e.level}] ${e.provider} ${e.id}: ${e.message.split(/\r?\n/)[0]}`, classify(e.level))
        renderLog()
      }
    }
  } catch (e) {
    notify(`로그 읽기 실패: ${(e as Error).message}`)
  }
}

const pollLogOnce = singleFlight(pollLog)

function pushLog(text: string, cls: string): void {
  state.logLines.push({ text, cls })
  if (state.logLines.length > 5000) state.logLines.splice(0, 1000)
}

function term(text: string, cls = ''): void {
  termLines([{ text, cls: cls as ConsoleLine['cls'] }])
}

function termLines(lines: ConsoleLine[]): void {
  if (!lines.length) return
  const el = $('#term')
  const frag = document.createDocumentFragment()
  for (const l of lines) {
    const span = document.createElement('span')
    if (l.cls) span.className = l.cls
    span.textContent = l.text.endsWith('\n') ? l.text : l.text + '\n'
    frag.append(span)
  }
  el.append(frag)
  const spans = [...el.children]
  const drop = frontDrop(
    spans.map((s) => s.textContent?.length ?? 0),
    CONSOLE_MAX_LINES,
    CONSOLE_MAX_CHARS
  )
  for (const s of spans.slice(0, drop)) s.remove()
  el.scrollTop = el.scrollHeight
}

type ConsoleTail = { lines: ConsoleLine[]; seq: number; running: boolean; prompt: string }
const consoleSeq = new Map<string, number>()
const consoleFollowing = new Set<string>()

async function followConsole(pcId: string, run?: Promise<unknown>): Promise<{ errors: string[]; sawRunning: boolean }> {
  let settled = !run
  run?.then(
    () => (settled = true),
    () => (settled = true)
  )
  const seen = { errors: [] as string[], sawRunning: false }
  consoleFollowing.add(pcId)
  try {
    for (;;) {
      const after = consoleSeq.get(pcId) ?? 0
      const t = await request<ConsoleTail>('console.tail', { pcId, after })
      if (t.running) seen.sawRunning = true
      if (state.pcId === pcId && consoleSeq.get(pcId) === after) {
        termLines(t.lines)
        consoleSeq.set(pcId, t.seq)
        seen.errors.push(...t.lines.filter((l) => l.cls === 'er').map((l) => l.text))
        if (!t.running) $('#conPrompt').textContent = consolePrompt(t.prompt)
      }
      if (settled && !t.running) return seen
      await new Promise((res) => setTimeout(res, 300))
    }
  } finally {
    consoleFollowing.delete(pcId)
  }
}

async function restoreConsole(): Promise<void> {
  const pcId = state.pcId
  const c = await request<{ open: boolean; prompt: string; lines: ConsoleLine[]; history: string[]; seq: number; running: boolean }>('console.state', { pcId })
  $('#term').textContent = ''
  termLines(c.lines)
  consoleSeq.set(pcId, c.seq)
  state.consoleOpenFor = c.open ? pcId : ''
  $('#conPrompt').textContent = consolePrompt(c.prompt)
  state.consoleHistory = c.history
  state.consoleIndex = c.history.length
  if (c.running && !consoleFollowing.has(pcId)) void followConsole(pcId).catch((e) => term((e as Error).message, 'er'))
}

async function ensureConsole(): Promise<void> {
  if (state.consoleOpenFor === state.pcId) return
  term(`${pc()?.name ?? state.pcId} 에 콘솔을 여는 중…`, 'sy')
  const r = await request<{ prompt: string }>('console.open', { pcId: state.pcId }, 60_000)
  state.consoleOpenFor = state.pcId
  $('#conPrompt').textContent = consolePrompt(r.prompt)
}

async function runConsole(): Promise<void> {
  const input = $<HTMLInputElement>('#conInput')
  const code = input.value
  if (!code.trim() || state.consoleBusy) return
  state.consoleBusy = true
  input.value = ''
  state.consoleHistory = addHistory(state.consoleHistory, code)
  state.consoleIndex = state.consoleHistory.length
  try {
    const remote = state.consoleMode === 'remote'
    if (remote) await ensureConsole()
    const pcId = state.pcId
    const run = request(RUN_AS_VIEW[state.consoleMode].call, { pcId, code, typed: true }, remote ? 120_000 : 150_000)
    const seen = await followConsole(pcId, run)
    try {
      await run
    } catch (e) {
      const message = (e as Error).message
      if (!seen.sawRunning && !seen.errors.includes(message)) term(message, 'er')
    }
  } catch (e) {
    term((e as Error).message, 'er')
  } finally {
    state.consoleBusy = false
  }
}

function wireRight(): void {
  $<HTMLSelectElement>('#conMode').value = state.consoleMode
  const input = $<HTMLInputElement>('#conInput')
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') void runConsole()
    else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault()
      const n = state.consoleHistory.length
      state.consoleIndex = Math.max(0, Math.min(n, state.consoleIndex + (e.key === 'ArrowUp' ? -1 : 1)))
      input.value = state.consoleHistory[state.consoleIndex] ?? ''
    } else if (e.key === 'c' && e.ctrlKey && state.consoleBusy) void guarded(() => request('console.interrupt', { pcId: state.pcId }))
  })
  $<HTMLSelectElement>('#conMode').addEventListener('change', (e) => {
    state.consoleMode = runAsOf((e.target as HTMLSelectElement).value)
    localStorage.setItem('remoteps.conMode', state.consoleMode)
    term(RUN_AS_VIEW[state.consoleMode].hint, 'sy')
  })
  $<HTMLSelectElement>('#logSource').addEventListener('change', (e) => {
    state.logSource = (e.target as HTMLSelectElement).value as LogSource
    $('#logPath').hidden = state.logSource !== 'file'
    state.logLines = []
    state.eventsSince = 0
    renderLog()
  })
  $<HTMLSelectElement>('#logCmd').addEventListener('change', (e) => {
    const v = (e.target as HTMLSelectElement).value
    state.logCmd = v === '' ? null : Number(v)
    renderLog()
  })
  $<HTMLInputElement>('#logPath').addEventListener('change', (e) => {
    state.logPath = (e.target as HTMLInputElement).value.trim()
    state.logLines = []
    renderLog()
  })
  $<HTMLSelectElement>('#logLevel').addEventListener('change', (e) => {
    state.logLevel = (e.target as HTMLSelectElement).value
    renderLog()
  })
  $<HTMLInputElement>('#logSearch').addEventListener('input', (e) => {
    state.logSearch = (e.target as HTMLInputElement).value
    renderLog()
  })
  $<HTMLInputElement>('#follow').addEventListener('change', (e) => {
    state.follow = (e.target as HTMLInputElement).checked
  })
}

function readFold(): { console: boolean; log: boolean } {
  try {
    const v = JSON.parse(localStorage.getItem('remoteps.fold') ?? '{}') as { console?: boolean; log?: boolean }
    return { console: v.console === true, log: v.log === true }
  } catch {
    return { console: false, log: false }
  }
}

function applyFold(folded = readFold()): void {
  const right = $<HTMLElement>('.right')
  right.style.gridTemplateRows = rightPaneRows(folded)
  right.classList.toggle('folding', folded.console || folded.log)
  $('#term').closest('.pane')?.classList.toggle('folded', folded.console)
  $('#log').closest('.pane')?.classList.toggle('folded', folded.log)
  $('#term').hidden = folded.console
  $('#cmdline').hidden = folded.console
  $('#log').hidden = folded.log
  $<HTMLElement>('#hsplit').style.visibility = folded.console || folded.log ? 'hidden' : ''
  $('#foldConsole').textContent = folded.console ? '▸' : '▾'
  $('#foldLog').textContent = folded.log ? '▸' : '▾'
}

function toggleFold(pane: 'console' | 'log'): void {
  const folded = readFold()
  folded[pane] = !folded[pane]
  try {
    localStorage.setItem('remoteps.fold', JSON.stringify(folded))
  } catch {}
  applyFold(folded)
}

function wireSplitters(): void {
  const drag = (id: string, onMove: (e: MouseEvent) => void) => {
    $(id).addEventListener('mousedown', (down) => {
      down.preventDefault()
      const move = (e: MouseEvent) => onMove(e)
      const up = () => {
        window.removeEventListener('mousemove', move)
        window.removeEventListener('mouseup', up)
      }
      window.addEventListener('mousemove', move)
      window.addEventListener('mouseup', up)
    })
  }
  drag('#vsplit', (e) => {
    const pct = Math.max(25, Math.min(75, (e.clientX / window.innerWidth) * 100))
    document.documentElement.style.setProperty('--left', `${pct}%`)
  })
  drag('#hsplit', (e) => {
    const rect = $('.right').getBoundingClientRect()
    const pct = Math.max(15, Math.min(85, ((e.clientY - rect.top) / rect.height) * 100))
    document.documentElement.style.setProperty('--top', `${pct}%`)
  })
}

function wireDrag(): void {
  document.body.addEventListener('mousedown', (down) => {
    if (down.button !== 0 || (down.target as HTMLElement).closest('input,button,select,textarea,a')) return
    const src = (down.target as HTMLElement).closest('#list li[data-drag]') as HTMLElement | null
    if (!src) return
    const rows = Array.from(document.querySelectorAll<HTMLElement>('#list > li[data-id]'))
    const from = rows.indexOf(src)
    const mids = rows.map((li) => { const r = li.getBoundingClientRect(); return r.top + r.height / 2 })
    const step = src.getBoundingClientRect().height + parseFloat(getComputedStyle(src).marginBottom)
    let dragging = false
    let to = from
    const move = (e: MouseEvent) => {
      if (!dragging) {
        if (Math.abs(e.clientX - down.clientX) + Math.abs(e.clientY - down.clientY) < 5) return
        dragging = true
        window.getSelection()?.removeAllRanges()
        document.body.classList.add('dragging')
        $('#list').classList.add('sorting')
        src.classList.add('lifted')
      }
      e.preventDefault()
      const dy = e.clientY - down.clientY
      src.style.transform = `translateY(${dy}px)`
      to = mids.filter((m, i) => i !== from && m < mids[from] + dy).length
      rows.forEach((li, i) => {
        if (i === from) return
        const shift = i < from ? (i >= to ? step : 0) : i - 1 < to ? -step : 0
        li.style.transform = shift ? `translateY(${shift}px)` : ''
      })
    }
    const up = () => {
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
      document.body.classList.remove('dragging')
      document.getElementById('list')?.classList.remove('sorting')
      src.classList.remove('lifted')
      rows.forEach((li) => (li.style.transform = ''))
      if (!dragging || to === from) return
      editSet(state.doc, (x) => moveCommand(x, src.dataset.id ?? '', to))
      renderCommands()
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
  })
}

async function refreshPcs(): Promise<void> {
  state.pcs = await request<PcRow[]>('pcs.list')
  state.pcId = pickPcId(state.pcId, state.pcs.map((p) => p.id))
  renderTop()
  if (state.tab === 'commands' && !state.editing) renderCommands()
}

async function selectPc(id: string): Promise<void> {
  state.pcId = id
  state.sacWarning = sacStep(state.sacWarning, { kind: 'pc-change' }).warning
  localStorage.setItem('remoteps.pc', id)
  state.files = []
  state.filesPath = ''
  state.logLines = []
  state.ownRunId = null
  state.runLines = []
  state.folderPath = folderPathAfterPcChange(set(), state.folderSel)
  state.folderEntries = []
  state.folderError = ''
  await restoreConsole()
  const run = await request<RunSnapshot | null>('run.status', { pcId: id })
  onRunUpdate(run && acceptRun(run, true) ? run : null)
  state.folderStale = state.folderPath !== ''
  renderLeft()
  if (state.folderStale && state.tab === 'folders') await loadFolder()
}

async function onClick(e: MouseEvent): Promise<void> {
  const target = (e.target as HTMLElement).closest('[data-act],[data-tab]') as HTMLElement | null
  if (!target) return
  if (target.tagName === 'A') e.preventDefault()
  if (target.dataset.tab) {
    state.tab = target.dataset.tab as Tab
    state.confirmDelete = ''
    renderLeft()
    if (state.tab === 'history') await guarded(loadHistory)
    if (state.tab === 'folders' && state.folderStale) await loadFolder()
    return
  }
  const id = target.dataset.id ?? ''
  const s = set()
  const act = target.dataset.act
  await guarded(async () => {
    switch (act) {
      case 'notice-close':
        notify('')
        return
      case 'help':
        await request('help.open')
        return
      case 'pc-test': {
        const r = await request<{ ok: boolean; message?: string }>('pcs.test', { id: state.pcId }, 90_000)
        notify(r.ok ? '' : r.message ?? '연결 실패')
        await refreshPcs()
        return
      }
      case 'start':
        await startRun({})
        return
      case 'start-sac': {
        const next = sacStep(state.sacWarning, { kind: 'confirm' })
        state.sacWarning = next.warning
        if (next.retry) await startRun(next.retry)
        else renderLeft()
        return
      }
      case 'sac-cancel':
        stepSac({ kind: 'cancel' })
        return
      case 'stop':
        await request('run.stop', { pcId: state.pcId })
        return
      case 'retry':
        await request('run.retryFrom', { pcId: state.pcId, id })
        return
      case 'skip':
        await request('run.skip', { pcId: state.pcId, id })
        return
      case 'show-log': {
        state.logSource = 'run'
        $<HTMLSelectElement>('#logSource').value = 'run'
        $('#logPath').hidden = true
        state.logCmd = (s?.commands.findIndex((c) => c.id === id) ?? 0) + 1
        state.logSearch = ''
        $<HTMLInputElement>('#logSearch').value = ''
        renderLog()
        return
      }
      case 'edit':
        state.editing = s?.commands.find((c) => c.id === id) ?? null
        renderCommands()
        return
      case 'new':
        state.editing = 'new'
        renderCommands()
        return
      case 'del':
        state.confirmDelete = id
        renderCommands()
        return
      case 'del-confirm':
        editSet(state.doc, (x) => removeCommand(x, id))
        state.confirmDelete = ''
        renderCommands()
        return
      case 'form-cancel':
        state.editing = null
        renderCommands()
        return
      case 'form-save': {
        if (!markTimeoutField()) return
        const data = readForm()
        const editing = state.editing
        if (editing === 'new') editSet(state.doc, (x) => addCommand(x, stripUndefined(data)))
        else if (editing) editSet(state.doc, (x) => updateCommand(x, editing.id, data))
        state.editing = null
        renderCommands()
        return
      }
      case 'file-list':
        await listFiles()
        return
      case 'folder-add': {
        if (!s) return
        const step = folderAddStep(s, state.pcId, state.folderAddPath)
        if (step.kind === 'error') throw new Error(step.message)
        let entries: FileRow[]
        try {
          entries = await request<FileRow[]>('files.list', { pcId: state.pcId, path: step.path })
        } catch (e) {
          throw new Error(`등록하지 않음 — ${(e as Error).message}`)
        }
        editSet(state.doc, (x) => {
          const r = addFolder(x, step.path)
          return r.ok ? r.set : x
        })
        state.folderAddPath = ''
        state.folderSel = (set()?.folders?.length ?? 1) - 1
        state.folderPath = step.path
        state.folderEntries = entries
        state.folderError = ''
        renderFolders()
        return
      }
      case 'folder-pick':
        state.confirmDelete = ''
        await pickFolder(Number(target.dataset.index))
        return
      case 'folder-del':
        state.confirmDelete = `rf:${target.dataset.index}`
        renderFolders()
        return
      case 'folder-del-confirm': {
        const i = Number(target.dataset.index)
        editSet(state.doc, (x) => removeFolder(x, i))
        state.confirmDelete = ''
        if (state.folderSel === i) {
          state.folderSel = -1
          state.folderEntries = []
          state.folderError = ''
        } else if (state.folderSel > i) state.folderSel--
        renderFolders()
        return
      }
      case 'folder-up': {
        const f = s?.folders?.[state.folderSel]
        const up = f ? parentWithin(f.path, state.folderPath) : null
        if (up === null) return
        state.folderPath = up
        await loadFolder()
        return
      }
      case 'folder-refresh':
        await loadFolder()
        return
      case 'file-up-dir':
        state.filesPath = state.filesPath.replace(/[\\/]+$/, '').replace(/[\\/][^\\/]*$/, '') || state.filesPath
        await listFiles()
        return
      case 'file-open':
        state.filesPath = joinRemote(state.filesPath, target.dataset.name ?? '')
        await listFiles()
        return
      case 'file-pick': {
        const r = await request<{ path: string | null }>('local.pick', { mode: target.dataset.mode, initial: state.localPath }, 600_000)
        if (r.path) {
          state.localPath = r.path
          renderFiles()
        }
        return
      }
      case 'file-mkdir': {
        const name = ($('#newDir') as HTMLInputElement).value.trim()
        if (!name) throw new Error('새 폴더 이름을 적는다')
        await request('files.mkdir', { pcId: state.pcId, path: joinRemote(state.filesPath, name) })
        await listFiles()
        return
      }
      case 'file-del':
        state.confirmDelete = `f:${target.dataset.name}`
        renderFiles()
        return
      case 'file-del-confirm':
        await request('files.remove', { pcId: state.pcId, path: joinRemote(state.filesPath, target.dataset.name ?? '') })
        state.confirmDelete = ''
        await listFiles()
        return
      case 'file-upload': {
        if (!state.localPath) throw new Error('올릴 개발PC 경로를 적는다')
        const name = state.localPath.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? ''
        const pcId = state.pcId
        state.uploads.set(pcId, { state: 'running', doneFiles: 0, totalFiles: 0, doneBytes: 0, totalBytes: 0, current: '' })
        renderFiles()
        try {
          await request('files.upload', { pcId, local: state.localPath, remote: joinRemote(state.filesPath, name) }, 120_000)
        } catch (e) {
          state.uploads.delete(pcId)
          renderFiles()
          throw e
        }
        return
      }
      case 'file-upload-cancel':
        await request('files.uploadCancel', { pcId: state.pcId })
        return
      case 'file-down': {
        if (!state.localPath) throw new Error('내려받을 개발PC 폴더를 「개발PC 경로」 에 적는다')
        const name = target.dataset.name ?? ''
        await request('files.download', { pcId: state.pcId, remote: joinRemote(state.filesPath, name), local: joinRemote(state.localPath, name) }, 120_000)
        notify(`내려받음: ${joinRemote(state.localPath, name)}`)
        return
      }
      case 'file-tail':
        state.logSource = 'file'
        state.logPath = joinRemote(state.filesPath, target.dataset.name ?? '')
        state.logLines = []
        $<HTMLSelectElement>('#logSource').value = 'file'
        $<HTMLInputElement>('#logPath').hidden = false
        $<HTMLInputElement>('#logPath').value = state.logPath
        renderLog()
        return
      case 'hist-refresh':
        await loadHistory()
        return
      case 'hist-open':
        state.historyDetail = await request<HistoryRow | null>('history.get', { pcId: target.dataset.pc, runId: target.dataset.run })
        renderHistory()
        return
      case 'hist-back':
        state.historyDetail = null
        renderHistory()
        return
      case 'con-run':
        await runConsole()
        return
      case 'con-interrupt':
        await request('console.interrupt', { pcId: state.pcId })
        return
      case 'fold':
        toggleFold(target.dataset.pane === 'log' ? 'log' : 'console')
        return
      case 'con-clear':
        await request('console.clear', { pcId: state.pcId })
        $('#term').textContent = ''
        return
      case 'con-new':
        await request('console.close', { pcId: state.pcId })
        state.consoleOpenFor = ''
        $('#term').textContent = ''
        await ensureConsole()
        return
      case 'terminal':
        await request('terminal.open', { pcId: state.pcId })
        return
      case 'log-clear':
        if (state.logSource === 'run') state.runLines = []
        else state.logLines = []
        renderLog()
        return
      case 'log-fetch': {
        if (state.logSource !== 'file' || !state.logPath) throw new Error('「로그 파일」 을 고르고 경로를 적은 뒤 회수한다')
        const r = await request<{ local: string }>('logs.fetch', { pcId: state.pcId, path: state.logPath }, 120_000)
        notify(`회수함: ${r.local}`)
        return
      }
    }
  })
}

async function onChange(e: Event): Promise<void> {
  const el = e.target as HTMLInputElement
  const kind = el.dataset.change
  if (!kind) return
  await guarded(async () => {
    switch (kind) {
      case 'pc':
        await selectPc(el.value)
        return
      case 'enabled':
        editSet(state.doc, (x) => updateCommand(x, el.dataset.id ?? '', { enabled: el.checked }))
        renderCommands()
        return
      case 'onError':
        editSet(state.doc, (x) => ({ ...x, onError: el.value === 'continue' ? 'continue' : 'stop' }))
        return
      case 'resume':
        editSet(state.doc, (x) => ({ ...x, resumeAfterReboot: el.checked }))
        return
      case 'remoteDir':
        editSet(state.doc, (x) => withRemoteDirInput(x, el.value))
        return
      case 'form-kind': {
        const current = state.editing === 'new' || !state.editing ? {} : state.editing
        state.editing = { ...(current as Command), kind: el.value as CommandKind }
        renderForm()
        return
      }
      case 'filesPath':
        state.filesPath = el.value.trim()
        return
      case 'localPath':
        state.localPath = el.value.trim()
        return
      case 'folderAddPath':
        state.folderAddPath = el.value
        return
    }
  })
}

async function loadHistory(): Promise<void> {
  state.history = await request<HistoryRow[]>('history.list')
  state.historyDetail = null
  renderHistory()
}

async function main(): Promise<void> {
  mount()
  state.doc = await startSync()
  state.doc.onReplace(() => {
    renderTop()
    if (!state.editing) renderLeft()
  })
  renderTop()
  renderLeft()
  plugin.on('run.changed' as never, ((p: { pcId: string; run: RunSnapshot }) => {
    if (p.pcId === state.pcId && acceptRun(p.run)) onRunUpdate(p.run)
  }) as never)
  plugin.on('run.finished' as never, ((p: { pcId: string; run: RunSnapshot; dir: string }) => {
    if (p.pcId !== state.pcId || !acceptRun(p.run)) return
    onRunUpdate(p.run)
    queueRun(() => pushRun(`결과 폴더: ${p.dir}`, 'mute'))
  }) as never)
  plugin.on('run.error' as never, ((p: { pcId: string; runId: string; message: string }) => {
    if (p.pcId === state.pcId && p.runId === state.ownRunId) notify(p.message)
  }) as never)
  plugin.on('pcs.changed' as never, (() => void refreshPcs().catch(() => undefined)) as never)
  plugin.on('files.progress' as never, ((p: UploadSnapshot & { pcId: string }) => {
    state.uploads.set(p.pcId, p)
    if (p.pcId !== state.pcId) return
    if (p.state !== 'running') {
      notify(`올리기: ${uploadStatus(p).text}`)
      if (state.tab === 'files') void listFiles()
    }
    if (state.tab === 'files') renderFiles()
  }) as never)
  restartLogPolling()
  setInterval(() => {
    if (running() && state.tab === 'commands' && !state.editing) tickTimes()
  }, 1000)
  await guarded(async () => {
    await refreshPcs()
    if (state.pcId) await selectPc(state.pcId)
    await applyView()
  })
}

void main()
