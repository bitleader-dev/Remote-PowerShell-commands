import { isRemoteAbsPath, sameRemotePath, type RemoteFolder } from './remoteFolder'

export type CommandKind = 'ps' | 'copy' | 'snapshot' | 'collect' | 'reboot'
export type ErrorPolicy = 'stop' | 'continue'
export type RunAs = 'remote' | 'user' | 'system'
export const RUN_AS: readonly RunAs[] = ['remote', 'user', 'system']

export function isRunAs(v: unknown): v is RunAs {
  return RUN_AS.includes(v as RunAs)
}

export function withRunAs(set: CommandSet, runAs: RunAs): CommandSet {
  return { ...set, commands: set.commands.map((c) => (c.kind === 'ps' ? { ...c, runAs } : c)) }
}

export interface Command {
  id: string
  name: string
  description: string
  kind: CommandKind
  script?: string
  source?: string
  dest?: string
  exePath?: string
  runAs: RunAs
  successExitCodes: number[]
  timeoutSec: number
  onError: 'inherit' | ErrorPolicy
  expectOutput?: string
  enabled: boolean
}

export interface CommandSet {
  version: 1
  name: string
  description: string
  onError: ErrorPolicy
  resumeAfterReboot: boolean
  remoteDir?: string
  folders?: RemoteFolder[]
  commands: Command[]
}

export type NewCommand = Partial<Omit<Command, 'id'>> & { name: string; kind: CommandKind }

export type ParseResult = { ok: true; set: CommandSet } | { ok: false; errors: string[] }

const KINDS: readonly CommandKind[] = ['ps', 'copy', 'snapshot', 'collect', 'reboot']
const DEFAULT_TIMEOUT_SEC = 0

type Raw = Record<string, unknown>

const isObject = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v)
const isText = (v: unknown): v is string => typeof v === 'string' && v.trim() !== ''

function optionalText(raw: Raw, key: string, where: string, errors: string[]): string | undefined {
  const v = raw[key]
  if (v === undefined) return undefined
  if (typeof v !== 'string') {
    errors.push(`${where}: ${key} 는 문자열이어야 한다`)
    return undefined
  }
  return v
}

function oneOf<T extends string>(raw: Raw, key: string, allowed: readonly T[], fallback: T, where: string, errors: string[]): T {
  const v = raw[key]
  if (v === undefined) return fallback
  if (typeof v === 'string' && (allowed as readonly string[]).includes(v)) return v as T
  errors.push(`${where}: ${key} 는 ${allowed.join('|')} 중 하나여야 한다 (받은 값 ${JSON.stringify(v)})`)
  return fallback
}

function parseFolders(raw: unknown, errors: string[]): RemoteFolder[] {
  if (raw === undefined) return []
  if (!Array.isArray(raw)) {
    errors.push('세트: folders 는 배열이어야 한다')
    return []
  }
  return raw.flatMap((f, i) => {
    const where = `folders[${i}]`
    if (!isObject(f) || !isText(f.pcId) || !isText(f.path)) {
      errors.push(`${where}: pcId·path 는 비지 않은 문자열이어야 한다`)
      return []
    }
    if (!isRemoteAbsPath(f.path)) {
      errors.push(`${where}: path 는 X:\\ 로 시작하는 원격 절대 경로여야 하고 . · .. 구간을 쓸 수 없다 (받은 값 ${JSON.stringify(f.path)})`)
      return []
    }
    return [{ pcId: f.pcId, path: f.path }]
  })
}

function parseCommand(raw: unknown, index: number, seen: Set<string>, errors: string[]): Command | null {
  const where = `commands[${index}]`
  if (!isObject(raw)) {
    errors.push(`${where}: 객체가 아니다`)
    return null
  }
  const before = errors.length
  const id = raw.id
  if (!isText(id)) errors.push(`${where}: id 가 없다`)
  else if (seen.has(id)) errors.push(`${where}: id "${id}" 중복`)
  else seen.add(id)
  if (!isText(raw.name)) errors.push(`${where}: name 이 없다`)

  const kind = raw.kind
  if (typeof kind !== 'string' || !(KINDS as readonly string[]).includes(kind)) {
    errors.push(`${where}: 알 수 없는 kind ${JSON.stringify(kind)}`)
  }
  const script = optionalText(raw, 'script', where, errors)
  const source = optionalText(raw, 'source', where, errors)
  if (kind === 'ps' && !isText(script)) errors.push(`${where}: kind ps 는 script 가 필요하다`)
  if ((kind === 'copy' || kind === 'collect') && !isText(source)) errors.push(`${where}: kind ${kind} 는 source 가 필요하다`)

  let successExitCodes = [0]
  if (raw.successExitCodes !== undefined) {
    const codes = raw.successExitCodes
    if (Array.isArray(codes) && codes.length > 0 && codes.every((c) => Number.isInteger(c))) successExitCodes = codes as number[]
    else errors.push(`${where}: successExitCodes 는 정수 배열이어야 한다`)
  }
  let timeoutSec = DEFAULT_TIMEOUT_SEC
  if (raw.timeoutSec !== undefined) {
    if (Number.isInteger(raw.timeoutSec) && (raw.timeoutSec as number) >= 0) timeoutSec = raw.timeoutSec as number
    else errors.push(`${where}: timeoutSec 는 0 이상의 정수여야 한다(0 = 무제한)`)
  }
  let enabled = true
  if (raw.enabled !== undefined) {
    if (typeof raw.enabled === 'boolean') enabled = raw.enabled
    else errors.push(`${where}: enabled 는 true|false 여야 한다`)
  }
  const command: Command = {
    id: id as string,
    name: raw.name as string,
    description: optionalText(raw, 'description', where, errors) ?? '',
    kind: kind as CommandKind,
    runAs: oneOf<RunAs>(raw, 'runAs', RUN_AS, 'remote', where, errors),
    successExitCodes,
    timeoutSec,
    onError: oneOf<'inherit' | ErrorPolicy>(raw, 'onError', ['inherit', 'stop', 'continue'], 'inherit', where, errors),
    enabled
  }
  const dest = optionalText(raw, 'dest', where, errors)
  const exePath = optionalText(raw, 'exePath', where, errors)
  const expectOutput = optionalText(raw, 'expectOutput', where, errors)
  if (script !== undefined) command.script = script
  if (source !== undefined) command.source = source
  if (dest !== undefined) command.dest = dest
  if (exePath !== undefined) command.exePath = exePath
  if (expectOutput !== undefined) command.expectOutput = expectOutput
  return errors.length === before ? command : null
}

