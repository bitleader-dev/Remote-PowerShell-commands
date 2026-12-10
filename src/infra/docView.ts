import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve, sep } from 'node:path'
import { isRemoteAbsPath } from '../domain/remoteFolder'

const VIEW_DIR = '.orca/remote-ps-view'

export function decodeText(bytes: Uint8Array): string {
  const [a, b, c] = bytes
  if (a === 0xef && b === 0xbb && c === 0xbf) return new TextDecoder('utf-8').decode(bytes.subarray(3))
  if (a === 0xff && b === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2))
  if (a === 0xfe && b === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2))
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('euc-kr').decode(bytes)
  }
}

export function viewCopyPath(pcId: string, remotePath: string): string {
  if (!/^[A-Za-z0-9-]+$/.test(pcId)) throw new Error(`PC id 가 올바르지 않다: ${pcId}`)
  if (!isRemoteAbsPath(remotePath)) throw new Error(`원격 경로는 드라이브부터 적은 절대 경로여야 하고 . · .. 구간을 쓸 수 없다: ${remotePath}`)
  const parts = remotePath.slice(3).split(/[\\/]/).filter(Boolean)
  if (parts.length === 0) throw new Error(`파일 경로가 아니다: ${remotePath}`)
  return [VIEW_DIR, pcId, remotePath[0].toUpperCase(), ...parts].join('/')
}

export async function writeViewCopy(workspaceRoot: string, pcId: string, remotePath: string, download: (local: string) => Promise<void>): Promise<string> {
  const rel = viewCopyPath(pcId, remotePath)
  const file = resolve(workspaceRoot, rel)
  if (!file.startsWith(resolve(workspaceRoot, VIEW_DIR, pcId) + sep)) throw new Error(`사본 경로가 작업 폴더의 ${VIEW_DIR} 밖이다: ${remotePath}`)
  await mkdir(dirname(file), { recursive: true })
  await writeFile(join(workspaceRoot, VIEW_DIR, '.gitignore'), '*\n', 'utf8')
  await download(file)
  await writeFile(file, decodeText(await readFile(file)), 'utf8')
  return rel
}
