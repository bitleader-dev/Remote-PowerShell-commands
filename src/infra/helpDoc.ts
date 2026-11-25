import { copyFile, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HELP_SOURCE = fileURLToPath(new URL('../../docs/help.md', import.meta.url))
const HELP_DIR = '.renew-help'

export async function writeHelpCopy(workspaceRoot: string): Promise<string> {
  const dir = join(workspaceRoot, HELP_DIR)
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, '.gitignore'), '*\n', 'utf8')
  await copyFile(HELP_SOURCE, join(dir, 'help.md'))
  return `${HELP_DIR}/help.md`
}
