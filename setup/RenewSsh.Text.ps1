function Split-ConfigText([string]$Text) {
    $nl = if ($Text -match "`r`n" -or -not $Text) { "`r`n" } else { "`n" }
    $endsWithNewline = $Text -match "`r?`n$"
    $lines = New-Object System.Collections.Generic.List[string]
    if ($Text) { foreach ($l in ($Text -split "`r?`n")) { $lines.Add($l) } }
    if ($endsWithNewline -and $lines.Count) { $lines.RemoveAt($lines.Count - 1) }
    return @{ Lines = $lines; NewLine = $nl }
}

function Join-ConfigText($Parts) {
    if (-not $Parts.Lines.Count) { return '' }
    return ($Parts.Lines -join $Parts.NewLine) + $Parts.NewLine
}

function Get-DirectiveKey([string]$Line) {
    return ((($Line.Trim()) -split '\s+') | Select-Object -First 2) -join ' '
}

function Add-ConfigLine([string]$Text, [string]$Line) {
    $parts = Split-ConfigText $Text
    $key = Get-DirectiveKey $Line
    foreach ($l in $parts.Lines) {
        if ($l.Trim() -and (Get-DirectiveKey $l) -ieq $key) { return [pscustomobject]@{ Text = $Text; Changed = $false } }
    }
    $at = $parts.Lines.Count
    for ($i = 0; $i -lt $parts.Lines.Count; $i++) {
        if ($parts.Lines[$i] -match '^\s*Match\s') { $at = $i; break }
    }
    $parts.Lines.Insert($at, $Line)
    return [pscustomobject]@{ Text = (Join-ConfigText $parts); Changed = $true }
}

function Add-KeyLine([string]$Text, [string]$Line) {
    $parts = Split-ConfigText $Text
    foreach ($l in $parts.Lines) {
        if ($l.Trim() -eq $Line.Trim()) { return [pscustomobject]@{ Text = $Text; Changed = $false } }
    }
    $parts.Lines.Add($Line.Trim())
    return [pscustomobject]@{ Text = (Join-ConfigText $parts); Changed = $true }
}

function Remove-AddedLine([string]$Text, [string]$Line) {
    $parts = Split-ConfigText $Text
    $kept = New-Object System.Collections.Generic.List[string]
    foreach ($l in $parts.Lines) { if ($l.Trim() -ne $Line.Trim()) { $kept.Add($l) } }
    if ($kept.Count -eq $parts.Lines.Count) { return [pscustomobject]@{ Text = $Text; Changed = $false } }
    $parts.Lines = $kept
    return [pscustomobject]@{ Text = (Join-ConfigText $parts); Changed = $true }
}

function Test-RuleCoversNetwork([string]$RuleProfile, [string[]]$Categories) {
    if ($RuleProfile -match '\bAny\b') { return $true }
    $allowed = @($RuleProfile -split '\s*,\s*' | Where-Object { $_ })
    foreach ($c in $Categories) {
        $name = if ($c -eq 'DomainAuthenticated') { 'Domain' } else { $c }
        if ($allowed -notcontains $name) { return $false }
    }
    return $true
}
