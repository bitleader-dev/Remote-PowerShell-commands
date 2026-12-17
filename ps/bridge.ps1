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
    if ($script:Target.Transport -eq 'ssh') {
        $r = Invoke-Command -Session $script:Target.Session -ArgumentList $CommandLine -ScriptBlock {
            param($cl)
            $startup = New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{ ShowWindow = [uint16]0 }
            $p = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $cl; ProcessStartupInformation = $startup }
            @{ ReturnValue = [int]$p.ReturnValue; ProcessId = [int]$p.ProcessId }
        }
        if ($r.ReturnValue -ne 0) { throw (New-BridgeError 'process_create' "Win32_Process.Create returned $($r.ReturnValue)") }
        return [int]$r.ProcessId
    }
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
[System.IO.File]::WriteAllText((Join-Path $dir 'account.txt'), [System.Security.Principal.WindowsIdentity]::GetCurrent().Name)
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

$CmdPrelude = "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8`r`n`$OutputEncoding = [System.Text.Encoding]::UTF8`r`n`$ProgressPreference = 'SilentlyContinue'`r`ntry { `$Host.UI.RawUI.BufferSize = New-Object Management.Automation.Host.Size(4096, `$Host.UI.RawUI.BufferSize.Height) } catch { }`r`n"

function Op-Ping($a) {
    return @{ pong = $true; psVersion = $PSVersionTable.PSVersion.ToString(); target = $script:Target.Host }
}

$SshOptions = @{ BatchMode = 'yes'; StrictHostKeyChecking = 'accept-new' }

function Get-SshFailureDetail([string]$HostName, [string]$User, [string]$KeyPath) {
    $psi = New-Object System.Diagnostics.ProcessStartInfo 'ssh'
    foreach ($k in $SshOptions.Keys) { $psi.ArgumentList.Add('-o'); $psi.ArgumentList.Add("$k=$($SshOptions[$k])") }
    foreach ($arg in '-o', 'ConnectTimeout=10', '-i', $KeyPath, '-l', $User, '-s', $HostName, 'powershell') { $psi.ArgumentList.Add($arg) }
    $psi.UseShellExecute = $false
    $psi.RedirectStandardInput = $true
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    try { $p = [System.Diagnostics.Process]::Start($psi) } catch { return '' }
    $p.StandardInput.Close()
    [void]$p.StandardOutput.ReadToEndAsync()
    $err = $p.StandardError.ReadToEndAsync()
    if (-not $p.WaitForExit(15000)) { $p.Kill(); return '' }
    return (@($err.Result -split '\r?\n' | Where-Object { $_.Trim() }) | Select-Object -Last 3) -join "`n"
}

function New-SshSessionError([string]$Message, [string]$HostName, [string]$User, [string]$KeyPath) {
    $detail = Get-SshFailureDetail $HostName $User $KeyPath
    if ($detail) { $Message = "$Message`n$detail" }
    return (New-BridgeError 'session' $Message)
}

function Test-TargetPort([string]$HostName, [string]$Transport) {
    $port = if ($Transport -eq 'ssh') { 22 } else { 5985 }
    $offCode = if ($Transport -eq 'ssh') { 'ssh-off' } else { 'winrm-off' }
    try { $addresses = [System.Net.Dns]::GetHostAddresses($HostName) } catch { throw (New-BridgeError 'unreachable' "name resolution failed: $HostName") }
    $refused = $false
    foreach ($ip in @($addresses | Sort-Object { $_.AddressFamily -ne 'InterNetwork' })) {
        $client = New-Object System.Net.Sockets.TcpClient $ip.AddressFamily
        try {
            if ($client.ConnectAsync($ip, $port).Wait(4000)) { return }
        } catch [System.AggregateException] {
            $refused = $true
        } finally { $client.Close() }
    }
    if ($refused) { throw (New-BridgeError $offCode "tcp $port refused: $HostName") }
    throw (New-BridgeError 'unreachable' "tcp $port timeout: $HostName")
}

function New-Credential($a) {
    if ([string]$a.transport -eq 'ssh') {
        return @{ Host = [string]$a.host; Transport = 'ssh'; User = [string]$a.user; KeyPath = [string]$a.keyPath }
    }
    $sec = ConvertTo-SecureString ([string]$a.password) -AsPlainText -Force
    return @{ Host = [string]$a.host; Transport = 'winrm'; Cred = (New-Object System.Management.Automation.PSCredential ([string]$a.user, $sec)) }
}

