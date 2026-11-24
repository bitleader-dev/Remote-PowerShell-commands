import { BridgeError, PsBridge, type BridgeOptions } from './bridge'
import { ConnectFailure, isLocalTarget, type TargetSpec } from './remote'
import { classifyConnectError } from './connectError'

export interface ConsoleResult {
  output: string
  error: string
  prompt: string
  stopped: boolean
}

type PollReply = { state: 'running' } | ({ state: 'done' } & ConsoleResult)

export class PsConsole {
  private readonly bridge: PsBridge
  prompt = ''

  constructor(opts: BridgeOptions & { pollMs?: number } = {}) {
    this.bridge = new PsBridge(opts)
    this.pollMs = opts.pollMs ?? 150
  }

  private readonly pollMs: number

  async open(t: TargetSpec): Promise<{ prompt: string }> {
    try {
      const r = await this.bridge.request<{ prompt: string }>(
        'console.open',
        { host: t.host.trim(), user: t.user.trim(), password: t.password, local: isLocalTarget(t) },
        60_000
      )
      this.prompt = r.prompt
      return r
    } catch (e) {
      if (e instanceof BridgeError) throw new ConnectFailure(classifyConnectError(e.code, e.message), e.message)
      throw e
    }
  }

  async eval(code: string): Promise<ConsoleResult> {
    await this.bridge.request('console.start', { code })
    for (;;) {
      const r = await this.bridge.request<PollReply>('console.poll', {})
      if (r.state === 'done') {
        this.prompt = r.prompt
        return { output: r.output, error: r.error, prompt: r.prompt, stopped: r.stopped }
      }
      await new Promise((res) => setTimeout(res, this.pollMs))
    }
  }

  async interrupt(): Promise<void> {
    await this.bridge.request('console.stop', {})
  }

  async close(): Promise<void> {
    if (this.bridge.alive) {
      await this.bridge.request('console.close', {}).catch(() => undefined)
      await this.bridge.close()
    }
  }
}
