#requires -Version 7
param(
  [Parameter(Position = 0)][string]$Command = 'help',
  [string]$Root,
  [string]$Run,
  [string]$Name,
  [string]$Steps,
  [ValidateSet('editor', 'window')][string]$Scope = 'editor',
  [string]$From,
  [string]$Approve,
  [string]$Panel,
  [string]$Editor,
  [int]$Width = 0,
  [int]$Height = 0,
  [int]$Count = 120,
  [int]$SizeKB = 512,
  [string]$Pc,
  [switch]$DryRun
)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$OutputEncoding = [Text.Encoding]::UTF8
$Key = 'local.renew-remote-test'
$Cli = if ($env:KARINA_CLI_COMMAND) { $env:KARINA_CLI_COMMAND } else { (Get-Command karina-cli -ErrorAction SilentlyContinue).Source }
$VerifyBase = Join-Path $env:TEMP 'karina-plugin\verify\renew'

function Out-Json($o) { $o | ConvertTo-Json -Depth 8 -Compress }
function Fail([string]$msg, [hashtable]$extra = @{}) { Out-Json (@{ ok = $false; error = $msg } + $extra); exit 1 }
function RunDir { if (-not $Run) { Fail '-Run <실행 id> 가 필요하다 — launch 출력의 run 값' }; Join-Path $VerifyBase $Run }
function Load-Run {
  $f = Join-Path (RunDir) 'run.json'
  if (-not (Test-Path $f)) { Fail "실행 기록이 없다: $f — 먼저 launch 를 돌린다" }
  Get-Content $f -Raw | ConvertFrom-Json
}
function Save-Run($r) { $r | ConvertTo-Json -Depth 8 | Set-Content -Encoding utf8 (Join-Path (RunDir) 'run.json') }
function Orca-Json([string[]]$a) {
  $raw = & orca @a --json 2>&1 | Out-String
  $code = $LASTEXITCODE
  try { $j = $raw | ConvertFrom-Json } catch { $j = $null }
  [pscustomobject]@{ code = $code; json = $j; raw = $raw }
}
function Karina([string[]]$a, [string]$stdin) {
  if (-not $Cli) { Fail 'karina-cli 를 찾지 못했다 — KARINA_CLI_COMMAND 또는 PATH 의 karina-cli 가 필요하다' }
  $raw = if ($stdin) { $stdin | & $Cli @a --json 2>&1 | Out-String } else { & $Cli @a --json 2>&1 | Out-String }
  $raw | ConvertFrom-Json
}
function Plugin-Row {
  $r = Orca-Json @('plugin', 'list')
  $r.json.result.plugins | Where-Object { $_.pluginKey -eq $Key } | Select-Object -First 1
}
function Orca-Window {
  $w = Karina @('computer', 'list-windows', '--app', 'orca')
  $w.windows | Where-Object { $_.title -eq 'Orca' } | Sort-Object zIndex -Descending | Select-Object -First 1
}
function Porcelain([string]$root) { (git -C $root status --porcelain --untracked-files=all | Where-Object { $_ -notmatch '^\?\? \.orca/' }) -join "`n" }
function Content-Hash([string]$root) { (Orca-Json @('plugin', 'inspect', $root)).json.result.contentHash }

