import {
  atom,
  Badge,
  Box,
  Button,
  Callout,
  Card,
  IconButton,
  Input,
  on,
  plugin,
  RadioGroup,
  read,
  Row,
  Separator,
  set,
  Stack,
  Switch,
  Text,
  type PanelContext
} from 'orca'

interface PcRow {
  id: string
  name: string
  host: string
  user: string
  workDir: string
  transport?: 'winrm' | 'ssh'
  keyPath?: string
  connected: boolean
  running: boolean
  devSetup?: string[]
  smartAppControl?: 'on' | 'eval' | 'off' | 'unsupported' | 'unknown'
}

type WinRmState = 'running' | 'stopped' | 'starting' | 'stopping' | 'unknown'

const WINRM_LABELS: Record<string, string> = { running: '실행 중', stopped: '중지됨', starting: '시작 중', stopping: '중지 중', unknown: '알 수 없음' }
const winRmBusy = atom(false)
const connectingAll = atom(false)
const winRm = atom<WinRmState | null>(null)

const DEV_SETUP_LABELS: Record<string, string> = { trustedhosts: 'TrustedHosts', pwsh: 'PowerShell 7', sshkey: 'SSH 키' }
const SAC_LABELS: Record<string, string> = { on: '켬', eval: '평가', off: '끔', unsupported: '미지원', unknown: '확인 실패' }

interface SetList {
  workspaceId: string | null
  root: string | null
  files: string[]
  locked?: string[]
}

const EMPTY_FORM = { name: '', host: '', user: '', password: '', workDir: 'C:\\RemotePs', transport: 'winrm', keyPath: '' }

const pcs = atom<PcRow[]>([])
const sets = atom<SetList>({ workspaceId: null, root: null, files: [] })
const formOpen = atom(false)
const editingId = atom<string | null>(null)
const form = atom({ ...EMPTY_FORM })
const defaultKeyPath = atom('')
const confirmSet = atom<string | null>(null)
const confirmSacOff = atom<string | null>(null)
const sacBusy = atom<string | null>(null)
const hostKey = atom<{ pc: PcRow; confirming: boolean } | null>(null)
const message = atom<{ tone: 'success' | 'danger' | 'warning' | 'neutral'; text: string } | null>(null)

const request = <T,>(name: string, input?: unknown) => plugin.request(name as never, input as never) as unknown as Promise<T>

async function refresh(): Promise<void> {
  await Promise.all([
    request<PcRow[]>('pcs.list').then((v) => set(pcs, v)),
    request<SetList>('sets.list').then((v) => set(sets, v)),
    request<{ winrm: WinRmState }>('dev.winrmState').then((v) => set(winRm, v.winrm))
  ])
}

async function guarded(fn: () => Promise<void>): Promise<void> {
  try {
    await fn()
  } catch (e) {
    set(message, { tone: 'danger', text: (e as Error).message })
  }
}

function patchForm(key: keyof typeof EMPTY_FORM, value: string): void {
  const next = { ...read(form), [key]: value }
  if (key === 'transport' && value === 'ssh' && !next.keyPath.trim()) next.keyPath = read(defaultKeyPath)
  set(form, next)
}

function openAdd(): void {
  set(editingId, null)
  set(form, { ...EMPTY_FORM })
  set(formOpen, !read(formOpen) || read(editingId) !== null)
}

function openEdit(pc: PcRow): void {
  set(editingId, pc.id)
  set(form, { name: pc.name, host: pc.host, user: pc.user, password: '', workDir: pc.workDir, transport: pc.transport ?? 'winrm', keyPath: pc.keyPath ?? '' })
  set(formOpen, true)
}

