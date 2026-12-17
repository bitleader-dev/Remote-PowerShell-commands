import { assert, test } from 'orca/testing'
import { parseSet, serializeSet } from '../../src/domain/commandSet'
import { addHistory, buildModel, singleFlight,filterRunLines, folderAddStep, folderPathAfterPcChange, formatClock, formatDuration, ownsRun, sortEntries, parseTimeoutInput, pickPcId, restoreView, rightPaneRows, RUN_AS_VIEW, runAsOf, sacStep, sacWarningCard, targetGate, TIMEOUT_INPUT_ERROR, uploadStatus, withRemoteDirInput, type RunSnapshot } from './view'

test('원격 작업 폴더 입력을 비우면 세트에서 remoteDir 키가 빠지고, 값을 넣으면 앞뒤 공백 없이 그 값이 된다', () => {
  const r = parseSet(JSON.stringify({ version: 1, name: 's', remoteDir: 'E:\\Old', commands: [] }))
  if (!r.ok) throw new Error(r.errors.join('; '))
  for (const text of ['', '   ']) assert.equal('remoteDir' in withRemoteDirInput(r.set, text), false)
  assert.equal(withRemoteDirInput(r.set, '  E:\\Own  ').remoteDir, 'E:\\Own')
  assert.equal(withRemoteDirInput(r.set, '').name, 's')
})

test('실행 위치 콤보 값 system 은 SYSTEM 으로 저장·표시되고 콘솔은 console.evalSystem 을 부른다', () => {
  const v = runAsOf('system')
  assert.equal(v, 'system')
  assert.deepEqual([RUN_AS_VIEW[v].tag, RUN_AS_VIEW[v].call], ['SYSTEM', 'console.evalSystem'])
  assert.deepEqual([runAsOf('user'), RUN_AS_VIEW.user.call], ['user', 'console.evalUser'])
})

test('편집기 이전 명령은 100개에서 하나 더하면 가장 오래된 것이 빠지고 원본은 그대로다', () => {
  const full = Array.from({ length: 100 }, (_, i) => `c${i}`)
  const next = addHistory(full, 'new')
  assert.deepEqual([next.length, next[0], next.at(-1)], [100, 'c1', 'new'])
  assert.equal(full.length, 100)
  assert.deepEqual(addHistory(['a'], 'b'), ['a', 'b'])
})

test('모르는 실행 위치 값은 원격 세션으로 — 표지 없이 console.eval', () => {
  const v = runAsOf('admin')
  assert.equal(v, 'remote')
  assert.deepEqual([RUN_AS_VIEW[v].tag, RUN_AS_VIEW[v].call], ['', 'console.eval'])
})

test('대상 PC — 저장된 선택이 목록에 있으면 그것, 없으면 첫 PC, 목록이 비면 빈 값', () => {
  assert.equal(pickPcId('pc-b', ['pc-a', 'pc-b']), 'pc-b')
  assert.equal(pickPcId('localhost', ['pc-a', 'pc-b']), 'pc-a')
  assert.equal(pickPcId(null, ['pc-a']), 'pc-a')
  assert.equal(pickPcId('pc-a', []), '')
})

test('원격PC 가 없으면 추가 안내를 내고 실행·연결 확인을 막는다', () => {
  const none = targetGate(0)
  assert.equal(none.disabled, true)
  assert.match(none.notice, /원격PC.*「＋ PC」/)
  assert.deepEqual(targetGate(2), { notice: '', disabled: false })
})

test('실행 출력 줄을 명령 번호로 거른다 — 전체는 모두, 번호는 그 명령 줄만', () => {
  const lines = [
    { text: '[1] 시작', cls: 'mute', no: 1 },
    { text: '[1] out', cls: '', no: 1 },
    { text: '[3] err', cls: 'err', no: 3 },
    { text: '세트 stopped', cls: 'warn' }
  ]
  assert.deepEqual(filterRunLines(lines, null), lines)
  assert.deepEqual(filterRunLines(lines, 1).map((l) => l.text), ['[1] 시작', '[1] out'])
  assert.deepEqual(filterRunLines(lines, 3).map((l) => l.text), ['[3] err'])
  assert.deepEqual(filterRunLines(lines, 2), [])
})

