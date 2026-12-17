import { assert, test } from 'orca/testing'
import { PsBridge } from './bridge'
import type { PcInfo } from './pcStore'
import { connectTarget } from './remote'
import { openPcSession, type BridgeLauncher } from './sessions'

const local: PcInfo = { id: 'local', name: 'local', host: 'localhost', user: '', workDir: 'C:\\', transport: 'winrm', keyPath: '' }

function recordingLauncher(failAt: number | null): { launcher: BridgeLauncher; bridges: PsBridge[] } {
  const bridges: PsBridge[] = []
  let connects = 0
  return {
    bridges,
    launcher: {
      create: (opts) => {
        const b = new PsBridge(opts)
        bridges.push(b)
        return b
      },
      connect: async (bridge, target) => {
        connects++
        await connectTarget(bridge, target)
        if (connects === failAt) throw new Error(`연결 ${connects} 실패`)
      }
    }
  }
}

test('두 번째 연결이 실패하면 만든 브리지가 모두 닫히고 같은 오류를 던진다', async () => {
  const { launcher, bridges } = recordingLauncher(2)
  try {
    await assert.rejects(openPcSession(local, null, () => {}, launcher), /연결 2 실패/)
    assert.equal(bridges.length, 2)
    assert.deepEqual(
      bridges.map((b) => b.alive),
      [false, false]
    )
  } finally {
    await Promise.all(bridges.map((b) => b.kill()))
  }
})

test('두 연결이 성공하면 세션이 열리고 close 뒤 브리지가 모두 닫힌다', async () => {
  const { launcher, bridges } = recordingLauncher(null)
  try {
    const s = await openPcSession(local, null, () => {}, launcher)
    assert.deepEqual(
      bridges.map((b) => b.alive),
      [true, true]
    )
    await s.close()
    assert.deepEqual(
      bridges.map((b) => b.alive),
      [false, false]
    )
  } finally {
    await Promise.all(bridges.map((b) => b.kill()))
  }
})
