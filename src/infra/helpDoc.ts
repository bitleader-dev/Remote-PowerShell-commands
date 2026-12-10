import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HELP_SOURCE = fileURLToPath(new URL('../../docs/help.md', import.meta.url))
const HELP_DIR = '.orca/remote-ps-help'

export async function writeHelpCopy(workspaceRoot: string): Promise<string> {
  const dir = join(workspaceRoot, HELP_DIR)
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, '.gitignore'), '*\n', 'utf8')
  await writeFile(join(dir, 'help.md'), await readFile(HELP_SOURCE))
  return `${HELP_DIR}/help.md`
}
