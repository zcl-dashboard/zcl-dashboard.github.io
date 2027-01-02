# ZCL: passwords that end every 45 days, for the people you choose, and the account the office password page reads with.
# Run on the domain controller, in PowerShell as administrator. Needs no network. Safe to run again: it shows a menu.
# Nobody is affected until you add them in step 2. Undo: step 4 for a person. To remove everything, delete the group "ZCL Password 45 days",
# the password policy "ZCL 45 days" and the account zcl-reader.
param([switch]$Test)
$ErrorActionPreference = 'Stop'
$Group = 'ZCL Password 45 days'; $Policy = 'ZCL 45 days'; $Reader = 'zcl-reader'; $Days = 45; $Min = 10; $Mail = '@zamcargo.co.tz'

function New-Secret {
  $a = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'.ToCharArray(); $b = New-Object byte[] 40
  (New-Object Security.Cryptography.RNGCryptoServiceProvider).GetBytes($b); 'zcr-' + (-join ($b | ForEach-Object { $a[$_ % $a.Length] }))
}
function Set-Clip($t) { Add-Type -AssemblyName System.Windows.Forms; [Windows.Forms.Clipboard]::SetText($t) }
function Get-Clip { Add-Type -AssemblyName System.Windows.Forms; [Windows.Forms.Clipboard]::GetText() }
function Say($t, $c = 'White') { Write-Host $t -ForegroundColor $c }

