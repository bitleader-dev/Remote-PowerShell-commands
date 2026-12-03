$dir = Join-Path $PSScriptRoot 'results'
$steps = '01', '02', '03', '04'
$failed = @()
$prevEnd = $null
foreach ($s in $steps) {
    $path = Join-Path $dir "$s.json"
    if (-not (Test-Path -LiteralPath $path)) { $failed += "$s 결과 없음"; continue }
    $r = Get-Content -LiteralPath $path -Raw -Encoding UTF8 | ConvertFrom-Json
    $startAt = [datetime]$r.start
    "$s · 시작 $($startAt.ToString('HH:mm:ss.fff')) · 종료 $(([datetime]$r.end).ToString('HH:mm:ss.fff')) · $($r.seconds)초 · 종료코드 $($r.exitCode)"
    if ($r.exitCode -ne 0) { $failed += "$s 종료코드 $($r.exitCode)" }
    if ($prevEnd -and $startAt -lt $prevEnd) { $failed += "$s 가 앞 명령이 끝나기 전에 시작" }
    $prevEnd = [datetime]$r.end
}
if ($failed) {
    $failed | ForEach-Object { Write-Error $_ }
    exit 1
}
'순서 확인: 모든 명령이 앞 명령 종료 뒤 시작했고 종료코드 0'
exit 0
