import type { DeviceSnapshot } from '../domain/snapshot'
import type { PsBridge } from './bridge'

export async function takeSnapshot(bridge: PsBridge, exePath?: string): Promise<DeviceSnapshot> {
  const raw = await bridge.request<Record<string, unknown>>('snapshot', { exePath: exePath ?? '' }, 60_000)
  return Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, v === null || v === undefined ? '' : String(v)]))
}
