import { spawnRunner, type CommandSpec } from './devSetup'

type KeygenRunner = (c: Pick<CommandSpec, 'file' | 'args' | 'timeoutMs'>) => Promise<{ code: number | null; timedOut: boolean; output: string }>

const TIMEOUT_MS = 15_000

export async function forgetHostKey(host: string, knownHostsPath: string, run: KeygenRunner = spawnRunner): Promise<{ removed: boolean }> {
  const r = await run({ file: 'ssh-keygen.exe', args: ['-R', host, '-f', knownHostsPath], timeoutMs: TIMEOUT_MS })
  if (r.timedOut) throw new Error(`ssh-keygen: 시간 초과(${TIMEOUT_MS / 1000}초)`)
  if (/found: line \d+/.test(r.output)) return { removed: true }
  if (/not found in|cannot stat/i.test(r.output)) return { removed: false }
  throw new Error(`ssh-keygen 이 호스트 키 기록을 지우지 못했다(종료코드 ${r.code ?? '없음'})\n${r.output.trim()}`)
}
