export type ConnectErrorKind = 'unreachable' | 'winrm-off' | 'trustedhosts' | 'auth' | 'error'

const AUTH = [/access is denied/i, /액세스가 거부/, /0x80070005/i, /user name or password is incorrect/i, /사용자 이름 또는 암호가 올바르지 않/, /logon failure/i, /로그온 실패/]

export function classifyConnectError(code: string, message: string): ConnectErrorKind {
  if (code === 'unreachable' || code === 'winrm-off') return code
  if (/trustedhosts/i.test(message)) return 'trustedhosts'
  if (AUTH.some((re) => re.test(message))) return 'auth'
  return 'error'
}

const DESCRIPTIONS: Record<ConnectErrorKind, string> = {
  unreachable: '원격PC에 닿지 않는다. 호스트 이름(또는 주소)과 같은 공유기 연결 여부, 원격PC 전원을 확인한다.',
  'winrm-off':
    '원격PC의 WinRM(5985)이 응답하지 않는다. 원격PC 관리자 PowerShell 에서 setup\\Enable-RenewRemote.ps1 을 실행했는지, 방화벽이 5985 를 막지 않는지 확인한다.',
  trustedhosts:
    '개발PC가 이 호스트를 신뢰하지 않는다. 개발PC 관리자 PowerShell 에서 setup\\Add-DevTrustedHost.ps1 -Hosts <호스트> 를 실행한다.',
  auth: '사용자 이름이나 비밀번호가 틀렸거나 관리자 권한이 걸러졌다. 계정을 확인하고, 로컬 계정이면 원격PC에서 setup\\Enable-RenewRemote.ps1 을 실행했는지 확인한다.',
  error: '원격 연결에 실패했다. 아래 원문 오류를 확인한다.'
}

export function describeConnectError(kind: ConnectErrorKind): string {
  return DESCRIPTIONS[kind]
}
