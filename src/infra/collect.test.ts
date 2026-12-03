import { assert, test } from 'orca/testing'
import { existsSync, mkdirSync, mkdtempSync, openSync, closeSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { parseSet } from '../domain/commandSet'
import { Runner } from '../domain/runner'
import { PsBridge } from './bridge'
import { PsExecutor } from './psExecutor'

const root = mkdtempSync(join(tmpdir(), 'remote-ps-collect-test-'))
const logs = join(root, 'log')
const out = join(root, 'results')
mkdirSync(join(logs, 'sub'), { recursive: true })
writeFileSync(join(logs, 'app.log'), 'line\n')
writeFileSync(join(logs, 'sub', 'install.log'), 'install\n')
const bridge = new PsBridge()

function zipEntries(zip: string): string[] {
  const r = spawnSync(
    'powershell.exe',
    ['-NoProfile', '-Command', `Add-Type -AssemblyName System.IO.Compression.FileSystem; [IO.Compression.ZipFile]::OpenRead('${zip}').Entries | ForEach-Object FullName`],
    { encoding: 'utf8' }
  )
  return r.stdout.trim().split(/\r?\n/).map((s) => s.replace(/\\/g, '/')).sort()
}

test('collect 명령은 원격 폴더를 zip 으로 묶어 결과 폴더로 가져온다(쓰기 중인 파일 포함)', async () => {
  const fd = openSync(join(logs, 'app.log'), 'a')
  try {
    const r = parseSet(JSON.stringify({ version: 1, name: 't', commands: [{ id: 'c1', name: '회수', kind: 'collect', source: logs }] }))
    if (!r.ok) throw new Error(r.errors.join('; '))
    const runner = new Runner(r.set, new PsExecutor(bridge, { runId: 'col', workDir: root, collectDir: out }), {
      now: Date.now,
      sleep: (ms) => new Promise((res) => setTimeout(res, ms)),
      pollMs: 50
    })
    await runner.start()
    const step = runner.state.steps[0]
    assert.equal(step.status, 'passed', step.stderr)
    const zip = step.stdout.trim().split(/\r?\n/).pop() as string
    assert.ok(zip.startsWith(out) && existsSync(zip), step.stdout)
    assert.deepEqual(zipEntries(zip), ['app.log', 'sub/install.log'])
  } finally {
    closeSync(fd)
  }
})

test('정리', async () => {
  await bridge.close()
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
})
