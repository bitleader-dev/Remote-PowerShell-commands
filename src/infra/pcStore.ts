export const LOCALHOST_ID = 'localhost'
const PCS_KEY = 'pcs'
const DEFAULT_WORK_DIR = 'C:\\RenewTest'

export interface KeyValue {
  get(key: string): Promise<unknown>
  set(key: string, value: never): Promise<void>
}

export interface SecretStore {
  get(key: string): Promise<string | null>
  set(key: string, value: string): Promise<void>
  delete(key: string): Promise<void>
}

export type Transport = 'winrm' | 'ssh'

export interface PcInfo {
  id: string
  name: string
  host: string
  user: string
  workDir: string
  transport: Transport
  keyPath: string
  local: boolean
}

export type PcInput = Omit<PcInfo, 'id' | 'local' | 'transport' | 'keyPath'> & { transport?: Transport; keyPath?: string }

const LOCALHOST: PcInfo = { id: LOCALHOST_ID, name: '개발PC (localhost)', host: 'localhost', user: '', workDir: DEFAULT_WORK_DIR, transport: 'winrm', keyPath: '', local: true }

const secretKey = (id: string) => `pc:${id}:password`

type Env = Record<string, string | undefined>

function expandEnv(path: string, env: Env): string {
  return path.replace(/%([^%]+)%/g, (whole, name: string) => {
    const key = Object.keys(env).find((k) => k.toLowerCase() === name.toLowerCase())
    return key !== undefined && env[key] !== undefined ? (env[key] as string) : whole
  })
}

function normalize(p: Partial<PcInfo> & Pick<PcInfo, 'id'>, env: Env = {}): PcInfo {
  return { ...p, transport: p.transport === 'ssh' ? 'ssh' : 'winrm', keyPath: expandEnv((p.keyPath ?? '').trim(), env) } as PcInfo
}

function validate(pc: PcInfo): void {
  if (!pc.host.trim()) throw new Error('호스트가 비었다')
  if (!pc.user.trim()) throw new Error('사용자가 비었다')
  if (pc.transport === 'ssh' && !pc.keyPath) throw new Error('SSH 개인키 파일 경로가 비었다')
}

export class PcStore {
  constructor(
    private readonly kv: KeyValue,
    private readonly secrets: SecretStore,
    private readonly env: Env = process.env
  ) {}

  private async saved(): Promise<PcInfo[]> {
    const raw = await this.kv.get(PCS_KEY)
    return Array.isArray(raw) ? (raw as PcInfo[]).map((p) => normalize(p)) : []
  }

  private async save(list: PcInfo[]): Promise<void> {
    await this.kv.set(PCS_KEY, list as never)
  }

  async list(): Promise<PcInfo[]> {
    const saved = await this.saved()
    const local = saved.find((p) => p.id === LOCALHOST_ID) ?? LOCALHOST
    return [local, ...saved.filter((p) => p.id !== LOCALHOST_ID)]
  }

  async get(id: string): Promise<PcInfo | undefined> {
    return (await this.list()).find((p) => p.id === id)
  }

  async add(input: PcInput, password: string): Promise<PcInfo> {
    const saved = await this.saved()
    const taken = new Set([LOCALHOST_ID, ...saved.map((p) => p.id)])
    const base = input.host.trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-') || 'pc'
    let id = base
    for (let n = 2; taken.has(id); n++) id = `${base}-${n}`
    const pc = normalize({ ...input, host: input.host.trim(), user: input.user.trim(), workDir: input.workDir || DEFAULT_WORK_DIR, id, local: false }, this.env)
    validate(pc)
    if (pc.transport === 'winrm') await this.secrets.set(secretKey(id), password)
    await this.save([...saved, pc])
    return pc
  }

  async update(id: string, patch: Partial<PcInput>, password?: string): Promise<PcInfo> {
    const list = await this.list()
    const current = list.find((p) => p.id === id)
    if (!current) throw new Error(`PC ${id} 가 없다`)
    const next = normalize({ ...current, ...patch, id, local: current.local }, this.env)
    if (!next.local) {
      validate(next)
      if (next.transport === 'ssh') await this.secrets.delete(secretKey(id))
      else if (password !== undefined) await this.secrets.set(secretKey(id), password)
      else if ((await this.secrets.get(secretKey(id))) === null) throw new Error('WinRM 연결에는 비밀번호가 필요하다')
    }
    await this.save(list.map((p) => (p.id === id ? next : p)))
    return next
  }

  async remove(id: string): Promise<void> {
    if (id === LOCALHOST_ID) throw new Error('localhost 는 지울 수 없다')
    await this.save((await this.saved()).filter((p) => p.id !== id))
    await this.secrets.delete(secretKey(id))
  }

  async password(id: string): Promise<string | null> {
    return this.secrets.get(secretKey(id))
  }
}
