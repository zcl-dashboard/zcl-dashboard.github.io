# ZCL: puts the app removal and Windows update scripts next to the GLPI Agent installer in NETLOGON, where every computer already looks once an hour.
# Run on the domain controller. Safe to run again.  Undo:  copy the .before file back over install-glpi-agent.cmd
param([string]$Server = 'http://192.168.88.220:8088', [string]$Site = 'https://zcl-dashboard.github.io/command', [string]$Dir = "$env:SystemRoot\SYSVOL\sysvol\$env:USERDNSDOMAIN\scripts\GLPI")
$ErrorActionPreference = 'Stop'
try {
  $cmd = Join-Path $Dir 'install-glpi-agent.cmd'
  if (-not (Test-Path $cmd)) { throw "The GLPI folder was not found at $Dir. Nothing was changed." }
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]3072
  $w = New-Object Net.WebClient
  $ps = $w.DownloadData("$Site/zcl-apps.ps1"); $pp = $w.DownloadData("$Site/zcl-patch.ps1"); $w.Proxy = $null; $key = $w.DownloadData("$Server/key")
  if (-not [Text.Encoding]::UTF8.GetString($key).StartsWith('<RSAKeyValue><Modulus>')) { throw 'The key from the Ubuntu server is not right. Nothing was changed.' }
  $code = ([BitConverter]::ToString((New-Object Security.Cryptography.SHA256Managed).ComputeHash($key)) -replace '-', '').Substring(0, 8)
  Write-Host "Check code: $code"
  if ((Read-Host 'Is this the same code as on the Ubuntu server? Type yes') -ne 'yes') { throw 'Stopped. Nothing was changed.' }
  [IO.File]::WriteAllBytes((Join-Path $Dir 'zcl-apps-key.xml'), $key); [IO.File]::WriteAllText((Join-Path $Dir 'zcl-apps-server.txt'), $Server); [IO.File]::WriteAllBytes((Join-Path $Dir 'zcl-apps.ps1'), $ps); [IO.File]::WriteAllBytes((Join-Path $Dir 'zcl-patch.ps1'), $pp)
  $t = [IO.File]::ReadAllText($cmd)
  $new = $t
  # Windows updates first in this list, because each line goes in right after "@echo off": app removals end up on top
  foreach ($s in @('zcl-patch.ps1', 'report missing Windows updates and install the ones approved in the Command Centre'), @('zcl-apps.ps1', 'remove the applications approved in the Command Centre')) {
    if ($new -match [regex]::Escape($s[0])) { continue }
    $line = 'if exist "%~dp0' + $s[0] + '" powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "%~dp0' + $s[0] + '"'
    $next = $new -replace '(?i)^(\s*@echo off\r?\n)', ('$1rem ZCL: ' + $s[1] + "`r`n" + $line + "`r`n")
    if ($next -eq $new) { throw 'The installer file looks different than expected. It was not changed.' }
    $new = $next
  }
  if ($new -ne $t) { Copy-Item $cmd "$cmd.before" -Force; [IO.File]::WriteAllText($cmd, $new, [Text.Encoding]::ASCII) }
  Write-Host 'READY. Every computer reports its missing Windows updates, and checks for approved updates and removals once an hour.' -ForegroundColor Green
} catch { Write-Host $_.Exception.Message -ForegroundColor Red }
