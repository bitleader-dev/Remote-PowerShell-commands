import { appendTail, EMPTY_TAIL, tailText } from '../domain/consoleLog'
import { PsBridge, type BridgeOptions } from './bridge'
import { connectArgs, toConnectFailure, type TargetSpec } from './remote'

export interface ConsoleResult {
  output: string
  outputChars: number
  error: string
  prompt: string
  stopped: boolean
}

type PollReply = { state: 'running'; output: string } | { state: 'done'; output: string; error: string; prompt: string; stopped: boolean }

export class PsConsole {
  private readonly bridge: PsBridge
  prompt = ''

  constructor(opts: BridgeOptions & { pollMs?: number } = {}) {
    this.bridge = new PsBridge(opts)
    this.pollMs = opts.pollMs ?? 150
  }

  private readonly pollMs: number

  get opened(): boolean {
    return this.prompt !== '' && this.bridge.alive
  }

  async open(t: TargetSpec): Promise<{ prompt: string }> {
    const args = connectArgs(t)
    try {
      const r = await this.bridge.request<{ prompt: string }>('console.open', args, 60_000)
      this.prompt = r.prompt
      return r
    } catch (e) {
      throw toConnectFailure(e)
    }
  }

  async eval(code: string, onOutput?: (text: string) => void): Promise<ConsoleResult> {
    await this.bridge.request('console.start', { code })
    let output = EMPTY_TAIL
    for (;;) {
      const r = await this.bridge.request<PollReply>('console.poll', {})
      if (r.output) {
        output = appendTail(output, r.output)
        onOutput?.(r.output)
      }
      if (r.state === 'done') {
        this.prompt = r.prompt
        return { output: tailText(output), outputChars: output.total, error: r.error, prompt: r.prompt, stopped: r.stopped }
      }
      await new Promise((res) => setTimeout(res, this.pollMs))
    }
  }

  async interrupt(): Promise<void> {
    await this.bridge.request('console.stop', {})
  }

  async kill(): Promise<void> {
    this.prompt = ''
    await this.bridge.kill()
  }

  async close(): Promise<void> {
    this.prompt = ''
    if (this.bridge.alive) {
      await this.bridge.request('console.close', {}).catch(() => undefined)
      await this.bridge.close()
    }
  }
}
