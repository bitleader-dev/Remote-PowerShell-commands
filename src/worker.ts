import type { OrcaWorkerApi } from 'orca/worker'
import { readFileSync } from 'node:fs'

const manifest = JSON.parse(readFileSync(new URL('../orca-plugin.json', import.meta.url), 'utf8')) as { version: string }

export default function activate(orca: OrcaWorkerApi): void {
  orca.panels.handle('ping', async () => ({ version: manifest.version }))
}