test('원격 목록은 폴더 먼저, 같은 종류끼리는 이름순이다', () => {
  const rows = [
    { name: 'b.txt', dir: false },
    { name: 'z', dir: true },
    { name: 'a.log', dir: false },
    { name: 'm', dir: true }
  ]
  assert.deepEqual(sortEntries(rows).map((r) => r.name), ['m', 'z', 'a.log', 'b.txt'])
  assert.deepEqual(rows.map((r) => r.name), ['b.txt', 'z', 'a.log', 'm'])
})

test('상단 PC 를 바꾸면 고른 등록 폴더의 등록 경로로 돌아가고, 고른 폴더가 없으면 빈 경로다', () => {
  const r = parseSet(JSON.stringify({ version: 1, name: 's', folders: ['C:\\Logs', 'D:\\Data'], commands: [] }))
  if (!r.ok) throw new Error(r.errors.join('; '))
  assert.equal(folderPathAfterPcChange(r.set, 1), 'D:\\Data')
  assert.equal(folderPathAfterPcChange(r.set, 0), 'C:\\Logs')
  assert.equal(folderPathAfterPcChange(r.set, -1), '')
  assert.equal(folderPathAfterPcChange(r.set, 5), '')
  assert.equal(folderPathAfterPcChange(null, 0), '')
})

test('폴더 등록 판정 — 빈 입력·PC 없음·경로 규칙 위반·중복은 안내, 정상은 그 경로의 조회가 필요하다', () => {
  const r = parseSet(JSON.stringify({ version: 1, name: 's', folders: ['C:\\Logs'], commands: [] }))
  if (!r.ok) throw new Error(r.errors.join('; '))
  const s = r.set
  assert.equal(folderAddStep(s, 'pc-1', '   ').kind, 'error')
  const noPc = folderAddStep(s, '', 'D:\\Data')
  assert.ok(noPc.kind === 'error' && noPc.message.includes('원격PC 를 먼저'))
  assert.equal(folderAddStep(s, 'pc-1', 'Logs').kind, 'error')
  for (const pc of ['pc-1', 'pc-2']) {
    const dup = folderAddStep(s, pc, 'c:\\logs\\')
    assert.ok(dup.kind === 'error' && dup.message.includes('이미'), pc)
  }
  assert.deepEqual(folderAddStep(s, 'pc-1', '  D:\\Data  '), { kind: 'check', path: 'D:\\Data' })
})

test('실행 소유 판정 — 이 편집기가 시작한 실행만, 모르면 세트 내용이 같은 실행만 받는다', () => {
  const parse = (script: string) => {
    const r = parseSet(JSON.stringify({ version: 1, name: 'A', commands: [{ id: 'c1', name: 'x', kind: 'ps', script }] }))
    assert.ok(r.ok)
    return r.ok ? r.set : null
  }
  const mine = parse('x')
  const other = parse('y')
  const run = (runId: string, set: typeof mine) => ({ runId, setKey: set && serializeSet(set), state: 'running', current: 0, steps: [] }) as unknown as RunSnapshot
  assert.equal(ownsRun(run('r1', other), 'r1', mine), true)
  assert.equal(ownsRun(run('r2', mine), 'r1', mine), false)
  assert.equal(ownsRun(run('r2', mine), null, mine), true)
  assert.equal(ownsRun(run('r2', other), null, mine), false)
  assert.equal(ownsRun(run('r2', mine), null, null), false)
  const registered = mine && { ...mine, folders: ['C:\\Logs'] }
  assert.equal(ownsRun(run('r2', mine), null, registered), true)
})

test('타임아웃 입력 —빈칸·0 은 무제한(0), 0 이상 정수만 받고 나머지는 오류', () => {
  for (const [text, value] of [['', 0], ['   ', 0], ['0', 0], ['30', 30], [' 45 ', 45]] as const) assert.deepEqual(parseTimeoutInput(text), { ok: true, value }, text)
  for (const text of ['-1', 'abc', '1.5', '10초']) assert.deepEqual(parseTimeoutInput(text), { ok: false, error: TIMEOUT_INPUT_ERROR }, text)
})

