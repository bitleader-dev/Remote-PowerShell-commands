import { assert, test } from 'orca/testing'
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { decodeText, viewCopyPath, writeViewCopy } from './docView'

const TEXT = '원격 문서 확인\r\n둘째 줄'
const cp949 = Buffer.from([0xbf, 0xf8, 0xb0, 0xdd, 0x20, 0xb9, 0xae, 0xbc, 0xad, 0x20, 0xc8, 0xae, 0xc0, 0xce, 0x0d, 0x0a, 0xb5, 0xd1, 0xc2, 0xb0, 0x20, 0xc1, 0xd9])
const utf16be = (s: string) => Buffer.from(s, 'utf16le').swap16()

test('decodeText 는 UTF-8(BOM 유무)·UTF-16 LE/BE·CP949 를 같은 문자열로 읽는다', () => {
  assert.equal(decodeText(Buffer.from(TEXT, 'utf8')), TEXT)
  assert.equal(decodeText(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(TEXT, 'utf8')])), TEXT)
  assert.equal(decodeText(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(TEXT, 'utf16le')])), TEXT)
  assert.equal(decodeText(Buffer.concat([Buffer.from([0xfe, 0xff]), utf16be(TEXT)])), TEXT)
  assert.equal(decodeText(cp949), TEXT)
})

test('viewCopyPath 는 .orca/remote-ps-view/<pcId>/<드라이브>/<경로> 로 바꾸고, 규칙을 어기면 거절한다', () => {
  assert.equal(viewCopyPath('pc-1', 'C:\\Logs\\a.txt'), '.orca/remote-ps-view/pc-1/C/Logs/a.txt')
  assert.equal(viewCopyPath('pc-1', 'd:/data/x.log'), '.orca/remote-ps-view/pc-1/D/data/x.log')
  for (const [pc, p] of [['pc-1', 'C:\\..\\..\\x.txt'], ['pc-1', '\\\\srv\\share\\a.txt'], ['pc-1', 'Logs\\a.txt'], ['..', 'C:\\a.txt'], ['pc/1', 'C:\\a.txt'], ['pc-1', 'C:\\']]) {
    assert.throws(() => viewCopyPath(pc, p), undefined, `${pc} ${p}`)
  }
})

test('writeViewCopy 는 내려받은 바이트를 UTF-8 사본으로 바꾸고 .gitignore 를 둔다', async () => {
  const ws = mkdtempSync(join(tmpdir(), 'remote-ps-view-'))
  const rel = await writeViewCopy(ws, 'pc-1', 'C:\\Logs\\app.log', async (local) => writeFileSync(local, cp949))
  assert.equal(rel, '.orca/remote-ps-view/pc-1/C/Logs/app.log')
  assert.equal(readFileSync(join(ws, rel), 'utf8'), TEXT)
  assert.equal(readFileSync(join(ws, '.orca', 'remote-ps-view', '.gitignore'), 'utf8').trim(), '*')
  await writeViewCopy(ws, 'pc-1', 'C:\\Logs\\app.log', async (local) => writeFileSync(local, '새 내용'))
  assert.equal(readFileSync(join(ws, rel), 'utf8'), '새 내용')
})

test('writeViewCopy 는 경로 규칙을 어기면 내려받지 않고 파일을 만들지 않는다', async () => {
  const ws = mkdtempSync(join(tmpdir(), 'remote-ps-view-'))
  let called = 0
  for (const [pc, p] of [['pc-1', 'C:\\..\\..\\x.txt'], ['pc-1', '\\\\srv\\share\\a.txt'], ['pc-1', 'Logs\\a.txt'], ['..', 'C:\\a.txt']]) {
    await assert.rejects(writeViewCopy(ws, pc, p, async () => void called++))
  }
  assert.equal(called, 0)
  assert.deepEqual(readdirSync(ws), [])
  assert.equal(existsSync(join(ws, '..', 'x.txt')), false)
})
