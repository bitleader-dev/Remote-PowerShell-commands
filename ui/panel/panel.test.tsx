import { assert, mockHost, mount, test, type TestElement } from 'orca/testing'
import * as panel from './panel'

function hostWith(calls: { name: string; input: unknown }[]) {
  let winrm = 'stopped'
  let pcs = [
    { id: 'test-pc-01', name: '테스트 1', host: 'test-pc-01', user: 'tester', workDir: 'C:\\RemotePs', connected: true, running: false, smartAppControl: 'on' },
    { id: 'test-pc-04', name: '테스트 4', host: 'test-pc-04', user: 'tester', workDir: 'C:\\RemotePs', connected: true, running: true, smartAppControl: 'unsupported' },
    { id: 'ssh-pc-03', name: '테스트 3', host: 'ssh-pc-03', user: 'tester', workDir: 'C:\\RemotePs', transport: 'ssh', keyPath: 'C:\\keys\\k', connected: false, running: false, devSetup: ['pwsh', 'sshkey'], smartAppControl: 'on' }
  ]
  const record = (name: string) => (input: unknown) => {
    calls.push({ name, input })
    return { ok: true }
  }
  return mockHost({
    requests: {
      'pcs.list': () => pcs,
      'sets.list': () => ({ workspaceId: 'ws1', root: 'D:\\ws', files: ['samples/bios-regression.remoteps', 'samples/smoke.remoteps'] }),
      'pcs.add': (input: { pc: { name: string; host: string; user: string; workDir: string } }) => {
        calls.push({ name: 'pcs.add', input })
        pcs = [...pcs, { ...input.pc, id: input.pc.host, connected: false, running: false }]
        return { ...input.pc, id: input.pc.host }
      },
      'pcs.remove': record('pcs.remove'),
      'pcs.connectAll': () => {
        calls.push({ name: 'pcs.connectAll', input: undefined })
        return [
          { id: 'test-pc-01', ok: true },
          { id: 'test-pc-04', ok: true },
          { id: 'ssh-pc-03', ok: false, kind: 'unreachable', message: '원격PC에 닿지 않는다.\n응답 없음' }
        ]
      },
      'pcs.update': record('pcs.update'),
      'pcs.test': (input: unknown) => {
        calls.push({ name: 'pcs.test', input })
        return { ok: false, kind: 'trustedhosts', message: '개발PC가 이 호스트를 신뢰하지 않는다.' }
      },
      'sets.open': record('sets.open'),
      'sets.remove': record('sets.remove'),
      'pcs.defaultKeyPath': () => ({ path: 'C:\\Users\\tester\\.ssh\\remote-ps_ed25519' }),
      'help.open': record('help.open'),
      'setup.openFolder': record('setup.openFolder'),
      'results.openFolder': record('results.openFolder'),
      'pcs.winrm': (input: { on: boolean }) => {
        calls.push({ name: 'pcs.winrm', input })
        winrm = input.on ? 'running' : 'stopped'
        return { ok: true, winrm }
      },
      'dev.winrmState': () => ({ winrm }),
      'pcs.devSetup': (input: unknown) => {
        calls.push({ name: 'pcs.devSetup', input })
        return { ok: true, devSetup: [] }
      }
    }
  })
}

