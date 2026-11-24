import type { Command } from '../domain/commandSet'
import type { ExecHandle, Executor, PollResult } from '../domain/runner'
import type { PsBridge } from './bridge'
import { describeCopy, FileOps } from './fileOps'

interface Started {
  dir: string
  pid: number
}

type Immediate = Extract<PollResult, { state: 'done' }>

export interface PsExecutorOptions {
  runId: string
  workDir: string
}

export class PsExecutor implements Executor {
  private readonly started = new Map<string, Started>()
  private readonly finished = new Map<string, Immediate>()
  private readonly files: FileOps

  constructor(
    private readonly bridge: PsBridge,
    private readonly opts: PsExecutorOptions
  ) {
    this.files = new FileOps(bridge)
  }

  async start(cmd: Command, ctx: { index: number }): Promise<ExecHandle> {
    if (cmd.kind === 'ps') return this.startScript(cmd, ctx.index)
    const id = `${this.opts.runId}:${ctx.index}:${cmd.kind}`
    this.finished.set(id, await this.runImmediate(cmd))
    return { id }
  }

  private async startScript(cmd: Command, index: number): Promise<ExecHandle> {
    const r = await this.bridge.request<Started>('exec.start', {
      workDir: this.opts.workDir,
      runId: this.opts.runId,
      index,
      script: cmd.script ?? ''
    })
    this.started.set(r.dir, r)
    return { id: r.dir }
  }

  private async runImmediate(cmd: Command): Promise<Immediate> {
    try {
      if (cmd.kind === 'copy') {
        const r = await this.files.copyAndVerify(cmd.source ?? '', cmd.dest || this.opts.workDir, cmd.timeoutSec * 1000)
        return { state: 'done', exitCode: r.mismatches.length === 0 ? 0 : 1, stdout: describeCopy(r), stderr: '' }
      }
      throw new Error(`kind ${cmd.kind} 는 이 실행기가 아직 다루지 않는다`)
    } catch (e) {
      return { state: 'done', exitCode: 1, stdout: '', stderr: (e as Error).message }
    }
  }

  async poll(h: ExecHandle): Promise<PollResult> {
    const done = this.finished.get(h.id)
    if (done) return done
    const s = this.require(h)
    return this.bridge.request<PollResult>('exec.poll', { dir: s.dir, pid: s.pid })
  }

  async cancel(h: ExecHandle): Promise<void> {
    if (this.finished.has(h.id)) return
    await this.bridge.request('exec.cancel', { pid: this.require(h).pid })
  }

  pidOf(h: ExecHandle): number | undefined {
    return this.started.get(h.id)?.pid
  }

  async reboot(): Promise<void> {
    throw new Error('재부팅은 원격 대상에서만 지원한다')
  }

  async waitReboot(): Promise<boolean> {
    return false
  }

  private require(h: ExecHandle): Started {
    const s = this.started.get(h.id)
    if (!s) throw new Error(`알 수 없는 실행 핸들 ${h.id}`)
    return s
  }
}
