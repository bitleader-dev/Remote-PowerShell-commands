import { spawnRunner, type CommandSpec } from './devSetup'

export type PickMode = 'file' | 'folder'
type PickSpec = Pick<CommandSpec, 'file' | 'args' | 'timeoutMs'>
type PickRunner = (c: PickSpec) => Promise<{ code: number | null; timedOut: boolean; output: string }>

const psQuote = (s: string) => `'${s.replace(/'/g, "''")}'`

export function pickCommand(mode: PickMode, initial: string): PickSpec {
  const dialog =
    mode === 'folder'
      ? `$d = New-Object System.Windows.Forms.FolderBrowserDialog
$d.Description = '개발PC 폴더를 고른다'
$d.ShowNewFolderButton = $true
if ($start -and (Test-Path -LiteralPath $start -PathType Container)) { $d.SelectedPath = $start }
if ($d.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $d.SelectedPath }`
      : `$d = New-Object System.Windows.Forms.OpenFileDialog
$d.Title = '개발PC 파일을 고른다'
$d.Filter = '모든 파일 (*.*)|*.*'
if ($start) {
  $dir = if (Test-Path -LiteralPath $start -PathType Container) { $start } else { Split-Path -Parent $start }
  if ($dir -and (Test-Path -LiteralPath $dir -PathType Container)) { $d.InitialDirectory = $dir }
}
if ($d.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $d.FileName }`
  const script = `[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
$start = ${psQuote(initial.trim())}
$owner = New-Object System.Windows.Forms.Form
$owner.TopMost = $true
$owner.ShowInTaskbar = $false
$owner.Opacity = 0
$owner.StartPosition = 'CenterScreen'
$owner.Show()
$owner.Activate()
try {
${dialog}
} finally { $owner.Close() }`
  return { file: 'powershell.exe', args: ['-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-Command', script], timeoutMs: 600_000 }
}

export function parsePicked(output: string): string | null {
  const lines = output.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  return lines.length ? lines[lines.length - 1] : null
}

export async function pickLocalPath(mode: PickMode, initial: string, run: PickRunner = spawnRunner): Promise<string | null> {
  const r = await run(pickCommand(mode, initial))
  if (r.timedOut) return null
  if (r.code !== 0) throw new Error(`개발PC 선택 창을 띄우지 못했다(종료코드 ${r.code ?? '없음'})\n${r.output.trim().split(/\r?\n/).slice(-3).join('\n')}`)
  return parsePicked(r.output)
}
