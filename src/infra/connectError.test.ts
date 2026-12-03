import { assert, test } from 'orca/testing'
import { classifyConnectError, describeConnectError } from './connectError'

test('TrustedHosts 안내가 든 오류는 trustedhosts', () => {
  const en =
    "Connecting to remote server test-pc-01 failed with the following error message : The WinRM client cannot process the request. Default authentication may be used with an IP address under the following conditions: the transport is HTTPS or the destination is in the TrustedHosts list, and explicit credentials are provided."
  const ko =
    '원격 서버 test-pc 에 연결하지 못했습니다. 오류 메시지: WinRM 클라이언트에서 요청을 처리할 수 없습니다. 인증 체계가 Kerberos와 다르거나 클라이언트 컴퓨터가 도메인에 가입되어 있지 않으면 HTTPS 전송을 사용하거나 대상 컴퓨터를 TrustedHosts 구성 설정에 추가해야 합니다.'
  assert.equal(classifyConnectError('session', en), 'trustedhosts')
  assert.equal(classifyConnectError('session', ko), 'trustedhosts')
})

test('액세스 거부·로그온 실패는 auth', () => {
  assert.equal(classifyConnectError('session', 'Connecting to remote server test-pc failed with the following error message : Access is denied.'), 'auth')
  assert.equal(classifyConnectError('session', '원격 서버 test-pc에 연결하지 못했습니다. 오류 메시지: 액세스가 거부되었습니다.'), 'auth')
  assert.equal(classifyConnectError('session', 'The user name or password is incorrect.'), 'auth')
})

test('브리지가 가른 포트·이름 확인 실패는 그대로 쓴다', () => {
  assert.equal(classifyConnectError('unreachable', 'tcp timeout'), 'unreachable')
  assert.equal(classifyConnectError('winrm-off', 'tcp refused'), 'winrm-off')
})

test('SSH 공개키 거부는 auth', () => {
  assert.equal(classifyConnectError('session', 'tester@test-pc-01: Permission denied (publickey,password,keyboard-interactive).'), 'auth')
})

test('SSH 호스트 키 불일치는 hostkey', () => {
  assert.equal(classifyConnectError('session', 'WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED! ... Host key verification failed.'), 'hostkey')
})

test('PowerShell 서브시스템이 없으면 ssh-subsystem', () => {
  assert.equal(classifyConnectError('session', 'subsystem request failed on channel 0'), 'ssh-subsystem')
})

test('브리지가 가른 SSH 포트·pwsh 실패는 그대로 쓴다', () => {
  assert.equal(classifyConnectError('ssh-off', 'tcp 22 refused'), 'ssh-off')
  assert.equal(classifyConnectError('pwsh-missing', 'pwsh not found'), 'pwsh-missing')
})

test('SSH 분류에도 안내 문장이 있다', () => {
  assert.ok(describeConnectError('ssh-off').includes('Enable-RemotePsSsh.ps1'))
  assert.ok(describeConnectError('ssh-subsystem').includes('Enable-RemotePsSsh.ps1'))
  assert.ok(describeConnectError('key-missing').includes('New-RemotePsSshKey.ps1'))
  assert.ok(describeConnectError('hostkey').includes('known_hosts'))
  assert.ok(describeConnectError('pwsh-missing').includes('PowerShell 7'))
})

test('그 밖은 error', () => {
  assert.equal(classifyConnectError('session', 'something else'), 'error')
})

test('분류마다 사용자에게 보일 안내 문장이 있다', () => {
  for (const kind of ['unreachable', 'winrm-off', 'trustedhosts', 'auth', 'error'] as const) {
    assert.ok(describeConnectError(kind).length > 10, kind)
  }
  assert.ok(describeConnectError('trustedhosts').includes('Add-DevTrustedHost.ps1'))
  assert.ok(describeConnectError('winrm-off').includes('Enable-RemotePsWinRM.ps1'))
})