test('올리기 진행 문구와 비율은 전체 크기 기준이고 상태마다 문구가 다르다', () => {
  const base = { doneFiles: 1, totalFiles: 3, doneBytes: 250, totalBytes: 1000, current: 'sub\\b.txt' }
  assert.deepEqual(uploadStatus({ ...base, state: 'running' }), { percent: 25, text: '1/3 · sub\\b.txt', busy: true })
  assert.deepEqual(uploadStatus({ ...base, state: 'running', doneBytes: 0, totalBytes: 0, current: '' }), { percent: 0, text: '1/3', busy: true })
  assert.deepEqual(uploadStatus({ ...base, state: 'done', doneFiles: 3, doneBytes: 1000, current: '' }), { percent: 100, text: '올리기 완료 · 3/3', busy: false })
  assert.deepEqual(uploadStatus({ ...base, state: 'cancelled', current: '' }), { percent: 25, text: '취소됨 · 1/3 올림', busy: false })
  assert.deepEqual(uploadStatus({ ...base, state: 'error', message: '남은 원격 파일: R:\\x' }), { percent: 25, text: '오류 · 남은 원격 파일: R:\\x', busy: false })
})

test('오른쪽 PowerShell·로그 창은 접힌 쪽을 머리 높이로 줄이고 남은 쪽이 나머지를 채운다', () => {
  assert.equal(rightPaneRows({ console: false, log: false }), '', '둘 다 펼치면 기본 배치(끌어서 정한 높이·좁은 화면 배치)를 그대로 쓴다')
  assert.equal(rightPaneRows({ console: true, log: false }), 'auto 0 minmax(0, 1fr)')
  assert.equal(rightPaneRows({ console: false, log: true }), 'minmax(0, 1fr) 0 auto')
  assert.equal(rightPaneRows({ console: true, log: true }), 'auto 0 auto 1fr', '둘 다 접으면 머리 두 줄을 위에 붙이고 남는 칸은 비운다')
})

const r = parseSet(
  JSON.stringify({
    version: 1,
    name: '스모크',
    commands: [
      { id: 'a', name: '첫째', kind: 'ps', script: 'exit 0', description: '설명 a' },
      { id: 'b', name: '둘째', kind: 'ps', script: 'exit 1', successExitCodes: [0, 3010] },
      { id: 'c', name: '셋째', kind: 'reboot', enabled: false },
      { id: 'd', name: '넷째', kind: 'copy', source: 'D:\\out', dest: 'C:\\RemotePs' }
    ]
  })
)
if (!r.ok) throw new Error(r.errors.join('; '))
const set = r.set
const t0 = new Date(2026, 10, 24, 11, 30, 2).getTime()

const run: RunSnapshot = {
  state: 'stopped',
  startedAt: t0,
  endedAt: t0 + 193_000,
  runId: 'r1',
  steps: [
    { id: 'a', status: 'passed', startedAt: t0, endedAt: t0 + 4000, exitCode: 0, stdout: 'ok', stderr: '' },
    { id: 'b', status: 'failed', startedAt: t0 + 4000, endedAt: t0 + 193_000, exitCode: 1, reason: 'exit', stdout: '', stderr: 'Battery below 30%' },
    { id: 'c', status: 'disabled', stdout: '', stderr: '' },
    { id: 'd', status: 'pending', stdout: '', stderr: '' }
  ]
}

test('시각은 HH:mm:ss, 소요는 mm:ss(한 시간 넘으면 h:mm:ss)', () => {
  assert.equal(formatClock(t0), '11:30:02')
  assert.equal(formatClock(undefined), '—')
  assert.equal(formatDuration(4000), '00:04')
  assert.equal(formatDuration(193_000), '03:13')
  assert.equal(formatDuration(3_725_000), '1:02:05')
})

test('실행 전 모델: 체크된 명령 수·번호(비활성은 번호 없음)·대기 상태', () => {
  const m = buildModel(set, null, 0)
  assert.equal(m.header.runnable, 3)
  assert.deepEqual(m.items.map((i) => i.no), [1, 2, null, 3])
  assert.deepEqual(m.items.map((i) => i.status), ['pending', 'pending', 'disabled', 'pending'])
  assert.equal(m.items[0].description, '설명 a')
  assert.equal(m.items[3].command, 'D:\\out → C:\\RemotePs')
  assert.equal(m.items.some((i) => i.failCard), false)
})

