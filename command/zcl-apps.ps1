# ZCL: removes, updates or blocks the applications that IT approved for THIS computer in the Command Centre (Apps and Security).
# Runs as SYSTEM every hour, started by install-glpi-agent.cmd. Works on Windows 7 and later (PowerShell 2).
# Safety: the list must carry the office server's signature and be fresh, name this computer and an application that is installed here.
# Servers are never touched, and the applications in $Never are never removed or blocked (every Microsoft and Adobe product, Sage and Tally: Kenny, 30 Dec). What happened is in C:\Windows\Temp\zcl-apps.log
param([string]$Dir = (Split-Path -Parent $MyInvocation.MyCommand.Path))
$ErrorActionPreference = 'Stop'
$Never = 'microsoft|adobe|acrobat|kaspersky|check ?point|endpoint security|\btally|\bsage\b|glpi|\.net (framework|runtime|host|sdk|core)|windows desktop runtime|visual c\+\+|driver|chipset|firmware|bios|windows (sdk|defender|update)|microsoft update|edge webview|bitlocker|symantec|sql server'
$Key = 'HKLM:\SOFTWARE\ZCL\Apps'

function Log($t) { Add-Content -Path "$env:SystemRoot\Temp\zcl-apps.log" -Value ((Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + '  ' + $t) }
function Is-Server { (Get-WmiObject Win32_OperatingSystem).ProductType -ne 1 }
function Get-Bytes($u) { $w = New-Object Net.WebClient; $w.Proxy = $null; , $w.DownloadData($u) }
function Tell($id, $code) { try { [void](Get-Bytes "$Server/r/$id/$code") } catch {} }
function Unix-Now { [int64]([DateTime]::UtcNow - (New-Object DateTime 1970, 1, 1)).TotalSeconds }

# The first line of the file is the signature of everything after it. Returns the jobs, or nothing when anything is off
function Read-Jobs([byte[]]$raw, [string]$xml, [string[]]$pc, [int64]$now) {
  $n = [Array]::IndexOf($raw, [byte]10); if ($n -lt 100) { throw 'The list is not complete.' }
  $sig = [Convert]::FromBase64String([Text.Encoding]::ASCII.GetString($raw, 0, $n).Trim())
  $body = New-Object byte[] ($raw.Length - $n - 1); [Array]::Copy($raw, $n + 1, $body, 0, $body.Length)
  $csp = New-Object Security.Cryptography.CspParameters 24; $csp.Flags = 'UseMachineKeyStore'
  $rsa = New-Object Security.Cryptography.RSACryptoServiceProvider $csp; $rsa.PersistKeyInCsp = $false; $rsa.FromXmlString($xml)
  if (-not $rsa.VerifyData($body, '2.16.840.1.101.3.4.2.1', $sig)) { throw 'The signature on the list is wrong. Nothing was done.' }
  $l = [Text.Encoding]::UTF8.GetString($body) -split "`n"
  if ($l[0] -notmatch '^zcl-apps\t(\d+)$') { throw 'The list has an unknown format.' }
  if ([Math]::Abs($now - [int64]$matches[1]) -gt 10800) { throw 'The list is too old (or the clock is wrong). Nothing was done.' }
  $l | Select-Object -Skip 1 | ForEach-Object { $f = $_ -split "`t"; if (($f.Count -eq 3 -or ($f.Count -eq 4 -and ($f[3] -eq 'update' -or $f[3] -eq 'block'))) -and $f[0] -match '^[0-9a-f-]{36}$' -and $pc -contains $f[1]) { New-Object PSObject -Property @{ id = $f[0]; app = $f[2].Trim(); update = ($f.Count -eq 4 -and $f[3] -eq 'update'); block = ($f.Count -eq 4 -and $f[3] -eq 'block') } } }
}

# Applications installed for the whole computer, from the same place as "Programs and Features"
function Get-Installed {
  foreach ($r in 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall', 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall') {
    if (Test-Path $r) { Get-ChildItem $r | ForEach-Object { $p = Get-ItemProperty $_.PSPath; if ($p.DisplayName) {
      New-Object PSObject -Property @{ name = ([string]$p.DisplayName).Trim(); key = $_.PSChildName; msi = ($p.WindowsInstaller -eq 1); ver = [string]$p.DisplayVersion; wow = ($r -match 'WOW6432Node'); quiet = [string]$p.QuietUninstallString; cmd = [string]$p.UninstallString; loc = [string]$p.InstallLocation; icon = [string]$p.DisplayIcon } } } }
  }
}
# "C:\Program Files\X\un.exe" -a   or the same without quotes -> program and arguments
function Split-Command($s) {
  if ($s -match '^\s*"([^"]+)"\s*(.*)$') { return @($matches[1], $matches[2]) }
  if ($s -match '^\s*(.+?\.exe)(?=\s|$)\s*(.*)$') { return @($matches[1], $matches[2]) }
}
# Only programs in folders that ordinary users can't write to may be started with full rights
function Is-Safe($exe) { if ($exe -match '\.\.|/') { return $false }; foreach ($d in $env:ProgramFiles, ${env:ProgramFiles(x86)}, $env:ProgramW6432, "$env:ProgramData\Package Cache") { if ($d -and $exe.StartsWith("$d\", 'OrdinalIgnoreCase')) { return $true } }; $false }
function Is-Nsis($exe) { $s = [IO.File]::OpenRead($exe); try { $b = New-Object byte[] ([Math]::Min($s.Length, 1MB)); [void]$s.Read($b, 0, $b.Length); [Text.Encoding]::ASCII.GetString($b).Contains('Nullsoft') } finally { $s.Close() } }

# How to remove it without anyone clicking. Nothing is returned when no such way is known: then a person does it
function Get-Quiet($a) {
  if ($a.msi -and $a.key -match '^\{[0-9A-F-]{36}\}$') { return @("$env:SystemRoot\System32\msiexec.exe", "/x $($a.key) /qn /norestart") }
  if ($a.quiet) { $c = Split-Command $a.quiet; if ($c -and (Is-Safe $c[0]) -and (Test-Path -LiteralPath $c[0])) { return $c } }
  $c = Split-Command $a.cmd
  if (-not $c -or -not (Is-Safe $c[0]) -or -not (Test-Path -LiteralPath $c[0])) { return }
  if ((Split-Path -Leaf $c[0]) -match '^unins\d{3}\.exe$') { return @($c[0], '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART') }
  if (Is-Nsis $c[0]) { return @($c[0], ('/S ' + $c[1]).Trim()) }
}
function Start-Quiet($c) {
  $p = if ($c[1]) { Start-Process -FilePath $c[0] -ArgumentList $c[1] -WindowStyle Hidden -PassThru } else { Start-Process -FilePath $c[0] -WindowStyle Hidden -PassThru }
  if (-not $p.WaitForExit(600000)) { $p.Kill(); Log 'Took longer than 10 minutes and was stopped.' }
}
function Tries($id) { if (Test-Path $Key) { [int](Get-ItemProperty $Key).$id } else { 0 } }
function Set-Tries($id, $n) { if (-not (Test-Path $Key)) { [void](New-Item $Key -Force) }; Set-ItemProperty $Key $id $n }

# ---------- Blocking (31 Dec 2026) ----------
# A blocked app can't be opened: a Windows "software restriction" rule refuses every program in its own folder, and copies already running are closed.
# Only the folder that belongs to that app is used, never Program Files itself, Windows or a shared folder. The rules this script made are listed under $Blocks,
# so Undo in the Command Centre takes exactly those away again. With no folder of its own (for example an app installed for one user only), a person does it.
$Safer = 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\Safer\CodeIdentifiers'
$Blocks = 'HKLM:\SOFTWARE\ZCL\Apps\Blocks'
$Shared = '^(common files|microsoft.*|windows.*|internet explorer|package cache|reference assemblies|dotnet|msbuild|installshield.*|installer|uninstall information|modifiablewindowsapps|windowsapps|kaspersky.*|checkpoint|check point|glpi.*|tally.*|sage.*|adobe.*|wazuh.*|ossec.*)$'
function Under($x, $d) { $x = ([string]$x).Trim().Trim('"').TrimEnd('\'); $x -and ("$x\").StartsWith("$d\", 'OrdinalIgnoreCase') }
function Own-Folder($a, $all) {
  $c = @(); if ($a.loc) { $c += $a.loc }
  if ($a.icon) { $i = ($a.icon -split ',')[0].Trim().Trim('"'); if ($i -match '\.exe$') { $c += Split-Path -Parent $i } }
  foreach ($d in $c) {
    $d = $d.Trim().Trim('"').TrimEnd('\'); if (-not $d -or $d -match '\.\.|/|%' -or -not (Test-Path -LiteralPath $d -PathType Container)) { continue }
    foreach ($r in $env:ProgramFiles, ${env:ProgramFiles(x86)}, $env:ProgramW6432, $env:ProgramData) {
      if (-not $r -or -not $d.StartsWith("$r\", 'OrdinalIgnoreCase')) { continue }
      if ($d.Substring($r.Length + 1).Split('\')[0] -match $Shared) { break }
      # Never a folder that also holds another app, such as a maker's folder with several products in it
      if ($all | Where-Object { $_.name -ne $a.name -and ((Under $_.loc $d) -or (Under ($(if ($_.icon -match '\.exe') { Split-Path -Parent (($_.icon -split ',')[0].Trim().Trim('"')) })) $d)) }) { break }
      return $d
    }
  }
}
function Safer-Ready {
  if ((Test-Path $Safer) -and $null -ne (Get-ItemProperty $Safer).DefaultLevel) { return } # a rule set that someone else made is left as it is
  if (-not (Test-Path $Safer)) { [void](New-Item $Safer -Force) }
  # Everything runs as usual (262144 = unrestricted), except what a rule names
  [void](New-ItemProperty $Safer DefaultLevel -Value 262144 -PropertyType DWord -Force); [void](New-ItemProperty $Safer TransparentEnabled -Value 1 -PropertyType DWord -Force)
  [void](New-ItemProperty $Safer PolicyScope -Value 0 -PropertyType DWord -Force)
  [void](New-ItemProperty $Safer ExecutableTypes -Value @('ADE', 'ADP', 'BAS', 'BAT', 'CHM', 'CMD', 'COM', 'CPL', 'CRT', 'EXE', 'HLP', 'HTA', 'INF', 'INS', 'ISP', 'MDB', 'MDE', 'MSC', 'MSP', 'MST', 'OCX', 'PCD', 'PIF', 'REG', 'SCR', 'SHS', 'URL', 'VB', 'WSC') -PropertyType MultiString -Force)
}
# Windows 11 (22H2 and later) comes with a leftover AppLocker count that makes it ignore these rules. Set to 0 they work again, after a restart.
# Left alone when somebody really uses AppLocker
function Safer-Heard {
  $g = 'HKLM:\SYSTEM\CurrentControlSet\Control\Srp\Gp'; $v2 = 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\SrpV2'
  if (-not (Test-Path $g) -or -not (Get-ItemProperty $g).RuleCount) { return }
  if ((Test-Path $v2) -and @(Get-ChildItem $v2 -Recurse | Where-Object { $_.PSChildName -match '^[0-9a-f-]{36}$' }).Count) { Log 'AppLocker is in use here, so blocks may not work.'; return }
  Set-ItemProperty $g RuleCount 0; Log 'Windows was ignoring blocks. Corrected: they work after the next restart.'
}
function Block-Rule($id) { if (Test-Path $Blocks) { [string](Get-ItemProperty $Blocks).$id } else { '' } }
function Do-Block($j) {
  if ($j.app -match $Never) { Log "$($j.app): always allowed, not blocked."; Tell $j.id 'protected'; return }
  Safer-Heard
  $g = Block-Rule $j.id; if ($g -and (Test-Path "$Safer\0\Paths\$g")) { return } # done before
  $all = @(Get-Installed); $a = @($all | Where-Object { $_.name -eq $j.app })
  if (-not $a) { Log "$($j.app): not installed for the whole computer, so not blocked."; Tell $j.id 'manual'; return }
  $d = Own-Folder $a[0] $all; if (-not $d) { Log "$($j.app): no folder of its own found, so not blocked."; Tell $j.id 'manual'; return }
  Safer-Ready; $g = '{' + [guid]::NewGuid().ToString() + '}'; $k = "$Safer\0\Paths\$g"
  [void](New-Item $k -Force); [void](New-ItemProperty $k ItemData -Value $d -PropertyType ExpandString -Force); [void](New-ItemProperty $k SaferFlags -Value 0 -PropertyType DWord -Force)
  [void](New-ItemProperty $k Description -Value "ZCL Command Centre: $($j.app)" -PropertyType String -Force)
  if (-not (Test-Path $Blocks)) { [void](New-Item $Blocks -Force) }; Set-ItemProperty $Blocks $j.id $g
  Get-Process | ForEach-Object { try { $x = $_.Path; if ($x -and $x.StartsWith("$d\", 'OrdinalIgnoreCase')) { $_.Kill() } } catch {} }
  Log "$($j.app): blocked, nothing in $d can be opened."; Tell $j.id 'ok'
}
# Blocks that IT took back (Undo or Let it stay) are lifted. Only called with a list whose signature was checked
function Lift-Blocks($jobs) {
  if (-not (Test-Path $Blocks)) { return }
  $keep = @($jobs | Where-Object { $_ -and $_.block } | ForEach-Object { $_.id })
  (Get-Item $Blocks).GetValueNames() | Where-Object { $_ -match '^[0-9a-f-]{36}$' -and $keep -notcontains $_ } | ForEach-Object {
    $g = [string](Get-ItemProperty $Blocks).$_
    if ($g -match '^\{[0-9a-f-]{36}\}$' -and (Test-Path "$Safer\0\Paths\$g")) { Remove-Item "$Safer\0\Paths\$g" -Recurse -Force; Log "Block lifted ($g)." }
    Remove-ItemProperty $Blocks $_
  }
}

function Do-Job($j) {
  $a = @(Get-Installed | Where-Object { $_.name -eq $j.app })
  if ($j.app -match $Never) { Log "$($j.app): protected, left alone."; Tell $j.id 'protected'; return $false }
  if (-not $a) { if ((Tries $j.id) -gt 0) { Tell $j.id 'ok' } else { Log "$($j.app): not installed for the whole computer."; Tell $j.id 'manual' }; return $false }
  $n = Tries $j.id; if ($n -ge 3) { Tell $j.id 'failed'; return $false }
  foreach ($x in $a) {
    $c = Get-Quiet $x; if (-not $c) { Log "$($j.app): no silent way to remove it."; Tell $j.id 'manual'; return $false }
    Set-Tries $j.id ($n + 1); Log "$($j.app): removing with $($c[0]) $($c[1])"
    try { Start-Quiet $c } catch { Log "$($j.app): $($_.Exception.Message)" }
  }
  # Some uninstallers carry on in the background after the first program ends
  for ($i = 0; $i -lt 24; $i++) { if (-not (Get-Installed | Where-Object { $_.name -eq $j.app })) { Log "$($j.app): removed."; Tell $j.id 'ok'; return $true }; Start-Sleep -Seconds 5 }
  Log "$($j.app): still there after try $($n + 1) of 3."; if ($n -ge 2) { Tell $j.id 'failed' }; $false
}

# ---------- Updating ----------
# Where the maker keeps the newest version, who must have signed it, and how to install it quietly. Nothing else can be updated
function Get-Source($a) {
  $msi = '/i "{0}" /qn /norestart'
  if ($a.name -eq 'Google Chrome') { return @{ url = 'https://dl.google.com/dl/chrome/install/googlechromestandaloneenterprise64.msi'; by = 'Google LLC'; args = $msi } }
  if ($a.name -cmatch '^Mozilla (Firefox|Thunderbird) \((x64|x86) ([a-zA-Z-]{2,10})\)$') { $os = if ($matches[2] -eq 'x64') { 'win64' } else { 'win' }; $p = $matches[1].ToLower(); return @{ url = "https://download.mozilla.org/?product=$p-latest-ssl&os=$os&lang=$($matches[3])"; by = 'Mozilla Corporation'; args = '/S'; busy = $p } }
  if ($a.name -match '^Zoom Workplace( \((64-bit|x64)\))?$') { $q = if ($a.wow) { '' } else { '?archType=x64' }; return @{ url = "https://zoom.us/client/latest/ZoomInstallerFull.msi$q"; by = 'Zoom Communications, Inc.'; args = $msi; busy = 'Zoom' } }
  if ($a.name -match '^Microsoft (Windows Desktop Runtime|\.NET (Runtime|Host|Host FX Resolver)) - (8|9|10)\.0\.\d+ \(x64\)$') { return @{ url = "https://aka.ms/dotnet/$($matches[3]).0/windowsdesktop-runtime-win-x64.exe"; by = 'Microsoft Corporation'; args = '/install /quiet /norestart' } }
  if ($a.name -match '^Microsoft Edge( WebView2 Runtime)?$') { return @{ edge = $true } }
}
# Signed by exactly that maker, and Windows trusts the signature
function Is-SignedBy($f, $by) { $s = Get-AuthenticodeSignature -FilePath $f; if ("$($s.Status)" -ne 'Valid') { return $false }; $o = [regex]::Match($s.SignerCertificate.Subject, '(?:^|, )O=("([^"]+)"|([^,]+))'); ($o.Groups[2].Value + $o.Groups[3].Value) -eq $by }
function Get-File($u, $f) { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]3072; (New-Object Net.WebClient).DownloadFile($u, $f) }
function Run-Wait($exe, $arg) { $p = Start-Process -FilePath $exe -ArgumentList $arg -WindowStyle Hidden -PassThru; [void]$p.Handle; if (-not $p.WaitForExit(1200000)) { $p.Kill(); return -1 }; $p.ExitCode }
function Do-Update($j) {
  $a = Get-Installed | Where-Object { $_.name -eq $j.app } | Select-Object -First 1; $n = Tries $j.id
  if (-not $a) { if ($n -gt 0) { Tell $j.id 'ok' } else { Log "$($j.app): not installed for the whole computer."; Tell $j.id 'manual' }; return $false }
  $s = Get-Source $a; if (-not $s) { Log "$($j.app): no known way to update it."; Tell $j.id 'manual'; return $false }
  if ($n -ge 3) { Tell $j.id 'failed'; return $false }
  # A program that can't be replaced while someone uses it waits for the next hour. That isn't counted as a try
  if ($s.busy -and (Get-Process $s.busy -ErrorAction SilentlyContinue)) { Log "$($j.app): in use, trying again in an hour."; return $false }
  Set-Tries $j.id ($n + 1); $ok = $false; $f = $null
  try {
    if ($s.edge) {
      # Edge has its own updater, already on the computer
      $x = Join-Path ${env:ProgramFiles(x86)} 'Microsoft\EdgeUpdate\MicrosoftEdgeUpdate.exe'; Log "$($j.app): asking its own updater (now $($a.ver))."
      Start-Process $x '/ua /installsource scheduler' -WindowStyle Hidden
      for ($i = 0; $i -lt 60 -and -not $ok; $i++) { Start-Sleep -Seconds $Pause; $ok = [bool](Get-Installed | Where-Object { $_.name -eq $j.app -and $_.ver -ne $a.ver }) }
    } else {
      # A folder that only Windows itself and administrators can write to
      $d = Join-Path $env:SystemRoot 'System32\config\systemprofile\AppData\Local\ZCL'; if (-not (Test-Path $d)) { [void](New-Item $d -ItemType Directory -Force) }
      $m = $s.args -like '/i*'; $f = Join-Path $d ($j.id + $(if ($m) { '.msi' } else { '.exe' })); Log "$($j.app): downloading (now $($a.ver))."; Get-File $s.url $f
      if (-not (Is-SignedBy $f $s.by)) { Log "$($j.app): the file is not signed by $($s.by). It was not opened." }
      else {
        $c = if ($m) { Run-Wait "$env:SystemRoot\System32\msiexec.exe" ($s.args -f $f) } else { Run-Wait $f $s.args }
        $ok = 0, 1638, 1641, 3010 -contains $c; Log "$($j.app): the installer ended with $c."
      }
    }
  } catch { Log "$($j.app): $($_.Exception.Message)" } finally { if ($f -and (Test-Path $f)) { Remove-Item $f -Force -ErrorAction SilentlyContinue } }
  if ($ok) { Log "$($j.app): updated."; Tell $j.id 'ok'; return $true }
  Log "$($j.app): not updated after try $($n + 1) of 3."; if ($n -ge 2) { Tell $j.id 'failed' }; $false
}
$Pause = 10

if ($Dir -eq 'test') { return }
try {
  if (Is-Server) { exit 0 }
  $Server = (Get-Content (Join-Path $Dir 'zcl-apps-server.txt') | Select-Object -First 1).Trim()
  $jobs = @(Read-Jobs (Get-Bytes "$Server/list") ([IO.File]::ReadAllText((Join-Path $Dir 'zcl-apps-key.xml'))) @($env:COMPUTERNAME, [Net.Dns]::GetHostName()) (Unix-Now))
  Lift-Blocks $jobs
  $done = $false; foreach ($j in $jobs) { if ($j) { if ($j.block) { try { Do-Block $j } catch { Log "$($j.app): $($_.Exception.Message)" } } elseif ($(if ($j.update) { Do-Update $j } else { Do-Job $j })) { $done = $true } } }
  # Tell GLPI at once, so it leaves the list in the Command Centre
  $g = "$env:ProgramFiles\GLPI-Agent\glpi-agent.bat"; if ($done -and (Test-Path $g)) { Start-Process $g '--force' -WindowStyle Hidden -Wait }
} catch { Log $_.Exception.Message; exit 1 }
