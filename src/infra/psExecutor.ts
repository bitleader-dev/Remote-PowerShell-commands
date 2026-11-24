import type { Command } from '../domain/commandSet'
import type { ExecHandle, Executor, PollResult } from '../domain/runner'
import type { PsBridge } from './bridge'

interface Started {
  dir: string
  pid: number
}

export interface PsExecutorOptions {
  runId: string
  workDir: string
}

export class PsExecutor implements Executor {
  private readonly started = new Map<string, Started>()

  constructor(
    private readonly bridge: PsBridge,
    private readonly opts: PsExecutorOptions
  ) {}

  async start(cmd: Command, ctx: { index: number }): Promise<ExecHandle> {
    if (cmd.kind !== 'ps') throw new Error(`kind ${cmd.kind} 는 이 실행기가 아직 다루지 않는다`)
    const r = await this.bridge.request<Started>('exec.start', {
      workDir: this.opts.workDir,
      runId: this.opts.runId,
      index: ctx.index,
      script: cmd.script ?? ''
    })
    this.started.set(r.dir, r)
    return { id: r.dir }
  }

  async poll(h: ExecHandle): Promise<PollResult> {
    const s = this.require(h)
    return this.bridge.request<PollResult>('exec.poll', { dir: s.dir, pid: s.pid })
  }

  async cancel(h: ExecHandle): Promise<void> {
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
