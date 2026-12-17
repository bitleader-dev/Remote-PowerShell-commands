import { assert, test } from 'orca/testing'
import { parseSet } from '../domain/commandSet'
import { onceResultLines, OUTPUT_DROPPED } from '../domain/consoleLog'
import type { PollResult } from '../domain/runner'
import type { PsBridge } from './bridge'
import { PsExecutor } from './psExecutor'

function scriptedBridge(replies: object[]): PsBridge {
  return {
    request: async (op: string) => {
      if (op === 'exec.start') return { dir: 'C:\\w\\.runs\\r\\0', pid: 1, task: '' }
      return replies.shift()
    }
  } as unknown as PsBridge
}

test('실행 중 읽기에서 앞을 건너뛴 뒤 끝나도 결과 줄은 흘려보내지 않은 마지막 조각만 고른다', async () => {
  const bridge = scriptedBridge([
    { state: 'running', stdout: 'a'.repeat(10), next: 10, skipped: 0 },
    { state: 'running', stdout: 'b'.repeat(150_000), next: 2_150_010, skipped: 2_000_000 },
    { state: 'done', exitCode: 0, stdout: 'LAST', stderr: '', next: 2_150_014, skipped: 0 }
  ])
  const set = parseSet(JSON.stringify({ version: 1, name: 't', commands: [{ id: 'c', name: 'c', kind: 'ps', script: 'x' }] }))
  if (!set.ok) throw new Error(set.errors.join('; '))
  const exec = new PsExecutor(bridge, { runId: 'r', workDir: 'C:\\w', streamOutput: true })
  const h = await exec.start(set.set.commands[0], { index: 0 })
  let streamed = 0
  let done: Extract<PollResult, { state: 'done' }> | undefined
  for (let i = 0; i < 3 && !done; i++) {
    const r = await exec.poll(h)
    if (r.state === 'running') streamed += (r.stdout ?? '').length
    if (r.state === 'done') done = r
  }
  assert.ok(done)
  const lines = onceResultLines({ output: done.stdout, outputChars: done.outputChars, error: '', exitCode: 0, stopped: false }, streamed)
  assert.deepEqual(lines, [
    { text: 'LAST', cls: '' },
    { text: 'exit 0', cls: 'sy' }
  ])
  assert.ok(done.stdout.startsWith(OUTPUT_DROPPED))
})