function Close-Target {
    if ($script:Target.Session) { Remove-PSSession -Session $script:Target.Session -ErrorAction SilentlyContinue }
    if ($script:Target.CimSession) { Remove-CimSession -CimSession $script:Target.CimSession -ErrorAction SilentlyContinue }
    $script:Target = @{ Local = $true; Session = $null; CimSession = $null; Host = 'localhost' }
}

function Open-RemoteSessions {
    $c = $script:Credential
    $cim = $null
    try {
        if ($c.Transport -eq 'ssh') {
            $s = New-PSSession -HostName $c.Host -UserName $c.User -KeyFilePath $c.KeyPath -ConnectingTimeout 15000 -Options $SshOptions
        } else {
            $opt = New-PSSessionOption -OpenTimeout 15000 -OperationTimeout 120000
            $s = New-PSSession -ComputerName $c.Host -Credential $c.Cred -SessionOption $opt
            $cim = New-CimSession -ComputerName $c.Host -Credential $c.Cred -SessionOption (New-CimSessionOption -Protocol Wsman)
        }
    } catch {
        if ($c.Transport -eq 'ssh') { throw (New-SshSessionError $_.Exception.Message $c.Host $c.User $c.KeyPath) }
        throw (New-BridgeError 'session' $_.Exception.Message)
    }
    $script:Target =@{ Local = $false; Session = $s; CimSession = $cim; Host = $c.Host; Transport = $c.Transport }
}

function Op-Connect($a) {
    Close-Target
    $script:Credential = $null
    if ($a.local) { return @{ local = $true } }
    Test-TargetPort ([string]$a.host) ([string]$a.transport)
    $script:Credential = New-Credential $a
    Open-RemoteSessions
    return @{ local = $false }
}

function Op-Disconnect($a) {
    Close-Target
    $script:Credential = $null
    return @{ local = $true }
}

function Write-RunFiles($a) {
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
    return $dir
}

function Op-ExecStart($a) {
    $dir = Write-RunFiles $a
    $procId = New-TargetProcess ('powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "' + (Join-Path $dir 'wrap.ps1') + '"')
    return @{ dir = $dir; pid = $procId; task = '' }
}

function Start-RunTask($a, [string]$principalKind) {
    $dir = Write-RunFiles $a
    $task = 'RemotePs-' + [string]$a.runId + '-' + [string]$a.index
    $r = Invoke-OnTarget {
        param($dir, $task, $principalKind)
        if ($principalKind -eq 'system') {
            $principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
        } else {
            $user = [string](Get-CimInstance Win32_ComputerSystem).UserName
            if (-not $user) { return @{ noUser = $true } }
            $principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive
        }
        $arg = '-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + (Join-Path $dir 'wrap.ps1') + '"'
        $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument $arg -WorkingDirectory $dir
        $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan)
        Register-ScheduledTask -TaskName $task -Action $action -Principal $principal -Settings $settings -Force | Out-Null
        Start-ScheduledTask -TaskName $task
        return @{ noUser = $false }
    } @($dir, $task, $principalKind)
    if ($r.noUser) { throw (New-BridgeError 'no-user' 'no interactive user is logged on') }
    return @{ dir = $dir; pid = 0; task = $task }
}

