param([string]$PublicKey, [string]$PublicKeyFile, [switch]$Undo)

$ErrorActionPreference = 'Stop'

if (-not $Undo) {
    if ($PublicKeyFile) {
        $PublicKeyFile = $PublicKeyFile.Trim().Trim('"', "'").Trim()
        if (-not (Test-Path -LiteralPath $PublicKeyFile -PathType Leaf)) {
            Write-Host "공개키 파일을 찾지 못했다: $PublicKeyFile — 개발PC의 .pub 파일을 이 PC로 복사한 경로를 넘긴다. 아무것도 바꾸지 않았다."
            exit 1
        }
        $PublicKey = [System.IO.File]::ReadAllText((Resolve-Path -LiteralPath $PublicKeyFile).ProviderPath)
    }
    $PublicKey = ([string]$PublicKey).Trim()
    if ($PublicKey -notmatch '^(ssh-ed25519|ssh-rsa|ecdsa-sha2-\S+)\s+\S+') {
        Write-Host '공개키가 없거나 형식이 아니다. 개발PC에서 setup\New-RemotePsSshKey.ps1 이 출력한 줄을 -PublicKey 로, 또는 .pub 파일 경로를 -PublicKeyFile 로 넘긴다. 아무것도 바꾸지 않았다.'
        exit 1
    }
}

$principal = New-Object Security.Principal.WindowsPrincipal ([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    Write-Host '관리자 권한이 필요하다. 관리자 PowerShell 에서 다시 실행한다. 아무것도 바꾸지 않았다.'
    exit 2
}

. (Join-Path $PSScriptRoot 'RemotePsSsh.Text.ps1')

$stateDir = Join-Path $env:ProgramData 'RemotePs'
$stateFile = Join-Path $stateDir 'ssh-setup.json'
$sshDir = Join-Path $env:ProgramData 'ssh'
$sshdConfig = Join-Path $sshDir 'sshd_config'
$adminKeys = Join-Path $sshDir 'administrators_authorized_keys'
$ruleName = 'RemotePs-SSH-In-TCP'
$pwshPath = Join-Path $env:ProgramFiles 'PowerShell\7\pwsh.exe'
$keptMsi = Join-Path $stateDir 'pwsh-installer.msi'
$utf8 = New-Object System.Text.UTF8Encoding $false

function Read-TextFile([string]$Path) {
    if (Test-Path -LiteralPath $Path) { return [System.IO.File]::ReadAllText($Path) }
    return ''
}

function Write-TextFile([string]$Path, [string]$Text) {
    [System.IO.File]::WriteAllText($Path, $Text, $utf8)
}

function Set-AdminKeysAcl([string]$Path) {
    & icacls.exe $Path /inheritance:r /grant '*S-1-5-32-544:F' /grant '*S-1-5-18:F' | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "icacls 가 실패했다: $Path" }
}

