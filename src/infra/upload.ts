import { readdir, stat } from 'node:fs/promises'
import { join, relative, win32 } from 'node:path'

export interface UploadProgress {
  state: 'running' | 'done' | 'cancelled' | 'error'
  doneFiles: number
  totalFiles: number
  doneBytes: number
  totalBytes: number
  current: string
  message?: string
}

export interface UploadDeps {
  send(local: string, remote: string): Promise<void>
  mkdirs(paths: string[]): Promise<void>
  remove(path: string): Promise<void>
  abort(): unknown
  onProgress(p: UploadProgress): void
  sleep?(ms: number): Promise<void>
}

interface UploadItem {
  local: string
  remote: string
  rel: string
  size: number
}

const REMOVE_TRIES = 3

function joinRemote(base: string, rel: string): string {
  return rel ? `${base.replace(/[\\/]+$/, '')}\\${rel.replace(/\//g, '\\')}` : base
}

async function collect(local: string, remote: string): Promise<{ dirs: string[]; files: UploadItem[] }> {
  const st = await stat(local)
  if (!st.isDirectory()) {
    const parent = win32.dirname(remote)
    return { dirs: parent && parent !== remote ? [parent] : [], files: [{ local, remote, rel: win32.basename(local), size: st.size }] }
  }
  const dirs = [remote]
  const files: UploadItem[] = []
  const walk = async (dir: string): Promise<void> => {
    for (const e of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, e.name)
      const rel = relative(local, path)
      if (e.isDirectory()) {
        dirs.push(joinRemote(remote, rel))
        await walk(path)
      } else if (e.isFile()) files.push({ local: path, remote: joinRemote(remote, rel), rel, size: (await stat(path)).size })
    }
  }
  await walk(local)
  return { dirs, files }
}

export class UploadJob {
  private cancelled = false
  private progress: UploadProgress = { state: 'running', doneFiles: 0, totalFiles: 0, doneBytes: 0, totalBytes: 0, current: '' }

  constructor(
    private readonly local: string,
    private readonly remote: string,
    private readonly deps: UploadDeps
  ) {}

  private emit(patch: Partial<UploadProgress>): UploadProgress {
    this.progress = { ...this.progress, ...patch }
    this.deps.onProgress({ ...this.progress })
    return { ...this.progress }
  }

  async start(): Promise<UploadProgress> {
    let plan: Awaited<ReturnType<typeof collect>>
    try {
      plan = await collect(this.local, this.remote)
    } catch (e) {
      return this.emit({ state: 'error', message: `개발PC 경로를 읽지 못했다: ${this.local} — ${(e as Error).message}` })
    }
    this.emit({ totalFiles: plan.files.length, totalBytes: plan.files.reduce((n, f) => n + f.size, 0) })
    try {
      await this.deps.mkdirs(plan.dirs)
    } catch (e) {
      if (this.cancelled) return this.emit({ state: 'cancelled', current: '' })
      return this.emit({ state: 'error', message: `원격 폴더를 만들지 못했다: ${(e as Error).message}` })
    }
    for (const file of plan.files) {
      if (this.cancelled) break
      this.emit({ current: file.rel })
      try {
        await this.deps.send(file.local, file.remote)
      } catch (e) {
        if (this.cancelled) return this.dropPartial(file.remote)
        return this.emit({ state: 'error', message: `${file.rel} 을(를) 올리지 못했다: ${(e as Error).message}` })
      }
      this.emit({ doneFiles: this.progress.doneFiles + 1, doneBytes: this.progress.doneBytes + file.size })
    }
    if (this.cancelled) return this.emit({ state: 'cancelled', current: '' })
    return this.emit({ state: 'done', current: '' })
  }

  async cancel(): Promise<void> {
    if (this.cancelled || this.progress.state !== 'running') return
    this.cancelled = true
    await this.deps.abort()
  }

  private async dropPartial(remote: string): Promise<UploadProgress> {
    const sleep = this.deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
    for (let i = 1; i <= REMOVE_TRIES; i++) {
      try {
        await this.deps.remove(remote)
        return this.emit({ state: 'cancelled', current: '' })
      } catch {
        if (i < REMOVE_TRIES) await sleep(1000)
      }
    }
    return this.emit({ state: 'error', current: '', message: `취소했지만 보내던 파일을 지우지 못했다. 남은 원격 파일: ${remote}` })
  }
}