function Op-ExecPoll($a) {
    $max = 65536
    $from = if ($null -ne $a.from) { [long]$a.from } else { -1 }
    return Invoke-OnTarget {
        param($dir, $procId, $max, $task, $from, $window)
        function Read-From($path, $from, $toEnd) {
            if (-not (Test-Path -LiteralPath $path)) { return @{ text = ''; next = $from; skipped = 0 } }
            $fs = [System.IO.File]::Open($path, 'Open', 'Read', 'ReadWrite')
            try {
                $len = $fs.Length
                if ($len -le $from) { return @{ text = ''; next = $from; skipped = 0 } }
                $skipped = [Math]::Max(0, $len - $from - $window)
                $start = $from + $skipped
                $fs.Seek($start, 'Begin') | Out-Null
                $buf = New-Object byte[] ($len - $start)
                $n = $fs.Read($buf, 0, $buf.Length)
                $off = 0
                if ($skipped -gt 0) { while ($off -lt $n -and ($buf[$off] -band 0xC0) -eq 0x80) { $off++ } }
                if (-not $toEnd) {
                    $cut = if ($n -gt 0) { [Array]::LastIndexOf($buf, [byte]10, $n - 1) + 1 } else { 0 }
                    if ($cut -gt $off) { $n = $cut }
                    elseif ($n -lt $window) { $n = $off }
                    else {
                        $lead = $n - 1
                        while ($lead -gt $off -and ($buf[$lead] -band 0xC0) -eq 0x80) { $lead-- }
                        $need = if ($buf[$lead] -ge 0xF0) { 4 } elseif ($buf[$lead] -ge 0xE0) { 3 } elseif ($buf[$lead] -ge 0xC0) { 2 } else { 1 }
                        if ($n - $lead -lt $need) { $n = $lead }
                    }
                }
                return @{ text = [System.Text.Encoding]::UTF8.GetString($buf, $off, $n - $off); next = $start + $n; skipped = $skipped + $off }
            } finally { $fs.Close() }
        }
        function Complete-Stream($r) {
            if ($from -ge 0) {
                $s = Read-From (Join-Path $dir 'out.txt') $from $true
                $r.stdout = $s.text
                $r.next = $s.next
                $r.skipped = $s.skipped
            }
            return $r
        }
        function Remove-RunTask($task) {
            if ($task) { Unregister-ScheduledTask -TaskName $task -Confirm:$false -ErrorAction SilentlyContinue }
        }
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
        function New-Done($dir, $max, $exitCode, $stderr) {
            $accountFile = Join-Path $dir 'account.txt'
            $r = @{ state = 'done'; exitCode = $exitCode; stdout = (Read-Tail (Join-Path $dir 'out.txt') $max); stderr = $stderr }
            if (Test-Path -LiteralPath $accountFile) { $r.account = [System.IO.File]::ReadAllText($accountFile).Trim() }
            return $r
        }
        $exitFile = Join-Path $dir 'exit.txt'
        if (Test-Path -LiteralPath $exitFile) {
            Remove-RunTask $task
            return Complete-Stream (New-Done $dir $max ([int]([System.IO.File]::ReadAllText($exitFile).Trim())) (Read-Tail (Join-Path $dir 'err.txt') $max))
        }
        if ($procId -and -not (Get-Process -Id $procId -ErrorAction SilentlyContinue)) {
            Start-Sleep -Milliseconds 300
            if (Test-Path -LiteralPath $exitFile) {
                return Complete-Stream (New-Done $dir $max ([int]([System.IO.File]::ReadAllText($exitFile).Trim())) (Read-Tail (Join-Path $dir 'err.txt') $max))
            }
            return Complete-Stream (New-Done $dir $max -1 'wrapper process exited without exit code')
        }
        if ($from -lt 0) { return @{ state = 'running' } }
        $s = Read-From (Join-Path $dir 'out.txt') $from $false
        return @{ state = 'running'; stdout = $s.text; next = $s.next; skipped = $s.skipped }
    } @([string]$a.dir, [int]$a.pid, $max, [string]$a.task, $from, $(if ($a.window) { [long]$a.window } else { 1048576 }))
}

function Op-ExecCancel($a) {
    Invoke-OnTarget {
        param($procId, $task, $dir)
        if ($task) {
            Stop-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue
            $childFile = Join-Path $dir 'child.pid'
            if (Test-Path -LiteralPath $childFile) { & taskkill.exe /PID ([int](Get-Content -LiteralPath $childFile)) /T /F 2>&1 | Out-Null }
            Unregister-ScheduledTask -TaskName $task -Confirm:$false -ErrorAction SilentlyContinue
        }
        if ($procId) { & taskkill.exe /PID $procId /T /F 2>&1 | Out-Null }
    } @([int]$a.pid, [string]$a.task, [string]$a.dir) | Out-Null
    return @{ cancelled = $true }
}

function Op-BootTime($a) {
    $boot = Invoke-OnTarget { (Get-CimInstance Win32_OperatingSystem).LastBootUpTime.ToUniversalTime() }
    return @{ ms = [long](([DateTime]$boot).ToUniversalTime() - [DateTime]'1970-01-01Z').TotalMilliseconds }
}

function Op-SacState($a) {
    $r = Invoke-OnTarget {
        $v = (Get-ItemProperty -Path 'HKLM:\SYSTEM\CurrentControlSet\Control\CI\Policy' -Name VerifiedAndReputablePolicyState -ErrorAction SilentlyContinue).VerifiedAndReputablePolicyState
        $e = try { [string](Get-MpComputerStatus -ErrorAction Stop).SmartAppControlState } catch { '' }
        @{ value = $v; effective = $e }
    }
    return @{
        value     = $(if ($null -eq $r.value) { $null } else { [int]$r.value })
        effective = $(if ($r.effective) { [string]$r.effective } else { $null })
    }
}

