import { assert, test } from 'orca/testing'
import { appendCapped, chunkLines, consolePrompt, errorLine, inputLine, onceResultLines, remoteResultLines, RUN_AS_TAG } from './consoleLog'

test('콘솔 프롬프트는 원격 세션 머리 [호스트]: 를 떼고 경로만 남긴다', () => {
  assert.equal(consolePrompt('[192.0.2.10]: PS C:\\Users\\tester\\Documents> '), 'PS C:\\Users\\tester\\Documents>')
  assert.equal(consolePrompt('[test-pc-01]: PS D:\\>'), 'PS D:\\>')
  assert.equal(consolePrompt('PS C:\\RemotePs> '), 'PS C:\\RemotePs>')
  assert.equal(consolePrompt(''), 'PS>')
})

test('입력 줄은 원격 세션이면 프롬프트 뒤에, 사용자 세션·SYSTEM 이면 [태그] 뒤에 명령을 둔다', () => {
  assert.deepEqual(inputLine('remote', '[pc]: PS C:\\> ', 'dir'), { text: 'PS C:\\> dir', cls: 'in' })
  assert.deepEqual(inputLine('user', 'PS C:\\>', 'whoami'), { text: '[사용자 세션] whoami', cls: 'in' })
  assert.deepEqual(inputLine('system', '', 'whoami'), { text: '[SYSTEM] whoami', cls: 'in' })
  assert.equal(RUN_AS_TAG.remote, '')
})

test('원격 세션 결과 줄 — 출력은 끝 공백을 떼고, 빈 출력은 줄을 만들지 않으며, 오류·중단을 줄로 더한다', () => {
  assert.deepEqual(remoteResultLines({ output: 'a\r\nb\r\n\r\n', error: '', stopped: false }), [{ text: 'a\r\nb', cls: '' }])
  assert.deepEqual(remoteResultLines({ output: '  \r\n', error: '', stopped: false }), [])
  assert.deepEqual(remoteResultLines({ output: '', error: 'boom', stopped: false }), [{ text: 'boom', cls: 'er' }])
  assert.deepEqual(remoteResultLines({ output: 'x', error: '', stopped: true }), [
    { text: 'x', cls: '' },
    { text: '^C 중단함', cls: 'sy' }
  ])
})

test('사용자 세션·SYSTEM 결과 줄 — 종료코드 0 은 sy, 비0 은 er, 중단은 ^C 줄이다', () => {
  assert.deepEqual(onceResultLines({ output: 'ok\n', error: '', exitCode: 0, stopped: false }), [
    { text: 'ok', cls: '' },
    { text: 'exit 0', cls: 'sy' }
  ])
  assert.deepEqual(onceResultLines({ output: '', error: 'bad \n', exitCode: 2, stopped: false }), [
    { text: 'bad', cls: 'er' },
    { text: 'exit 2', cls: 'er' }
  ])
  assert.deepEqual(onceResultLines({ output: '', error: '', exitCode: -1, stopped: true }), [{ text: '^C 중단함', cls: 'sy' }])
})

test('결과 줄은 실행 중 이미 기록한 출력 길이를 빼고 나머지만 줄로 만든다', () => {
  assert.deepEqual(remoteResultLines({ output: 'a\r\nb\r\n', error: '', stopped: false }, 3), [{ text: 'b', cls: '' }])
  assert.deepEqual(remoteResultLines({ output: 'a\r\n', error: 'e', stopped: false }, 3), [{ text: 'e', cls: 'er' }])
  assert.deepEqual(onceResultLines({ output: 'x\ny\n', error: '', exitCode: 0, stopped: false }, 4), [{ text: 'exit 0', cls: 'sy' }])
})

test('실행 중 출력 조각은 끝 공백을 뗀 줄 하나가 되고, 공백뿐이면 줄을 만들지 않는다', () => {
  assert.deepEqual(chunkLines('Downloading a.zip …\r\n\r\n'), [{ text: 'Downloading a.zip …', cls: '' }])
  assert.deepEqual(chunkLines(' \r\n'), [])
})

test('오류 줄은 메시지를 er 로 담는다', () => {
  assert.deepEqual(errorLine('원격PC 연결이 끊겼다'), { text: '원격PC 연결이 끊겼다', cls: 'er' })
})

test('appendCapped 는 상한을 넘으면 앞에서 버리고 원본을 바꾸지 않는다', () => {
  const base = [1, 2, 3]
  assert.deepEqual(appendCapped(base, [4, 5], 4), [2, 3, 4, 5])
  assert.deepEqual(base, [1, 2, 3])
  assert.deepEqual(appendCapped([], [1, 2, 3, 4, 5, 6], 2), [5, 6])
  assert.deepEqual(appendCapped([1], [2], 5), [1, 2])
})
