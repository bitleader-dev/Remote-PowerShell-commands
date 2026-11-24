param([string[]]$Hosts, [switch]$Undo)

$ErrorActionPreference = 'Stop'

$principal = New-Object Security.Principal.WindowsPrincipal ([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    Write-Host '관리자 권한이 필요하다. 관리자 PowerShell 에서 다시 실행한다. 아무것도 바꾸지 않았다.'
    exit 2
}

$stateDir = Join-Path $env:ProgramData 'RenewTest'
$stateFile = Join-Path $stateDir 'trustedhosts-backup.json'

if ($Undo) {
    if (-not (Test-Path -LiteralPath $stateFile)) {
        Write-Host "되돌릴 기록이 없다: $stateFile"
        exit 1
    }
    $state = Get-Content -LiteralPath $stateFile -Raw | ConvertFrom-Json
    Set-Item -Path WSMan:\localhost\Client\TrustedHosts -Value ([string]$state.trustedHosts) -Force
    if ($state.winrmWasStopped) { Stop-Service WinRM -Force }
    Remove-Item -LiteralPath $stateFile -Force
    Write-Host "TrustedHosts 를 원래 값으로 되돌렸다: '$($state.trustedHosts)'"
    exit 0
}

if (-not $Hosts -or $Hosts.Count -eq 0) {
    Write-Host '사용법: Add-DevTrustedHost.ps1 -Hosts <호스트>[,<호스트>...]  |  -Undo'
    exit 1
}

$service = Get-Service WinRM
$wasStopped = $service.Status -ne 'Running'
if ($wasStopped) { Start-Service WinRM }
$current = [string](Get-Item -Path WSMan:\localhost\Client\TrustedHosts).Value
if (-not (Test-Path -LiteralPath $stateFile)) {
    New-Item -ItemType Directory -Path $stateDir -Force | Out-Null
    @{ trustedHosts = $current; winrmWasStopped = $wasStopped } | ConvertTo-Json | Set-Content -LiteralPath $stateFile -Encoding UTF8
}
$list = @($current -split ',' | ForEach-Object { $_.Trim() } | Where-Object { $_ })
foreach ($h in $Hosts) { if ($list -notcontains $h) { $list += $h } }
Set-Item -Path WSMan:\localhost\Client\TrustedHosts -Value ($list -join ',') -Force
Write-Host "TrustedHosts: $($list -join ',')"
Write-Host "되돌리려면: $PSCommandPath -Undo"
exit 0
