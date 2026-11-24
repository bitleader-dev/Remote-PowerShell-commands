export type DeviceSnapshot = Record<string, string>

export interface SnapshotChange {
  key: string
  before: string
  after: string
}

export function diffSnapshots(before: DeviceSnapshot, after: DeviceSnapshot): SnapshotChange[] {
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])]
  return keys
    .filter((k) => (before[k] ?? '') !== (after[k] ?? ''))
    .map((k) => ({ key: k, before: before[k] ?? '', after: after[k] ?? '' }))
}

export function describeSnapshot(s: DeviceSnapshot, baseline?: DeviceSnapshot): string {
  const lines = Object.entries(s).map(([k, v]) => `${k}: ${v}`)
  if (baseline) {
    const changes = diffSnapshots(baseline, s)
    if (changes.length === 0) lines.push('[변경 없음]')
    for (const c of changes) lines.push(`[변경] ${c.key}: ${c.before} → ${c.after}`)
  }
  return lines.join('\n')
}
