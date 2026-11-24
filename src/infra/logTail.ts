import type { PsBridge } from './bridge'

export interface EventEntry {
  time: number
  level: string
  id: number
  provider: string
  message: string
}

interface TailReply {
  exists: boolean
  offset: number
  text: string
  reset: boolean
}

export class LogTail {
  resets = 0
  private offset = 0

  constructor(
    private readonly bridge: PsBridge,
    readonly path: string
  ) {}

  async read(): Promise<string[]> {
    const r = await this.bridge.request<TailReply>('logs.tail', { path: this.path, offset: this.offset })
    if (r.reset) this.resets++
    this.offset = r.offset
    if (!r.text) return []
    return r.text.replace(/\r?\n$/, '').split(/\r?\n/)
  }
}

export function readEvents(bridge: PsBridge, q: { logName: string; sinceMs: number; max: number }): Promise<EventEntry[]> {
  return bridge.request<EventEntry[]>('logs.events', q, 60_000)
}
