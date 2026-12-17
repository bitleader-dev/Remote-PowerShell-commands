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

interface CappedOutput {
  output: string
  outputChars?: number
}

function unstreamed(r: CappedOutput, streamed: number): string {
  const left = (r.outputChars ?? r.output.length) - streamed
  return left > 0 ? r.output.slice(-left) : ''
}

export function remoteResultLines(r: CappedOutput & { error: string; stopped: boolean }, streamed = 0): ConsoleLine[] {
  const lines = chunkLines(unstreamed(r, streamed))
  if (r.error) lines.push({ text: r.error, cls: 'er' })
  if (r.stopped) lines.push({ text: '^C 중단함', cls: 'sy' })
  return lines
}

export function onceResultLines(r: CappedOutput & { error: string; exitCode: number; stopped: boolean }, streamed = 0): ConsoleLine[] {
  const lines = chunkLines(unstreamed(r, streamed))
  if (r.error.trim()) lines.push({ text: r.error.replace(/\s+$/, ''), cls: 'er' })
  if (r.stopped) lines.push({ text: '^C 중단함', cls: 'sy' })
  else lines.push({ text: `exit ${r.exitCode}`, cls: r.exitCode === 0 ? 'sy' : 'er' })
  return lines
}

export function errorLine(message: string): ConsoleLine {
  return { text: message, cls: 'er' }
}

export const CONSOLE_MAX_HISTORY = 100
export const CONSOLE_MAX_OUTPUT = 150_000
export const CONSOLE_MAX_CHARS = 300_000
export const CONSOLE_MAX_LINES = 2000
export const OUTPUT_DROPPED = '… 앞부분 생략(뒤 15만 자만 남김)\n'

export interface OutputTail {
  kept: string
  total: number
}

export const EMPTY_TAIL: OutputTail = { kept: '', total: 0 }

export function appendTail(t: OutputTail, add: string, max = CONSOLE_MAX_OUTPUT): OutputTail {
  const all = t.kept + add
  return { kept: all.length > max ? all.slice(all.length - max) : all, total: t.total + add.length }
}

export function tailText(t: OutputTail): string {
  return t.total > t.kept.length ? OUTPUT_DROPPED + t.kept : t.kept
}

export function frontDrop(lengths: readonly number[], maxLines: number, maxChars: number): number {
  let chars = lengths.reduce((n, len) => n + len, 0)
  let drop = Math.max(0, lengths.length - maxLines)
  for (let i = 0; i < drop; i++) chars -= lengths[i]
  while (chars > maxChars && drop < lengths.length - 1) chars -= lengths[drop++]
  return drop
}

export function appendRecord(list: readonly ConsoleLine[], add: readonly ConsoleLine[], maxLines: number, maxChars: number): ConsoleLine[] {
  const all = [...list, ...add.map((l) => ({ ...l, text: tailText(appendTail(EMPTY_TAIL, l.text)) }))]
  return all.slice(frontDrop(all.map((l) => l.text.length), maxLines, maxChars))
}

export function appendCapped<T>(list: readonly T[], add: readonly T[], max: number): T[] {
  const all = [...list, ...add]
  return all.length > max ? all.slice(all.length - max) : all
}