test('실행 후 모델: 전체·명령별 시간, 진행률, 실패 카드', () => {
  const m = buildModel(set, run, t0 + 200_000)
  assert.equal(m.header.stateLabel, '멈춤')
  assert.equal(m.header.progress, '1/3')
  assert.deepEqual([m.header.start, m.header.end, m.header.elapsed], ['11:30:02', '11:33:15', '03:13'])
  assert.deepEqual([m.items[0].start, m.items[0].end, m.items[0].duration], ['11:30:02', '11:30:06', '00:04'])
  const card = m.items[1].failCard
  assert.ok(card)
  assert.ok(card?.detail.includes('exit 1') && card.detail.includes('0, 3010') && card.detail.includes('Battery below 30%'), card?.detail)
  assert.deepEqual(card?.actions, ['retryFrom', 'skip', 'showLog'])
  assert.equal(m.items[0].failCard, undefined)
})

test('실행 중이면 진행 중 명령의 소요를 지금 시각까지로 잰다', () => {
  const running: RunSnapshot = {
    ...run,
    state: 'running',
    endedAt: undefined,
    steps: [run.steps[0], { id: 'b', status: 'running', startedAt: t0 + 4000, stdout: '', stderr: '' }, run.steps[2], run.steps[3]]
  }
  const m = buildModel(set, running, t0 + 64_000)
  assert.equal(m.items[1].duration, '01:00')
  assert.equal(m.header.end, '—')
  assert.equal(m.header.elapsed, '01:04')
  assert.equal(m.header.running, true)
})

test('여러 줄 stderr 는 첫 의미 있는 줄을 카드에 싣는다(PowerShell 오류 꼬리 줄이 아니라)', () => {
  const stderr = "C:\\RemotePs\\cmd.ps1 : 의도한 실패\r\n    + CategoryInfo          : NotSpecified\r\n    + FullyQualifiedErrorId : Microsoft.PowerShell.Commands.WriteErrorException,cmd.ps1\r\n"
  const multi: RunSnapshot = { ...run, steps: [run.steps[0], { ...run.steps[1], stderr }, run.steps[2], run.steps[3]] }
  const detail = buildModel(set, multi, t0).items[1].failCard?.detail ?? ''
  assert.ok(detail.includes('의도한 실패'), detail)
  assert.ok(!detail.includes('FullyQualifiedErrorId'), detail)
})

test('실패 사유가 timeout·output 이면 그 사유를 카드에 적는다', () => {
  const timed: RunSnapshot = { ...run, steps: [run.steps[0], { ...run.steps[1], reason: 'timeout', exitCode: undefined }, run.steps[2], run.steps[3]] }
  assert.ok(buildModel(set, timed, t0).items[1].failCard?.detail.includes('타임아웃'))
})

test('스마트 앱 컨트롤 경고 카드 — PC 이름·「그래도 실행」(start-sac)·「취소」(sac-cancel)를 담고 이름을 escape 한다', () => {
  const html = sacWarningCard('<b>테스트 5</b>')
  assert.ok(html.includes('&lt;b&gt;테스트 5&lt;/b&gt;'), html)
  assert.ok(!html.includes('<b>테스트 5'), html)
  assert.match(html, /스마트 앱 컨트롤이 켜져 있다/)
  assert.match(html, /data-act="start-sac"[^>]*>그래도 실행</)
  assert.match(html, /data-act="sac-cancel"[^>]*>취소</)
})

test('스마트 앱 컨트롤 경고 전이 — 켬 거부면 카드, 그래도 실행은 표시를 붙여 다시, 취소·PC 변경은 닫기, 그 밖 응답은 카드 없음', () => {
  assert.deepEqual(sacStep(null, { kind: 'response', pcName: '테스트 5', ok: false, smartAppControl: 'on' }), { warning: '테스트 5', retry: null })
  assert.deepEqual(sacStep('테스트 5', { kind: 'confirm' }), { warning: null, retry: { allowSmartAppControl: true } })
  assert.deepEqual(sacStep('테스트 5', { kind: 'cancel' }), { warning: null, retry: null })
  assert.deepEqual(sacStep('테스트 5', { kind: 'pc-change' }), { warning: null, retry: null })
  assert.deepEqual(sacStep(null, { kind: 'response', pcName: '테스트 5', ok: true }), { warning: null, retry: null })
  assert.deepEqual(sacStep(null, { kind: 'response', pcName: '테스트 5', ok: false }), { warning: null, retry: null })
  assert.deepEqual(sacStep(null, { kind: 'confirm' }), { warning: null, retry: null })
})

