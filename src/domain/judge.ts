export type Verdict = { ok: true } | { ok: false; reason: 'exit' | 'output' }

export function judge(cmd: { successExitCodes: number[]; expectOutput?: string }, exitCode: number, stdout: string): Verdict {
  if (!cmd.successExitCodes.includes(exitCode)) return { ok: false, reason: 'exit' }
  if (cmd.expectOutput && !stdout.includes(cmd.expectOutput)) return { ok: false, reason: 'output' }
  return { ok: true }
}
