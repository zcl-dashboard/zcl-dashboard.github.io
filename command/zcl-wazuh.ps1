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
