. (Join-Path $PSScriptRoot 'StepResult.ps1')

$start = Get-Date
$log = Join-Path $env:TEMP 'remote-ps-02.out.txt'
$p = Start-Process -FilePath "$env:SystemRoot\System32\cmd.exe" `
    -ArgumentList '/c', 'ping -n 6 127.0.0.1 >nul & echo cmd done & exit /b 0' `
    -NoNewWindow -Wait -PassThru -RedirectStandardOutput $log
Get-Content -LiteralPath $log
$code = $p.ExitCode
$elapsed = ((Get-Date) - $start).TotalSeconds
if ($elapsed -lt 4) {
    Write-Error "기다리지 않고 넘어왔다: $elapsed 초"
    $code = 1
}
Save-StepResult '02' $start $code 'Start-Process -Wait -PassThru — 약 5초 걸리는 cmd.exe 의 종료코드를 받는다'
exit $code