function Step-Prepare {
  if ([int](Get-ADDomain).DomainMode -lt 3) { throw 'This domain is too old for a password rule per group. Nothing was changed.' }
  $d = Get-ADDefaultDomainPasswordPolicy
  if (-not (Get-ADGroup -Filter "Name -eq '$Group'")) { New-ADGroup -Name $Group -SamAccountName $Group -GroupScope Global -GroupCategory Security -Description 'People whose Windows password ends every 45 days. They get reminders by email.' }
  if (-not (Get-ADFineGrainedPasswordPolicy -Filter "Name -eq '$Policy'")) {
    # A rule for a group replaces the whole domain rule for those people, so the lock-out settings are copied from it
    New-ADFineGrainedPasswordPolicy -Name $Policy -Precedence 50 -MaxPasswordAge (New-TimeSpan -Days $Days) -MinPasswordAge (New-TimeSpan) -MinPasswordLength ([Math]::Max($Min, $d.MinPasswordLength)) -PasswordHistoryCount ([Math]::Max(10, $d.PasswordHistoryCount)) `
      -ComplexityEnabled $true -ReversibleEncryptionEnabled $false -LockoutThreshold $d.LockoutThreshold -LockoutDuration $d.LockoutDuration -LockoutObservationWindow $d.LockoutObservationWindow
  }
  if (-not (Get-ADFineGrainedPasswordPolicySubject $Policy | Where-Object { $_.Name -eq $Group })) { Add-ADFineGrainedPasswordPolicySubject $Policy -Subjects $Group }
  $s = New-Secret; $ss = ConvertTo-SecureString $s -AsPlainText -Force; $u = Get-ADUser -Filter "SamAccountName -eq '$Reader'"
  if ($u) {
    if ((Read-Host 'The reading account is already there. Make a new password for it? Type yes, or press Enter to leave it') -ne 'yes') { Say 'READY. Nothing else was changed.' Green; return }
    Set-ADAccountPassword $u -Reset -NewPassword $ss
  } else {
    New-ADUser -Name 'ZCL password page' -SamAccountName $Reader -UserPrincipalName "$Reader@$((Get-ADDomain).DNSRoot)" -Description 'Reads names and password dates for the office password page. No special rights.' -AccountPassword $ss -Enabled $true -PasswordNeverExpires $true -CannotChangePassword $true
  }
  Set-Clip $s
  Say 'READY. The password for the Ubuntu server is on your clipboard. Do not copy anything else until you have pasted it there.' Green
  Say 'Nobody has been added yet, so nothing changes for staff.'
}

function Step-Add {
  $g = Get-ADGroup $Group; $in = @(Get-ADGroupMember $g | ForEach-Object { $_.SamAccountName })
  foreach ($n in ((Read-Host 'Windows username (several with commas)') -split ',' | ForEach-Object { $_.Trim() } | Where-Object { $_ })) {
    if ($n -notmatch '^[\w. -]{1,64}$') { Say "$n`: not a username." Yellow; continue }
    $u = Get-ADUser -Filter "SamAccountName -eq '$n'" -Properties mail, PasswordNeverExpires, CannotChangePassword
    if (-not $u) { Say "$n`: not found." Yellow; continue }
    if ($in -contains $u.SamAccountName) { Say "$($u.Name): already in." ; continue }
    if (-not $u.Enabled) { Say "$($u.Name): switched off, left out." Yellow; continue }
    if ($u.PasswordNeverExpires -or $u.CannotChangePassword) { Say "$($u.Name): its password is set to never end, as for accounts that run systems. Left out." Yellow; continue }
    Say ''; Say "$($u.Name) ($($u.SamAccountName))"
    if ("$($u.mail)" -notlike "*$Mail") {
      $m = (Read-Host "  No company email. Type it (name$Mail), or press Enter to add without reminders").Trim()
      if ($m) { if ($m -match '^[\w.+-]+@zamcargo\.co\.tz$') { Set-ADUser $u -EmailAddress $m } else { Say '  That is not a company address. Left out.' Yellow; continue } }
    } else { Say "  Reminders go to $($u.mail)" }
    if ((Read-Host "  Password ends in $Days days from today. Add? Type yes") -ne 'yes') { Say '  Left out.'; continue }
    # Start the clock today, so nobody with an old password is shut out at once
    Set-ADUser $u -Replace @{ pwdLastSet = 0 }; Set-ADUser $u -Replace @{ pwdLastSet = -1 }
    Add-ADGroupMember $g -Members $u; Say '  Added.' Green
  }
}
function Step-Remove {
  $n = (Read-Host 'Windows username to take out').Trim(); $u = Get-ADGroupMember $Group | Where-Object { $_.SamAccountName -eq $n }
  if (-not $u) { Say 'Not in the group.' Yellow; return }; Remove-ADGroupMember $Group -Members $u -Confirm:$false; Say "$($u.Name) is out. The normal domain rule applies again." Green
}
function Step-Trust {
  [void](Read-Host 'Copy the long text that starts with zco- from the Ubuntu window. Then come back here and press Enter')
  $t = (Get-Clip) -replace '\s', ''; if ($t -notmatch '^zco-([A-Za-z0-9+/=]{800,4000})$') { throw 'That is not the certificate text. Nothing was changed.' }
  $b = [Convert]::FromBase64String($matches[1]); $c = New-Object Security.Cryptography.X509Certificates.X509Certificate2 (, $b)
  if ($c.Subject -notmatch 'CN=ZCL office sign-in' -or -not ($c.Extensions | Where-Object { $_.Oid.Value -eq '2.5.29.30' -and $_.Critical })) { throw 'This is not the office certificate. Nothing was changed.' }
  Say ('Check code: ' + ([BitConverter]::ToString((New-Object Security.Cryptography.SHA256Managed).ComputeHash($b)) -replace '-', '').Substring(0, 8))
  Say 'Every domain computer will trust the office password page. The certificate can only vouch for that one server and for names in this domain.'
  if ((Read-Host 'Same code as on the Ubuntu server? Type yes') -ne 'yes') { throw 'Stopped. Nothing was changed.' }
  $f = Join-Path $env:TEMP 'zcl-office.crt'; [IO.File]::WriteAllBytes($f, $b)
  $o = & certutil.exe -dspublish -f $f RootCA; $e = $LASTEXITCODE; Remove-Item $f; if ($e) { throw "Windows did not accept it: $($o | Select-Object -Last 1)" }
  Say 'READY. Computers pick it up by themselves within about 8 hours, or at once with: gpupdate /force' Green
}

if ($Test) { return }
try {
  Say "This server is $env:COMPUTERNAME"
  if (-not ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'This window is not running as administrator. Nothing was changed.' }
  Import-Module ActiveDirectory
} catch { Say $_.Exception.Message Red; return }
while ($true) {
  Say ''; Say '1  Prepare (first time)'; Say '2  Add people'; Say '3  Trust the office password page on all computers'; Say '4  Take someone out'; Say 'Enter  Close'
  try { switch ((Read-Host 'Number').Trim()) { '1' { Step-Prepare } '2' { Step-Add } '3' { Step-Trust } '4' { Step-Remove } '' { return } } } catch { Say $_.Exception.Message Red }
}
