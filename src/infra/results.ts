import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { StepState } from '../domain/runner'

export interface StepRecord extends StepState {
  name: string
  kind: string
  stdoutFile?: string
  stderrFile?: string
}

export interface RunRecord {
  runId: string
  pcId: string
  pcName: string
  host: string
  setName: string
  state: string
  startedAt?: number
  endedAt?: number
  steps: StepRecord[]
  dir: string
}

const pad = (n: number) => String(n).padStart(2, '0')

export function makeRunId(ms: number): string {
  const d = new Date(ms)
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
}

const RUN_ID = /^\d{8}-\d{6}$/

const safe = (s: string) => s.replace(/[^A-Za-z0-9._-]+/g, '_')

export function defaultResultsRoot(env: Record<string, string | undefined>, home: string): string {
  const localAppData = env.LOCALAPPDATA?.trim() || join(home, 'AppData', 'Local')
  return join(localAppData, 'RemotePs', 'results')
}

export class ResultStore {
  constructor(readonly root: string) {}

  runDir(pcId: string, runId: string): string {
    return join(this.root, safe(pcId), safe(runId))
  }

  async write(rec: Omit<RunRecord, 'dir'>): Promise<RunRecord> {
    const dir = this.runDir(rec.pcId, rec.runId)
    await mkdir(dir, { recursive: true })
    const steps: StepRecord[] = []
    for (const [i, s] of rec.steps.entries()) {
      const base = `${i + 1}-${safe(s.id)}`
      const { stdout, stderr, ...rest } = s
      const step: StepRecord = { ...rest, stdout: '', stderr: '' }
      if (stdout) {
        step.stdoutFile = `${base}.out.txt`
        await writeFile(join(dir, step.stdoutFile), stdout, 'utf8')
      }
      if (stderr) {
        step.stderrFile = `${base}.err.txt`
        await writeFile(join(dir, step.stderrFile), stderr, 'utf8')
      }
      steps.push(step)
    }
    const stored = { ...rec, steps: steps.map(({ stdout: _o, stderr: _e, ...s }) => s) }
    await writeFile(join(dir, 'run.json'), JSON.stringify(stored, null, 2), 'utf8')
    return { ...rec, dir }
  }

  private async read(dir: string, withOutput: boolean): Promise<RunRecord | undefined> {
    const file = join(dir, 'run.json')
    if (!existsSync(file)) return undefined
    const rec = JSON.parse(await readFile(file, 'utf8')) as RunRecord
    rec.dir = dir
    for (const s of rec.steps) {
      s.stdout = withOutput && s.stdoutFile ? await readFile(join(dir, s.stdoutFile), 'utf8') : ''
      s.stderr = withOutput && s.stderrFile ? await readFile(join(dir, s.stderrFile), 'utf8') : ''
    }
    return rec
  }

  async list(limit = 100): Promise<RunRecord[]> {
    if (!existsSync(this.root)) return []
    const pcs = (await readdir(this.root, { withFileTypes: true })).filter((e) => e.isDirectory())
    const runs = (
      await Promise.all(
        pcs.map(async (pc) =>
          (await readdir(join(this.root, pc.name), { withFileTypes: true }))
            .filter((e) => e.isDirectory() && RUN_ID.test(e.name))
            .map((e) => ({ runId: e.name, dir: join(this.root, pc.name, e.name) }))
        )
      )
    )
      .flat()
      .sort((a, b) => b.runId.localeCompare(a.runId))
    const out: RunRecord[] = []
    for (const run of runs) {
      if (out.length >= limit) break
      const rec = await this.read(run.dir, false).catch(() => undefined)
      if (rec) out.push(rec)
    }
    return out.sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0))
  }

  get(pcId: string, runId: string): Promise<RunRecord | undefined> {
    return this.read(this.runDir(pcId, runId), true)
  }
}