const VIEW_DEFAULT = { tab: 'commands', filesPath: '', folderSel: -1, folderPath: '', logSource: 'run', logPath: '' }
const viewCtx = { pcId: 'pc-1', folders: ['C:\\Logs', 'D:\\Data'] }

test('restoreView 는 저장값이 없거나 JSON 이 깨졌거나 객체가 아니면 기본값이다', () => {
  assert.deepEqual(restoreView(null, viewCtx), VIEW_DEFAULT)
  assert.deepEqual(restoreView('{깨짐', viewCtx), VIEW_DEFAULT)
  assert.deepEqual(restoreView('[1,2]', viewCtx), VIEW_DEFAULT)
  assert.deepEqual(restoreView('"files"', viewCtx), VIEW_DEFAULT)
})

test('restoreView 는 아는 탭·로그 원본만 받고 모르는 값은 기본값으로 둔다', () => {
  assert.equal(restoreView(JSON.stringify({ tab: 'history' }), viewCtx).tab, 'history')
  assert.equal(restoreView(JSON.stringify({ tab: 'nope' }), viewCtx).tab, 'commands')
  const log = restoreView(JSON.stringify({ logSource: 'file', logPath: 'C:\\Logs\\a.log' }), viewCtx)
  assert.deepEqual([log.logSource, log.logPath], ['file', 'C:\\Logs\\a.log'])
  assert.equal(restoreView(JSON.stringify({ logSource: 'Security' }), viewCtx).logSource, 'run')
  assert.equal(restoreView(JSON.stringify({ logPath: 3 }), viewCtx).logPath, '')
})

test('restoreView 는 등록 폴더가 이 세트에 있을 때만(대소문자·끝 \\ 무시) 그 인덱스와 안쪽 하위 경로를 돌려준다', () => {
  const r = restoreView(JSON.stringify({ tab: 'folders', folder: 'd:\\data\\', folderPath: 'D:\\Data\\sub\\x' }), viewCtx)
  assert.deepEqual([r.tab, r.folderSel, r.folderPath], ['folders', 1, 'D:\\Data\\sub\\x'])
  const missing = restoreView(JSON.stringify({ tab: 'folders', folder: 'E:\\Other', folderPath: 'E:\\Other\\sub' }), viewCtx)
  assert.deepEqual([missing.folderSel, missing.folderPath], [-1, ''])
  const outside = restoreView(JSON.stringify({ folder: 'C:\\Logs', folderPath: 'C:\\Windows' }), viewCtx)
  assert.deepEqual([outside.folderSel, outside.folderPath], [0, 'C:\\Logs'], '등록 폴더 밖 하위 경로는 등록 경로로 돌아간다')
})

test('restoreView 는 파일 경로를 저장한 PC 와 상단 PC 가 같을 때만 돌려준다', () => {
  assert.equal(restoreView(JSON.stringify({ filesPath: 'C:\\RemotePs\\out', filesPc: 'pc-1' }), viewCtx).filesPath, 'C:\\RemotePs\\out')
  assert.equal(restoreView(JSON.stringify({ filesPath: 'C:\\RemotePs\\out', filesPc: 'pc-2' }), viewCtx).filesPath, '')
})

test('겹침 방지 — 앞 호출이 끝나기 전 두 번 더 불러도 한 번만 돌고, 끝난 뒤에는 다시 돈다', async () => {
  let runs = 0
  let release = () => {}
  const run = singleFlight(async () => {
    runs++
    await new Promise<void>((r) => (release = r))
  })
  const first = run()
  await run()
  await run()
  assert.equal(runs, 1)
  release()
  await first
  const second = run()
  assert.equal(runs, 2)
  release()
  await second
})
