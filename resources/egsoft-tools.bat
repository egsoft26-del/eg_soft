@echo off
chcp 65001 >nul
setlocal enableextensions
title EG SOFT POS - Tools

rem ============================================================
rem  egsoft-tools.bat - the two things the owner does on a device:
rem  the licence period, and a new admin (owner) password.
rem
rem  This file is not part of the program and does not show up in
rem  any screen of it: it runs from the install folder, asks for the
rem  licence password first, then shows a small menu.
rem
rem  The licence password is checked by the program itself (the same
rem  check licence.bat always did). It is typed into PowerShell as a
rem  secure string and passed to the program on stdin, never written
rem  to this window, to a log or to a file. Wrong password: the tool
rem  closes without touching anything.
rem
rem  An admin password the owner types here is not written to any file
rem  on this computer: the program sends it straight to the database,
rem  where it is stored hashed like every other password.
rem
rem  licence.bat next to this file still works: it opens this tool
rem  straight on the licence action.
rem
rem  The PowerShell part of the tool is the block of lines below that
rem  start with ::PS. They are comments for this file, and the tool
rem  takes them out into a temporary file when it runs.
rem ============================================================

set "EGSOFT_TOOLS_DIR=%~dp0"
set "EGSOFT_TOOLS_ACTION=%~1"
set "PSFILE=%TEMP%\egsoft-tools-%RANDOM%.ps1"
set "EGSOFT_TOOLS_SCRIPT=%PSFILE%"

rem The temporary file goes to PowerShell through the environment, not through
rem the command line: a user name with an apostrophe in the path cannot break it.
findstr /b /c:"::PS" "%~f0" > "%PSFILE%" 2>nul
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ErrorActionPreference = 'Stop'; $lines = Get-Content -LiteralPath $env:EGSOFT_TOOLS_SCRIPT | ForEach-Object { $_.Substring(4) }; Invoke-Expression ($lines -join [Environment]::NewLine)"
set "RC=%ERRORLEVEL%"
del "%PSFILE%" >nul 2>&1

echo.
echo Press any key to close this window.
pause >nul
endlocal
exit /b %RC%

