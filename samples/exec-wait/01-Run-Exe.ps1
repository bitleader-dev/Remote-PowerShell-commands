. (Join-Path $PSScriptRoot 'StepResult.ps1')
$results = Join-Path $PSScriptRoot 'results'
if (Test-Path -LiteralPath $results) { Remove-Item -LiteralPath $results -Recurse -Force }

$start = Get-Date
& "$env:SystemRoot\System32\PING.EXE" -n 4 127.0.0.1
$code = $LASTEXITCODE
Save-StepResult '01' $start $code 'PING.EXE 를 & 로 실행 — 콘솔 exe 는 끝날 때까지 기다린다'
exit $code
