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

export interface PcInfo {
  id: string
  name: string
  host: string
  user: string
  workDir: string
  local: boolean
}

export type PcInput = Omit<PcInfo, 'id' | 'local'>

const LOCALHOST: PcInfo = { id: LOCALHOST_ID, name: '개발PC (localhost)', host: 'localhost', user: '', workDir: DEFAULT_WORK_DIR, local: true }

const secretKey = (id: string) => `pc:${id}:password`

function validate(input: PcInput): void {
  if (!input.host.trim()) throw new Error('호스트가 비었다')
  if (!input.user.trim()) throw new Error('사용자가 비었다')
}

export class PcStore {
  constructor(
    private readonly kv: KeyValue,
    private readonly secrets: SecretStore
  ) {}

  private async saved(): Promise<PcInfo[]> {
    const raw = await this.kv.get(PCS_KEY)
    return Array.isArray(raw) ? (raw as PcInfo[]) : []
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
    validate(input)
    const saved = await this.saved()
    const taken = new Set([LOCALHOST_ID, ...saved.map((p) => p.id)])
    const base = input.host.trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-') || 'pc'
    let id = base
    for (let n = 2; taken.has(id); n++) id = `${base}-${n}`
    const pc: PcInfo = { ...input, host: input.host.trim(), user: input.user.trim(), workDir: input.workDir || DEFAULT_WORK_DIR, id, local: false }
    await this.secrets.set(secretKey(id), password)
    await this.save([...saved, pc])
    return pc
  }

  async update(id: string, patch: Partial<PcInput>, password?: string): Promise<PcInfo> {
    const list = await this.list()
    const current = list.find((p) => p.id === id)
    if (!current) throw new Error(`PC ${id} 가 없다`)
    const next: PcInfo = { ...current, ...patch, id, local: current.local }
    if (!next.local) validate(next)
    if (password !== undefined && !next.local) await this.secrets.set(secretKey(id), password)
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