function Op-SacSet($a) {
    if ($script:Target.Local) { throw (New-BridgeError 'local_sac' 'refusing to change Smart App Control on the development PC') }
    $value = $(if ($a.on) { 1 } else { 0 })
    Invoke-OnTarget {
        param($v)
        Set-ItemProperty -Path 'HKLM:\SYSTEM\CurrentControlSet\Control\CI\Policy' -Name VerifiedAndReputablePolicyState -Value $v -Type DWord -ErrorAction Stop
        try { & CiTool.exe --refresh --json 2>&1 | Out-Null } catch { }
    } @($value) | Out-Null
    return Op-SacState $a
}

function Op-Reboot($a) {
    if ($script:Target.Local) { throw (New-BridgeError 'local_reboot' 'refusing to reboot the development PC') }
    Invoke-OnTarget { & shutdown.exe /r /t 5 /c 'Remote PowerShell Commands reboot' 2>&1 | Out-Null } | Out-Null
    return @{ rebooting = $true }
}

function Op-Reconnect($a) {
    if (-not $script:Credential) { throw (New-BridgeError 'not_connected' 'no remote credential to reconnect with') }
    Close-Target
    Test-TargetPort $script:Credential.Host $script:Credential.Transport
    Open-RemoteSessions
    return @{ local = $false }
}

function Op-Snapshot($a) {
    return Invoke-OnTarget {
        param($exe)
        $cs = Get-CimInstance Win32_ComputerSystem
        $bios = Get-CimInstance Win32_BIOS
        $prod = Get-CimInstance Win32_ComputerSystemProduct
        $os = Get-CimInstance Win32_OperatingSystem
        try {
            $v = (Get-ItemProperty -Path 'HKLM:\SYSTEM\CurrentControlSet\Control\SecureBoot\State' -ErrorAction Stop).UEFISecureBootEnabled
            $sb = if ($v -eq 1) { 'On' } else { 'Off' }
        } catch { $sb = 'Unsupported' }
        $r = [ordered]@{
            manufacturer = [string]$cs.Manufacturer
            model        = [string]$cs.Model
            serial       = [string]$bios.SerialNumber
            biosVersion  = [string]$bios.SMBIOSBIOSVersion
            uuid         = [string]$prod.UUID
            secureBoot   = $sb
            osName       = [string]$os.Caption
            osBuild      = [string]$os.Version
        }
        if ($exe -and (Test-Path -LiteralPath $exe -PathType Leaf)) { $r.fileVersion = [string](Get-Item -LiteralPath $exe).VersionInfo.FileVersion }
        return $r
    } @([string]$a.exePath)
}

function Op-Collect($a) {
    $remoteZip = Invoke-OnTarget {
        param($source)
        if (-not (Test-Path -LiteralPath $source)) { return @{ missing = $true } }
        $tmp = Join-Path $env:TEMP ('remote-ps-collect-' + [guid]::NewGuid().ToString('N'))
        $data = Join-Path $tmp 'data'
        New-Item -ItemType Directory -Path $data -Force | Out-Null
        Get-ChildItem -LiteralPath $source -Force | Copy-Item -Destination $data -Recurse -Force
        Add-Type -AssemblyName System.IO.Compression.FileSystem
        $zip = Join-Path $tmp 'out.zip'
        [System.IO.Compression.ZipFile]::CreateFromDirectory($data, $zip)
        return @{ missing = $false; zip = $zip; tmp = $tmp; files = @(Get-ChildItem -LiteralPath $data -Recurse -File).Count }
    } @([string]$a.source)
    if ($remoteZip.missing) { throw (New-BridgeError 'not_found' "collect source not found: $($a.source)") }
    $localDir = [string]$a.localDir
    if (-not (Test-Path -LiteralPath $localDir)) { New-Item -ItemType Directory -Path $localDir -Force | Out-Null }
    $local = Join-Path $localDir ([string]$a.name)
    if ($script:Target.Local) { Copy-Item -LiteralPath $remoteZip.zip -Destination $local -Force }
    else { Copy-Item -LiteralPath $remoteZip.zip -Destination $local -Force -FromSession $script:Target.Session }
    Invoke-OnTarget { param($tmp) Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue } @($remoteZip.tmp) | Out-Null
    return @{ zip = $local; files = $remoteZip.files }
}

$HashFileBlock = {
    param($path)
    $sha = [System.Security.Cryptography.SHA256]::Create()
    $fs = [System.IO.File]::OpenRead($path)
    try { return [BitConverter]::ToString($sha.ComputeHash($fs)).Replace('-', '') } finally { $fs.Close(); $sha.Dispose() }
}