async function savePc(): Promise<void> {
  const f = read(form)
  if (!f.host.trim() || !f.user.trim()) {
    set(message, { tone: 'danger', text: '호스트와 사용자를 적는다' })
    return
  }
  const ssh = f.transport === 'ssh'
  if (ssh && !f.keyPath.trim()) {
    set(message, { tone: 'danger', text: 'SSH 는 개인키 파일 경로를 적는다' })
    return
  }
  const pc = {
    name: f.name.trim() || f.host.trim(),
    host: f.host.trim(),
    user: f.user.trim(),
    workDir: f.workDir.trim() || 'C:\\RemotePs',
    transport: ssh ? 'ssh' : 'winrm',
    keyPath: ssh ? f.keyPath.trim() : ''
  }
  const password = !ssh && f.password ? { password: f.password } : {}
  const id = read(editingId)
  if (id) await request('pcs.update', { id, patch: pc, ...password })
  else await request('pcs.add', { pc, ...password })
  set(form, { ...EMPTY_FORM })
  set(formOpen, false)
  set(editingId, null)
  set(message, { tone: 'success', text: `${pc.name} 를 ${id ? '저장' : '추가'}했다. 「연결 확인」 으로 연결을 시험한다.` })
  await refresh()
}

async function testPc(pc: PcRow): Promise<boolean> {
  set(hostKey, null)
  set(message, { tone: 'neutral', text: `${pc.name} 연결 확인 중…` })
  const r = await request<{ ok: boolean; kind?: string; message?: string }>('pcs.test', { id: pc.id })
  set(message, r.ok ? null : { tone: 'danger', text: r.message ?? '연결 실패' })
  if (r.kind === 'hostkey') set(hostKey, { pc, confirming: false })
  await refresh()
  return r.ok
}

async function forgetHostKey(pc: PcRow): Promise<void> {
  set(hostKey, null)
  set(message, { tone: 'neutral', text: `${pc.name}: 옛 호스트 키를 지우는 중…` })
  await request('pcs.forgetHostKey', { id: pc.id })
  if (await testPc(pc)) set(message, { tone: 'success', text: `${pc.name}: 옛 호스트 키를 지우고 다시 연결했다` })
}

async function connectAll(): Promise<void> {
  set(connectingAll, true)
  set(message, { tone: 'neutral', text: '전체 연결 중…' })
  try {
    const results = await request<{ id: string; ok: boolean; message?: string }[]>('pcs.connectAll')
    const names = new Map(read(pcs).map((p) => [p.id, p.name]))
    const failed = results.filter((r) => !r.ok).map((r) => `${names.get(r.id) ?? r.id}: ${(r.message ?? '연결 실패').split('\n')[0]}`)
    const summary = `전체 연결: 연결됨 ${results.length - failed.length}/${results.length}`
    set(message, failed.length ? { tone: 'danger', text: `${summary} · 실패 — ${failed.join(' · ')}` } : null)
  } finally {
    set(connectingAll, false)
    await refresh()
  }
}

async function openHelp(): Promise<void> {
  await request('help.open')
}

async function toggleWinRm(on: boolean): Promise<void> {
  set(winRmBusy, true)
  set(message, { tone: 'neutral', text: `WinRM 서비스를 ${on ? '켜는' : '끄는'} 중… 관리자 확인 창이 뜨면 「예」를 누른다.` })
  try {
    const r = await request<{ ok: boolean; winrm: string }>('pcs.winrm', { on })
    set(message, { tone: 'success', text: `WinRM 서비스: ${WINRM_LABELS[r.winrm] ?? r.winrm}` })
  } finally {
    set(winRmBusy, false)
    await refresh()
  }
}

async function setSmartAppControl(pc: PcRow, on: boolean): Promise<void> {
  set(confirmSacOff, null)
  set(sacBusy, pc.id)
  set(message, { tone: 'neutral', text: `${pc.name}: 스마트 앱 컨트롤을 ${on ? '켜는' : '끄는'} 중…` })
  try {
    const r = await request<{ ok: boolean; applied?: boolean; message?: string }>('pcs.smartAppControl', { id: pc.id, on })
    if (!r.ok || !r.applied) set(message, { tone: r.ok ? 'warning' : 'danger', text: `${pc.name}: ${r.message ?? '바꾸지 못했다'}` })
    else set(message, null)
  } finally {
    set(sacBusy, null)
    await refresh()
  }
}

function onSacSwitch(pc: PcRow, on: boolean): void {
  if (on) void guarded(() => setSmartAppControl(pc, true))
  else set(confirmSacOff, pc.id)
}

async function openSetupFolder(): Promise<void> {
  await request('setup.openFolder')
}

async function openResultsFolder(): Promise<void> {
  await request('results.openFolder')
}

