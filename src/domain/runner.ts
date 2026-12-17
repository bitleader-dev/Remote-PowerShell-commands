import type { Command, CommandSet, ErrorPolicy } from './commandSet'
import { judge } from './judge'

export interface ExecHandle {
  id: string
}

export type PollResult =
  | { state: 'running'; stdout?: string }
  | { state: 'done'; exitCode: number; stdout: string; outputChars?: number; stderr: string; account?: string }
  | { state: 'lost' }

export interface Executor {
  start(cmd: Command, ctx: { index: number }): Promise<ExecHandle>
  poll(handle: ExecHandle): Promise<PollResult>
  cancel(handle: ExecHandle): Promise<void>
  reboot(): Promise<void>
  waitReboot(): Promise<boolean>
}

export type StepStatus = 'pending' | 'disabled' | 'running' | 'rebooting' | 'passed' | 'failed' | 'skipped' | 'cancelled'
export type FailReason = 'exit' | 'output' | 'timeout' | 'lost' | 'error'

export interface StepState {
  id: string
  status: StepStatus
  startedAt?: number
  endedAt?: number
  exitCode?: number
  stdout: string
  stderr: string
  reason?: FailReason
  rebooted?: boolean
  account?: string
}

export interface RunState {
  state: 'idle' | 'running' | 'stopped' | 'completed' | 'cancelled'
  startedAt?: number
  endedAt?: number
  current?: number
  steps: StepState[]
}

export interface RunnerOptions {
  now: () => number
  sleep: (ms: number) => Promise<void>
  pollMs: number
  onChange?: (state: RunState) => void
}

export const REBOOT_EXIT_CODES: readonly number[] = [3010, 1641]

type StepOutcome = 'next' | 'halt' | 'cancelled'

function freshStep(cmd: Command): StepState {
  return { id: cmd.id, status: cmd.enabled ? 'pending' : 'disabled', stdout: '', stderr: '' }
}

export class Runner {
  state: RunState
  private stopRequested = false

  constructor(
    private readonly set: CommandSet,
    private readonly executor: Executor,
    private readonly opts: RunnerOptions
  ) {
    this.state = { state: 'idle', steps: set.commands.map(freshStep) }
  }

  async start(): Promise<void> {
    this.state = { state: 'idle', steps: this.set.commands.map(freshStep) }
    await this.runFrom(0, true)
  }

  async retryFrom(id: string): Promise<void> {
    const index = this.indexOf(id)
    this.state.steps = this.state.steps.map((s, i) => (i >= index ? freshStep(this.set.commands[i]) : s))
    await this.runFrom(index, false)
  }

  async skipAndContinue(id: string): Promise<void> {
    const index = this.indexOf(id)
    this.state.steps[index] = { ...this.state.steps[index], status: 'skipped' }
    await this.runFrom(index + 1, false)
  }

  stop(): void {
    this.stopRequested = true
  }

  private indexOf(id: string): number {
    const index = this.set.commands.findIndex((c) => c.id === id)
    if (index < 0) throw new Error(`명령 ${id} 가 세트에 없다`)
    if (this.state.state === 'running') throw new Error('실행 중에는 할 수 없다')
    return index
  }

  private emit(): void {
    this.opts.onChange?.(this.state)
  }

  private async runFrom(index: number, fresh: boolean): Promise<void> {
    this.stopRequested = false
    this.state.state = 'running'
    if (fresh || this.state.startedAt === undefined) this.state.startedAt = this.opts.now()
    delete this.state.endedAt
    this.emit()
    for (let i = index; i < this.set.commands.length; i++) {
      const cmd = this.set.commands[i]
      if (!cmd.enabled) continue
      this.state.current = i
      const outcome = await this.runStep(cmd, i)
      if (outcome === 'cancelled') return this.finish('cancelled')
      if (outcome === 'halt') return this.finish('stopped')
    }
    delete this.state.current
    this.finish('completed')
  }

  private finish(state: RunState['state']): void {
    this.state.state = state
    this.state.endedAt = this.opts.now()
    this.emit()
  }

  private policy(cmd: Command): ErrorPolicy {
    return cmd.onError === 'inherit' ? this.set.onError : cmd.onError
  }

  private fail(step: StepState, cmd: Command, reason: FailReason): StepOutcome {
    step.status = 'failed'
    step.reason = reason
    step.endedAt = this.opts.now()
    this.emit()
    return this.policy(cmd) === 'stop' ? 'halt' : 'next'
  }

  private noteError(step: StepState, e: unknown): void {
    step.stderr = [step.stderr, (e as Error).message].filter(Boolean).join('\n')
  }

  private async cancelNoting(step: StepState, handle: ExecHandle): Promise<void> {
    try {
      await this.executor.cancel(handle)
    } catch (e) {
      this.noteError(step, e)
    }
  }

  private async afterReboot(step: StepState, cmd: Command): Promise<StepOutcome> {
    step.status = 'rebooting'
    this.emit()
    let back: boolean
    try {
      await this.executor.reboot()
      back = await this.executor.waitReboot()
    } catch (e) {
      this.noteError(step, e)
      return this.fail(step, cmd, 'error')
    }
    if (!back) return this.fail(step, cmd, 'lost')
    step.rebooted = true
    step.status = 'passed'
    step.endedAt = this.opts.now()
    this.emit()
    return this.set.resumeAfterReboot ? 'next' : 'halt'
  }

  private async runStep(cmd: Command, index: number): Promise<StepOutcome> {
    const step = this.state.steps[index]
    step.status = 'running'
    step.startedAt = this.opts.now()
    delete step.endedAt
    this.emit()
    if (cmd.kind === 'reboot') return this.afterReboot(step, cmd)

    let handle: ExecHandle
    try {
      handle = await this.executor.start(cmd, { index })
    } catch (e) {
      step.stderr = (e as Error).message
      return this.fail(step, cmd, 'error')
    }
    const deadline = cmd.timeoutSec > 0 ? step.startedAt + cmd.timeoutSec * 1000 : Infinity
    for (;;) {
      if (this.stopRequested) {
        await this.cancelNoting(step, handle)
        step.status = 'cancelled'
        step.endedAt = this.opts.now()
        return 'cancelled'
      }
      let result: PollResult
      try {
        result = await this.executor.poll(handle)
        if (result.state === 'lost' && !(await this.executor.waitReboot())) return this.fail(step, cmd, 'lost')
      } catch (e) {
        this.noteError(step, e)
        return this.fail(step, cmd, 'error')
      }
      if (result.state === 'done') {
        step.exitCode = result.exitCode
        step.stdout = result.stdout
        step.stderr = result.stderr
        if (result.account !== undefined) step.account = result.account
        else delete step.account
        const verdict = judge(cmd, result.exitCode, result.stdout)
        if (!verdict.ok) return this.fail(step, cmd, verdict.reason)
        if (REBOOT_EXIT_CODES.includes(result.exitCode)) return this.afterReboot(step, cmd)
        step.status = 'passed'
        step.endedAt = this.opts.now()
        this.emit()
        return 'next'
      }
      if (result.state === 'lost') continue
      if (this.opts.now() >= deadline) {
        await this.cancelNoting(step, handle)
        return this.fail(step, cmd, 'timeout')
      }
      await this.opts.sleep(this.opts.pollMs)
    }
  }
}
