export function childEnv(base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...base }
  const get = (name: string) => {
    const key = Object.keys(env).find((k) => k.toLowerCase() === name.toLowerCase())
    return key === undefined ? undefined : env[key]
  }
  const fill = (name: string, value: string) => {
    if (get(name) === undefined) env[name] = value
  }
  const drive = get('SystemDrive') ?? 'C:'
  const profile = get('USERPROFILE') ?? `${drive}\\Users\\${get('USERNAME') ?? ''}`
  fill('ProgramData', `${drive}\\ProgramData`)
  fill('ALLUSERSPROFILE', `${drive}\\ProgramData`)
  fill('ProgramFiles', `${drive}\\Program Files`)
  fill('APPDATA', `${profile}\\AppData\\Roaming`)
  fill('LOCALAPPDATA', `${profile}\\AppData\\Local`)
  return env
}
