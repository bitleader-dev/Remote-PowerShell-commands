export interface RemoteFolder {
  pcId: string
  path: string
}

export function joinRemote(dir: string, name: string): string {
  return dir.replace(/[\\/]+$/, '') + '\\' + name
}

function normalize(path: string): string {
  return path.trim().replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase()
}

export function sameRemotePath(a: string, b: string): boolean {
  return normalize(a) === normalize(b)
}

export function isRemoteAbsPath(path: string): boolean {
  if (!/^[A-Za-z]:[\\/]/.test(path)) return false
  return path
    .slice(3)
    .split(/[\\/]/)
    .every((part) => part !== '.' && part !== '..')
}

export function splitRemote(path: string): { parent: string; name: string } {
  const trimmed = path.trim().replace(/[\\/]+$/, '')
  const cut = Math.max(trimmed.lastIndexOf('\\'), trimmed.lastIndexOf('/'))
  const parent = trimmed.slice(0, cut)
  return { parent: /^[A-Za-z]:$/.test(parent) ? parent + '\\' : parent, name: trimmed.slice(cut + 1) }
}

export function parentWithin(root: string, current: string): string | null {
  const base = normalize(root)
  const here = normalize(current)
  if (here === base || !here.startsWith(base + '\\')) return null
  return splitRemote(current).parent
}

export const DOC_MAX_BYTES = 10 * 1024 * 1024

export type DocGate = { ok: true } | { ok: false; reason: string }

const DOC_EXTENSIONS = new Set(['txt', 'log', 'xml', 'json', 'ini', 'cfg', 'conf', 'config', 'csv', 'md', 'yaml', 'yml', 'ps1', 'psm1', 'psd1', 'bat', 'cmd', 'reg', 'html', 'htm'])

export function docOpenGate(entry: { name: string; dir: boolean; size: number }): DocGate {
  if (entry.dir) return { ok: false, reason: '폴더는 문서로 열 수 없다' }
  const dot = entry.name.lastIndexOf('.')
  if (dot < 0 || !DOC_EXTENSIONS.has(entry.name.slice(dot + 1).toLowerCase())) {
    return { ok: false, reason: `문서 파일이 아니라 열 수 없다 — ${entry.name} (txt·log·xml·json·ini·config·csv·md·yaml·ps1·bat·cmd·reg·html 등만)` }
  }
  if (entry.size > DOC_MAX_BYTES) return { ok: false, reason: `10MB 를 넘는 파일은 열 수 없다 — ${entry.name} (${entry.size.toLocaleString()} 바이트)` }
  return { ok: true }
}