function Get-HashMap([string]$Root) {
    $map = @{}
    $prefix = (Resolve-Path -LiteralPath $Root).ProviderPath.TrimEnd('\') + '\'
    Get-ChildItem -LiteralPath $Root -Recurse -File -Force | ForEach-Object {
        $map[$_.FullName.Substring($prefix.Length)] = & $HashFileBlock $_.FullName
    }
    return $map
}

function Compare-Trees([string]$Source, [string]$Dest) {
    $local = Get-HashMap $Source
    $remote = Invoke-OnTarget {
        param($dest, $paths, $hashText)
        $hash = [scriptblock]::Create($hashText)
        $r = @{}
        foreach ($p in $paths) {
            $full = Join-Path $dest $p
            if (Test-Path -LiteralPath $full -PathType Leaf) { $r[$p] = & $hash $full } else { $r[$p] = $null }
        }
        return $r
    } @($Dest, [string[]]@($local.Keys), $HashFileBlock.ToString())
    $mismatches = @()
    foreach ($p in ($local.Keys | Sort-Object)) {
        $h = $remote[$p]
        if ($null -eq $h) { $mismatches += @{ path = $p.Replace('\', '/'); reason = 'missing' } }
        elseif ($h -ne $local[$p]) { $mismatches += @{ path = $p.Replace('\', '/'); reason = 'hash' } }
    }
    return @{ files = $local.Count; mismatches = @($mismatches) }
}

function Get-ExtraStreams([string]$Path) {
    try { return @(Get-Item -LiteralPath $Path -Stream * | Where-Object { $_.Stream -ne ':$DATA' }) } catch { return @() }
}

function Send-FileToSession([string]$Path, [string]$Dest) {
    $streams = Get-ExtraStreams $Path
    if (-not $streams.Count) { Copy-Item -LiteralPath $Path -Destination $Dest -Force -ToSession $script:Target.Session; return }
    $src = Get-Item -LiteralPath $Path -Force
    $tmp = Join-Path $env:TEMP ('remote-ps-upload-' + [guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $tmp -Force | Out-Null
    try {
        $plain = Join-Path $tmp $src.Name
        $in = [System.IO.File]::OpenRead($Path)
        try {
            $out = [System.IO.File]::Create($plain)
            try { $in.CopyTo($out) } finally { $out.Close() }
        } finally { $in.Close() }
        (Get-Item -LiteralPath $plain).LastWriteTimeUtc = $src.LastWriteTimeUtc
        Copy-Item -LiteralPath $plain -Destination $Dest -Force -ToSession $script:Target.Session
        $read = if ($PSVersionTable.PSVersion.Major -ge 6) { @{ AsByteStream = $true } } else { @{ Encoding = 'Byte' } }
        $data = @($streams | ForEach-Object {
            $b = Get-Content -LiteralPath $Path -Stream $_.Stream -Raw @read
            @{ name = $_.Stream; b64 = $(if ($null -eq $b) { '' } else { [Convert]::ToBase64String([byte[]]$b) }) }
        })
        Invoke-Command -Session $script:Target.Session -ArgumentList $Dest, $src.Name, $data -ScriptBlock {
            param($dest, $leaf, $streams)
            $target = if (Test-Path -LiteralPath $dest -PathType Container) { Join-Path $dest $leaf } else { $dest }
            $write = if ($PSVersionTable.PSVersion.Major -ge 6) { @{ AsByteStream = $true } } else { @{ Encoding = 'Byte' } }
            foreach ($s in $streams) { Set-Content -LiteralPath $target -Stream $s.name -Value ([Convert]::FromBase64String($s.b64)) @write }
        } | Out-Null
    } finally { Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue }
}

function Send-DirPerFile([string]$Path, [string]$Dest) {
    $target = Invoke-Command -Session $script:Target.Session -ArgumentList $Dest, (Split-Path -Leaf $Path) -ScriptBlock {
        param($d, $leaf)
        $t = if (Test-Path -LiteralPath $d -PathType Container) { Join-Path $d $leaf } else { $d }
        New-Item -ItemType Directory -Path $t -Force | Out-Null
        $t
    }
    foreach ($c in Get-ChildItem -LiteralPath $Path -Force) {
        if ($c.PSIsContainer) { Send-DirPerFile $c.FullName $target } else { Send-FileToSession $c.FullName $target }
    }
}

function Send-ToSession([string]$Path, [string]$Dest) {
    if (-not (Test-Path -LiteralPath $Path -PathType Container)) { Send-FileToSession $Path $Dest; return }
    $withStreams = @(Get-ChildItem -LiteralPath $Path -Recurse -File -Force | Where-Object { (Get-ExtraStreams $_.FullName).Count })
    if ($withStreams.Count) { Send-DirPerFile $Path $Dest }
    else { Copy-Item -LiteralPath $Path -Destination $Dest -Recurse -Force -ToSession $script:Target.Session }
}

function Op-Copy($a) {
    $src = [string]$a.source
    $dest = [string]$a.dest
    if (-not (Test-Path -LiteralPath $src -PathType Container)) { throw (New-BridgeError 'not_found' "source folder not found: $src") }
    Invoke-OnTarget { param($d) if (-not (Test-Path -LiteralPath $d)) { New-Item -ItemType Directory -Path $d -Force | Out-Null } } @($dest) | Out-Null
    $items = Get-ChildItem -LiteralPath $src -Force
    foreach ($item in $items) {
        if ($script:Target.Local) { Copy-Item -LiteralPath $item.FullName -Destination $dest -Recurse -Force }
        else { Send-ToSession $item.FullName $dest }
    }
    return Compare-Trees $src $dest
}

function Op-Verify($a) {
    return Compare-Trees ([string]$a.source) ([string]$a.dest)
}

function Op-FilesList($a) {
    $epoch = [DateTime]'1970-01-01Z'
    return ,@(Invoke-OnTarget {
        param($path)
        if (-not (Test-Path -LiteralPath $path -PathType Container)) { return @{ __missing = $true } }
        Get-ChildItem -LiteralPath $path -Force | ForEach-Object {
            @{ name = $_.Name; dir = $_.PSIsContainer; size = $(if ($_.PSIsContainer) { 0 } else { $_.Length }); modified = $_.LastWriteTimeUtc }
        }
    } @([string]$a.path) | ForEach-Object {
        if ($_.__missing) { throw (New-BridgeError 'not_found' "folder not found: $($a.path)") }
        @{ name = $_.name; dir = [bool]$_.dir; size = [long]$_.size; modified = [long](([DateTime]$_.modified).ToUniversalTime() - $epoch).TotalMilliseconds }
    })
}

function Op-FilesMkdir($a) {
    Invoke-OnTarget { param($p) New-Item -ItemType Directory -Path $p -Force | Out-Null } @([string]$a.path) | Out-Null
    return @{ ok = $true }
}

function Op-FilesRemove($a) {
    Invoke-OnTarget { param($p) if (Test-Path -LiteralPath $p) { Remove-Item -LiteralPath $p -Recurse -Force } } @([string]$a.path) | Out-Null
    return @{ ok = $true }
}

function Op-FilesMkdirs($a) {
    Invoke-OnTarget { param($paths) foreach ($p in $paths) { if (-not (Test-Path -LiteralPath $p -PathType Container)) { New-Item -ItemType Directory -Path $p -Force | Out-Null } } } @(, [string[]]@($a.paths)) | Out-Null
    return @{ ok = $true }
}

function Op-FilesUpload($a) {
    $remote = [string]$a.remote
    if (-not $a.skipParent) {
        Invoke-OnTarget { param($p) $d = Split-Path -Parent $p; if ($d -and -not (Test-Path -LiteralPath $d)) { New-Item -ItemType Directory -Path $d -Force | Out-Null } } @($remote) | Out-Null
    }
    if ($script:Target.Local) { Copy-Item -LiteralPath ([string]$a.local) -Destination $remote -Recurse -Force }
    else { Send-ToSession ([string]$a.local) $remote }
    return @{ ok = $true }
}

function Op-FilesDownload($a) {
    $local = [string]$a.local
    $dir = Split-Path -Parent $local
    if ($dir -and -not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
    if ($script:Target.Local) { Copy-Item -LiteralPath ([string]$a.remote) -Destination $local -Recurse -Force }
    else { Copy-Item -LiteralPath ([string]$a.remote) -Destination $local -Recurse -Force -FromSession $script:Target.Session }
    return @{ ok = $true }
}

function Op-LogsTail($a) {
    return Invoke-OnTarget {
        param($path, $offset, $cap)
        if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { return @{ exists = $false; offset = 0; text = ''; reset = $false } }
        $fs = [System.IO.File]::Open($path, 'Open', 'Read', 'ReadWrite')
        try {
            $len = $fs.Length
            $head = New-Object byte[] ([Math]::Min(3, $len))
            [void]$fs.Read($head, 0, $head.Length)
            $utf16 = $head.Length -ge 2 -and $head[0] -eq 0xFF -and $head[1] -eq 0xFE
            $bom = if ($utf16) { 2 } elseif ($head.Length -ge 3 -and $head[0] -eq 0xEF -and $head[1] -eq 0xBB -and $head[2] -eq 0xBF) { 3 } else { 0 }
            $reset = $false
            if ($offset -gt $len) { $offset = 0; $reset = $true }
            if ($offset -lt $bom) { $offset = $bom }
            $count = [Math]::Min($cap, $len - $offset)
            $buf = New-Object byte[] $count
            $fs.Seek($offset, 'Begin') | Out-Null
            $read = 0
            while ($read -lt $count) { $n = $fs.Read($buf, $read, $count - $read); if ($n -le 0) { break }; $read += $n }
            $last = -1
            if ($utf16) {
                for ($i = $read - 2; $i -ge 0; $i--) { if ($buf[$i] -eq 0x0A -and $buf[$i + 1] -eq 0 -and ($i % 2) -eq 0) { $last = $i + 1; break } }
                $enc = [System.Text.Encoding]::Unicode
            } else {
                for ($i = $read - 1; $i -ge 0; $i--) { if ($buf[$i] -eq 0x0A) { $last = $i; break } }
                $enc = New-Object System.Text.UTF8Encoding $false, $true
            }
            if ($last -lt 0) { return @{ exists = $true; offset = $offset; text = ''; reset = $reset } }
            try { $text = $enc.GetString($buf, 0, $last + 1) } catch { $text = [System.Text.Encoding]::Default.GetString($buf, 0, $last + 1) }
            return @{ exists = $true; offset = $offset + $last + 1; text = $text; reset = $reset }
        } finally { $fs.Close() }
    } @([string]$a.path, [long]$a.offset, 262144)
}

function Op-LogsEvents($a) {
    $epoch = [DateTime]'1970-01-01Z'
    $since = $epoch.AddMilliseconds([double]$a.sinceMs).ToLocalTime()
    $rows = Invoke-OnTarget {
        param($logName, $since, $max)
        try {
            Get-WinEvent -FilterHashtable @{ LogName = $logName; StartTime = $since } -MaxEvents $max -ErrorAction Stop |
                ForEach-Object { @{ time = $_.TimeCreated.ToUniversalTime(); level = [string]$_.LevelDisplayName; id = $_.Id; provider = [string]$_.ProviderName; message = [string]$_.Message } }
        } catch {
            if ($_.FullyQualifiedErrorId -like 'NoMatchingEventsFound*') { return }
            throw
        }
    } @([string]$a.logName, $since, [int]$a.max)
    return ,@($rows | ForEach-Object {
        @{ time = [long](([DateTime]$_.time).ToUniversalTime() - $epoch).TotalMilliseconds; level = $_.level; id = [int]$_.id; provider = $_.provider; message = $_.message }
    })
}

$script:Console = $null

function Close-Console {
    if ($script:Console) {
        try { $script:Console.Pipe.Dispose() } catch {}
        try { $script:Console.Runspace.Dispose() } catch {}
    }
    $script:Console = $null
}

function Get-ConsolePrompt {
    $c = $script:Console
    $ps = [PowerShell]::Create()
    $ps.Runspace = $c.Runspace
    $cwd = [string]($ps.AddScript('(Get-Location).Path').Invoke() | Select-Object -First 1)
    $ps.Dispose()
    $prefix = if ($c.Host -ne 'localhost') { "[$($c.Host)]: " } else { '' }
    return "${prefix}PS $cwd> "
}

function Op-ConsoleOpen($a) {
    Close-Console
    if ($a.local) {
        $rs = [runspacefactory]::CreateRunspace()
        $hostName = 'localhost'
    } elseif ([string]$a.transport -eq 'ssh') {
        Test-TargetPort ([string]$a.host) 'ssh'
        $info = New-Object System.Management.Automation.Runspaces.SSHConnectionInfo ([string]$a.user), ([string]$a.host), ([string]$a.keyPath), 22, 'powershell', 15000, $SshOptions
        $rs = [runspacefactory]::CreateRunspace($info)
        $hostName = [string]$a.host
    } else {
        $sec = ConvertTo-SecureString ([string]$a.password) -AsPlainText -Force
        $cred = New-Object System.Management.Automation.PSCredential ([string]$a.user, $sec)
        $uri = [uri]('http://' + [string]$a.host + ':5985/wsman')
        $info = New-Object System.Management.Automation.Runspaces.WSManConnectionInfo $uri, 'http://schemas.microsoft.com/powershell/Microsoft.PowerShell', $cred
        $rs = [runspacefactory]::CreateRunspace($info)
        $hostName = [string]$a.host
    }
    try { $rs.Open() } catch {
        if (-not $a.local -and [string]$a.transport -eq 'ssh') { throw (New-SshSessionError $_.Exception.Message ([string]$a.host) ([string]$a.user) ([string]$a.keyPath)) }
        throw (New-BridgeError 'session' $_.Exception.Message)
    }
    $script:Console = @{ Runspace = $rs; Pipe = $null; Async = $null; Host = $hostName; Stopped = $false }
    return @{ prompt = (Get-ConsolePrompt) }
}

function Op-ConsoleStart($a) {
    $c = $script:Console
    if (-not $c) { throw (New-BridgeError 'no_console' 'console is not open') }
    if ($c.Async -and -not $c.Async.IsCompleted) { throw (New-BridgeError 'busy' 'a command is still running') }
    if ($c.Pipe) { $c.Pipe.Dispose() }
    $ps = [PowerShell]::Create()
    $ps.Runspace = $c.Runspace
    [void]$ps.AddScript([string]$a.code)
    foreach ($stream in 'Information', 'Warning', 'Verbose') { $ps.Commands.Commands[0].MergeMyResults($stream, 'Output') }
    [void]$ps.AddCommand('Out-String').AddParameter('Stream').AddParameter('Width', 220)
    $c.Pipe = $ps
    $c.Out = New-Object 'System.Management.Automation.PSDataCollection[psobject]'
    $c.Stopped = $false
    $c.Async = $ps.BeginInvoke([System.Management.Automation.PSDataCollection[psobject]]$null, $c.Out)
    return @{ started = $true }
}

function Read-ConsoleOutput($c) {
    $items = $c.Out.ReadAll()
    if ($items.Count -eq 0) { return '' }
    return (@($items | ForEach-Object { [string]$_ }) -join "`r`n") + "`r`n"
}

function Op-ConsolePoll($a) {
    $c = $script:Console
    if (-not $c -or -not $c.Pipe) { throw (New-BridgeError 'no_console' 'console is not open') }
    if (-not $c.Async.IsCompleted) { return @{ state = 'running'; output = (Read-ConsoleOutput $c) } }
    try { [void]$c.Pipe.EndInvoke($c.Async) } catch { if (-not $c.Stopped) { $c.Pipe.Streams.Error.Add((New-Object System.Management.Automation.ErrorRecord $_.Exception, 'Invoke', 'NotSpecified', $null)) } }
    $errors = @($c.Pipe.Streams.Error | ForEach-Object { ($_ | Out-String).Trim() }) -join "`n"
    $c.Async = $null
    return @{ state = 'done'; output = (Read-ConsoleOutput $c); error = $errors; stopped = $c.Stopped; prompt = (Get-ConsolePrompt) }
}

function Op-ConsoleStop($a) {
    $c = $script:Console
    if ($c -and $c.Pipe -and $c.Async -and -not $c.Async.IsCompleted) {
        $c.Stopped = $true
        $null = $c.Pipe.BeginStop($null, $null)
    }
    return @{ stopping = $true }
}

function Op-ConsoleClose($a) {
    Close-Console
    return @{ closed = $true }
}

$Ops = @{
    'exec.startUser' = { param($a) Start-RunTask $a 'user' }
    'exec.startSystem' = { param($a) Start-RunTask $a 'system' }
    'boot.time'      = { param($a) Op-BootTime $a }
    'reboot'         = { param($a) Op-Reboot $a }
    'sac.state'      = { param($a) Op-SacState $a }
    'sac.set'        = { param($a) Op-SacSet $a }
    'reconnect'      = { param($a) Op-Reconnect $a }
    'snapshot'       = { param($a) Op-Snapshot $a }
    'collect'        = { param($a) Op-Collect $a }
    'logs.tail'      = { param($a) Op-LogsTail $a }
    'logs.events'    = { param($a) Op-LogsEvents $a }
    'console.open'   = { param($a) Op-ConsoleOpen $a }
    'console.start'  = { param($a) Op-ConsoleStart $a }
    'console.poll'   = { param($a) Op-ConsolePoll $a }
    'console.stop'   = { param($a) Op-ConsoleStop $a }
    'console.close'  = { param($a) Op-ConsoleClose $a }
    'copy'           = { param($a) Op-Copy $a }
    'verify'         = { param($a) Op-Verify $a }
    'files.list'     = { param($a) Op-FilesList $a }
    'files.mkdir'    = { param($a) Op-FilesMkdir $a }
    'files.remove'   = { param($a) Op-FilesRemove $a }
    'files.upload'   = { param($a) Op-FilesUpload $a }
    'files.mkdirs'   = { param($a) Op-FilesMkdirs $a }
    'files.download' = { param($a) Op-FilesDownload $a }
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
