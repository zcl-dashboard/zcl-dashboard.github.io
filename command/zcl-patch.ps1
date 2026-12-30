# ZCL: tells the Command Centre which Windows updates this computer is missing, and installs the ones IT approved for THIS computer.
# Runs as SYSTEM every hour, started by install-glpi-agent.cmd. Works on Windows 7 and later (PowerShell 2).
# It uses Windows' own update service, so every update comes from Microsoft and is checked by Windows itself.
# Safety: the list must carry the office server's signature and be fresh. Servers only report, nothing is ever installed on them.
# It never restarts a computer. Version upgrades, drivers and optional updates are left out. The log is C:\Windows\Temp\zcl-patch.log
param([string]$Dir = (Split-Path -Parent $MyInvocation.MyCommand.Path))
$ErrorActionPreference = 'Stop'
$Key = 'HKLM:\SOFTWARE\ZCL\Patches'
$Upgrades = '3689bdc8-b205-4af4-8d4a-a63924c5e9d5'; $Definitions = 'e0789628-ce08-4437-be74-2495b842f43b'
$Security = '0fa1201d-4330-4fa8-8ae9-b877473b6441'; $Critical = 'e6cf1350-c01b-414d-a61f-263d14d133b4'

function Log($t) { Add-Content -Path "$env:SystemRoot\Temp\zcl-patch.log" -Value ((Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + '  ' + $t) }
function Get-Bytes($u) { $w = New-Object Net.WebClient; $w.Proxy = $null; , $w.DownloadData($u) }
function To-Unix($d) { if ($d) { [int64](([DateTime]$d) - (New-Object DateTime 1970, 1, 1)).TotalSeconds } else { 0 } }
function Unix-Now { To-Unix ([DateTime]::UtcNow) }
function Clean($t, $n) { $t = ([string]$t -replace '\s+', ' ').Trim(); if ($t.Length -gt $n) { $t.Substring(0, $n) } else { $t } }
function Get-Note($n) { if (Test-Path $Key) { (Get-ItemProperty $Key).$n } }
function Set-Note($n, $v) { if (-not (Test-Path $Key)) { [void](New-Item $Key -Force) }; Set-ItemProperty $Key $n $v }

# The first line of the file is the signature of everything after it. Returns the jobs, or stops when anything is off
function Read-Jobs([byte[]]$raw, [string]$xml, [string[]]$pc, [int64]$now) {
  $n = [Array]::IndexOf($raw, [byte]10); if ($n -lt 100) { throw 'The list is not complete.' }
  $sig = [Convert]::FromBase64String([Text.Encoding]::ASCII.GetString($raw, 0, $n).Trim())
  $body = New-Object byte[] ($raw.Length - $n - 1); [Array]::Copy($raw, $n + 1, $body, 0, $body.Length)
  $csp = New-Object Security.Cryptography.CspParameters 24; $csp.Flags = 'UseMachineKeyStore'
  $rsa = New-Object Security.Cryptography.RSACryptoServiceProvider $csp; $rsa.PersistKeyInCsp = $false; $rsa.FromXmlString($xml)
  if (-not $rsa.VerifyData($body, '2.16.840.1.101.3.4.2.1', $sig)) { throw 'The signature on the list is wrong. Nothing was done.' }
  $l = [Text.Encoding]::UTF8.GetString($body) -split "`n"
  if ($l[0] -notmatch '^zcl-patch\t(\d+)$') { throw 'The list has an unknown format.' }
  if ([Math]::Abs($now - [int64]$matches[1]) -gt 10800) { throw 'The list is too old (or the clock is wrong). Nothing was done.' }
  $l | Select-Object -Skip 1 | ForEach-Object { $f = $_ -split "`t"; if ($f.Count -eq 3 -and $f[0] -match '^[0-9a-f-]{36}$' -and $pc -contains $f[1] -and $f[2] -match '^KB\d{5,8}$') { New-Object PSObject -Property @{ id = $f[0]; kb = $f[2] } } }
}

# Missing updates as Windows sees them. Optional ones, version upgrades and the antivirus's daily definitions are left out
function Get-Kind($u) { $c = @($u.Categories | ForEach-Object { ([string]$_.CategoryID).ToLower() }); if ($c -contains $Upgrades -or $c -contains $Definitions) { 'skip' } elseif ($c -contains $Security -or $u.MsrcSeverity) { 'security' } elseif ($c -contains $Critical) { 'critical' } else { 'other' } }
function Get-Kb($u) { $k = @($u.KBArticleIDs)[0]; if ("$k" -match '^\d{5,8}$') { "KB$k" } }
function Find-Missing($session) {
  $r = $session.CreateUpdateSearcher().Search("IsInstalled=0 and IsHidden=0 and Type='Software'")
  $r.Updates | Where-Object { -not $_.BrowseOnly -and (Get-Kb $_) -and (Get-Kind $_) -ne 'skip' }
}
function Get-LastInstalled($session) {
  try { $q = $session.CreateUpdateSearcher(); $n = $q.GetTotalHistoryCount(); if ($n) {
    $h = @($q.QueryHistory(0, [Math]::Min($n, 200)) | Where-Object { $_.Operation -eq 1 -and $_.ResultCode -eq 2 -and $_.Title -match 'KB\d+' -and $_.Title -notmatch 'KB2267602|KB4052623|KB890830' } | Sort-Object Date -Descending)
    if ($h) { return To-Unix $h[0].Date } } } catch {}
  0
}
function Is-RestartDue { try { (New-Object -ComObject Microsoft.Update.SystemInfo).RebootRequired } catch { $false } }

# The report goes out packed small, as part of the address, so the office server needs nothing but its web server
function Pack([string]$t) {
  $b = [Text.Encoding]::UTF8.GetBytes($t); $m = New-Object IO.MemoryStream; $z = New-Object IO.Compression.DeflateStream $m, ([IO.Compression.CompressionMode]::Compress)
  $z.Write($b, 0, $b.Length); $z.Close(); [Convert]::ToBase64String($m.ToArray()).TrimEnd('=').Replace('+', '-').Replace('/', '_')
}
function Make-Report($os, $boot, $last, $restart, $err, $missing) {
  $l = @("v1`t$($env:COMPUTERNAME)`t$(Unix-Now)`t$(Clean $os.Caption 60)`t$(Clean $os.BuildNumber 10)`t$last`t$([int][bool]$restart)`t$(Clean $err 20)")
  # Newest first and at most 60, so one very old computer can't send an endless list
  foreach ($u in @($missing | Sort-Object LastDeploymentChangeTime -Descending | Select-Object -First 60)) { $l += "$(Get-Kb $u)`t$(Get-Kind $u)`t$(To-Unix $u.LastDeploymentChangeTime)`t$([int][bool]$u.RebootRequired)`t$(Clean $u.Title 110)" }
  $l -join "`n"
}
function Tell($id, $code) { Set-Note "$id-r" $code; try { [void](Get-Bytes "$Server/p/$id/$code") } catch {} }

# One update at a time, so each gets its own result. Up to three tries, an hour apart
function Install-One($session, $j, $missing) {
  $u = @($missing | Where-Object { (Get-Kb $_) -eq $j.kb })
  if (-not $u) { Log "$($j.kb): not needed on this computer."; Tell $j.id 'none'; return $false }
  if (-not @($u | Where-Object { -not $_.RebootRequired })) { Tell $j.id 'restart'; return $false }
  $n = [int](Get-Note $j.id); if ($n -ge 3) { Tell $j.id 'failed'; return $false }
  Set-Note $j.id ($n + 1); Log "$($j.kb): installing, try $($n + 1) of 3."
  try {
    $c = New-Object -ComObject Microsoft.Update.UpdateColl
    foreach ($x in $u) { if (-not $x.InstallationBehavior.CanRequestUserInput) { if (-not $x.EulaAccepted) { $x.AcceptEula() }; [void]$c.Add($x) } }
    if (-not $c.Count) { Log "$($j.kb): needs a person to click through it."; Tell $j.id 'failed'; return $false }
    $d = $session.CreateUpdateDownloader(); $d.Updates = $c; $dr = $d.Download(); if ($dr.ResultCode -ne 2) { throw "The download did not finish (result $($dr.ResultCode))." }
    $i = $session.CreateUpdateInstaller(); $i.Updates = $c; $r = $i.Install()
    if ($r.ResultCode -ne 2) { throw ('Windows could not install it (result {0}, 0x{1:X8}).' -f $r.ResultCode, $r.HResult) }
    if ($r.RebootRequired) { Log "$($j.kb): installed, finishes when the computer restarts."; Tell $j.id 'restart' } else { Log "$($j.kb): installed."; Tell $j.id 'ok' }
    return $true
  } catch { Log "$($j.kb): $($_.Exception.Message)"; if ($n -ge 2) { Tell $j.id 'failed' }; return $false }
}

if ($Dir -eq 'test') { return }
$mutex = New-Object Threading.Mutex $false, 'Global\zcl-patch'; $mine = $false
try {
  try { $mine = $mutex.WaitOne(0) } catch [Threading.AbandonedMutexException] { $mine = $true }
  if (-not $mine) { exit 0 } # the last run is still installing
  $started = Get-Date; $Server = (Get-Content (Join-Path $Dir 'zcl-apps-server.txt') | Select-Object -First 1).Trim()
  $os = Get-WmiObject Win32_OperatingSystem; $boot = "$($os.LastBootUpTime)00000000000000".Substring(0, 12); $jobs = @()
  if ($os.ProductType -eq 1) {
    try { $jobs = @(Read-Jobs (Get-Bytes "$Server/patches") ([IO.File]::ReadAllText((Join-Path $Dir 'zcl-apps-key.xml'))) @($env:COMPUTERNAME, [Net.Dns]::GetHostName()) (Unix-Now) | Where-Object { $_ }) } catch { Log $_.Exception.Message }
  }
  # Finished ones are only told again, in case the office server missed it
  $todo = @(); foreach ($j in $jobs) { $r = Get-Note "$($j.id)-r"; if ($r) { Tell $j.id $r } else { $todo += $j } }
  # Asking Windows takes a few minutes, so without approved work it's done about once a day, after a restart, or 4 hours after a failure
  $age = (Unix-Now) - [int64](Get-Note 'reported'); $wait = if (Get-Note 'error') { 14400 } else { 72000 }
  if (-not $todo -and $age -lt $wait -and $boot -eq (Get-Note 'boot')) { exit 0 }
  $err = ''; $missing = @(); $last = 0; $session = $null
  try {
    $session = New-Object -ComObject Microsoft.Update.Session; $session.ClientApplicationID = 'ZCL Command Centre'
    $missing = @(Find-Missing $session | Where-Object { $_ })
    $did = $false
    # Stops starting new ones after 40 minutes; the rest wait for the next hour
    foreach ($j in $todo) { if (((Get-Date) - $started).TotalMinutes -gt 40) { break }; if (Install-One $session $j $missing) { $did = $true } }
    if ($did) { $missing = @(Find-Missing $session | Where-Object { $_ }) }
    $last = Get-LastInstalled $session
  } catch {
    $x = $_.Exception; while ($x.InnerException) { $x = $x.InnerException }
    $err = '0x{0:X8}' -f [Runtime.InteropServices.Marshal]::GetHRForException($x); Log "Windows Update: $err $($x.Message)"
  }
  [void](Get-Bytes ("$Server/u/" + (Pack (Make-Report $os $boot $last (Is-RestartDue) $err $missing))))
  Set-Note 'reported' ([string](Unix-Now)); Set-Note 'boot' $boot; Set-Note 'error' $err
} catch { Log $_.Exception.Message; exit 1 } finally { if ($mine) { $mutex.ReleaseMutex() } }
