export type Probe = () => Promise<{ up: boolean; bootTime?: number }>

export async function waitForReboot(
  probe: Probe,
  o: { before: number; now: () => number; sleep: (ms: number) => Promise<void>; intervalMs: number; timeoutMs: number }
): Promise<boolean> {
  const deadline = o.now() + o.timeoutMs
  for (;;) {
    let r: { up: boolean; bootTime?: number }
    try {
      r = await probe()
    } catch {
      r = { up: false }
    }
    if (r.up && r.bootTime !== undefined && r.bootTime > o.before) return true
    if (o.now() >= deadline) return false
    await o.sleep(o.intervalMs)
  }
}
