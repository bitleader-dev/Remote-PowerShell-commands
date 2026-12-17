import type { PsBridge } from './bridge'

export type SacState = 'on' | 'eval' | 'off' | 'unsupported' | 'unknown'

const STATES: Record<number, SacState> = { 0: 'off', 1: 'on', 2: 'eval' }
const EFFECTIVE: Record<string, SacState> = { On: 'on', Off: 'off', Eval: 'eval' }

interface SacReading {
  value: number | null
  effective?: string | null
}

export function sacStateOf(value: number | null, effective: string | null): SacState {
  return (effective !== null && EFFECTIVE[effective]) || (value !== null && STATES[value]) || 'unsupported'
}

function stateOf(r: SacReading): SacState {
  return sacStateOf(r.value, r.effective ?? null)
}

export async function readSmartAppControl(bridge: PsBridge): Promise<SacState> {
  return stateOf(await bridge.request<SacReading>('sac.state', {}, 30_000))
}

export async function setSmartAppControl(bridge: PsBridge, on: boolean): Promise<SacState> {
  return stateOf(await bridge.request<SacReading>('sac.set', { on }, 90_000))
}