test('원격PC 목록과 연결·실행 상태, 세트 목록이 보이고 개발PC 카드는 없다', async () => {
  const view = await mount(panel, { host: hostWith([]) })
  assert.equal(view.findAll({ text: /개발PC \(localhost\)|원격 세션 없이 실행/ }).length, 0)
  assert.ok(view.find({ text: '테스트 1' }))
  assert.ok(view.find({ text: '실행 중' }))
  assert.ok(view.find({ text: 'samples/smoke.remoteps' }))
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('세트 삭제 단추는 「삭제 확인」 을 눌러야 sets.remove 를 부르고 「취소」 는 아무것도 지우지 않는다', async () => {
  const calls: { name: string; input: unknown }[] = []
  const view = await mount(panel, { host: hostWith(calls) })
  await view.press({ label: 'samples/smoke.remoteps 삭제' })
  assert.equal(calls.filter((c) => c.name === 'sets.remove').length, 0)
  await view.press({ role: 'button', text: '취소' })
  assert.ok(!view.find({ text: '삭제 확인' }))
  await view.press({ label: 'samples/smoke.remoteps 삭제' })
  await view.press({ role: 'button', text: '삭제 확인' })
  assert.deepEqual(calls.filter((c) => c.name === 'sets.remove').map((c) => c.input), [{ path: 'samples/smoke.remoteps', workspaceId: 'ws1' }])
  assert.ok(view.find({ text: 'samples/smoke.remoteps 를 지웠다' }))
  await view.unmount()
})

test('플러그인 파일(locked) 세트는 삭제 단추가 꺼져 있다', async () => {
  const host = mockHost({
    requests: {
      'pcs.list': () => [],
      'sets.list': () => ({ workspaceId: 'ws1', root: 'D:\\ws', files: ['mine.remoteps', 'samples/new.remoteps'], locked: ['samples/new.remoteps'] }),
      'pcs.defaultKeyPath': () => ({ path: 'C:\\k' }),
      'dev.winrmState': () => ({ winrm: 'stopped' })
    }
  })
  const view = await mount(panel, { host })
  assert.equal(view.find({ label: 'samples/new.remoteps 삭제' })?.disabled, true)
  assert.equal(view.find({ label: 'mine.remoteps 삭제' })?.disabled, false)
  await view.unmount()
})

function sacHost(calls: { id: string; on: boolean }[], result: (on: boolean) => { smartAppControl: string; applied: boolean; message?: string }) {
  const card = (id: string, smartAppControl: string, connected = true) => ({ id, name: id, host: id, user: 'tester', workDir: 'C:\\RemotePs', connected, running: false, smartAppControl })
  let rows = [card('켬PC', 'on'), card('평가PC', 'eval'), card('끔PC', 'off'), card('미지원PC', 'unsupported'), card('실패PC', 'unknown'), card('대기PC', 'on', false)]
  return mockHost({
    requests: {
      'pcs.list': () => rows,
      'sets.list': () => ({ workspaceId: 'ws1', root: 'D:\\ws', files: [] }),
      'pcs.defaultKeyPath': () => ({ path: 'C:\\k' }),
      'dev.winrmState': () => ({ winrm: 'stopped' }),
      'pcs.smartAppControl': (input: { id: string; on: boolean }) => {
        calls.push(input)
        const r = result(input.on)
        rows = rows.map((p) => (p.id === input.id ? { ...p, smartAppControl: r.smartAppControl } : p))
        return { ok: true, ...r }
      }
    }
  })
}

const SAC_SWITCH = { label: /^스마트 앱 컨트롤: / }
const SAC_CARDS = ['켬PC', '평가PC', '끔PC']
const sacSwitch = (view: { findAll(q: object): TestElement[] }, name: string) => {
  const el = view.findAll(SAC_SWITCH)[SAC_CARDS.indexOf(name)]
  if (!el) throw new Error(`${name} 토글 없음`)
  return el
}

test('켬·평가·끔인 연결된 PC 카드에만 「스마트 앱 컨트롤: <상태>」 토글이 있고 켬·평가는 켜진 값이다 — 「켜기」 문구는 없고 미지원·확인 실패는 배지, 미연결은 없음', async () => {
  const view = await mount(panel, { host: sacHost([], () => ({ smartAppControl: 'off', applied: true })) })
  const switches = view.findAll(SAC_SWITCH)
  assert.deepEqual(
    switches.map((s) => [s.label, view.valueOf(s)]),
    [
      ['스마트 앱 컨트롤: 켬', true],
      ['스마트 앱 컨트롤: 평가', true],
      ['스마트 앱 컨트롤: 끔', false]
    ]
  )
  assert.equal(view.findAll({ label: /켜기/ }).length, 0)
  assert.equal(view.findAll({ text: /스마트 앱 컨트롤 켜기/ }).length, 0)
  assert.ok(view.find({ text: '스마트 앱 컨트롤: 미지원' }))
  assert.ok(view.find({ text: '스마트 앱 컨트롤: 확인 실패' }))
  await view.unmount()
})

test('상태가 같은 PC 둘이 있어도 카드 순서의 n번째 토글이 그 PC 요청을 보낸다', async () => {
  const calls: { id: string; on: boolean }[] = []
  const card = (id: string) => ({ id, name: id, host: id, user: 'tester', workDir: 'C:\\RemotePs', connected: true, running: false, smartAppControl: 'off' })
  const host = mockHost({
    requests: {
      'pcs.list': () => [card('가PC'), card('나PC')],
      'sets.list': () => ({ workspaceId: 'ws1', root: 'D:\\ws', files: [] }),
      'pcs.defaultKeyPath': () => ({ path: 'C:\\k' }),
      'dev.winrmState': () => ({ winrm: 'stopped' }),
      'pcs.smartAppControl': (input: { id: string; on: boolean }) => {
        calls.push(input)
        return { ok: true, smartAppControl: 'on', applied: true }
      }
    }
  })
  const view = await mount(panel, { host })
  const switches = view.findAll(SAC_SWITCH)
  assert.deepEqual(switches.map((s) => s.label), ['스마트 앱 컨트롤: 끔', '스마트 앱 컨트롤: 끔'])
  await view.toggle(switches[1])
  assert.deepEqual(calls, [{ id: '나PC', on: true }])
  await view.unmount()
})

test('PC 카드의 연결 정보는 「SSH · 호스트」·사용자·작업 폴더가 각각 따로 줄이다', async () => {
  const view = await mount(panel, { host: hostWith([]) })
  assert.ok(view.find({ text: 'SSH · ssh-pc-03' }))
  assert.ok(view.find({ text: 'WinRM · test-pc-01' }))
  assert.equal(view.findAll({ text: /·\s*tester\s*·/ }).length, 0)
  assert.ok(view.findAll({ text: 'tester' }).length >= 3)
  assert.ok(view.findAll({ text: 'C:\\RemotePs' }).length >= 3)
  await view.unmount()
})

test('처음 그릴 때 PC 목록·세트 목록·WinRM 상태 요청을 앞 응답을 기다리지 않고 함께 보낸다 — 응답을 하나도 풀기 전에 셋 다 시작된다', async () => {
  const started: string[] = []
  let release!: () => void
  const gate = new Promise<void>((r) => (release = r))
  const held = <T,>(name: string, value: T) => async () => {
    started.push(name)
    await gate
    return value
  }
  const host = mockHost({
    requests: {
      'pcs.list': held('pcs.list', []),
      'sets.list': held('sets.list', { workspaceId: 'ws1', root: 'D:\\ws', files: ['a.remoteps'] }),
      'dev.winrmState': held('dev.winrmState', { winrm: 'running' }),
      'pcs.defaultKeyPath': () => ({ path: 'C:\\k' })
    }
  })
  const mounting = mount(panel, { host })
  for (let i = 0; i < 200 && started.length < 3; i++) await new Promise((r) => setTimeout(r, 10))
  assert.deepEqual([...started].sort(), ['dev.winrmState', 'pcs.list', 'sets.list'])
  release()
  const view = await mounting
  await view.settled()
  assert.ok(view.find({ text: 'a.remoteps' }))
  await view.unmount()
})

test('스마트 앱 컨트롤 끄기는 「끄기 확인」 을 눌러야 요청하고 「취소」 는 요청하지 않는다', async () => {
  const calls: { id: string; on: boolean }[] = []
  const view = await mount(panel, { host: sacHost(calls, (on) => ({ smartAppControl: on ? 'on' : 'off', applied: true })) })
  await view.toggle(sacSwitch(view, '평가PC'))
  assert.ok(view.find({ text: /다시 켜지 못할 수 있다/ }))
  assert.deepEqual(calls, [])
  await view.press({ role: 'button', text: '취소' })
  assert.ok(!view.find({ text: '끄기 확인' }))
  assert.deepEqual(calls, [])
  await view.toggle(sacSwitch(view, '평가PC'))
  await view.press({ role: 'button', text: '끄기 확인' })
  assert.deepEqual(calls, [{ id: '평가PC', on: false }])
  assert.equal(sacSwitch(view, '평가PC').label, '스마트 앱 컨트롤: 끔')
  assert.equal(view.valueOf(sacSwitch(view, '평가PC')), false)
  await view.unmount()
})

test('스마트 앱 컨트롤 켜기는 확인 없이 바로 요청하고 적용되면 안내를 띄우지 않는다', async () => {
  const calls: { id: string; on: boolean }[] = []
  const view = await mount(panel, { host: sacHost(calls, (on) => ({ smartAppControl: on ? 'on' : 'off', applied: true })) })
  await view.toggle(sacSwitch(view, '끔PC'))
  assert.deepEqual(calls, [{ id: '끔PC', on: true }])
  assert.ok(!view.find({ text: '끄기 확인' }))
  assert.ok(!view.find({ text: /재부팅/ }))
  await view.unmount()
})

test('요청한 상태가 적용되지 않으면(applied:false) 워커 안내를 경고로 띄우고 배지는 실제 상태를 보인다', async () => {
  const calls: { id: string; on: boolean }[] = []
  const message = '요청한 상태가 바로 적용되지 않았다 — 재부팅 뒤 적용되거나, 이 Windows 빌드에서는 다시 켜지지 않을 수 있다'
  const view = await mount(panel, { host: sacHost(calls, () => ({ smartAppControl: 'off', applied: false, message })) })
  await view.toggle(sacSwitch(view, '끔PC'))
  const callout = view.find({ text: new RegExp(`끔PC: ${message}`) })
  assert.ok(callout)
  assert.equal(sacSwitch(view, '끔PC').label, '스마트 앱 컨트롤: 끔')
  assert.equal(view.valueOf(sacSwitch(view, '끔PC')), false)
  await view.unmount()
})

test('연결된 PC 카드(실행 중 포함)에 스마트 앱 컨트롤이 보이고(켬은 토글, 미지원은 배지), 연결 안 된 PC 에는 없다', async () => {
  const view = await mount(panel, { host: hostWith([]) })
  assert.deepEqual(view.findAll(SAC_SWITCH).map((s) => s.label), ['스마트 앱 컨트롤: 켬'])
  assert.ok(view.find({ text: '스마트 앱 컨트롤: 미지원' }), '테스트 4(실행 중) 미지원 배지')
  assert.equal(view.find({ text: '스마트 앱 컨트롤: 미지원' })?.props?.tone, undefined)
  await view.unmount()
})

test('실행 중인 PC 카드는 연결 확인·수정·삭제 단추가 꺼지고, 실행 중이 아닌 PC 카드는 켜져 있다', async () => {
  const view = await mount(panel, { host: hostWith([]) })
  for (const action of ['연결 확인', '수정', '삭제']) {
    assert.equal(view.find({ label: `테스트 4 ${action}` })?.disabled, true, `테스트 4 ${action}`)
    assert.equal(view.find({ label: `테스트 1 ${action}` })?.disabled, false, `테스트 1 ${action}`)
  }
  await view.unmount()
})

test('「전체 연결」 을 누르면 pcs.connectAll 을 부르고 연결 수와 실패한 PC 이름·사유를 보인다', async () => {
  const calls: { name: string; input: unknown }[] = []
  const view = await mount(panel, { host: hostWith(calls) })
  await view.press({ role: 'button', text: '전체 연결' })
  assert.equal(calls.filter((c) => c.name === 'pcs.connectAll').length, 1)
  assert.ok(view.find({ text: /전체 연결: 연결됨 2\/3/ }))
  assert.ok(view.find({ text: /테스트 3: 원격PC에 닿지 않는다/ }))
  await view.unmount()
})

test('원격PC 가 없으면 「전체 연결」 이 꺼져 있다', async () => {
  const host = mockHost({
    requests: {
      'pcs.list': () => [],
      'sets.list': () => ({ workspaceId: null, root: '', files: [] }),
      'pcs.defaultKeyPath': () => ({ path: 'C:\\k' }),
      'dev.winrmState': () => ({ winrm: 'running' })
    }
  })
  const view = await mount(panel, { host })
  assert.equal(view.find({ role: 'button', text: '전체 연결' })?.disabled, true)
  await view.unmount()
})

test('「개발PC WinRM 서비스」 줄 아래와 「명령 세트」 위에 구분선이 있다', async () => {
  const view = await mount(panel, { host: hostWith([]) })
  assert.equal(view.findAll({ type: 'Separator' }).length, 2)
  await view.unmount()
})

test('「연결 확인」 이 성공하면 팁을 비우고, 실패하면 오류 내용을 보인다', async () => {
  let ok = true
  const host = mockHost({
    requests: {
      'pcs.list': () => [{ id: 'test-pc-01', name: '테스트 1', host: 'test-pc-01', user: 'tester', workDir: 'C:\\RemotePs', connected: false, running: false }],
      'sets.list': () => ({ workspaceId: null, root: '', files: [] }),
      'pcs.defaultKeyPath': () => ({ path: 'C:\\k' }),
      'dev.winrmState': () => ({ winrm: 'running' }),
      'pcs.test': () => (ok ? { ok: true } : { ok: false, message: '원격PC에 닿지 않는다.' })
    }
  })
  const view = await mount(panel, { host })
  await view.press({ label: '테스트 1 연결 확인' })
  assert.equal(view.findAll({ text: /테스트 1: 연결됨|연결 확인 중/ }).length, 0)
  ok = false
  await view.press({ label: '테스트 1 연결 확인' })
  assert.ok(view.find({ text: '원격PC에 닿지 않는다.' }))
  await view.unmount()
})

function hostKeyHost(calls: string[], first: { ok: boolean; kind?: string; message?: string }) {
  let tests = 0
  return mockHost({
    requests: {
      'pcs.list': () => [{ id: 'ssh-pc', name: 'SSH 1', host: 'ssh-pc', user: 'tester', workDir: 'C:\\RemotePs', transport: 'ssh', keyPath: 'C:\\k', connected: false, running: false }],
      'sets.list': () => ({ workspaceId: null, root: '', files: [] }),
      'pcs.defaultKeyPath': () => ({ path: 'C:\\k' }),
      'dev.winrmState': () => ({ winrm: 'running' }),
      'pcs.test': () => {
        calls.push('pcs.test')
        return tests++ === 0 ? first : { ok: true }
      },
      'pcs.forgetHostKey': (input: { id: string }) => {
        calls.push(`pcs.forgetHostKey:${input.id}`)
        return { ok: true, removed: true }
      }
    }
  })
}

const HOSTKEY_FAIL = { ok: false, kind: 'hostkey', message: '원격PC의 SSH 호스트 키가 개발PC known_hosts 에 기록된 값과 다르다.' }

test('연결 확인이 호스트 키 불일치로 실패하면 「옛 호스트 키 지우기」 가 보이고, 다른 실패면 보이지 않는다', async () => {
  const view = await mount(panel, { host: hostKeyHost([], HOSTKEY_FAIL) })
  await view.press({ label: 'SSH 1 연결 확인' })
  assert.ok(view.find({ text: '옛 호스트 키 지우기' }))
  await view.unmount()
  const other = await mount(panel, { host: hostKeyHost([], { ok: false, kind: 'trustedhosts', message: '개발PC가 이 호스트를 신뢰하지 않는다.' }) })
  await other.press({ label: 'SSH 1 연결 확인' })
  assert.ok(other.find({ text: '개발PC가 이 호스트를 신뢰하지 않는다.' }))
  assert.equal(other.findAll({ text: '옛 호스트 키 지우기' }).length, 0)
  await other.unmount()
})

test('「지우기 확인」 을 눌러야 호스트 키 기록을 지우고 이어서 연결 확인을 다시 하며, 성공을 알린다', async () => {
  const calls: string[] = []
  const view = await mount(panel, { host: hostKeyHost(calls, HOSTKEY_FAIL) })
  await view.press({ label: 'SSH 1 연결 확인' })
  await view.press({ text: '옛 호스트 키 지우기' })
  assert.ok(view.find({ text: /다른 장비가 그 주소로 응답/ }))
  assert.deepEqual(calls, ['pcs.test'])
  await view.press({ text: '지우기 확인' })
  assert.deepEqual(calls, ['pcs.test', 'pcs.forgetHostKey:ssh-pc', 'pcs.test'])
  assert.ok(view.find({ text: 'SSH 1: 옛 호스트 키를 지우고 다시 연결했다' }))
  assert.equal(view.findAll({ text: '옛 호스트 키 지우기' }).length, 0)
  await view.unmount()
})

test('「취소」 를 누르면 호스트 키 기록을 지우지 않는다', async () => {
  const calls: string[] = []
  const view = await mount(panel, { host: hostKeyHost(calls, HOSTKEY_FAIL) })
  await view.press({ label: 'SSH 1 연결 확인' })
  await view.press({ text: '옛 호스트 키 지우기' })
  await view.press({ text: '취소' })
  assert.deepEqual(calls, ['pcs.test'])
  assert.equal(view.findAll({ text: '지우기 확인' }).length, 0)
  await view.unmount()
})

test('워커가 pcs.changed 를 보내면 PC 목록을 다시 읽어 상태 배지가 바뀐다', async () => {
  let connected = false
  const host = mockHost({
    requests: {
      'pcs.list': () => [{ id: 'test-pc-01', name: '테스트 1', host: 'test-pc-01', user: 'tester', workDir: 'C:\\RemotePs', connected, running: false }],
      'sets.list': () => ({ workspaceId: null, root: '', files: [] }),
      'pcs.defaultKeyPath': () => ({ path: 'C:\\k' }),
      'dev.winrmState': () => ({ winrm: 'running' })
    }
  })
  const view = await mount(panel, { host })
  assert.ok(view.find({ text: '대기' }))
  assert.equal(view.findAll({ text: '연결됨' }).length, 0)
  connected = true
  await view.post('pcs.changed' as never, { pcId: 'test-pc-01' } as never)
  assert.ok(view.find({ text: '연결됨' }))
  await view.unmount()
})

test('PC 추가 폼을 채워 제출하면 pcs.add 요청을 보내고 목록에 나온다', async () => {
  const calls: { name: string; input: unknown }[] = []
  const view = await mount(panel, { host: hostWith(calls) })
  await view.press({ text: '＋ PC' })
  await view.type({ label: '이름' }, '테스트 2')
  await view.type({ label: '호스트' }, 'test-pc-02')
  await view.type({ label: '사용자' }, 'tester')
  await view.type({ label: '비밀번호' }, 'pw-panel-test')
  await view.press({ text: '추가' })
  const add = calls.find((c) => c.name === 'pcs.add')?.input as { pc: { host: string; workDir: string }; password: string }
  assert.equal(add.pc.host, 'test-pc-02')
  assert.equal(add.pc.workDir, 'C:\\RemotePs')
  assert.equal(add.password, 'pw-panel-test')
  assert.ok(view.find({ text: '테스트 2' }))
  await view.unmount()
})

test('연결 방식을 SSH 로 고르면 비밀번호 대신 개인키 파일을 받고 pcs.add 에 transport·keyPath 를 보낸다', async () => {
  const calls: { name: string; input: unknown }[] = []
  const view = await mount(panel, { host: hostWith(calls) })
  await view.press({ text: '＋ PC' })
  assert.ok(view.find({ label: '비밀번호' }))
  await view.select({ label: '연결 방식' }, 'ssh')
  assert.equal(view.find({ label: '비밀번호' }), null)
  assert.ok(view.find({ label: '개인키 파일' }))
  await view.type({ label: '호스트' }, 'ssh-pc-01')
  await view.type({ label: '사용자' }, 'tester')
  await view.type({ label: '개인키 파일' }, '', { replace: true })
  await view.press({ text: '추가' })
  assert.equal(calls.filter((c) => c.name === 'pcs.add').length, 0, '키 경로가 비면 보내지 않는다')
  await view.type({ label: '개인키 파일' }, 'C:\\keys\\remote-ps_ed25519')
  await view.press({ text: '추가' })
  const add = calls.find((c) => c.name === 'pcs.add')?.input as { pc: { transport: string; keyPath: string }; password?: string }
  assert.equal(add.pc.transport, 'ssh')
  assert.equal(add.pc.keyPath, 'C:\\keys\\remote-ps_ed25519')
  assert.equal(add.password, undefined)
  await view.unmount()
})

test('SSH 를 고르면 개인키 파일 칸에 개발PC의 실제 기본 키 경로가 들어가고 그대로 추가된다', async () => {
  const calls: { name: string; input: unknown }[] = []
  const view = await mount(panel, { host: hostWith(calls) })
  await view.press({ text: '＋ PC' })
  await view.select({ label: '연결 방식' }, 'ssh')
  assert.equal(view.valueOf({ label: '개인키 파일' }), 'C:\\Users\\tester\\.ssh\\remote-ps_ed25519')
  await view.type({ label: '호스트' }, 'ssh-pc-02')
  await view.type({ label: '사용자' }, 'tester')
  await view.press({ text: '추가' })
  const add = calls.find((c) => c.name === 'pcs.add')?.input as { pc: { keyPath: string } }
  assert.equal(add.pc.keyPath, 'C:\\Users\\tester\\.ssh\\remote-ps_ed25519')
  await view.unmount()
})

test('SSH PC 를 WinRM 으로 바꾸는 수정 폼은 비밀번호가 필요하다고 안내한다', async () => {
  const view = await mount(panel, { host: hostWith([]) })
  await view.press({ label: '테스트 3 수정' })
  assert.equal(view.valueOf({ label: '개인키 파일' }), 'C:\\keys\\k')
  await view.select({ label: '연결 방식' }, 'winrm')
  assert.ok(view.find({ text: /비밀번호를 입력해야 한다/ }))
  assert.equal(view.find({ text: /저장된 비밀번호를 그대로 쓴다/ }), null)
  await view.unmount()
})

test('「도움말」 을 누르면 help.open 요청을 보낸다', async () => {
  const calls: { name: string; input: unknown }[] = []
  const view = await mount(panel, { host: hostWith(calls) })
  await view.press({ text: '도움말' })
  assert.equal(calls.filter((c) => c.name === 'help.open').length, 1)
  await view.unmount()
})

test('명령 세트가 없으면 .remoteps 와 「새 원격 명령 세트」 를, 작업 폴더가 없으면 테스트할 레포를 열라고 안내한다', async () => {
  const empty = await mount(panel, { host: mockHost({ requests: { 'pcs.list': () => [], 'sets.list': () => ({ workspaceId: 'ws1', root: 'D:\\ws', files: [] }) } }) })
  assert.ok(empty.find({ text: '작업 폴더에 .remoteps 가 없다. 탭 바 ＋ 메뉴의 「새 원격 명령 세트」 로 만든다.' }))
  await empty.unmount()
  const none = await mount(panel, { host: mockHost({ requests: { 'pcs.list': () => [], 'sets.list': () => ({ workspaceId: null, root: null, files: [] }) } }) })
  assert.ok(none.find({ text: '열린 작업 폴더가 없다. 테스트할 레포를 Orca 에서 연다.' }))
  await none.unmount()
})

test('help.open 이 실패하면 오류 문장을 보인다', async () => {
  const host = mockHost({
    requests: {
      'pcs.list': () => [],
      'sets.list': () => ({ workspaceId: null, root: null, files: [] }),
      'help.open': () => {
        throw new Error('열린 작업 폴더가 없다. Orca 에서 작업 폴더를 연 뒤 다시 누른다.')
      }
    }
  })
  const view = await mount(panel, { host })
  await view.press({ text: '도움말' })
  assert.ok(view.find({ text: /열린 작업 폴더가 없다/ }))
  await view.unmount()
})

test('「setup 폴더」 버튼은 setup.openFolder 를 부르고, PC 추가 폼에는 따로 두지 않는다', async () => {
  const calls: { name: string; input: unknown }[] = []
  const view = await mount(panel, { host: hostWith(calls) })
  await view.press({ text: 'setup 폴더' })
  assert.equal(calls.filter((c) => c.name === 'setup.openFolder').length, 1)
  await view.press({ text: '＋ PC' })
  assert.equal(view.find({ text: 'setup 폴더 열기' }), null)
  await view.unmount()
})

test('「결과 폴더」 버튼은 results.openFolder 를 부른다', async () => {
  const calls: { name: string; input: unknown }[] = []
  const view = await mount(panel, { host: hostWith(calls) })
  await view.press({ text: '결과 폴더' })
  assert.equal(calls.filter((c) => c.name === 'results.openFolder').length, 1)
  await view.unmount()
})

test('빠진 개발PC 설정이 있는 카드에만 안내와 「설정」 버튼이 보이고, 누르면 pcs.devSetup 을 부른다', async () => {
  const calls: { name: string; input: unknown }[] = []
  const view = await mount(panel, { host: hostWith(calls) })
  assert.ok(view.find({ text: '개발PC 설정 필요: PowerShell 7 · SSH 키' }))
  assert.equal(view.findAll({ text: '설정' }).length, 1)
  await view.press({ text: '설정' })
  assert.deepEqual(calls.filter((c) => c.name === 'pcs.devSetup').map((c) => c.input), [{ id: 'ssh-pc-03' }])
  assert.ok(view.find({ text: /테스트 3: 개발PC 설정을 마쳤다/ }))
  await view.unmount()
})

test('상단 개발PC WinRM 서비스 스위치가 dev.winrmState 값을 보이고, 토글하면 pcs.winrm 을 불러 다시 읽는다', async () => {
  const calls: { name: string; input: unknown }[] = []
  const view = await mount(panel, { host: hostWith(calls) })
  assert.ok(view.find({ text: '중지됨' }))
  assert.equal(view.findAll({ label: '개발PC WinRM 서비스' }).length, 1)
  assert.equal(view.valueOf({ label: '개발PC WinRM 서비스' }), false)
  await view.toggle({ label: '개발PC WinRM 서비스' })
  assert.deepEqual(calls.filter((c) => c.name === 'pcs.winrm').map((c) => c.input), [{ on: true }])
  assert.equal(view.valueOf({ label: '개발PC WinRM 서비스' }), true)
  assert.equal(view.findAll({ text: '중지됨' }).length, 0)
  await view.unmount()
})

test('원격PC 가 없어도 상단 WinRM 스위치는 보인다', async () => {
  const host = mockHost({
    requests: {
      'pcs.list': () => [],
      'sets.list': () => ({ workspaceId: null, root: null, files: [] }),
      'pcs.defaultKeyPath': () => ({ path: 'C:\\k' }),
      'dev.winrmState': () => ({ winrm: 'running' })
    }
  })
  const view = await mount(panel, { host })
  assert.equal(view.valueOf({ label: '개발PC WinRM 서비스' }), true)
  await view.unmount()
})

test('WinRM 토글이 실패해도 오류를 보이고 상태를 다시 읽는다', async () => {
  let reads = 0
  const host = mockHost({
    requests: {
      'pcs.list': () => [],
      'sets.list': () => ({ workspaceId: null, root: null, files: [] }),
      'dev.winrmState': () => {
        reads++
        return { winrm: 'stopped' }
      },
      'pcs.winrm': () => {
        throw new Error('WinRM 서비스: 시간 초과(60초)')
      }
    }
  })
  const view = await mount(panel, { host })
  const before = reads
  await view.toggle({ label: '개발PC WinRM 서비스' })
  assert.ok(view.find({ text: /WinRM 서비스: 시간 초과/ }))
  assert.ok(reads > before, `dev.winrmState 재조회 ${before} → ${reads}`)
  await view.unmount()
})

test('PC 카드 설명은 연결 방식으로 시작한다', async () => {
  const view = await mount(panel, { host: hostWith([]) })
  assert.ok(view.find({ text: /^WinRM · test-pc-01/ }))
  await view.unmount()
})

test('PC 수정 폼은 현재 값을 채워 열고, 비밀번호를 비워 두면 바꾸지 않는다', async () => {
  const calls: { name: string; input: unknown }[] = []
  const view = await mount(panel, { host: hostWith(calls) })
  await view.press({ label: '테스트 1 수정' })
  assert.equal(view.valueOf({ label: '호스트' }), 'test-pc-01')
  await view.type({ label: '호스트' }, 'test-pc-09', { replace: true })
  await view.press({ text: '저장' })
  const upd = calls.find((c) => c.name === 'pcs.update')?.input as { id: string; patch: { host: string }; password?: string }
  assert.equal(upd.id, 'test-pc-01')
  assert.equal(upd.patch.host, 'test-pc-09')
  assert.equal(upd.password, undefined)
  await view.unmount()
})

test('세트를 누르면 sets.open 요청을 보낸다', async () => {
  const calls: { name: string; input: unknown }[] = []
  const view = await mount(panel, { host: hostWith(calls) })
  await view.press({ text: 'samples/smoke.remoteps' })
  assert.deepEqual(calls.filter((c) => c.name === 'sets.open').map((c) => c.input), [{ path: 'samples/smoke.remoteps', workspaceId: 'ws1' }])
  await view.unmount()
})

test('작업 폴더가 바뀌면 세트 목록을 다시 읽고, 같은 작업 폴더의 이벤트로는 다시 읽지 않는다', async () => {
  let listCalls = 0
  let current = { workspaceId: 'ws1', root: 'D:\\ws', files: ['samples/new.remoteps'] }
  const host = mockHost({
    requests: {
      'pcs.list': () => [],
      'sets.list': () => {
        listCalls++
        return current
      },
      'pcs.defaultKeyPath': () => ({ path: 'C:\\k' }),
      'dev.winrmState': () => ({ winrm: 'stopped' })
    }
  })
  const view = await mount(panel, { host })
  await view.settled()
  assert.ok(view.find({ text: 'samples/new.remoteps' }))
  const before = listCalls
  await view.emit('workspace.changed', { context: { workspaceId: 'ws1', branch: 'main', displayName: 'ws', terminals: [{ id: 't1' }] } })
  await view.settled()
  assert.equal(listCalls, before)
  current = { workspaceId: 'ws2', root: 'D:\\other', files: [] }
  await view.emit('workspace.changed', { context: { workspaceId: 'ws2', branch: 'main', displayName: 'other', terminals: [] } })
  await view.settled()
  assert.equal(listCalls, before + 1)
  assert.ok(!view.find({ text: 'samples/new.remoteps' }))
  assert.ok(view.find({ text: /작업 폴더에 \.remoteps 가 없다/ }))
  await view.unmount()
})

test('연결 확인 실패는 안내 문장을 보인다', async () => {
  const calls: { name: string; input: unknown }[] = []
  const view = await mount(panel, { host: hostWith(calls) })
  await view.press({ label: '테스트 1 연결 확인' })
  assert.ok(view.find({ text: /신뢰하지 않는다/ }))
  await view.unmount()
})