async function runDevSetup(pc: PcRow): Promise<void> {
  set(message, { tone: 'neutral', text: `${pc.name}: 개발PC 설정 중… 관리자 확인 창이 뜨면 「예」를 누른다.` })
  const r = await request<{ ok: boolean; devSetup: string[] }>('pcs.devSetup', { id: pc.id })
  set(
    message,
    r.devSetup.length
      ? { tone: 'danger', text: `${pc.name}: 아직 빠진 설정이 있다 — ${r.devSetup.map((k) => DEV_SETUP_LABELS[k] ?? k).join(' · ')}` }
      : { tone: 'success', text: `${pc.name}: 개발PC 설정을 마쳤다. 「연결 확인」 으로 시험한다.` }
  )
  await refresh()
}

async function removePc(pc: PcRow): Promise<void> {
  await request('pcs.remove', { id: pc.id })
  if (read(hostKey)?.pc.id === pc.id) set(hostKey, null)
  set(message, { tone: 'neutral', text: `${pc.name} 를 지웠다` })
  await refresh()
}

async function removeSet(path: string): Promise<void> {
  set(confirmSet, null)
  await request('sets.remove', { path, workspaceId: read(sets).workspaceId })
  set(message, { tone: 'neutral', text: `${path} 를 지웠다` })
  await refresh()
}

function SetRow({ path, locked }: { path: string; locked: boolean }) {
  const confirming = !locked && read(confirmSet) === path
  return (
    <Row justify="between" align="center">
      <Button variant="ghost" icon="file" onPress={() => guarded(() => request('sets.open', { path, workspaceId: read(sets).workspaceId }))}>
        {path}
      </Button>
      {confirming ? (
        <Row gap="xs">
          <Button size="sm" variant="ghost" onPress={() => set(confirmSet, null)}>
            취소
          </Button>
          <Button size="sm" tone="danger" onPress={() => guarded(() => removeSet(path))}>
            삭제 확인
          </Button>
        </Row>
      ) : (
        <IconButton
          icon="delete"
          label={`${path} 삭제`}
          tooltip={locked ? '이 플러그인의 파일이라 지울 수 없다' : undefined}
          variant="ghost"
          tone="danger"
          disabled={locked}
          onPress={() => set(confirmSet, path)}
        />
      )}
    </Row>
  )
}

export function setup(ctx: PanelContext): void {
  const onRun = () => void refresh()
  ctx.subscriptions.push(
    plugin.on('run.changed' as never, onRun as never),
    plugin.on('run.finished' as never, onRun as never),
    plugin.on('pcs.changed' as never, onRun as never),
    on('workspace.changed', ({ context }) => {
      if ((context?.workspaceId ?? null) !== read(sets).workspaceId) void guarded(async () => set(sets, await request<SetList>('sets.list')))
    })
  )
  void guarded(refresh)
  void guarded(async () => set(defaultKeyPath, (await request<{ path: string }>('pcs.defaultKeyPath')).path))
}

