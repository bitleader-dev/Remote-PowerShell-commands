import type { Executor } from '../domain/runner'
import { PsBridge } from './bridge'
import { PsConsole, type ConsoleResult } from './console'
import { FileOps, type CopyResult, type FileEntry } from './fileOps'
import { LogTail, readEvents, type EventEntry } from './logTail'
import type { PcInfo } from './pcStore'
import { PsExecutor } from './psExecutor'
import { connectTarget } from './remote'

export interface PcSession {
  executor(runId: string, workDir: string, collectDir: string): Executor
  files: {
    list(path: string): Promise<FileEntry[]>
    mkdir(path: string): Promise<void>
    remove(path: string): Promise<void>
    upload(local: string, remote: string): Promise<void>
    download(remote: string, local: string): Promise<void>
    copyAndVerify(source: string, dest: string): Promise<CopyResult>
  }
  tail(path: string): { read(): Promise<string[]> }
  events(q: { logName: string; sinceMs: number; max: number }): Promise<EventEntry[]>
  console: {
    open(): Promise<{ prompt: string }>
    eval(code: string): Promise<ConsoleResult>
    interrupt(): Promise<void>
    close(): Promise<void>
  }
  close(): Promise<void>
}

export async function openPcSession(pc: PcInfo, password: string | null, log: (line: string) => void): Promise<PcSession> {
  const target = { host: pc.local ? 'localhost' : pc.host, user: pc.local ? '' : pc.user, password: password ?? '' }
  const runBridge = new PsBridge({ log })
  try {
    await connectTarget(runBridge, target)
  } catch (e) {
    await runBridge.close()
    throw e
  }
  const viewBridge = new PsBridge({ log })
  await connectTarget(viewBridge, target)
  const con = new PsConsole({ log })
  const tails = new Map<string, LogTail>()
  return {
    executor: (runId, workDir, collectDir) => new PsExecutor(runBridge, { runId, workDir, collectDir, remote: !pc.local }),
    files: new FileOps(viewBridge),
    tail(path) {
      let t = tails.get(path)
      if (!t) {
        t = new LogTail(viewBridge, path)
        tails.set(path, t)
      }
      return t
    },
    events: (q) => readEvents(viewBridge, q),
    console: {
      open: () => con.open(target),
      eval: (code) => con.eval(code),
      interrupt: () => con.interrupt(),
      close: () => con.close()
    },
    async close() {
      await Promise.all([runBridge.close(), viewBridge.close(), con.close()])
    }
  }
}
