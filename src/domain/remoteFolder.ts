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

export function parentWithin(root: string, current: string): string | null {
  const base = normalize(root)
  const here = normalize(current)
  if (here === base || !here.startsWith(base + '\\')) return null
  const trimmed = current.trim().replace(/[\\/]+$/, '')
  const parent = trimmed.slice(0, Math.max(trimmed.lastIndexOf('\\'), trimmed.lastIndexOf('/')))
  return /^[A-Za-z]:$/.test(parent) ? parent + '\\' : parent
}
