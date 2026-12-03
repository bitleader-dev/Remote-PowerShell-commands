. (Join-Path $PSScriptRoot 'StepResult.ps1')
$ErrorActionPreference = 'Stop'

$start = Get-Date
$os = Get-CimInstance Win32_OperatingSystem
$disk = Get-CimInstance Win32_LogicalDisk -Filter "DeviceID='C:'"
$running = @(Get-Service | Where-Object Status -eq 'Running').Count
"OS: $($os.Caption) $($os.Version)"
"C: 여유 $([Math]::Round($disk.FreeSpace / 1GB, 1)) GB"
"실행 중 서비스: $running 개"
$job = Start-Job { Start-Sleep -Seconds 2; 'job done' }
Receive-Job -Job $job -Wait -AutoRemoveJob
Save-StepResult '04' $start 0 "CIM·서비스 조회 · Start-Job 을 Receive-Job -Wait 로 기다림"
exit 0
