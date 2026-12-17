import type { Executor } from '../domain/runner'
import { PsBridge, type BridgeOptions } from './bridge'
import { PsConsole, type ConsoleResult } from './console'
import { FileOps, type CopyResult, type FileEntry } from './fileOps'
import { LogTail, readEvents, type EventEntry } from './logTail'
import type { PcInfo } from './pcStore'
import { PsExecutor } from './psExecutor'
import { connectTarget, targetFor, type TargetSpec } from './remote'
import { readSmartAppControl, setSmartAppControl, type SacState } from './smartAppControl'

export interface Transfer {
  upload(local: string, remote: string): Promise<void>
  mkdirs(paths: string[]): Promise<void>
  kill(): Promise<void>
  close(): Promise<void>
}

export interface PcSession {
  executor(runId: string, workDir: string, collectDir: string, streamOutput?: boolean): Executor
  files: {
    list(path: string): Promise<FileEntry[]>
    mkdir(path: string): Promise<void>
    remove(path: string): Promise<void>
    download(remote: string, local: string): Promise<void>
    copyAndVerify(source: string, dest: string): Promise<CopyResult>
  }
  openTransfer(): Promise<Transfer>
  tail(path: string): { read(): Promise<string[]> }
  events(q: { logName: string; sinceMs: number; max: number }): Promise<EventEntry[]>
  smartAppControl(): Promise<SacState>
  setSmartAppControl(on: boolean): Promise<SacState>
  console: {
    open(): Promise<{ prompt: string }>
    eval(code: string, onOutput?: (text: string) => void): Promise<ConsoleResult>
    opened(): boolean
    interrupt(): Promise<void>
    close(): Promise<void>
  }
  close(): Promise<void>
  kill(): Promise<void>
}

export interface BridgeLauncher {
  create(opts: BridgeOptions): PsBridge
  connect(bridge: PsBridge, target: TargetSpec): Promise<unknown>
}

const realLauncher: BridgeLauncher = { create: (opts) => new PsBridge(opts), connect: connectTarget }

export async function openPcSession(pc: PcInfo, password: string | null, log: (line: string) => void, launcher = realLauncher): Promise<PcSession> {
  const { exe, spec: target } = targetFor(pc, password)
  const openBridge = async (): Promise<PsBridge> => {
    const bridge = launcher.create({ log, exe })
    try {
      await launcher.connect(bridge, target)
    } catch (e) {
      await bridge.close()
      throw e
    }
    return bridge
  }
  const runBridge = await openBridge()
  let viewBridge: PsBridge
  try {
    viewBridge = await openBridge()
  } catch (e) {
    await runBridge.close()
    throw e
  }
  const con = new PsConsole({ log, exe })
  const tails = new Map<string, LogTail>()
  return {
    executor: (runId, workDir, collectDir, streamOutput) => new PsExecutor(runBridge, { runId, workDir, collectDir, remote: true, streamOutput }),
    files: new FileOps(viewBridge),
    async openTransfer() {
      const bridge = await openBridge()
      const ops = new FileOps(bridge)
      return {
        upload: (local, remote) => ops.upload(local, remote, { skipParent: true }),
        mkdirs: (paths) => ops.mkdirs(paths),
        kill: () => bridge.kill(),
        close: () => bridge.close()
      }
    },
    tail(path) {
      let t = tails.get(path)
      if (!t) {
        t = new LogTail(viewBridge, path)
        tails.set(path, t)
      }
      return t
    },
    events: (q) => readEvents(viewBridge, q),
    smartAppControl: () => readSmartAppControl(viewBridge),
    setSmartAppControl: (on) => setSmartAppControl(viewBridge, on),
    console: {
      open: () => con.open(target),
      eval: (code, onOutput) => con.eval(code, onOutput),
      opened: () => con.opened,
      interrupt: () => con.interrupt(),
      close: () => con.close()
    },
    async close() {
      await Promise.all([runBridge.close(), viewBridge.close(), con.close()])
    },
    async kill() {
      await Promise.all([runBridge.kill(), viewBridge.kill(), con.kill()])
    }
  }
}
