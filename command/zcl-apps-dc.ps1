# ZCL: puts the app removal script next to the GLPI Agent installer in NETLOGON, where every computer already looks once an hour.
# Run on the domain controller. Safe to run again.  Undo:  copy the .before file back over install-glpi-agent.cmd
param([string]$Server = 'http://192.168.88.220:8088', [string]$Site = 'https://zcl-dashboard.github.io/command', [string]$Dir = "$env:SystemRoot\SYSVOL\sysvol\$env:USERDNSDOMAIN\scripts\GLPI")
$ErrorActionPreference = 'Stop'
try {
  $cmd = Join-Path $Dir 'install-glpi-agent.cmd'
  if (-not (Test-Path $cmd)) { throw "The GLPI folder was not found at $Dir. Nothing was changed." }
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]3072
  $w = New-Object Net.WebClient
  $ps = $w.DownloadData("$Site/zcl-apps.ps1"); $w.Proxy = $null; $key = $w.DownloadData("$Server/key")
  if (-not [Text.Encoding]::UTF8.GetString($key).StartsWith('<RSAKeyValue><Modulus>')) { throw 'The key from the Ubuntu server is not right. Nothing was changed.' }
  $code = ([BitConverter]::ToString((New-Object Security.Cryptography.SHA256Managed).ComputeHash($key)) -replace '-', '').Substring(0, 8)
  Write-Host "Check code: $code"
  if ((Read-Host 'Is this the same code as on the Ubuntu server? Type yes') -ne 'yes') { throw 'Stopped. Nothing was changed.' }
  [IO.File]::WriteAllBytes((Join-Path $Dir 'zcl-apps-key.xml'), $key); [IO.File]::WriteAllText((Join-Path $Dir 'zcl-apps-server.txt'), $Server); [IO.File]::WriteAllBytes((Join-Path $Dir 'zcl-apps.ps1'), $ps)
  $t = [IO.File]::ReadAllText($cmd)
  if ($t -notmatch 'zcl-apps\.ps1') {
    Copy-Item $cmd "$cmd.before" -Force
    $line = 'if exist "%~dp0zcl-apps.ps1" powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "%~dp0zcl-apps.ps1"'
    $new = $t -replace '(?i)^(\s*@echo off\r?\n)', ('$1rem ZCL: remove the applications approved in the Command Centre' + "`r`n" + $line + "`r`n")
    if ($new -eq $t) { throw 'The installer file looks different than expected. It was not changed.' }
    [IO.File]::WriteAllText($cmd, $new, [Text.Encoding]::ASCII)
  }
  Write-Host 'READY. Every computer checks for approved removals once an hour.' -ForegroundColor Green
} catch { Write-Host $_.Exception.Message -ForegroundColor Red }
