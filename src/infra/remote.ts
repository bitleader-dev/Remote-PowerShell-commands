import { existsSync } from 'node:fs'
import { BridgeError, type BridgeExe, type PsBridge } from './bridge'
import { classifyConnectError, describeConnectError, type ConnectErrorKind } from './connectError'
import type { PcInfo, Transport } from './pcStore'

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
  transport?: Transport
  keyPath?: string
}

export function isLocalTarget(t: Pick<TargetSpec, 'host' | 'user'>): boolean {
  return t.host.trim().toLowerCase() === 'localhost' && t.user.trim() === ''
}

export function targetFor(pc: PcInfo, password: string | null): { exe: BridgeExe; spec: Required<TargetSpec> } {
  if (pc.local) return { exe: 'powershell', spec: { host: 'localhost', user: '', password: '', transport: 'winrm', keyPath: '' } }
  if (pc.transport === 'ssh') return { exe: 'pwsh', spec: { host: pc.host, user: pc.user, password: '', transport: 'ssh', keyPath: pc.keyPath } }
  return { exe: 'powershell', spec: { host: pc.host, user: pc.user, password: password ?? '', transport: 'winrm', keyPath: '' } }
}

export function connectArgs(t: TargetSpec): Record<string, unknown> {
  const transport = t.transport ?? 'winrm'
  if (transport === 'ssh' && !isLocalTarget(t)) {
    const keyPath = (t.keyPath ?? '').trim()
    if (!keyPath || !existsSync(keyPath)) throw new ConnectFailure('key-missing', `키 파일: ${keyPath || '(비어 있음)'}`)
    return { host: t.host.trim(), user: t.user.trim(), transport, keyPath, local: false }
  }
  return { host: t.host.trim(), user: t.user.trim(), password: t.password, transport: 'winrm', local: isLocalTarget(t) }
}

export function toConnectFailure(e: unknown): unknown {
  return e instanceof BridgeError ? new ConnectFailure(classifyConnectError(e.code, e.message), e.message) : e
}

export async function connectTarget(bridge: PsBridge, t: TargetSpec): Promise<{ local: boolean }> {
  const args = connectArgs(t)
  try {
    return await bridge.request<{ local: boolean }>('connect', args, 60_000)
  } catch (e) {
    throw toConnectFailure(e)
  }
}
