import { assert, test } from 'orca/testing'
import { buildTerminalCommand } from './terminalCommand'

test('localhost 는 원격 세션 없이 PowerShell 을 연다', () => {
  assert.equal(buildTerminalCommand({ host: 'localhost', user: '', local: true }), 'powershell.exe -NoExit -NoLogo')
})

test('원격은 Enter-PSSession 과 Get-Credential 로 열고 비밀번호를 담지 않는다', () => {
  const cmd = buildTerminalCommand({ host: 'test-pc-01', user: 'tester', local: false })
  assert.ok(cmd.includes("Enter-PSSession -ComputerName 'test-pc-01'"), cmd)
  assert.ok(cmd.includes("Get-Credential -UserName 'tester'"), cmd)
  assert.ok(!/password|-AsPlainText|ConvertTo-SecureString/i.test(cmd), cmd)
})

test('사용자 이름의 작은따옴표는 겹쳐 적고 도메인 역슬래시는 그대로 둔다', () => {
  const cmd = buildTerminalCommand({ host: 'test-pc-01', user: "LAB\\o'neil", local: false })
  assert.ok(cmd.includes("-UserName 'LAB\\o''neil'"), cmd)
})

test('SSH PC 는 pwsh 의 Enter-PSSession -HostName 과 키 파일로 연다', () => {
  const cmd = buildTerminalCommand({ host: 'test-pc-01', user: 'tester', local: false, transport: 'ssh', keyPath: 'C:\\Users\\dev\\.ssh\\renew_ed25519' })
  assert.equal(
    cmd,
    "pwsh.exe -NoExit -NoLogo -Command \"Enter-PSSession -HostName 'test-pc-01' -UserName 'tester' -KeyFilePath 'C:\\Users\\dev\\.ssh\\renew_ed25519'\""
  )
})

test('공백이 든 키 경로는 그대로 통과하고, 명령을 깨뜨리는 키 경로는 거부한다', () => {
  const cmd = buildTerminalCommand({ host: 'h', user: 'u', local: false, transport: 'ssh', keyPath: 'D:\\my keys\\k' })
  assert.ok(cmd.includes("-KeyFilePath 'D:\\my keys\\k'"), cmd)
  for (const keyPath of ["D:\\o'k", 'D:\\a$b', 'D:\\a;b', 'D:\\a"b', 'D:\\a`b']) {
    assert.throws(() => buildTerminalCommand({ host: 'h', user: 'u', local: false, transport: 'ssh', keyPath }), keyPath)
  }
})

test('명령을 깨뜨릴 수 있는 호스트 이름은 거부한다', () => {
  for (const host of ['a b', 'x";calc', "x'y", 'x`y', 'x$(y)']) {
    assert.throws(() => buildTerminalCommand({ host, user: 'u', local: false }), host)
  }
  assert.throws(() => buildTerminalCommand({ host: 'ok', user: 'a"b', local: false }))
})
