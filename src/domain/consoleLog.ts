import type { RunAs } from './commandSet'

export interface ConsoleLine {
  text: string
  cls: '' | 'in' | 'er' | 'sy'
}

export const RUN_AS_TAG: Record<RunAs, string> = { remote: '', user: '사용자 세션', system: 'SYSTEM' }

export function consolePrompt(prompt: string): string {
  return prompt.trim().replace(/^\[[^\]]*\]:\s*/, '') || 'PS>'
}

export function inputLine(runAs: RunAs, prompt: string, code: string): ConsoleLine {
  const head = runAs === 'remote' ? consolePrompt(prompt) : `[${RUN_AS_TAG[runAs]}]`
  return { text: `${head} ${code}`, cls: 'in' }
}

export function chunkLines(output: string): ConsoleLine[] {
  return output.trim() ? [{ text: output.replace(/\s+$/, ''), cls: '' }] : []
}

export function remoteResultLines(r: { output: string; error: string; stopped: boolean }, streamed = 0): ConsoleLine[] {
  const lines = chunkLines(r.output.slice(streamed))
  if (r.error) lines.push({ text: r.error, cls: 'er' })
  if (r.stopped) lines.push({ text: '^C 중단함', cls: 'sy' })
  return lines
}

export function onceResultLines(r: { output: string; error: string; exitCode: number; stopped: boolean }, streamed = 0): ConsoleLine[] {
  const lines = chunkLines(r.output.slice(streamed))
  if (r.error.trim()) lines.push({ text: r.error.replace(/\s+$/, ''), cls: 'er' })
  if (r.stopped) lines.push({ text: '^C 중단함', cls: 'sy' })
  else lines.push({ text: `exit ${r.exitCode}`, cls: r.exitCode === 0 ? 'sy' : 'er' })
  return lines
}

export function errorLine(message: string): ConsoleLine {
  return { text: message, cls: 'er' }
}

export const CONSOLE_MAX_HISTORY = 100

export function appendCapped<T>(list: readonly T[], add: readonly T[], max: number): T[] {
  const all = [...list, ...add]
  return all.length > max ? all.slice(all.length - max) : all
}
