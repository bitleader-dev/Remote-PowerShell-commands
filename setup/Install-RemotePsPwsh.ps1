param(
    [string]$Target = (Join-Path $env:ProgramFiles 'PowerShell\7\pwsh.exe'),
    [string]$MsiKeepPath,
    [switch]$ResolveOnly
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

function Get-PwshMsiAsset {
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    $arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'arm64' } else { 'x64' }
    $releases = Invoke-RestMethod -UseBasicParsing -Uri 'https://api.github.com/repos/PowerShell/PowerShell/releases?per_page=30' -Headers @{ 'User-Agent' = 'remote-ps-setup' }
    foreach ($release in $releases) {
        if ($release.prerelease -or $release.draft) { continue }
        $asset = $release.assets | Where-Object { $_.name -like "PowerShell-*-win-$arch.msi" } | Select-Object -First 1
        if ($asset) { return $asset }
    }
    return $null
}

if ($ResolveOnly) {
    $asset = Get-PwshMsiAsset
    if (-not $asset) { Write-Host 'MSI 가 있는 정식 릴리스를 찾지 못했다.'; exit 1 }
    Write-Output $asset.browser_download_url
    exit 0
}

if (Test-Path -LiteralPath $Target) {
    Write-Host "PowerShell 7 이 이미 있다: $Target"
    exit 0
}

$principal = New-Object Security.Principal.WindowsPrincipal ([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    Write-Host '관리자 권한이 필요하다. 관리자 PowerShell 에서 다시 실행한다. 아무것도 바꾸지 않았다.'
    exit 2
}

if (Get-Command winget.exe -ErrorAction SilentlyContinue) {
    Write-Host 'winget 으로 PowerShell 7(MSI 판)을 설치한다…'
    & winget.exe install --id Microsoft.PowerShell --source winget --installer-type wix -e --silent --accept-source-agreements --accept-package-agreements | Out-Null
    if (Test-Path -LiteralPath $Target) {
        Write-Host "winget 으로 설치했다: $Target"
        exit 0
    }
    Write-Host 'winget 으로 MSI 판을 설치하지 못했다 — GitHub 릴리스에서 MSI 를 받아 설치한다.'
} else {
    Write-Host 'winget 이 없다 — GitHub 릴리스에서 MSI 를 받아 설치한다.'
}

$asset = Get-PwshMsiAsset
if (-not $asset) {
    Write-Host 'MSI 가 있는 PowerShell 정식 릴리스를 찾지 못했다. https://github.com/PowerShell/PowerShell/releases 에서 win-x64.msi 를 받아 직접 설치한다.'
    exit 1
}
$msi = Join-Path $env:TEMP $asset.name
Write-Host "내려받는다: $($asset.browser_download_url)"
Invoke-WebRequest -UseBasicParsing -Uri $asset.browser_download_url -OutFile $msi
$p = Start-Process -FilePath msiexec.exe -ArgumentList "/i `"$msi`" /qn /norestart" -Wait -PassThru
if (($p.ExitCode -ne 0 -and $p.ExitCode -ne 3010) -or -not (Test-Path -LiteralPath $Target)) {
    Write-Host "MSI 설치에 실패했다(msiexec 종료코드 $($p.ExitCode)): $($asset.name)"
    exit 1
}
if ($MsiKeepPath) {
    New-Item -ItemType Directory -Path (Split-Path -Parent $MsiKeepPath) -Force | Out-Null
    Copy-Item -LiteralPath $msi -Destination $MsiKeepPath -Force
}
Remove-Item -LiteralPath $msi -Force -ErrorAction SilentlyContinue
Write-Host "MSI 로 설치했다: $($asset.name) → $Target"
exit 0
