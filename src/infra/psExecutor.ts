import { basename } from 'node:path'
import type { Command } from '../domain/commandSet'
import { appendTail, CONSOLE_MAX_OUTPUT, EMPTY_TAIL, OUTPUT_DROPPED, tailText, type OutputTail } from '../domain/consoleLog'
import type { ExecHandle, Executor, PollResult } from '../domain/runner'
import { describeSnapshot, type DeviceSnapshot } from '../domain/snapshot'
import type { PsBridge } from './bridge'
import { describeCopy, FileOps } from './fileOps'
import { waitForReboot } from './reboot'
import { takeSnapshot } from './snapshotOps'

interface Started {
  dir: string
  pid: number
  task: string
}

type Immediate = Extract<PollResult, { state: 'done' }>

export interface PsExecutorOptions {
  runId: string
  workDir: string
  collectDir?: string
  remote?: boolean
  now?: () => number
  sleep?: (ms: number) => Promise<void>
  rebootTimeoutMs?: number
  rebootIntervalMs?: number
  streamOutput?: boolean
}

export class PsExecutor implements Executor {
  private readonly started = new Map<string, Started>()
  private readonly finished = new Map<string, Immediate>()
  private readonly streamed = new Map<string, { next: number; tail: OutputTail }>()
  private readonly files: FileOps
  private baseline?: DeviceSnapshot
  private bootBefore?: number

  constructor(
    private readonly bridge: PsBridge,
    private readonly opts: PsExecutorOptions
  ) {
    this.files = new FileOps(bridge)
  }

  async start(cmd: Command, ctx: { index: number }): Promise<ExecHandle> {
    if (this.opts.remote && this.bootBefore === undefined) this.bootBefore = await this.bootTime()
    if (cmd.kind === 'ps') return this.startScript(cmd, ctx.index)
    const id = `${this.opts.runId}:${ctx.index}:${cmd.kind}`
    this.finished.set(id, await this.runImmediate(cmd, ctx.index))
    return { id }
  }

  private async startScript(cmd: Command, index: number): Promise<ExecHandle> {
    const op = { remote: 'exec.start', user: 'exec.startUser', system: 'exec.startSystem' }[cmd.runAs]
    const r = await this.bridge.request<Started>(op, {
      workDir: this.opts.workDir,
      runId: this.opts.runId,
      index,
      script: cmd.script ?? ''
    })
    this.started.set(r.dir, r)
    return { id: r.dir }
  }

  private async runImmediate(cmd: Command, index: number): Promise<Immediate> {
    try {
      if (cmd.kind === 'copy') {
        const r = await this.files.copyAndVerify(cmd.source ?? '', cmd.dest || this.opts.workDir, cmd.timeoutSec * 1000)
        return { state: 'done', exitCode: r.mismatches.length === 0 ? 0 : 1, stdout: describeCopy(r), stderr: '' }
      }
      if (cmd.kind === 'snapshot') {
        const s = await takeSnapshot(this.bridge, cmd.exePath)
        const text = describeSnapshot(s, this.baseline)
        this.baseline ??= s
        return { state: 'done', exitCode: 0, stdout: text, stderr: '' }
      }
      if (cmd.kind === 'collect') {
        if (!this.opts.collectDir) throw new Error('결과 폴더가 정해지지 않아 회수할 수 없다')
        const name = `${this.opts.runId}-${index + 1}-${basename(cmd.source ?? 'collect') || 'collect'}.zip`
        const r = await this.bridge.request<{ zip: string; files: number }>(
          'collect',
          { source: cmd.source, localDir: this.opts.collectDir, name },
          cmd.timeoutSec * 1000
        )
        return { state: 'done', exitCode: 0, stdout: `회수: 파일 ${r.files}개\n${r.zip}`, stderr: '' }
      }
      throw new Error(`kind ${cmd.kind} 는 이 실행기가 다루지 않는다`)
    } catch (e) {
      return { state: 'done', exitCode: 1, stdout: '', stderr: (e as Error).message }
    }
  }

  async poll(h: ExecHandle): Promise<PollResult> {
    const done = this.finished.get(h.id)
    if (done) return done
    const s = this.require(h)
    try {
      if (!this.opts.streamOutput) return await this.bridge.request<PollResult>('exec.poll', { dir: s.dir, pid: s.pid, task: s.task })
      const seen = this.streamed.get(h.id) ?? { next: 0, tail: EMPTY_TAIL }
      const r = await this.bridge.request<PollResult & { next?: number; skipped?: number }>('exec.poll', { dir: s.dir, pid: s.pid, task: s.task, from: seen.next, window: CONSOLE_MAX_OUTPUT })
      if (r.state === 'lost') return r
      const chunk = r.stdout ?? ''
      const skipped = r.skipped ?? 0
      const tail = appendTail({ ...seen.tail, total: seen.tail.total + skipped }, chunk)
      this.streamed.set(h.id, { next: r.next ?? seen.next, tail })
      if (r.state === 'running') return { state: 'running', stdout: skipped > 0 ? OUTPUT_DROPPED + chunk : chunk }
      this.streamed.delete(h.id)
      return { state: 'done', exitCode: r.exitCode, stdout: tailText(tail), outputChars: tail.total, stderr: r.stderr, ...(r.account ? { account: r.account } : {}) }
    } catch (e) {
      if (this.opts.remote) return { state: 'lost' }
      throw e
    }
  }

  async cancel(h: ExecHandle): Promise<void> {
    if (this.finished.has(h.id)) return
    const s = this.require(h)
    await this.bridge.request('exec.cancel', { pid: s.pid, task: s.task, dir: s.dir })
  }

  pidOf(h: ExecHandle): number | undefined {
    return this.started.get(h.id)?.pid
  }

  private async bootTime(): Promise<number> {
    return (await this.bridge.request<{ ms: number }>('boot.time', {})).ms
  }

  async reboot(): Promise<void> {
    if (!this.opts.remote) throw new Error('개발PC(localhost)는 재부팅하지 않는다')
    this.bootBefore = await this.bootTime()
    await this.bridge.request('reboot', {})
  }

  async waitReboot(): Promise<boolean> {
    if (!this.opts.remote) return false
    const before = this.bootBefore ?? 0
    const back = await waitForReboot(
      async () => {
        await this.bridge.request('reconnect', {}, 30_000)
        return { up: true, bootTime: await this.bootTime() }
      },
      {
        before,
        now: this.opts.now ?? Date.now,
        sleep: this.opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))),
        intervalMs: this.opts.rebootIntervalMs ?? 10_000,
        timeoutMs: this.opts.rebootTimeoutMs ?? 15 * 60_000
      }
    )
    if (back) this.bootBefore = await this.bootTime()
    return back
  }

  private require(h: ExecHandle): Started {
    const s = this.started.get(h.id)
    if (!s) throw new Error(`알 수 없는 실행 핸들 ${h.id}`)
    return s
  }
}
