param([switch]$Undo)

$ErrorActionPreference = 'Stop'

$principal = New-Object Security.Principal.WindowsPrincipal ([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    Write-Host '관리자 권한이 필요하다. 관리자 PowerShell 에서 다시 실행한다. 아무것도 바꾸지 않았다.'
    exit 2
}

$stateDir = Join-Path $env:ProgramData 'RenewTest'
$stateFile = Join-Path $stateDir 'remote-setup.json'
$policyKey = 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System'
$policyName = 'LocalAccountTokenFilterPolicy'

if ($Undo) {
    if (-not (Test-Path -LiteralPath $stateFile)) {
        Write-Host "되돌릴 기록이 없다: $stateFile"
        exit 1
    }
    $state = Get-Content -LiteralPath $stateFile -Raw | ConvertFrom-Json
    Disable-PSRemoting -Force
    Get-NetFirewallRule -Name 'WINRM-HTTP-In-TCP*' -ErrorAction SilentlyContinue | Disable-NetFirewallRule
    Stop-Service WinRM -Force
    Set-Service WinRM -StartupType $state.winrmStartType
    if ($state.tokenPolicyExisted) {
        Set-ItemProperty -Path $policyKey -Name $policyName -Value $state.tokenPolicyValue -Type DWord
    } else {
        Remove-ItemProperty -Path $policyKey -Name $policyName -ErrorAction SilentlyContinue
    }
    if ($state.executionPolicyChanged) { Set-ExecutionPolicy -ExecutionPolicy $state.executionPolicy -Scope LocalMachine -Force }
    Remove-Item -LiteralPath $stateFile -Force
    Write-Host '원격 설정을 되돌렸다: PSRemoting 끔, WinRM 서비스 중지, 방화벽 규칙 끔, LocalAccountTokenFilterPolicy·실행 정책 원래 값.'
    exit 0
}

$existing = Get-ItemProperty -Path $policyKey -Name $policyName -ErrorAction SilentlyContinue
$executionPolicy = [string](Get-ExecutionPolicy -Scope LocalMachine)
$state = [ordered]@{
    winrmStartType         = [string](Get-Service WinRM).StartType
    tokenPolicyExisted     = $null -ne $existing
    tokenPolicyValue       = if ($existing) { [int]$existing.$policyName } else { 0 }
    executionPolicy        = $executionPolicy
    executionPolicyChanged = $executionPolicy -in @('Restricted', 'AllSigned', 'Undefined')
}
if (-not (Test-Path -LiteralPath $stateFile)) {
    New-Item -ItemType Directory -Path $stateDir -Force | Out-Null
    $state | ConvertTo-Json | Set-Content -LiteralPath $stateFile -Encoding UTF8
}

Enable-PSRemoting -Force -SkipNetworkProfileCheck
Set-ItemProperty -Path $policyKey -Name $policyName -Value 1 -Type DWord
if ($state.executionPolicyChanged) { Set-ExecutionPolicy -ExecutionPolicy RemoteSigned -Scope LocalMachine -Force }

Write-Host "원격 테스트 준비를 마쳤다. 되돌리려면: $PSCommandPath -Undo"
exit 0
