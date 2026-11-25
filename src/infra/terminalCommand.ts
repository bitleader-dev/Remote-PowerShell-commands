const SAFE_HOST = /^[A-Za-z0-9._:\[\]-]+$/
const UNSAFE_USER = /["`$;\r\n]/
const UNSAFE_PATH = /['"`$;\r\n]/

const quote = (s: string) => `'${s.replace(/'/g, "''")}'`

export function buildTerminalCommand(t: { host: string; user: string; local: boolean; transport?: 'winrm' | 'ssh'; keyPath?: string }): string {
  if (t.local) return 'powershell.exe -NoExit -NoLogo'
  if (!SAFE_HOST.test(t.host)) throw new Error(`호스트 이름에 쓸 수 없는 문자가 있다: ${t.host}`)
  if (!t.user || UNSAFE_USER.test(t.user)) throw new Error(`사용자 이름에 쓸 수 없는 문자가 있다: ${t.user}`)
  if (t.transport === 'ssh') {
    const keyPath = t.keyPath ?? ''
    if (!keyPath || UNSAFE_PATH.test(keyPath)) throw new Error(`키 파일 경로에 쓸 수 없는 문자가 있다: ${keyPath}`)
    return `pwsh.exe -NoExit -NoLogo -Command "Enter-PSSession -HostName ${quote(t.host)} -UserName ${quote(t.user)} -KeyFilePath ${quote(keyPath)}"`
  }
  const script = `Enter-PSSession -ComputerName ${quote(t.host)} -Credential (Get-Credential -UserName ${quote(t.user)} -Message 'Renew 원격 테스트')`
  return `powershell.exe -NoExit -NoLogo -Command "${script}"`
}
