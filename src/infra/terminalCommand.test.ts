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

test('명령을 깨뜨릴 수 있는 호스트 이름은 거부한다', () => {
  for (const host of ['a b', 'x";calc', "x'y", 'x`y', 'x$(y)']) {
    assert.throws(() => buildTerminalCommand({ host, user: 'u', local: false }), host)
  }
  assert.throws(() => buildTerminalCommand({ host: 'ok', user: 'a"b', local: false }))
})
