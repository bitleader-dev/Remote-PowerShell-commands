$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$WarningPreference = 'SilentlyContinue'
$utf8 = New-Object System.Text.UTF8Encoding $false
[Console]::InputEncoding = $utf8
[Console]::OutputEncoding = $utf8

$script:Target = @{ Local = $true; Session = $null; CimSession = $null; Host = 'localhost' }

function Write-Reply($obj) {
    [Console]::Out.WriteLine(($obj | ConvertTo-Json -Compress -Depth 8))
    [Console]::Out.Flush()
}

function New-BridgeError([string]$code, [string]$message) {
    $e = New-Object System.Exception $message
    $e.Data['code'] = $code
    return $e
}

function Invoke-OnTarget([scriptblock]$Block, [object[]]$ArgumentList = @()) {
    if ($script:Target.Local) { return & $Block @ArgumentList }
    return Invoke-Command -Session $script:Target.Session -ScriptBlock $Block -ArgumentList $ArgumentList
}

function New-TargetProcess([string]$CommandLine) {
    $startup = New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{ ShowWindow = [uint16]0 }
    $params = @{ ClassName = 'Win32_Process'; MethodName = 'Create'; Arguments = @{ CommandLine = $CommandLine; ProcessStartupInformation = $startup } }
    if (-not $script:Target.Local) { $params.CimSession = $script:Target.CimSession }
    $r = Invoke-CimMethod @params
    if ($r.ReturnValue -ne 0) { throw (New-BridgeError 'process_create' "Win32_Process.Create returned $($r.ReturnValue)") }
    return [int]$r.ProcessId
}

$WrapperTemplate = @'
$ErrorActionPreference = 'Continue'
$dir = '__DIR__'
$psi = New-Object System.Diagnostics.ProcessStartInfo
$psi.FileName = 'powershell.exe'
$psi.Arguments = '-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "' + (Join-Path $dir 'cmd.ps1') + '"'
$psi.WorkingDirectory = '__CWD__'
$psi.UseShellExecute = $false
$psi.RedirectStandardOutput = $true
$psi.RedirectStandardError = $true
$psi.CreateNoWindow = $true
$psi.StandardOutputEncoding = [System.Text.Encoding]::UTF8
$psi.StandardErrorEncoding = [System.Text.Encoding]::UTF8
$p = [System.Diagnostics.Process]::Start($psi)
[System.IO.File]::WriteAllText((Join-Path $dir 'child.pid'), [string]$p.Id)
$out = [System.IO.StreamWriter]::new((Join-Path $dir 'out.txt'), $false, [System.Text.UTF8Encoding]::new($false))
$err = [System.IO.StreamWriter]::new((Join-Path $dir 'err.txt'), $false, [System.Text.UTF8Encoding]::new($false))
$out.AutoFlush = $true
$err.AutoFlush = $true
$readErr = $p.StandardError.ReadToEndAsync()
while ($null -ne ($line = $p.StandardOutput.ReadLine())) { $out.WriteLine($line) }
$err.Write($readErr.Result)
$p.WaitForExit()
$out.Close()
$err.Close()
[System.IO.File]::WriteAllText((Join-Path $dir 'exit.tmp'), [string]$p.ExitCode)
Move-Item -LiteralPath (Join-Path $dir 'exit.tmp') -Destination (Join-Path $dir 'exit.txt') -Force
'@

$CmdPrelude = "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8`r`n`$OutputEncoding = [System.Text.Encoding]::UTF8`r`n`$ProgressPreference = 'SilentlyContinue'`r`n"

function Op-Ping($a) {
    return @{ pong = $true; psVersion = $PSVersionTable.PSVersion.ToString(); target = $script:Target.Host }
}

function Test-WinRmPort([string]$HostName) {
    try { [void][System.Net.Dns]::GetHostAddresses($HostName) } catch { throw (New-BridgeError 'unreachable' "name resolution failed: $HostName") }
    $client = New-Object System.Net.Sockets.TcpClient
    try {
        $task = $client.ConnectAsync($HostName, 5985)
        if (-not $task.Wait(4000)) { throw (New-BridgeError 'unreachable' "tcp 5985 timeout: $HostName") }
    } catch [System.AggregateException] {
        throw (New-BridgeError 'winrm-off' "tcp 5985 refused: $HostName")
    } finally { $client.Close() }
}

function Close-Target {
    if ($script:Target.Session) { Remove-PSSession -Session $script:Target.Session -ErrorAction SilentlyContinue }
    if ($script:Target.CimSession) { Remove-CimSession -CimSession $script:Target.CimSession -ErrorAction SilentlyContinue }
    $script:Target = @{ Local = $true; Session = $null; CimSession = $null; Host = 'localhost' }
}

function Open-RemoteSessions {
    $c = $script:Credential
    $opt = New-PSSessionOption -OpenTimeout 15000 -OperationTimeout 120000
    try {
        $s = New-PSSession -ComputerName $c.Host -Credential $c.Cred -SessionOption $opt
        $cim = New-CimSession -ComputerName $c.Host -Credential $c.Cred -SessionOption (New-CimSessionOption -Protocol Wsman)
    } catch { throw (New-BridgeError 'session' $_.Exception.Message) }
    $script:Target = @{ Local = $false; Session = $s; CimSession = $cim; Host = $c.Host }
}

