import type { PsBridge } from './bridge'

export type SacState = 'on' | 'eval' | 'off' | 'unsupported' | 'unknown'

const STATES: Record<number, SacState> = { 0: 'off', 1: 'on', 2: 'eval' }

export function sacStateOf(value: number | null): SacState {
  return (value !== null && STATES[value]) || 'unsupported'
}

export async function readSmartAppControl(bridge: PsBridge): Promise<SacState> {
  const r = await bridge.request<{ value: number | null }>('sac.state', {}, 30_000)
  return sacStateOf(r.value)
}
