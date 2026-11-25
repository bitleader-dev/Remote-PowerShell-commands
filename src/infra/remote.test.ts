import { assert, test } from 'orca/testing'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PsBridge } from './bridge'
import type { PcInfo } from './pcStore'
import { connectTarget, ConnectFailure, targetFor } from './remote'

const bridge = new PsBridge()

test('닿지 않는 호스트로 연결하면 unreachable 또는 winrm-off 로 실패한다', async () => {
  const started = Date.now()
  await assert.rejects(
    connectTarget(bridge, { host: '192.0.2.1', user: 'tester', password: 'x' }),
    (e: unknown) => e instanceof ConnectFailure && (e.kind === 'unreachable' || e.kind === 'winrm-off')
  )
  assert.ok(Date.now() - started < 20_000, '포트 확인은 짧은 시간 안에 끝나야 한다')
})

test('이름을 풀 수 없는 호스트는 unreachable', async () => {
  await assert.rejects(
    connectTarget(bridge, { host: 'renew-no-such-host.invalid', user: 'tester', password: 'x' }),
    (e: unknown) => e instanceof ConnectFailure && e.kind === 'unreachable'
  )
})

test('localhost 를 사용자 없이 고르면 세션 없이 로컬 대상이 된다', async () => {
  const r = await connectTarget(bridge, { host: 'localhost', user: '', password: '' })
  assert.equal(r.local, true)
  const ping = await bridge.request<{ target: string }>('ping', {})
  assert.equal(ping.target, 'localhost')
})

const keyDir = mkdtempSync(join(tmpdir(), 'renew-ssh-key-'))
const keyPath = join(keyDir, 'renew_ed25519')
writeFileSync(keyPath, 'not-a-real-key')
const sshBridge = new PsBridge({ exe: 'pwsh' })

const sshPc: PcInfo = { id: 'ssh-pc', name: 's', host: 'localhost', user: 'tester', workDir: 'C:\\T', transport: 'ssh', keyPath, local: false }
const winrmPc: PcInfo = { id: 'w-pc', name: 'w', host: 'test-pc-01', user: 'tester', workDir: 'C:\\T', transport: 'winrm', keyPath: '', local: false }

test('targetFor 는 SSH PC 에 pwsh 브리지와 키 경로를, WinRM PC 에 5.1 브리지와 비밀번호를 고른다', () => {
  const s = targetFor(sshPc, null)
  assert.equal(s.exe, 'pwsh')
  assert.equal(s.spec.transport, 'ssh')
  assert.equal(s.spec.keyPath, keyPath)
  assert.equal(s.spec.password, '')
  const w = targetFor(winrmPc, 'pw-test-only')
  assert.equal(w.exe, 'powershell')
  assert.equal(w.spec.transport, 'winrm')
  assert.equal(w.spec.password, 'pw-test-only')
  const l = targetFor({ ...sshPc, local: true }, null)
  assert.equal(l.exe, 'powershell')
  assert.equal(l.spec.host, 'localhost')
  assert.equal(l.spec.user, '')
})

test('SSH 로 22번 포트가 닫힌 localhost 에 연결하면 ssh-off', async () => {
  await assert.rejects(
    connectTarget(sshBridge, targetFor(sshPc, null).spec),
    (e: unknown) => e instanceof ConnectFailure && e.kind === 'ssh-off'
  )
})

test('SSH 로 이름을 풀 수 없는 호스트는 unreachable', async () => {
  await assert.rejects(
    connectTarget(sshBridge, targetFor({ ...sshPc, host: 'renew-no-such-host.invalid' }, null).spec),
    (e: unknown) => e instanceof ConnectFailure && e.kind === 'unreachable'
  )
})

test('SSH 키 파일이 없으면 브리지에 묻기 전에 key-missing', async () => {
  const idle = new PsBridge({ exe: 'pwsh' })
  await assert.rejects(
    connectTarget(idle, targetFor({ ...sshPc, keyPath: join(keyDir, 'none') }, null).spec),
    (e: unknown) => e instanceof ConnectFailure && e.kind === 'key-missing'
  )
  assert.equal(idle.alive, false)
})

test('pwsh 를 찾지 못하면 pwsh-missing', async () => {
  const none = new PsBridge({ exe: 'pwsh', pwshPath: join(keyDir, 'no-pwsh.exe') })
  await assert.rejects(
    connectTarget(none, targetFor(sshPc, null).spec),
    (e: unknown) => e instanceof ConnectFailure && e.kind === 'pwsh-missing'
  )
})

test('정리', async () => {
  await bridge.close()
  await sshBridge.close()
  rmSync(keyDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
})