function PcCard({ pc }: { pc: PcRow }) {
  const status = pc.running ? <Badge tone="accent">실행 중</Badge> : pc.connected ? <Badge tone="success">연결됨</Badge> : <Badge>대기</Badge>
  const sac = pc.connected ? pc.smartAppControl : undefined
  const sacLabel = sac ? `스마트 앱 컨트롤: ${SAC_LABELS[sac] ?? sac}` : ''
  return (
    <Box gap="xs">
      <Box direction="row" justify="between" align="center" gap="xs">
        <Box direction="row" align="center" gap="xs" grow minWidth={0}>
          <Text weight="semibold" truncate>
            {pc.name}
          </Text>
          {status}
        </Box>
        <Box direction="row" gap="xs" shrink={false}>
          <IconButton icon="refresh" label={`${pc.name} 연결 확인`} variant="ghost" disabled={pc.running} onPress={() => guarded(() => testPc(pc))} />
          <IconButton icon="edit" label={`${pc.name} 수정`} variant="ghost" disabled={pc.running} onPress={() => openEdit(pc)} />
          <IconButton icon="delete" label={`${pc.name} 삭제`} variant="ghost" tone="danger" disabled={pc.running} onPress={() => guarded(() => removePc(pc))} />
        </Box>
      </Box>
      {sac === 'on' || sac === 'eval' || sac === 'off' ? (
        <Box direction="row" align="center">
          <Switch
            label={sacLabel}
            checked={sac !== 'off' && read(confirmSacOff) !== pc.id}
            disabled={pc.running || read(sacBusy) !== null}
            onChange={(on) => onSacSwitch(pc, on)}
          />
        </Box>
      ) : sac ? (
        <Row>
          <Badge>{sacLabel}</Badge>
        </Row>
      ) : null}
      {read(confirmSacOff) === pc.id ? (
        <Row gap="xs" align="center">
          <Text size="xs" tone="warning">끄면 이 PC 에서 다시 켜지 못할 수 있다(Windows 빌드에 따라 재설치 필요)</Text>
          <Button size="sm" variant="ghost" onPress={() => set(confirmSacOff, null)}>
            취소
          </Button>
          <Button size="sm" tone="danger" onPress={() => guarded(() => setSmartAppControl(pc, false))}>
            끄기 확인
          </Button>
        </Row>
      ) : null}
      <Text muted size="xs" truncate>{`${pc.transport === 'ssh' ? 'SSH' : 'WinRM'} · ${pc.host}`}</Text>
      <Text muted size="xs" truncate>
        {pc.user}
      </Text>
      <Text muted size="xs" truncate>
        {pc.workDir}
      </Text>
      {pc.devSetup?.length ? (
        <Row gap="xs" align="center">
          <Text size="xs" tone="warning">{`개발PC 설정 필요: ${pc.devSetup.map((k) => DEV_SETUP_LABELS[k] ?? k).join(' · ')}`}</Text>
          <Button size="sm" variant="outline" tooltip="빠진 개발PC 설정을 실행한다(관리자 확인 창이 뜰 수 있다)" onPress={() => guarded(() => runDevSetup(pc))}>
            설정
          </Button>
        </Row>
      ) : null}
    </Box>
  )
}

function PcForm() {
  const f = read(form)
  const editing = read(editingId) !== null
  const ssh = f.transport === 'ssh'
  const wasSsh = editing && read(pcs).find((p) => p.id === read(editingId))?.transport === 'ssh'
  const description = ssh
    ? '추가한 뒤 PC 카드의 「설정」 으로 개발PC 준비(PowerShell 7·키)를 하고, 원격PC에서 setup\\Enable-RemotePsSsh.ps1 로 공개키(.pub)를 등록한다.'
    : wasSsh
      ? 'SSH 에서 WinRM 으로 바꾸면 저장된 비밀번호가 없어 비밀번호를 입력해야 한다. 원격PC에서 setup\\Enable-RemotePsWinRM.ps1 을 먼저 실행한다.'
      : editing
      ? '비밀번호를 비워 두면 저장된 비밀번호를 그대로 쓴다.'
      : '원격PC에서 setup\\Enable-RemotePsWinRM.ps1 을 먼저 실행한다. 비밀번호는 Orca 암호화 저장소에만 둔다.'
  return (
    <Card title={editing ? '원격PC 수정' : '원격PC 추가'} description={description}>
      <Stack gap="sm">
        <RadioGroup
          label="연결 방식"
          orientation="horizontal"
          value={f.transport}
          options={[
            { value: 'winrm', label: 'WinRM' },
            { value: 'ssh', label: 'SSH' }
          ]}
          onChange={(v) => patchForm('transport', v)}
        />
        <Input label="이름" value={f.name} placeholder="테스트 1" onChange={(v) => patchForm('name', v)} />
        <Input label="호스트" value={f.host} placeholder="컴퓨터 이름" onChange={(v) => patchForm('host', v)} />
        <Input label="사용자" value={f.user} placeholder="로컬 관리자 계정" onChange={(v) => patchForm('user', v)} />
        {ssh ? (
          <Input label="개인키 파일" value={f.keyPath} placeholder="%USERPROFILE%\.ssh\remote-ps_ed25519" onChange={(v) => patchForm('keyPath', v)} />
        ) : (
          <Input label="비밀번호" type="password" value={f.password} placeholder={editing ? '바꿀 때만 입력' : ''} onChange={(v) => patchForm('password', v)} />
        )}
        <Input label="원격 작업 폴더" value={f.workDir} onChange={(v) => patchForm('workDir', v)} />
        <Row gap="xs" justify="end">
          <Button variant="ghost" onPress={() => set(formOpen, false)}>
            취소
          </Button>
          <Button onPress={() => guarded(savePc)}>{editing ? '저장' : '추가'}</Button>
        </Row>
      </Stack>
    </Card>
  )
}