export function parseSet(text: string): ParseResult {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (e) {
    return { ok: false, errors: [`JSON 이 아니다: ${(e as Error).message}`] }
  }
  if (!isObject(raw)) return { ok: false, errors: ['최상위가 객체가 아니다'] }
  const errors: string[] = []
  if (raw.version !== 1) errors.push('version 은 1 이어야 한다')
  if (!isText(raw.name)) errors.push('name 이 없다')
  if (!Array.isArray(raw.commands)) errors.push('commands 는 배열이어야 한다')
  let resumeAfterReboot = true
  if (raw.resumeAfterReboot !== undefined) {
    if (typeof raw.resumeAfterReboot === 'boolean') resumeAfterReboot = raw.resumeAfterReboot
    else errors.push('resumeAfterReboot 는 true|false 여야 한다')
  }
  const onError = oneOf<ErrorPolicy>(raw, 'onError', ['stop', 'continue'], 'stop', '세트', errors)
  const remoteDir = optionalText(raw, 'remoteDir', '세트', errors)
  const description = optionalText(raw, 'description', '세트', errors) ?? ''
  const folders = parseFolders(raw.folders, errors)
  const seen = new Set<string>()
  const commands = Array.isArray(raw.commands)
    ? raw.commands.map((c, i) => parseCommand(c, i, seen, errors)).filter((c): c is Command => c !== null)
    : []
  if (errors.length > 0) return { ok: false, errors }
  return {
    ok: true,
    set: {
      version: 1,
      name: raw.name as string,
      description,
      onError,
      resumeAfterReboot,
      ...(isText(remoteDir) ? { remoteDir } : {}),
      ...(folders.length ? { folders } : {}),
      commands
    }
  }
}

export function effectiveRemoteDir(set: CommandSet, pcWorkDir: string): string {
  return set.remoteDir ?? pcWorkDir
}

export function serializeSet(set: CommandSet): string {
  return JSON.stringify(set, null, 2) + '\n'
}

function withFolders(set: CommandSet, folders: RemoteFolder[]): CommandSet {
  const { folders: _, ...rest } = set
  return folders.length ? { ...rest, folders } : rest
}

export function runKey(set: CommandSet): string {
  return serializeSet(withFolders(set, []))
}

export type FolderAddResult = { ok: true; set: CommandSet } | { ok: false; reason: 'invalid' | 'duplicate' }

export function addFolder(set: CommandSet, folder: RemoteFolder): FolderAddResult {
  if (!isText(folder.pcId) || !isRemoteAbsPath(folder.path)) return { ok: false, reason: 'invalid' }
  const current = set.folders ?? []
  if (current.some((f) => f.pcId === folder.pcId && sameRemotePath(f.path, folder.path))) return { ok: false, reason: 'duplicate' }
  return { ok: true, set: withFolders(set, [...current, { pcId: folder.pcId, path: folder.path }]) }
}

export function removeFolder(set: CommandSet, index: number): CommandSet {
  return withFolders(set, (set.folders ?? []).filter((_, i) => i !== index))
}

function nextId(set: CommandSet): string {
  const taken = new Set(set.commands.map((c) => c.id))
  let n = set.commands.length + 1
  while (taken.has(`c${n}`)) n++
  return `c${n}`
}

export function addCommand(set: CommandSet, cmd: NewCommand): CommandSet {
  const command: Command = {
    description: '',
    runAs: 'remote',
    successExitCodes: [0],
    timeoutSec: DEFAULT_TIMEOUT_SEC,
    onError: 'inherit',
    enabled: true,
    ...cmd,
    id: nextId(set)
  }
  return { ...set, commands: [...set.commands, command] }
}

export function updateCommand(set: CommandSet, id: string, patch: Partial<Omit<Command, 'id'>>): CommandSet {
  return { ...set, commands: set.commands.map((c) => (c.id === id ? { ...c, ...patch, id } : c)) }
}

export function removeCommand(set: CommandSet, id: string): CommandSet {
  return { ...set, commands: set.commands.filter((c) => c.id !== id) }
}

export function moveCommand(set: CommandSet, id: string, toIndex: number): CommandSet {
  const from = set.commands.findIndex((c) => c.id === id)
  if (from < 0) return set
  const rest = set.commands.filter((c) => c.id !== id)
  const at = Math.max(0, Math.min(rest.length, toIndex))
  return { ...set, commands: [...rest.slice(0, at), set.commands[from], ...rest.slice(at)] }
}
