import { defineCheck } from 'orca/testing'

const workspace = { workspaceId: 'ws1', branch: 'main', displayName: 'test-repo', terminals: [] }

export default defineCheck({
  empty: {},
  sshForm: {
    storage: {
      pcs: [
        { id: 'test-pc-01', name: '테스트 1 (WinRM)', host: 'test-pc-01', user: 'tester', workDir: 'C:\\RemotePs', transport: 'winrm', keyPath: '' },
        { id: 'ssh-pc-01', name: '테스트 2 (SSH)', host: 'ssh-pc-01', user: 'tester', workDir: 'C:\\RemotePs', transport: 'ssh', keyPath: 'C:\\keys\\remote-ps_ed25519' }
      ]
    },
    results: { 'workspace.readContext': workspace, 'workspace.list': { workspaces: [], truncated: false } }
  },
  withSets: {
    storage: {
      pcs: [
        { id: 'test-pc-01', name: '테스트 1 (gram 16Z90)', host: 'test-pc-01', user: 'tester', workDir: 'C:\\RemotePs' },
        { id: 'test-pc-02', name: '테스트 2 (gram 14Z90)', host: 'test-pc-02', user: 'tester', workDir: 'C:\\RemotePs' }
      ]
    },
    results: {
      'workspace.readContext': workspace,
      'workspace.list': {
        workspaces: [{ id: 'ws1', kind: 'folder', name: 'Remote-PS-Plugin', path: new URL('../..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'), branch: 'main', hostId: 'local' }],
        truncated: false
      }
    }
  }
})
