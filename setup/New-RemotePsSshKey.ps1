param([string]$Path = (Join-Path $env:USERPROFILE '.ssh\remote-ps_ed25519'))

$ErrorActionPreference = 'Stop'

$keygen = (Get-Command ssh-keygen.exe -ErrorAction SilentlyContinue).Source
if (-not $keygen) {
    Write-Host 'ssh-keygen.exe 가 없다. Windows 설정 > 선택적 기능에서 「OpenSSH 클라이언트」 를 설치한다.'
    exit 1
}

if (Test-Path -LiteralPath $Path) {
    Write-Host "키가 이미 있다 — 덮지 않는다: $Path"
} else {
    New-Item -ItemType Directory -Path (Split-Path -Parent $Path) -Force | Out-Null
    $p = Start-Process -FilePath $keygen -ArgumentList "-q -t ed25519 -N `"`" -C remote-ps -f `"$Path`"" -NoNewWindow -Wait -PassThru
    if ($p.ExitCode -ne 0 -or -not (Test-Path -LiteralPath $Path)) {
        Write-Host "키를 만들지 못했다(ssh-keygen 종료코드 $($p.ExitCode))."
        exit 1
    }
    Write-Host "키를 만들었다: $Path"
}

$pubPath = "$Path.pub"
$pub = if (Test-Path -LiteralPath $pubPath) { (Get-Content -LiteralPath $pubPath -Raw).Trim() } else { (& $keygen -y -f $Path).Trim() }
Write-Host "패널의 「개인키 파일」 에 적을 경로: $Path"
Write-Host '원격PC 관리자 PowerShell 에서 아래 공개키로 Enable-RemotePsSsh.ps1 을 실행한다:'
Write-Host "  .\Enable-RemotePsSsh.ps1 -PublicKey '$pub'"
Write-Output $pub
exit 0
