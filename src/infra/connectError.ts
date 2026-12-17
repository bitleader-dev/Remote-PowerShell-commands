export type ConnectErrorKind =
  | 'unreachable'
  | 'winrm-off'
  | 'trustedhosts'
  | 'auth'
  | 'ssh-off'
  | 'hostkey'
  | 'ssh-subsystem'
  | 'pwsh-missing'
  | 'key-missing'
  | 'error'

const PASSTHROUGH = new Set<string>(['unreachable', 'winrm-off', 'ssh-off', 'pwsh-missing', 'key-missing'])

const AUTH = [
  /access is denied/i,
  /액세스가 거부/,
  /0x80070005/i,
  /user name or password is incorrect/i,
  /사용자 이름 또는 암호가 올바르지 않/,
  /logon failure/i,
  /로그온 실패/,
  /permission denied \(publickey/i
]

export function classifyConnectError(code: string, message: string): ConnectErrorKind {
  if (PASSTHROUGH.has(code)) return code as ConnectErrorKind
  if (/trustedhosts/i.test(message)) return 'trustedhosts'
  if (/host key verification failed|remote host identification has changed/i.test(message)) return 'hostkey'
  if (/subsystem request failed/i.test(message)) return 'ssh-subsystem'
  if (AUTH.some((re) => re.test(message))) return 'auth'
  return 'error'
}

const DESCRIPTIONS: Record<ConnectErrorKind, string> = {
  unreachable: '원격PC에 닿지 않는다. 호스트 이름(또는 주소)과 같은 공유기 연결 여부, 원격PC 전원을 확인한다.',
  'winrm-off':
    '원격PC의 WinRM(5985)이 응답하지 않는다. 원격PC 관리자 PowerShell 에서 setup\\Enable-RemotePsWinRM.ps1 을 실행했는지, 방화벽이 5985 를 막지 않는지 확인한다.',
  trustedhosts:
    '개발PC가 이 호스트를 신뢰하지 않는다. 개발PC 관리자 PowerShell 에서 setup\\Add-DevTrustedHost.ps1 -Hosts <호스트> 를 실행한다.',
  auth: '사용자 이름이나 비밀번호(SSH 는 개인키)가 거부됐거나 관리자 권한이 걸러졌다. 계정을 확인하고, WinRM 로컬 계정이면 setup\\Enable-RemotePsWinRM.ps1, SSH 면 공개키를 setup\\Enable-RemotePsSsh.ps1 로 등록했는지 확인한다.',
  'ssh-off':
    '원격PC의 SSH(22)가 응답하지 않는다. 원격PC 관리자 PowerShell 에서 setup\\Enable-RemotePsSsh.ps1 을 실행했는지, 방화벽이 22 를 막지 않는지 확인한다.',
  hostkey:
    '원격PC의 SSH 호스트 키가 개발PC known_hosts 에 기록된 값과 다르다. 원격PC를 다시 설치했다면 패널 「원격 명령」 의 「옛 호스트 키 지우기」 로 옛 기록을 지운다(개발PC에서 ssh-keygen -R <호스트> 와 같다).',
  'ssh-subsystem':
    '원격PC sshd 에 PowerShell 서브시스템이 없다. 원격PC 관리자 PowerShell 에서 setup\\Enable-RemotePsSsh.ps1 을 실행한다.',
  'pwsh-missing': 'SSH 연결에는 개발PC에 PowerShell 7(pwsh)이 필요하다. winget install --id Microsoft.PowerShell --source winget --installer-type wix 로 설치한다.',
  'key-missing': 'SSH 개인키 파일이 없다. 개발PC에서 setup\\New-RemotePsSshKey.ps1 로 키를 만들고 PC 설정의 키 파일 경로를 확인한다.',
  error: '원격 연결에 실패했다. 아래 원문 오류를 확인한다.'
}

export function describeConnectError(kind: ConnectErrorKind): string {
  return DESCRIPTIONS[kind]
}
