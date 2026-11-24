import { BridgeError, type PsBridge } from './bridge'
import { classifyConnectError, describeConnectError, type ConnectErrorKind } from './connectError'

export class ConnectFailure extends Error {
  constructor(
    readonly kind: ConnectErrorKind,
    readonly detail: string
  ) {
    super(`${describeConnectError(kind)}\n${detail}`)
  }
}

export interface TargetSpec {
  host: string
  user: string
  password: string
}

export function isLocalTarget(t: Pick<TargetSpec, 'host' | 'user'>): boolean {
  return t.host.trim().toLowerCase() === 'localhost' && t.user.trim() === ''
}

export async function connectTarget(bridge: PsBridge, t: TargetSpec): Promise<{ local: boolean }> {
  try {
    return await bridge.request<{ local: boolean }>(
      'connect',
      { host: t.host.trim(), user: t.user.trim(), password: t.password, local: isLocalTarget(t) },
      60_000
    )
  } catch (e) {
    if (e instanceof BridgeError) throw new ConnectFailure(classifyConnectError(e.code, e.message), e.message)
    throw e
  }
}
