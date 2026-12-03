function Save-StepResult([string]$Step, [datetime]$Start, [int]$ExitCode, [string]$Detail) {
    $end = Get-Date
    $dir = Join-Path $PSScriptRoot 'results'
    if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
    $result = [ordered]@{
        step     = $Step
        start    = $Start.ToString('o')
        end      = $end.ToString('o')
        seconds  = [Math]::Round(($end - $Start).TotalSeconds, 2)
        exitCode = $ExitCode
        detail   = $Detail
    }
    $result | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $dir "$Step.json") -Encoding UTF8
    "[$Step] 종료코드 $ExitCode · $($result.seconds)초 · $Detail"
}
