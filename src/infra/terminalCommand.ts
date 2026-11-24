const SAFE_HOST = /^[A-Za-z0-9._:\[\]-]+$/
const UNSAFE_USER = /["`$;\r\n]/

const quote = (s: string) => `'${s.replace(/'/g, "''")}'`

export function buildTerminalCommand(t: { host: string; user: string; local: boolean }): string {
  if (t.local) return 'powershell.exe -NoExit -NoLogo'
  if (!SAFE_HOST.test(t.host)) throw new Error(`호스트 이름에 쓸 수 없는 문자가 있다: ${t.host}`)
  if (!t.user || UNSAFE_USER.test(t.user)) throw new Error(`사용자 이름에 쓸 수 없는 문자가 있다: ${t.user}`)
  const script = `Enter-PSSession -ComputerName ${quote(t.host)} -Credential (Get-Credential -UserName ${quote(t.user)} -Message 'Renew 원격 테스트')`
  return `powershell.exe -NoExit -NoLogo -Command "${script}"`
}