rem ------------------------------------------------------------
rem  PowerShell part of the tool. Do not remove the ::PS prefix:
rem  the lines above take it out and run what comes after it.
rem ------------------------------------------------------------
::PS# EG SOFT POS - tools for the owner (licence period and admin password).
::PS# This file is embedded in egsoft-tools.bat: the batch file takes these lines out,
::PS# runs them, and the window stays open until a key is pressed.
::PS# English only: the console does not show Arabic correctly.
::PS
::PS$ErrorActionPreference = 'Stop'
::PS
::PS$InstallDir = $env:EGSOFT_TOOLS_DIR
::PS$Action = $env:EGSOFT_TOOLS_ACTION
::PS$AppExe = Join-Path $InstallDir 'EG SOFT POS.exe'
::PS$Psql = Join-Path $InstallDir 'resources\backend\pgsql\bin\psql.exe'
::PS$env:PGHOST = '127.0.0.1'
::PS$env:PGPORT = '54329'
::PS$env:PGUSER = 'postgres'
::PS$env:PGDATABASE = 'egsoft'
::PS
::PSfunction Write-Rule {
::PS  Write-Host ''
::PS  Write-Host '============================================'
::PS}
::PS
::PS# Reads a secret without showing it on screen and without writing it anywhere.
::PSfunction Ask([string]$Label) {
::PS  $secure = Read-Host -AsSecureString $Label
::PS  $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
::PS  try { $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
::PS  return $plain
::PS}
::PS
::PS# Runs the program with a few lines on its standard input, so no password ever
::PS# shows up on a command line where other programs on the machine could read it.
::PSfunction Invoke-Program([string]$Arguments, [hashtable]$EnvVars) {
::PS  $start = New-Object System.Diagnostics.ProcessStartInfo
::PS  $start.FileName = $AppExe
::PS  $start.Arguments = $Arguments
::PS  $start.UseShellExecute = $false
::PS  $start.RedirectStandardInput = $true
::PS  $start.CreateNoWindow = $true
::PS  if ($null -ne $EnvVars) {
::PS    foreach ($name in $EnvVars.Keys) { $start.EnvironmentVariables[$name] = [string]$EnvVars[$name] }
::PS  }
::PS  $process = [System.Diagnostics.Process]::Start($start)
::PS  $process.StandardInput.Close()
::PS  $process.WaitForExit()
::PS  return $process.ExitCode
::PS}
::PS
::PS# One statement through psql. The text goes on the command line of psql only for
::PS# statements that carry no password: passwords always go through the program.
::PSfunction Invoke-Sql([string]$Statement) {
::PS  $output = & $Psql -X -q -t -A -v ON_ERROR_STOP=1 -v VERBOSITY=terse -c $Statement 2>&1
::PS  $script:SqlExit = $LASTEXITCODE
::PS  return ((@($output) | ForEach-Object { '' + $_ }) -join [Environment]::NewLine).Trim()
::PS}
::PS
::PS# The same machine fingerprint licence.bat and the program use.
::PSfunction Get-DeviceId {
::PS  $value = ''
::PS  try { $value = (Get-ItemProperty -Path 'HKLM:\SOFTWARE\Microsoft\Cryptography' -Name MachineGuid).MachineGuid } catch { $value = '' }
::PS  return ('' + $value).Trim()
::PS}
::PS
::PSfunction Set-Licence {
::PS  Write-Host ''
::PS  Write-Host 'Licence for this device'
::PS  Write-Host '-----------------------'
::PS  $device = Get-DeviceId
::PS  if (-not $device) {
::PS    Write-Host '[X] This device id could not be read, so the licence cannot be set here.'
::PS    Write-Host '    Run this file on the device itself, on Windows, as an administrator.'
::PS    return
::PS  }
::PS  if ($device -notmatch '^[0-9A-Za-z-]+$') {
::PS    Write-Host '[X] This device id looks wrong, so the licence cannot be set here.'
::PS    return
::PS  }
::PS  Write-Host ('Device: ' + $device)
::PS
::PS  $state = Invoke-Sql ("select case when (s->>'known')::boolean is not true then 'No licence is recorded on this device.' else 'Period ' || to_char((s->>'installed_on')::date, 'DD/MM/YYYY') || ' to ' || to_char((s->>'ends_on')::date, 'DD/MM/YYYY') || '   (' || case when (s->>'days_left')::int < 0 then 'expired ' || abs((s->>'days_left')::int) || ' day(s) ago' when (s->>'days_left')::int = 0 then 'last day' else (s->>'days_left') || ' day(s) left' end || ')' end from (select public.licence_state('" + $device + "') as s) x;")
::PS  if ($script:SqlExit -ne 0) {
::PS    Write-Host $state
::PS    Write-Host '[!] This database is older and has no licence table.'
::PS    Write-Host '    Open EG SOFT POS once and let it finish updating itself, then try again.'
::PS    return
::PS  }
::PS  Write-Host ('Current licence: ' + $state)
::PS  Write-Host ''
::PS
::PS  $start = Read-Host 'Start date DD/MM/YYYY, or press Enter for today'
::PS  if (-not $start) { $start = Get-Date -Format 'dd/MM/yyyy' }
::PS  $end = Read-Host 'End date DD/MM/YYYY, or number of days from the start'
::PS  if (-not $end) {
::PS    Write-Host ''
::PS    Write-Host 'Cancelled. Nothing was changed.'
::PS    return
::PS  }
::PS
::PS  $period = Invoke-Sql ("select 'New licence period: ' || (p->>'starts_label') || ' to ' || (p->>'ends_label') || '   (' || (p->>'days') || ' day(s))' from (select private.parse_licence_period('" + $start + "', '" + $end + "') as p) x;")
::PS  if ($script:SqlExit -ne 0) {
::PS    Write-Host ''
::PS    Write-Host $period
::PS    Write-Host ''
::PS    Write-Host '[X] That period was not accepted. Nothing was changed.'
::PS    return
::PS  }
::PS  Write-Host ''
::PS  Write-Host $period
::PS  Write-Host ''
::PS  $answer = Read-Host 'Apply this period? [Y/N]'
::PS  if ($answer -notmatch '^[Yy]$') {
::PS    Write-Host ''
::PS    Write-Host 'Cancelled. Nothing was changed.'
::PS    return
::PS  }
::PS
::PS  $saved = Invoke-Sql ("select 'Saved. Licence period ' || to_char((r->>'installed_on')::date, 'DD/MM/YYYY') || ' to ' || to_char((r->>'ends_on')::date, 'DD/MM/YYYY') || '   (' || case when (r->>'days_left')::int < 0 then 'expired' when (r->>'days_left')::int = 0 then 'last day' else (r->>'days_left') || ' day(s) left' end || ')' from (select private.set_licence_period('" + $device + "', '" + $start + "', '" + $end + "') as r) x;")
::PS  if ($script:SqlExit -ne 0) {
::PS    Write-Host $saved
::PS    Write-Host '[X] The licence was not changed.'
::PS    return
::PS  }
::PS  Write-Host $saved
::PS  Write-Host 'The program reads the new period by itself within a minute. No restart needed.'
::PS}
::PS
::PS# 4 groups of 4 characters, without letters that look like numbers (0/O, 1/I/l).
::PSfunction New-OwnerPassword {
::PS  $alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
::PS  $bytes = New-Object 'byte[]' 16
::PS  [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
::PS  $chars = ''
::PS  foreach ($byte in $bytes) { $chars = $chars + $alphabet[([int]$byte -band 31)] }
::PS  return $chars.Substring(0,4) + '-' + $chars.Substring(4,4) + '-' + $chars.Substring(8,4) + '-' + $chars.Substring(12,4)
::PS}
::PS
::PSfunction Set-AdminPassword([string]$LicencePassword) {
::PS  Write-Host ''
::PS  Write-Host 'Admin (owner) password'
::PS  Write-Host '----------------------'
::PS  Write-Host 'Only the owner login password is changed. No orders, menu or shop data is touched.'
::PS  Write-Host 'The old password is not needed. The program asks for the new one to be changed at the next login.'
::PS  Write-Host ''
::PS  $choice = Read-Host 'Type a to generate a random password, or b to type your own'
::PS  $typed = $false
::PS  $fresh = ''
::PS  if ($choice -match '^[Aa]$') {
::PS    $fresh = New-OwnerPassword
::PS  } elseif ($choice -match '^[Bb]$') {
::PS    $first = Ask 'New admin password'
::PS    $second = Ask 'Type the new admin password again'
::PS    if ($first -cne $second) {
::PS      Write-Host ''
::PS      Write-Host '[X] The two passwords are not the same. Nothing was changed.'
::PS      return
::PS    }
::PS    if ($first.Length -lt 8) {
::PS      Write-Host ''
::PS      Write-Host '[X] The password has to be 8 characters or more. Nothing was changed.'
::PS      return
::PS    }
::PS    $fresh = $first
::PS    $typed = $true
::PS  } else {
::PS    Write-Host ''
::PS    Write-Host 'Cancelled. Nothing was changed.'
::PS    return
::PS  }
::PS
::PS  $mode = 'generated'
::PS  if ($typed) { $mode = 'owner-chosen' }
::PS  $code = Invoke-Program '--owner-password-reset' @{
::PS    'EGSOFT_LICENCE_PASSWORD' = $LicencePassword
::PS    'EGSOFT_ADMIN_PASSWORD' = $fresh
::PS    'EGSOFT_ADMIN_MODE' = $mode
::PS  }
::PS  if ($code -eq 2) {
::PS    Write-Host ''
::PS    Write-Host '[X] The program could not read the password from this window. Nothing was changed.'
::PS    return
::PS  }
::PS  if ($code -ne 0) {
::PS    Write-Host ''
::PS    Write-Host '[X] The password was not changed. Nothing else was touched.'
::PS    Write-Host '    Try again, and if it keeps happening open the program once first.'
::PS    return
::PS  }
::PS
::PS  Write-Host ''
::PS  if ($typed) {
::PS    Write-Host 'Done. The admin password is the one you typed just now.'
::PS  } else {
::PS    Write-Host 'New admin password:'
::PS    Write-Host ''
::PS    Write-Host ('    ' + $fresh)
::PS    Write-Host ''
::PS    Write-Host 'Write it down now. This screen is the only place it is shown.'
::PS  }
::PS  Write-Host ''
::PS  Write-Host 'The program asks for it to be changed the next time the owner logs in.'
::PS}
::PS
::PS# ---------- checks ----------
::PSWrite-Host '============================================'
::PSWrite-Host '   EG SOFT POS - Tools'
::PSWrite-Host '============================================'
::PS
::PSif (-not (Test-Path -LiteralPath $Psql)) {
::PS  Write-Host ''
::PS  Write-Host '[X] The database files were not found next to the program.'
::PS  Write-Host '    Run this file from the folder where EG SOFT POS.exe is installed.'
::PS  exit 1
::PS}
::PSif (-not (Test-Path -LiteralPath $AppExe)) {
::PS  Write-Host ''
::PS  Write-Host '[X] EG SOFT POS.exe was not found next to this file.'
::PS  Write-Host '    Run this file from the folder where the program is installed.'
::PS  exit 1
::PS}
::PS
::PS$probe = Invoke-Sql 'select 1'
::PSif ($script:SqlExit -ne 0 -or $probe -ne '1') {
::PS  Write-Host ''
::PS  Write-Host '[!] The database is not running right now.'
::PS  Write-Host '    Open EG SOFT POS, leave it open, then run this file again.'
::PS  Write-Host '    On a sub device the licence and the admin password are set on the main device, not here.'
::PS  exit 1
::PS}
::PS
::PS# ---------- licence password: nothing happens without it ----------
::PS$licencePassword = Ask 'Licence password'
::PSif ([string]::IsNullOrEmpty($licencePassword)) {
::PS  Write-Host ''
::PS  Write-Host 'Cancelled. Nothing was changed.'
::PS  exit 1
::PS}
::PS$checkCode = Invoke-Program '--licence-check' @{ 'EGSOFT_LICENCE_PASSWORD' = $licencePassword }
::PSif ($checkCode -eq 2) {
::PS  Write-Host ''
::PS  Write-Host '[X] The program could not read the password from this window. Nothing was changed.'
::PS  Write-Host '    Run the tool again, and if it keeps happening open the program once first.'
::PS  return
::PS}
::PSif ($checkCode -ne 0) {
::PS  Write-Host ''
::PS  Write-Host '[X] Wrong licence password. Nothing was changed.'
::PS  exit 2
::PS}
::PSWrite-Host 'Licence password accepted.'
::PS
::PS# licence.bat opens this file with the licence action, so old instructions keep working.
::PSif ($Action -eq 'licence') {
::PS  Set-Licence
::PS  exit 0
::PS}
::PS
::PS# ---------- menu ----------
::PSwhile ($true) {
::PS  Write-Host ''
::PS  Write-Host 'What do you want to do?'
::PS  Write-Host '  1. Licence        - set this device licence period'
::PS  Write-Host '  2. Admin password - reset the admin password'
::PS  Write-Host '  0. Exit'
::PS  Write-Host ''
::PS  $choice = Read-Host 'Type 0, 1 or 2'
::PS  if ($choice -eq '1') {
::PS    Set-Licence
::PS  } elseif ($choice -eq '2') {
::PS    Set-AdminPassword $licencePassword
::PS  } elseif ($choice -eq '0') {
::PS    break
::PS  } else {
::PS    Write-Host 'Type 0, 1 or 2.'
::PS  }
::PS}
::PSexit 0