function HostKeyActions() {
  const hk = read(hostKey)
  if (!hk) return null
  if (!hk.confirming) {
    return (
      <Row>
        <Button size="sm" variant="outline" tone="danger" onPress={() => set(hostKey, { ...hk, confirming: true })}>
          옛 호스트 키 지우기
        </Button>
      </Row>
    )
  }
  return (
    <Row gap="xs" align="center" wrap>
      <Text size="xs" tone="warning">원격PC를 다시 설치하지 않았는데 키가 바뀌었다면 다른 장비가 그 주소로 응답하고 있을 수 있다</Text>
      <Button size="sm" variant="ghost" onPress={() => set(hostKey, { ...hk, confirming: false })}>
        취소
      </Button>
      <Button size="sm" tone="danger" onPress={() => guarded(() => forgetHostKey(hk.pc))}>
        지우기 확인
      </Button>
    </Row>
  )
}

export default function Panel() {
  const list = read(pcs)
  const s = read(sets)
  const msg = read(message)
  const winrm = read(winRm)
  return (
    <Stack gap="md">
      <Row justify="between" align="center">
        <Text weight="semibold">원격PC</Text>
        <Row gap="xs">
          <Button size="sm" variant="ghost" onPress={() => guarded(refresh)}>
            새로고침
          </Button>
          <Button size="sm" onPress={openAdd}>
            ＋ PC
          </Button>
        </Row>
      </Row>
      <Row gap="xs" wrap>
        <Button size="sm" variant="ghost" icon="book" tooltip="연결 설정 도움말을 탭으로 연다" onPress={() => guarded(openHelp)}>
          도움말
        </Button>
        <Button size="sm" variant="ghost" icon="folder" tooltip="원격PC로 복사할 준비 스크립트 폴더를 탐색기로 연다" onPress={() => guarded(openSetupFolder)}>
          setup 폴더
        </Button>
        <Button size="sm" variant="ghost" icon="folder" tooltip="실행 기록이 남는 결과 폴더를 탐색기로 연다" onPress={() => guarded(openResultsFolder)}>
          결과 폴더
        </Button>
      </Row>
      {winrm ? (
        <Row gap="xs" align="center">
          <Switch
            label="개발PC WinRM 서비스"
            checked={winrm === 'running'}
            disabled={read(winRmBusy) || winrm === 'starting' || winrm === 'stopping'}
            onChange={(on) => guarded(() => toggleWinRm(on))}
          />
          <Text muted size="xs">{WINRM_LABELS[winrm] ?? winrm}</Text>
        </Row>
      ) : null}
      <Separator />
      {msg ? <Callout tone={msg.tone === 'neutral' ? undefined : msg.tone}>{msg.text}</Callout> : null}
      <HostKeyActions />
      {read(formOpen) ? <PcForm /> : null}
      <Row justify="end">
        <Button
          size="sm"
          variant="outline"
          tooltip="목록의 원격PC 연결을 모두 연다(이미 연결된 PC 는 그대로 쓴다)"
          disabled={list.length === 0 || read(connectingAll)}
          onPress={() => guarded(connectAll)}
        >
          전체 연결
        </Button>
      </Row>
      <Stack gap="sm">
        {list.map((pc) => (
          <PcCard pc={pc} />
        ))}
      </Stack>
      <Separator />
      <Text weight="semibold">명령 세트</Text>
      {s.workspaceId === null ? (
        <Text muted>열린 작업 폴더가 없다. 테스트할 레포를 Orca 에서 연다.</Text>
      ) : s.files.length === 0 ? (
        <Text muted>작업 폴더에 .remoteps 가 없다. 탭 바 ＋ 메뉴의 「새 원격 명령 세트」 로 만든다.</Text>
      ) : (
        <Stack gap="xs">
          {s.files.map((f) => (
            <SetRow path={f} locked={s.locked?.includes(f) ?? false} />
          ))}
        </Stack>
      )}
    </Stack>
  )
}
