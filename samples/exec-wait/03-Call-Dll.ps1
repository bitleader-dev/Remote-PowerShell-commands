. (Join-Path $PSScriptRoot 'StepResult.ps1')
$ErrorActionPreference = 'Stop'

$start = Get-Date
Add-Type -Namespace RemotePs -Name Kernel32 -MemberDefinition @'
[DllImport("kernel32.dll")] public static extern void Sleep(uint ms);
[DllImport("kernel32.dll")] public static extern ulong GetTickCount64();
'@
$t0 = [RemotePs.Kernel32]::GetTickCount64()
[RemotePs.Kernel32]::Sleep(2000)
$sleptMs = [RemotePs.Kernel32]::GetTickCount64() - $t0
"kernel32.dll Sleep(2000) → $sleptMs ms"

$dll = Join-Path ([Runtime.InteropServices.RuntimeEnvironment]::GetRuntimeDirectory()) 'System.IO.Compression.FileSystem.dll'
[Reflection.Assembly]::LoadFrom($dll) | Out-Null
$zip = Join-Path $env:TEMP 'remote-ps-03.zip'
if (Test-Path -LiteralPath $zip) { Remove-Item -LiteralPath $zip -Force }
[IO.Compression.ZipFile]::CreateFromDirectory((Join-Path $PSScriptRoot 'results'), $zip)
$zipBytes = (Get-Item -LiteralPath $zip).Length
"$([IO.Path]::GetFileName($dll)) ZipFile.CreateFromDirectory → $zipBytes bytes"

$code = if ($sleptMs -ge 1900 -and $zipBytes -gt 0) { 0 } else { 1 }
Save-StepResult '03' $start $code "네이티브 dll(P/Invoke) Sleep $sleptMs ms · .NET dll 로드 후 zip $zipBytes bytes"
exit $code
