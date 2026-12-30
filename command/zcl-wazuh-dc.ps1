# ZCL: puts the Wazuh agent installer script next to the GLPI Agent installer in NETLOGON, so every domain computer picks it up.
# Needs no network: everything is in this file. Run on the domain controller, in PowerShell as administrator. Safe to run again.
# It also gives the Wazuh server its name in the domain's DNS. The enrolment token can only be read by the domain's computers and administrators.
# Undo:  copy the .before-wazuh file back over install-glpi-agent.cmd and delete zcl-wazuh.ps1 and zcl-wazuh-token.txt
param([string]$Dir = "$env:SystemRoot\SYSVOL\sysvol\$env:USERDNSDOMAIN\scripts\GLPI", [string]$Ip = '192.168.88.54')
$ErrorActionPreference = 'Stop'
$code = @'
# ZCL: installs the Wazuh security agent on this computer, once, and connects it to the office's Wazuh server.
# Runs as SYSTEM every hour, started by install-glpi-agent.cmd. Does nothing when the agent is already there. Servers are left alone.
# The installer comes from Wazuh's own site and is only used when it has exactly the fingerprint below. The log is C:\Windows\Temp\zcl-wazuh.log
param([string]$Dir = (Split-Path -Parent $MyInvocation.MyCommand.Path))
$ErrorActionPreference = 'Stop'
$Url = 'https://packages.wazuh.com/production/5.x/windows/wazuh-agent-5.0.0.msi'
$Hash = 'C20319CC6A33F226E7562367C41F362C24F53C2EBC8D1EDA6AC6642D9F962BE0'
$Key = 'HKLM:\SOFTWARE\ZCL\Wazuh'
function Log($t) { Add-Content -Path "$env:SystemRoot\Temp\zcl-wazuh.log" -Value ((Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + '  ' + $t) }
function Get-Note($n) { if (Test-Path $Key) { (Get-ItemProperty $Key).$n } }
function Set-Note($n, $v) { if (-not (Test-Path $Key)) { [void](New-Item $Key -Force) }; Set-ItemProperty $Key $n $v }
function Get-Sha($f) { ([BitConverter]::ToString((New-Object Security.Cryptography.SHA256Managed).ComputeHash([IO.File]::ReadAllBytes($f)))) -replace '-', '' }
function Get-Agent { Get-Service -Name WazuhSvc -ErrorAction SilentlyContinue }
function Install-Agent($msi, $token) { $p = Start-Process -FilePath "$env:SystemRoot\System32\msiexec.exe" -ArgumentList "/i `"$msi`" /qn /norestart WAZUH_ENROLLMENT_TOKEN=`"$token`" WAZUH_AGENT_NAME=`"$env:COMPUTERNAME`"" -PassThru -Wait; $p.ExitCode }

if ($Dir -eq 'test') { return }
$mutex = New-Object Threading.Mutex $false, 'Global\zcl-wazuh'; $mine = $false
try {
  try { $mine = $mutex.WaitOne(0) } catch [Threading.AbandonedMutexException] { $mine = $true }
  if (-not $mine) { exit 0 }
  if ((Get-WmiObject Win32_OperatingSystem).ProductType -ne 1) { exit 0 }
  $s = Get-Agent; if ($s) { if ($s.Status -eq 'Stopped') { Start-Service WazuhSvc; Log 'The agent was stopped. Started it.' }; exit 0 }
  # Five tries on one day, then again tomorrow
  $day = Get-Date -Format 'yyyyMMdd'; $n = if ((Get-Note 'day') -eq $day) { [int](Get-Note 'tries') } else { 0 }; if ($n -ge 5) { exit 0 }
  $token = [IO.File]::ReadAllText((Join-Path $Dir 'zcl-wazuh-token.txt')).Trim(); if ($token -notmatch '^eyJ[\w.=+/-]{40,}$') { throw 'The enrolment token is not right.' }
  Set-Note 'day' $day; Set-Note 'tries' ($n + 1)
  # A folder of its own under Windows, where ordinary users can't change the file between the check and the install
  $box = Join-Path $env:SystemRoot 'ZCL'; if (-not (Test-Path $box)) { [void](New-Item $box -ItemType Directory) }; $msi = Join-Path $box 'wazuh-agent-5.0.0.msi'
  if (-not (Test-Path $msi) -or (Get-Sha $msi) -ne $Hash) {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]3072
    (New-Object Net.WebClient).DownloadFile($Url, $msi)
    if ((Get-Sha $msi) -ne $Hash) { Remove-Item $msi; throw 'The installer is not the expected file. It was not used.' }
  }
  $r = Install-Agent $msi $token
  if ($r -ne 0 -and $r -ne 3010) { throw "The installer ended with code $r." }
  Remove-Item $msi; Start-Sleep -Seconds 5
  $s = Get-Agent; if (-not $s) { throw 'The installer finished, but the agent is not there.' }
  if ($s.Status -eq 'Stopped') { Start-Service WazuhSvc }
  Log 'Installed and started.'
} catch { Log $_.Exception.Message; exit 1 } finally { if ($mine) { $mutex.ReleaseMutex() } }
'@
function Get-Clip { Add-Type -AssemblyName System.Windows.Forms; [Windows.Forms.Clipboard]::GetText() }
function Get-Sha([byte[]]$b) { ([BitConverter]::ToString((New-Object Security.Cryptography.SHA256Managed).ComputeHash($b))) -replace '-', '' }
function Set-Name($zone) {
  $r = @(Get-DnsServerResourceRecord -ZoneName $zone -Name wazuh -RRType A -ErrorAction SilentlyContinue)
  if ($r.Count) { $now = "$($r[0].RecordData.IPv4Address)"; if ($now -ne $Ip) { throw "wazuh.$zone already points to $now. Nothing was changed." }; return }
  Add-DnsServerResourceRecordA -ZoneName $zone -Name wazuh -IPv4Address $Ip
}
function Lock-File($f) {
  $pcs = (New-Object Security.Principal.NTAccount "$env:USERDOMAIN\Domain Computers").Translate([Security.Principal.SecurityIdentifier]).Value
  [void](& icacls.exe $f /inheritance:r /grant:r '*S-1-5-18:F' '*S-1-5-32-544:F' "*${pcs}:R"); if ($LASTEXITCODE) { throw 'The token file could not be protected.' }
}
try {
  Write-Host "This server is $env:COMPUTERNAME"
  $cmd = Join-Path $Dir 'install-glpi-agent.cmd'; if (-not (Test-Path $cmd)) { throw "The GLPI folder was not found at $Dir. Nothing was changed." }
  $id = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
  if (-not $id.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'This window is not running as administrator. Nothing was changed.' }
  $b = [Text.Encoding]::ASCII.GetBytes(($code -replace "`r`n", "`n")); if ((Get-Sha $b) -ne '26CDF9F79FF8CEED7957F2AED418F44DC1ED2186BC1EEB64A43E41E9B55BB96E') { throw 'This file was damaged on the way. Nothing was changed. Copy it again.' }
  $token = ''
  while (-not $token) {
    [void](Read-Host 'Copy the token from the Wazuh window now. Then come back here and press Enter')
    $token = (Get-Clip) -replace '\s', ''; if ($token -notmatch '^eyJ[\w.=+/-]{40,}$') { $token = ''; Write-Host 'That is not the token. It is the long text that starts with eyJ. Copy it again.' -ForegroundColor Yellow }
  }
  Write-Host ('Check code: ' + (Get-Sha ([Text.Encoding]::ASCII.GetBytes($token))).Substring(0, 8))
  if ((Read-Host 'Is this the same code as in the Wazuh window? Type yes') -ne 'yes') { throw 'Stopped. Nothing was changed.' }
  Set-Name $env:USERDNSDOMAIN
  $f = Join-Path $Dir 'zcl-wazuh-token.txt'; if (-not (Test-Path $f)) { [IO.File]::WriteAllText($f, '') }; Lock-File $f; [IO.File]::WriteAllText($f, $token)
  [IO.File]::WriteAllBytes((Join-Path $Dir 'zcl-wazuh.ps1'), $b)
  $t = [IO.File]::ReadAllText($cmd)
  if ($t -notmatch 'zcl-wazuh\.ps1') {
    $line = 'if exist "%~dp0zcl-wazuh.ps1" powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "%~dp0zcl-wazuh.ps1"'
    $new = $t -replace '(?i)^(\s*@echo off\r?\n)', ('$1rem ZCL: install the Wazuh security agent once' + "`r`n" + $line + "`r`n")
    if ($new -eq $t) { throw 'The installer file looks different than expected. It was not changed.' }
    Copy-Item $cmd "$cmd.before-wazuh" -Force; [IO.File]::WriteAllText($cmd, $new, [Text.Encoding]::ASCII)
  }
  Write-Host 'READY. Every domain computer gets the Wazuh agent within about an hour of being on.' -ForegroundColor Green
} catch { Write-Host $_.Exception.Message -ForegroundColor Red }