function Parse-Tree([string]$text) {
  $i = 0
  foreach ($line in ($text -split "`n")) {
    if ($line -match '^(\t*)(\d+) (.*)$') {
      $depth = $Matches[1].Length; $index = [int]$Matches[2]; $body = $Matches[3]
      $value = if ($body -match ', Value: (.*?)(, Secondary Actions:.*)?$') { $Matches[1] } else { $null }
      $head = ($body -replace ', Value: .*$', '') -replace ', Secondary Actions:.*$', ''
      [pscustomobject]@{ pos = $i; depth = $depth; index = $index; head = $head; value = $value }
      $i++
    }
  }
}
function Scope-Nodes($nodes) {
  if ($Scope -eq 'window') { return $nodes }
  $frame = $nodes | Where-Object { $_.value -like 'orca-plugin-frame://*ui/editor/main.ts*' } | Select-Object -First 1
  if (-not $frame) { return @() }
  $out = @(); $inside = $false
  foreach ($n in $nodes) {
    if ($n.pos -eq $frame.pos) { $inside = $true; continue }
    if ($inside -and $n.depth -le $frame.depth) { break }
    if ($inside) { $out += $n }
  }
  $out
}
function Node-Matches($n, $sel) {
  $role = if ($sel.role) { $sel.role } else { '' }
  if ($role -and -not $n.head.StartsWith($role)) { return $false }
  $nm = $n.head.Substring($role.Length).Trim()
  if ($sel.name -and $nm -ne $sel.name) { return $false }
  if ($sel.contains -and -not ($n.head + ' ' + $n.value).Contains($sel.contains)) { return $false }
  $true
}
function Find-Node($nodes, $sel) {
  $pool = $nodes
  if ($sel.after) {
    $anchor = $nodes | Where-Object { $_.head.EndsWith(' ' + $sel.after) -or $_.head -eq $sel.after } | Select-Object -First 1
    if (-not $anchor) { return $null }
    $pool = $nodes | Where-Object { $_.pos -gt $anchor.pos }
  }
  $hits = @($pool | Where-Object { Node-Matches $_ $sel })
  $nth = if ($null -ne $sel.nth) { [int]$sel.nth } else { 0 }
  if ($hits.Count -le $nth) { return $null }
  $hits[$nth]
}
function Observe([string]$win, [switch]$Shot) {
  $a = @('computer', 'get-app-state', '--app', 'orca', '--window-id', $win, '--restore-window')
  if ($Shot) { $a += @('--screenshot-dir', (RunDir)) } else { $a += '--no-screenshot' }
  $o = Karina $a
  if (-not $o.ok) { Fail "get-app-state 실패: $($o.code) $($o.error)" }
  $o
}

