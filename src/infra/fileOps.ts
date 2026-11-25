import type { PsBridge } from './bridge'

export interface Mismatch {
  path: string
  reason: 'missing' | 'hash'
}

export interface CopyResult {
  files: number
  mismatches: Mismatch[]
}

export interface FileEntry {
  name: string
  dir: boolean
  size: number
  modified: number
}

export function describeCopy(r: CopyResult): string {
  const matched = r.files - r.mismatches.length
  const head = `${matched}/${r.files} 해시 일치`
  if (r.mismatches.length === 0) return head
  return [head, ...r.mismatches.map((m) => `${m.reason === 'missing' ? '없음' : '해시 다름'}: ${m.path}`)].join('\n')
}

export class FileOps {
  constructor(private readonly bridge: PsBridge) {}

  copyAndVerify(source: string, dest: string, timeoutMs = 30 * 60_000): Promise<CopyResult> {
    return this.bridge.request<CopyResult>('copy', { source, dest }, timeoutMs)
  }

  verify(source: string, dest: string): Promise<CopyResult> {
    return this.bridge.request<CopyResult>('verify', { source, dest }, 10 * 60_000)
  }

  list(path: string): Promise<FileEntry[]> {
    return this.bridge.request<FileEntry[]>('files.list', { path })
  }

  async mkdir(path: string): Promise<void> {
    await this.bridge.request('files.mkdir', { path })
  }

  async remove(path: string): Promise<void> {
    await this.bridge.request('files.remove', { path })
  }

  async mkdirs(paths: string[]): Promise<void> {
    if (paths.length) await this.bridge.request('files.mkdirs', { paths }, 5 * 60_000)
  }

  async upload(local: string, remote: string, opts: { skipParent?: boolean } = {}): Promise<void> {
    await this.bridge.request('files.upload', { local, remote, skipParent: opts.skipParent === true }, 30 * 60_000)
  }

  async download(remote: string, local: string): Promise<void> {
    await this.bridge.request('files.download', { remote, local }, 30 * 60_000)
  }
}