function Op-Connect($a) {
    Close-Target
    $script:Credential = $null
    if ($a.local) { return @{ local = $true } }
    Test-WinRmPort ([string]$a.host)
    $sec = ConvertTo-SecureString ([string]$a.password) -AsPlainText -Force
    $script:Credential = @{ Host = [string]$a.host; Cred = (New-Object System.Management.Automation.PSCredential ([string]$a.user, $sec)) }
    Open-RemoteSessions
    return @{ local = $false }
}

function Op-Disconnect($a) {
    Close-Target
    $script:Credential = $null
    return @{ local = $true }
}

function Op-ExecStart($a) {
    $dir = Join-Path (Join-Path (Join-Path $a.workDir '.runs') $a.runId) ([string]$a.index)
    $wrapper = $WrapperTemplate.Replace('__DIR__', $dir.Replace("'", "''")).Replace('__CWD__', ([string]$a.workDir).Replace("'", "''"))
    $cmd = $CmdPrelude + [string]$a.script
    Invoke-OnTarget {
        param($dir, $wrapper, $cmd, $workDir)
        if (-not (Test-Path -LiteralPath $workDir)) { New-Item -ItemType Directory -Path $workDir -Force | Out-Null }
        if (Test-Path -LiteralPath $dir) { Remove-Item -LiteralPath $dir -Recurse -Force }
        New-Item -ItemType Directory -Path $dir -Force | Out-Null
        $bom = New-Object System.Text.UTF8Encoding $true
        [System.IO.File]::WriteAllText((Join-Path $dir 'wrap.ps1'), $wrapper, $bom)
        [System.IO.File]::WriteAllText((Join-Path $dir 'cmd.ps1'), $cmd, $bom)
    } @($dir, $wrapper, $cmd, [string]$a.workDir) | Out-Null
    $procId = New-TargetProcess ('powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "' + (Join-Path $dir 'wrap.ps1') + '"')
    return @{ dir = $dir; pid = $procId }
}

function Op-ExecPoll($a) {
    $max = 65536
    return Invoke-OnTarget {
        param($dir, $procId, $max)
        function Read-Tail($path, $max) {
            if (-not (Test-Path -LiteralPath $path)) { return '' }
            $fs = [System.IO.File]::Open($path, 'Open', 'Read', 'ReadWrite')
            try {
                $len = $fs.Length
                $start = [Math]::Max(0, $len - $max)
                $fs.Seek($start, 'Begin') | Out-Null
                $buf = New-Object byte[] ($len - $start)
                [void]$fs.Read($buf, 0, $buf.Length)
                return [System.Text.Encoding]::UTF8.GetString($buf)
            } finally { $fs.Close() }
        }
        $exitFile = Join-Path $dir 'exit.txt'
        if (Test-Path -LiteralPath $exitFile) {
            return @{ state = 'done'; exitCode = [int]([System.IO.File]::ReadAllText($exitFile).Trim()); stdout = (Read-Tail (Join-Path $dir 'out.txt') $max); stderr = (Read-Tail (Join-Path $dir 'err.txt') $max) }
        }
        if ($procId -and -not (Get-Process -Id $procId -ErrorAction SilentlyContinue)) {
            Start-Sleep -Milliseconds 300
            if (Test-Path -LiteralPath $exitFile) {
                return @{ state = 'done'; exitCode = [int]([System.IO.File]::ReadAllText($exitFile).Trim()); stdout = (Read-Tail (Join-Path $dir 'out.txt') $max); stderr = (Read-Tail (Join-Path $dir 'err.txt') $max) }
            }
            return @{ state = 'done'; exitCode = -1; stdout = (Read-Tail (Join-Path $dir 'out.txt') $max); stderr = 'wrapper process exited without exit code' }
        }
        return @{ state = 'running' }
    } @([string]$a.dir, [int]$a.pid, $max)
}

function Op-ExecCancel($a) {
    Invoke-OnTarget {
        param($procId)
        & taskkill.exe /PID $procId /T /F 2>&1 | Out-Null
    } @([int]$a.pid) | Out-Null
    return @{ cancelled = $true }
}

$Ops = @{
    'ping'        = { param($a) Op-Ping $a }
    'connect'     = { param($a) Op-Connect $a }
    'disconnect'  = { param($a) Op-Disconnect $a }
    'exec.start'  = { param($a) Op-ExecStart $a }
    'exec.poll'   = { param($a) Op-ExecPoll $a }
    'exec.cancel' = { param($a) Op-ExecCancel $a }
}

while ($true) {
    $line = [Console]::In.ReadLine()
    if ($null -eq $line) { break }
    if ($line.Trim() -eq '') { continue }
    $id = $null
    try {
        $req = $line | ConvertFrom-Json
        $id = $req.id
        $handler = $Ops[[string]$req.op]
        if ($null -eq $handler) { throw (New-BridgeError 'unknown_op' "unknown op: $($req.op)") }
        $result = & $handler $req.args
        Write-Reply @{ id = $id; ok = $true; result = $result }
    } catch {
        $ex = $_.Exception
        while ($ex.InnerException -and -not $ex.Data['code']) { $ex = $ex.InnerException }
        $code = if ($ex.Data['code']) { [string]$ex.Data['code'] } else { 'error' }
        Write-Reply @{ id = $id; ok = $false; error = @{ code = $code; message = $_.Exception.Message } }
    }
}