if ($Undo) {
    if (-not (Test-Path -LiteralPath $stateFile)) {
        Write-Host "되돌릴 기록이 없다: $stateFile"
        exit 1
    }
    $state = Get-Content -LiteralPath $stateFile -Raw | ConvertFrom-Json
    if ($state.subsystemLine -and (Test-Path -LiteralPath $sshdConfig)) {
        $r = Remove-AddedLine -Text (Read-TextFile $sshdConfig) -Line $state.subsystemLine
        if ($r.Changed) { Write-TextFile $sshdConfig $r.Text }
    }
    if (Test-Path -LiteralPath $adminKeys) {
        $text = Read-TextFile $adminKeys
        foreach ($k in @($state.keyLines)) { if ($k) { $text = (Remove-AddedLine -Text $text -Line $k).Text } }
        if (-not $state.adminKeysExisted -and -not $text.Trim()) { Remove-Item -LiteralPath $adminKeys -Force }
        else {
            Write-TextFile $adminKeys $text
            if ($state.adminKeysSddl) {
                $acl = Get-Acl -LiteralPath $adminKeys
                $acl.SetSecurityDescriptorSddlForm($state.adminKeysSddl)
                Set-Acl -LiteralPath $adminKeys -AclObject $acl
            }
        }
    }
    if ($state.firewallRuleAdded) { Remove-NetFirewallRule -Name $ruleName -ErrorAction SilentlyContinue }
    if ($state.capabilityInstalled) {
        Stop-Service sshd -Force -ErrorAction SilentlyContinue
        $cap = Get-WindowsCapability -Online | Where-Object Name -like 'OpenSSH.Server*' | Select-Object -First 1
        if ($cap) { Remove-WindowsCapability -Online -Name $cap.Name | Out-Null }
    } elseif (Get-Service sshd -ErrorAction SilentlyContinue) {
        Set-Service sshd -StartupType $state.sshdStartType
        if ($state.sshdWasRunning) { Restart-Service sshd -Force } else { Stop-Service sshd -Force }
    }
    if ($state.pwshInstalled) {
        if (Test-Path -LiteralPath $keptMsi) {
            Start-Process -FilePath msiexec.exe -ArgumentList "/x `"$keptMsi`" /qn /norestart" -Wait | Out-Null
            Remove-Item -LiteralPath $keptMsi -Force
        } else {
            & winget.exe uninstall --id Microsoft.PowerShell -e --silent --accept-source-agreements | Out-Null
        }
    }
    Remove-Item -LiteralPath $stateFile -Force
    Write-Host 'SSH 설정을 되돌렸다: 이 스크립트가 넣은 서브시스템 줄·공개키·방화벽 규칙을 지우고, 설치한 OpenSSH 서버·PowerShell 7 을 제거하거나 sshd 시작 유형을 원래대로 돌렸다.'
    exit 0
}


if (Test-Path -LiteralPath $stateFile) {
    $loaded = Get-Content -LiteralPath $stateFile -Raw | ConvertFrom-Json
    $state = [ordered]@{}
    foreach ($p in $loaded.PSObject.Properties) { $state[$p.Name] = $p.Value }
    $state.keyLines = @($loaded.keyLines | Where-Object { $_ })
} else {
    $state = [ordered]@{
        capabilityInstalled = $false
        sshdStartType       = ''
        sshdWasRunning      = $false
        firewallRuleAdded   = $false
        pwshInstalled       = $false
        subsystemLine       = ''
        adminKeysExisted    = (Test-Path -LiteralPath $adminKeys)
        adminKeysSddl       = if (Test-Path -LiteralPath $adminKeys) { (Get-Acl -LiteralPath $adminKeys).Sddl } else { '' }
        keyLines            = @()
    }
}
New-Item -ItemType Directory -Path $stateDir -Force | Out-Null
$saveState = { $state | ConvertTo-Json | Set-Content -LiteralPath $stateFile -Encoding UTF8 }

$cap = Get-WindowsCapability -Online | Where-Object Name -like 'OpenSSH.Server*' | Select-Object -First 1
if (-not $cap) { Write-Host 'OpenSSH 서버 기능을 찾지 못했다.'; exit 1 }
if ($cap.State -ne 'Installed') {
    Add-WindowsCapability -Online -Name $cap.Name | Out-Null
    $state.capabilityInstalled = $true
} elseif (-not $state.capabilityInstalled -and -not $state.sshdStartType) {
    $svc = Get-Service sshd
    $state.sshdStartType = [string]$svc.StartType
    $state.sshdWasRunning = $svc.Status -eq 'Running'
}
& $saveState
Set-Service sshd -StartupType Automatic
Start-Service sshd

$categories = @(Get-NetConnectionProfile -ErrorAction SilentlyContinue | ForEach-Object { [string]$_.NetworkCategory })
$existingRule = Get-NetFirewallRule -ErrorAction SilentlyContinue | Where-Object {
    $_.Name -in @('OpenSSH-Server-In-TCP', $ruleName) -and $_.Enabled -eq 'True' -and (Test-RuleCoversNetwork -RuleProfile ([string]$_.Profile) -Categories $categories)
}
if (-not $existingRule -and (Get-NetFirewallRule -Name $ruleName -ErrorAction SilentlyContinue)) {
    Set-NetFirewallRule -Name $ruleName -Enabled True -Profile Any
} elseif (-not $existingRule) {
    New-NetFirewallRule -Name $ruleName -DisplayName 'Remote PowerShell Commands SSH (TCP 22)' -Direction Inbound -Protocol TCP -LocalPort 22 -Action Allow -Profile Any | Out-Null
    $state.firewallRuleAdded = $true
    & $saveState
}

if (-not (Test-Path -LiteralPath $pwshPath)) {
    & (Join-Path $PSScriptRoot 'Install-RemotePsPwsh.ps1') -Target $pwshPath -MsiKeepPath $keptMsi
    if (-not (Test-Path -LiteralPath $pwshPath)) { Write-Host "PowerShell 7 설치에 실패했다: $pwshPath"; exit 1 }
    $state.pwshInstalled = $true
    & $saveState
}

$shortPwsh = (New-Object -ComObject Scripting.FileSystemObject).GetFile($pwshPath).ShortPath.Replace('\', '/')
$line = "Subsystem powershell $shortPwsh -sshs -NoLogo"
$r = Add-ConfigLine -Text (Read-TextFile $sshdConfig) -Line $line
if ($r.Changed) {
    Write-TextFile $sshdConfig $r.Text
    $state.subsystemLine = $line
    & $saveState
}

$k = Add-KeyLine -Text (Read-TextFile $adminKeys) -Line $PublicKey
if ($k.Changed) {
    Write-TextFile $adminKeys $k.Text
    $state.keyLines = @($state.keyLines) + $PublicKey
    & $saveState
}
Set-AdminKeysAcl $adminKeys

Restart-Service sshd -Force
Write-Host "SSH 원격 테스트 준비를 마쳤다(sshd 자동 시작, TCP 22, PowerShell 서브시스템, 공개키 등록). 되돌리려면: $PSCommandPath -Undo"
exit 0