switch ($Command) {
  'help' {
    @'
renew-verify.ps1 — Remote PowerShell Commands 플러그인 검증 제어 CLI (pwsh 7). 모든 출력은 JSON 한 줄.

  launch    -Root <레포> [-Run <id>] [-Pc <pcId>] [-Approve <지문>]
            dev 플러그인 로드·준비 판정·실행 기록 · -Pc 는 원격에 쓰는 시나리오의 대상 PC(cleanup 이 그 PC 를 정리)
  doctor    -Run <id>                                  이 인스턴스를 조작해도 되는가(읽기 전용)
  open-set  -Run <id> -Name <이름> [-From <.renewtest>] 세트 사본 .orca/verify/renew-verify-sets/<id>-<이름>.renewtest 를 편집기로 연다
  make-data -Run <id> [-Count 120] [-SizeKB 512]        올리기 원본 폴더 renew-verify-<id> 를 만든다
  act       -Run <id> -Name NN-이름 -Steps '<json>' [-Scope editor|window]
            조작 묶음 → 실제 Orca 창 촬영 → NN-이름.png · NN-이름.tree.txt
  shot      -Run <id> -Name NN-이름 (-Panel renew | -Editor <파일>) [-Width] [-Height]
            orca plugin shot(조작 없음) → NN-이름.png
  cleanup   -Run <id> [-DryRun]                         이번 실행이 만든 것만 지운다(증거는 남긴다)

act 단계(JSON 배열):
  {"click":{"name":"파일","role":"단추"}}                  이름·역할(트리의 한글 역할어 앞부분)·nth
  {"set":{"role":"편집","after":"원격 경로"},"value":"C:\\RenewTest"}   after = 앞에 오는 라벨
  {"choose":{"role":"콤보 상자","nth":0},"key":"Up"}       select 는 click → 0.4초 → 키 → Return (Home·End 는 안 먹는다 — Up·Down)
  {"drag":{"name":"마무리","role":"텍스트"},"to":{"name":"준비","role":"텍스트"}}   from 요소를 to 요소 위로 끌어 놓는다
  {"key":"Return"}  {"sleep":500}
  {"wait":"올리기 완료","timeoutMs":60000}                 범위 안 이름·값에 그 문자열이 나올 때까지
  {"wait":" · part-","shot":true}                          마지막 단계면 그 순간의 화면이 증거(지나가는 상태용)
예:
  pwsh -NoProfile -File renew-verify.ps1 act -Run 20261126-101500 -Name 01-files-tab -Steps '[{"click":{"name":"파일","role":"단추"}}]'
'@
  }

  'launch' {
    if (-not $Root) { Fail '-Root <레포 루트> 가 필요하다' }
    $Root = (Resolve-Path $Root).Path
    if (-not $Run) { $Run = Get-Date -Format 'yyyyMMdd-HHmmss' }
    $win = Orca-Window
    if (-not $win) { Fail 'Orca 창이 없다 — 사용자의 Orca 를 띄워 달라고 한다(이 스킬은 Orca 를 띄우거나 끄지 않는다)' }
    $before = Plugin-Row
    $a = @('plugin', 'dev', 'load', $Root); if ($Approve) { $a += @('--approve', $Approve) }
    $r = Orca-Json $a
    if ($r.code -eq 3) { Fail '플러그인 승인 필요 — 사용자에게 지문을 보이고 승인받은 뒤 -Approve 로 다시 launch' @{ fingerprint = $r.json.error.data.approvalFingerprint } }
    if ($r.code -ne 0) { Fail "dev load 실패(exit $($r.code))" @{ raw = $r.raw } }
    if ($r.json.result.path -ne $Root) { Fail "다른 폴더가 같은 키로 로드돼 있다: $($r.json.result.path)" }
    $deadline = (Get-Date).AddSeconds(30); $ping = $null
    while ((Get-Date) -lt $deadline) {
      $p = Orca-Json @('plugin', 'dev', 'request', $Root, 'ping')
      if ($p.code -eq 0 -and $p.json.result.result.version) { $ping = $p.json.result.result.version; break }
      Start-Sleep -Milliseconds 500
    }
    if (-not $ping) { Fail '워커가 ping 에 답하지 않는다 — orca plugin logs local.renew-remote-test 를 본다' }
    New-Item -ItemType Directory -Force (RunDir) | Out-Null
    $rec = [ordered]@{
      run = $Run; root = $Root; head = (git -C $Root rev-parse HEAD); porcelain = (Porcelain $Root)
      contentHash = (Content-Hash $Root); wasLoaded = [bool]$before; windowId = [string]$win.id
      evidence = (RunDir); sets = @(); dataDir = $null; pc = $Pc
    }
    Save-Run $rec
    Out-Json @{ ok = $true; run = $Run; evidence = (RunDir); windowId = $rec.windowId; version = $ping; wasLoaded = $rec.wasLoaded; approval = $r.json.result.approval }
  }

  'doctor' {
    $r = Load-Run
    $checks = [ordered]@{}
    & $Cli skills get karina-computer-use *> $null; $checks.cli = ($LASTEXITCODE -eq 0)
    $win = Orca-Window; $checks.orcaWindow = ($win -and [string]$win.id -eq $r.windowId)
    $row = Plugin-Row; $checks.pluginRunning = ($row -and $row.isDev -and $row.status -eq 'running' -and -not $row.needsReconsent)
    $p = Orca-Json @('plugin', 'dev', 'request', $r.root, 'ping'); $checks.workerPing = ($p.code -eq 0)
    $checks.'build-matches-head' = ((git -C $r.root rev-parse HEAD) -eq $r.head)
    $checks.'tree-unchanged-since-launch' = ((Porcelain $r.root) -eq $r.porcelain)
    $checks.'content-hash-unchanged-since-launch' = ((Content-Hash $r.root) -eq $r.contentHash)
    $ok = -not ($checks.Values -contains $false)
    $hint = if ($ok) { $null } elseif (-not $checks.orcaWindow) { 'Orca 창 id 가 바뀌었다 — cleanup 뒤 launch' } else { '거짓 항목이 있으면 cleanup 뒤 launch 를 다시 한다' }
    Out-Json @{ ok = $ok; run = $r.run; checks = $checks; hint = $hint }
  }

  'open-set' {
    $r = Load-Run
    if (-not $Name) { Fail '-Name <세트 파일 이름> 이 필요하다' }
    $src = if ($From) { (Resolve-Path $From).Path } else { Join-Path $r.root 'src\domain\fixtures\smoke.renewtest' }
    $dir = Join-Path $r.root '.orca\verify\renew-verify-sets'; New-Item -ItemType Directory -Force $dir | Out-Null
    $dst = Join-Path $dir "$($r.run)-$Name.renewtest"; Copy-Item $src $dst -Force
    $r.sets = @($r.sets) + $dst; $r.contentHash = (Content-Hash $r.root); Save-Run $r
    $o = Orca-Json @('plugin', 'open', $Key, '--editor', $dst)
    if ($o.code -ne 0) { Fail 'orca plugin open 실패' @{ raw = $o.raw } }
    $deadline = (Get-Date).AddSeconds(15)
    while ((Get-Date) -lt $deadline) {
      $nodes = Parse-Tree (Observe $r.windowId).snapshot.treeText
      if (@(Scope-Nodes $nodes).Count -gt 5) { Out-Json @{ ok = $true; file = $dst }; return }
      Start-Sleep -Milliseconds 500
    }
    Fail '편집기 프레임이 트리에 나타나지 않았다' @{ file = $dst }
  }

  'make-data' {
    $r = Load-Run
    $dir = Join-Path (RunDir) "data\renew-verify-$($r.run)"
    New-Item -ItemType Directory -Force (Join-Path $dir 'sub') | Out-Null
    New-Item -ItemType Directory -Force (Join-Path $dir 'empty') | Out-Null
    $buf = [byte[]]::new($SizeKB * 1024)
    for ($i = 1; $i -le $Count; $i++) { [IO.File]::WriteAllBytes((Join-Path $dir ('part-{0:000}.bin' -f $i)), $buf) }
    Set-Content -Encoding utf8 (Join-Path $dir 'sub\note.txt') 'renew verify'
    $r.dataDir = $dir; Save-Run $r
    Out-Json @{ ok = $true; path = $dir; files = $Count + 1; bytes = $Count * $SizeKB * 1024 + 14 }
  }

  'act' {
    $r = Load-Run
    if (-not $Name) { Fail '-Name NN-이름 이 필요하다' }
    $list = if ($Steps) { @($Steps | ConvertFrom-Json) } else { @() }
    $results = @(); $final = $null
    foreach ($s in $list) {
      $res = [ordered]@{ step = ($s | ConvertTo-Json -Compress -Depth 5) }
      try {
        if ($null -ne $s.sleep) { Start-Sleep -Milliseconds ([int]$s.sleep); $res.ok = $true }
        elseif ($s.key -and -not $s.choose) {
          $o = Karina @('computer', 'press-key', '--app', 'orca', '--window-id', $r.windowId, '--key', $s.key, '--restore-window', '--no-state')
          $res.ok = [bool]$o.ok; if (-not $o.ok) { $res.error = "$($o.code) $($o.error)" }
        }
        elseif ($s.wait) {
          $limit = if ($s.timeoutMs) { [int]$s.timeoutMs } else { 10000 }
          $deadline = (Get-Date).AddMilliseconds($limit); $res.ok = $false
          while ((Get-Date) -lt $deadline) {
            $obs = if ($s.shot) { Observe $r.windowId -Shot } else { Observe $r.windowId }
            $nodes = Scope-Nodes (Parse-Tree $obs.snapshot.treeText)
            if ($nodes | Where-Object { ($_.head + ' ' + $_.value).Contains($s.wait) }) { $res.ok = $true; if ($s.shot) { $final = $obs }; break }
            if ($s.shot -and $obs.screenshot.path) { Remove-Item -LiteralPath $obs.screenshot.path -ErrorAction SilentlyContinue }
            Start-Sleep -Milliseconds 300
          }
          if (-not $res.ok) { $res.error = "시간 안에 '$($s.wait)' 가 보이지 않았다" }
        }
        else {
          $sel = if ($s.click) { $s.click } elseif ($s.set) { $s.set } elseif ($s.choose) { $s.choose } elseif ($s.drag) { $s.drag } else { throw '알 수 없는 단계 — click·set·choose·drag·key·wait·sleep 중 하나' }
          $nodes = Scope-Nodes (Parse-Tree (Observe $r.windowId).snapshot.treeText)
          $n = Find-Node $nodes $sel
          if (-not $n) { throw "요소를 찾지 못했다: $($sel | ConvertTo-Json -Compress) — 범위($Scope) 트리를 tree.txt 로 본다" }
          $res.element = "$($n.index) $($n.head)"
          if ($s.drag) {
            $t = Find-Node $nodes $s.to
            if (-not $t) { throw "끌어 놓을 요소를 찾지 못했다: $($s.to | ConvertTo-Json -Compress)" }
            $res.element += " → $($t.index) $($t.head)"
            $o = Karina @('computer', 'drag', '--app', 'orca', '--window-id', $r.windowId, '--from-element-index', [string]$n.index, '--to-element-index', [string]$t.index, '--restore-window', '--no-state')
          } elseif ($s.set) {
            $o = Karina @('computer', 'set-value', '--app', 'orca', '--window-id', $r.windowId, '--element-index', [string]$n.index, '--value-stdin', '--no-state') ([string]$s.value)
          } else {
            $o = Karina @('computer', 'click', '--app', 'orca', '--window-id', $r.windowId, '--element-index', [string]$n.index, '--restore-window', '--no-state')
            if ($o.ok -and $s.choose) {
              Start-Sleep -Milliseconds 400
              $o = Karina @('computer', 'press-key', '--app', 'orca', '--window-id', $r.windowId, '--key', $s.key, '--restore-window', '--no-state')
              if ($o.ok) { $o = Karina @('computer', 'press-key', '--app', 'orca', '--window-id', $r.windowId, '--key', 'Return', '--restore-window', '--no-state') }
            }
          }
          $res.ok = [bool]$o.ok; $res.verification = $o.action.verification.state
          if (-not $o.ok) { $res.error = "$($o.code) $($o.error)" }
        }
      } catch { $res.ok = $false; $res.error = $_.Exception.Message }
      $results += [pscustomobject]$res
      if (-not $res.ok) { break }
    }
    if (-not $final -or -not ($results[-1].step -like '*"shot":true*')) { $final = Observe $r.windowId -Shot }
    $png = Join-Path (RunDir) "$Name.png"
    if ($final.screenshot.path) { Move-Item -Force $final.screenshot.path $png }
    $treeFile = Join-Path (RunDir) "$Name.tree.txt"
    (Scope-Nodes (Parse-Tree $final.snapshot.treeText) | ForEach-Object { "$($_.index) $($_.head)$(if ($null -ne $_.value) { " = $($_.value)" })" }) -join "`n" | Set-Content -Encoding utf8 $treeFile
    $allOk = -not ($results | Where-Object { -not $_.ok })
    Out-Json @{ ok = [bool]$allOk; name = $Name; png = $png; width = $final.screenshot.width; height = $final.screenshot.height; engine = $final.screenshotStatus.metadata.engine; tree = $treeFile; steps = $results }
  }

  'shot' {
    $r = Load-Run
    if (-not $Name) { Fail '-Name NN-이름 이 필요하다' }
    $png = Join-Path (RunDir) "$Name.png"
    $a = @('plugin', 'shot')
    if ($Editor) { $a += @($r.root, '--editor', (Resolve-Path $Editor).Path) } elseif ($Panel) { $a += @($Key, '--panel', $Panel) } else { Fail '-Panel renew 또는 -Editor <파일> 이 필요하다' }
    if ($Width) { $a += @('--width', [string]$Width) }; if ($Height) { $a += @('--height', [string]$Height) }
    $a += @('--out', $png)
    $o = Orca-Json $a
    Out-Json @{ ok = ($o.code -eq 0); name = $Name; png = $png; width = $o.json.result.width; height = $o.json.result.height; errors = $o.json.result.errors; settled = $o.json.result.settled }
  }

  'cleanup' {
    $r = Load-Run
    $plan = @()
    foreach ($f in @($r.sets | Select-Object -Unique)) { if ($f) { $plan += @{ kind = 'tab'; name = (Split-Path $f -Leaf) }; $plan += @{ kind = 'set'; path = $f } } }
    if ($r.dataDir) { $plan += @{ kind = 'dir'; path = (Split-Path $r.dataDir) } }
    $pcs = (Orca-Json @('plugin', 'dev', 'request', $r.root, 'pcs.list')).json.result.result
    $target = if ($r.pc) { $pcs | Where-Object { $_.id -eq $r.pc } | Select-Object -First 1 }
    if ($target) { $plan += @{ kind = 'remote'; pcId = $target.id; path = "$($target.workDir.TrimEnd('\'))\renew-verify-$($r.run)" } }
    foreach ($row in @($pcs | Where-Object { $_.name -like "verify-$($r.run)*" })) { $plan += @{ kind = 'pc'; id = $row.id; name = $row.name } }
    if (-not $r.wasLoaded) { $plan += @{ kind = 'unload'; path = $r.root } }
    if ($DryRun) { Out-Json @{ ok = $true; dryRun = $true; plan = $plan }; return }
    $done = @()
    foreach ($p in $plan) {
      try {
        switch ($p.kind) {
          'tab' {
            $Scope = 'window'
            $nodes = @(Parse-Tree (Observe $r.windowId).snapshot.treeText)
            $tab = $nodes | Where-Object { $_.head -like "* $($p.name) 탭 닫기" } | Select-Object -First 1
            if ($tab) {
              $btn = $nodes | Where-Object { $_.pos -gt $tab.pos -and $_.head -eq '단추 탭 닫기' } | Select-Object -First 1
              if ($btn) { $null = Karina @('computer', 'click', '--app', 'orca', '--window-id', $r.windowId, '--element-index', [string]$btn.index, '--restore-window', '--no-state') }
            }
          }
          'set' { if (Test-Path $p.path) { Remove-Item -LiteralPath $p.path -Force } }
          'dir' {
            for ($i = 0; $i -lt 5; $i++) { try { if (Test-Path $p.path) { Remove-Item -LiteralPath $p.path -Recurse -Force }; break } catch { Start-Sleep -Milliseconds 600 } }
            if (Test-Path $p.path) { throw "사용 중이라 지우지 못했다: $($p.path)" }
          }
          'remote' {
            $o = Orca-Json @('plugin', 'dev', 'request', $r.root, 'files.remove', '--data', (Out-Json @{ pcId = $p.pcId; path = $p.path }))
            if ($o.code -ne 0) { throw "원격 폴더를 지우지 못했다(exit $($o.code)): $($p.path)" }
          }
          'pc' {
            $o = Orca-Json @('plugin', 'dev', 'request', $r.root, 'pcs.remove', '--data', (Out-Json @{ id = $p.id }))
            $still = (Orca-Json @('plugin', 'dev', 'request', $r.root, 'pcs.list')).json.result.result | Where-Object { $_.id -eq $p.id }
            if (-not $p.id -or $o.code -ne 0 -or $still) { throw "PC 를 지우지 못했다(exit $($o.code)): $($p.name)" }
          }
          'unload' { $null = Orca-Json @('plugin', 'dev', 'unload', $p.path) }
        }
        $done += @{ ok = $true } + $p
      } catch { $done += @{ ok = $false; error = $_.Exception.Message } + $p }
    }
    $left = Get-ChildItem (RunDir) -File -ErrorAction SilentlyContinue | Where-Object { $_.Extension -in '.png', '.txt' } | Measure-Object | ForEach-Object Count
    Out-Json @{ ok = -not ($done | Where-Object { -not $_.ok }); done = $done; evidence = (RunDir); evidenceFiles = $left }
  }

  default { Fail "알 수 없는 명령: $Command — help 를 본다" }
}
