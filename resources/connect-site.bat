@echo off
chcp 65001 >nul
setlocal enableextensions
title EG SOFT POS - Connect to the site

rem ============================================================
rem  connect-site.bat - point this installation at a Supabase project.
rem
rem  The program pushes the branch data (sales, invoices, items, attendance)
rem  to the owner site. That site lives on a Supabase project, and this file
rem  is how the project is chosen on this computer: open it, type the project
rem  URL and the publishable key, and the program uses them from the next
rem  upload. No rebuild, no code, and it works on an installation that is
rem  already running.
rem
rem  Run it again at any time to change the project.
rem
rem  Where it is stored: site.ini in the program data folder (ProgramData\EGSOFT),
rem  or next to this file if that folder is not writable. The program reads that
rem  same file, and so does the "device settings" screen in the program, so the
rem  two can never disagree.
rem
rem  The key it asks for is the PUBLISHABLE key (sb_publishable_... or the anon
rem  key). The service key is never used by the program and must not be typed here.
rem
rem  The PowerShell part of the tool is the block of lines below that start
rem  with ::PS. They are comments for this file, and the tool takes them out
rem  into a temporary file when it runs.
rem ============================================================

set "EGSOFT_SITE_DIR=%~dp0"
set "PSFILE=%TEMP%\egsoft-connect-site-%RANDOM%.ps1"
set "EGSOFT_SITE_SCRIPT=%PSFILE%"

findstr /b /c:"::PS" "%~f0" > "%PSFILE%" 2>nul
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ErrorActionPreference = 'Stop'; $lines = Get-Content -LiteralPath $env:EGSOFT_SITE_SCRIPT | ForEach-Object { $_.Substring(4) }; Invoke-Expression ($lines -join [Environment]::NewLine)"
set "RC=%ERRORLEVEL%"
del "%PSFILE%" >nul 2>&1

echo.
echo Press any key to close this window.
pause >nul
endlocal
exit /b %RC%

rem ------------------------------------------------------------
rem  PowerShell part of the tool. Do not remove the ::PS prefix.
rem  English only: the console does not show Arabic correctly.
rem ------------------------------------------------------------
::PS# EG SOFT POS - connect this computer to a Supabase project.
::PS$ErrorActionPreference = 'Stop'
::PS[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
::PS
::PS$InstallDir = $env:EGSOFT_SITE_DIR
::PS$ProgramDataDir = Join-Path $env:ProgramData 'EGSOFT'
::PS$DataFile = Join-Path $ProgramDataDir 'site.ini'
::PS$LocalFile = Join-Path $InstallDir 'site.ini'
::PS
::PSfunction Write-Rule { Write-Host ''; Write-Host '============================================' }
::PS
::PS# Accepts: full url, url with a trailing slash, url without https://, and a url
::PS# pasted with spaces around it. Returns '' when the text is not a web address.
::PSfunction Clean-Url([string]$Value) {
::PS  $text = ('' + $Value).Trim()
::PS  if (-not $text) { return '' }
::PS  $text = $text.Trim('"').Trim("'").Trim()
::PS  if ($text -notmatch '^[A-Za-z][A-Za-z0-9+.-]*://') { $text = 'https://' + $text }
::PS  $text = $text -replace '/+$', ''
::PS  if ($text -notmatch '^https?://[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?(:[0-9]{1,5})?$') { return '' }
::PS  return $text
::PS}
::PS
::PS# The publishable key is not a secret, but it has to be the right one:
::PS# no spaces, and long enough to be a key (sb_publishable_... or an anon JWT).
::PSfunction Clean-Key([string]$Value) {
::PS  $text = ('' + $Value).Trim().Trim('"').Trim("'")
::PS  if ($text -match '\s') { return '' }
::PS  if ($text.Length -lt 20) { return '' }
::PS  if ($text -notmatch '^[A-Za-z0-9._-]+$') { return '' }
::PS  return $text
::PS}
::PS
::PS# One cheap request to the project: /auth/v1/settings. 200 = reachable and the
::PS# key is accepted. 401/403 = the project answered but the key is wrong.
::PSfunction Test-Project([string]$Url, [string]$Key) {
::PS  try {
::PS    $headers = @{ apikey = $Key; Authorization = ('Bearer ' + $Key) }
::PS    $response = Invoke-WebRequest -UseBasicParsing -Method Get -Uri ($Url + '/auth/v1/settings') -Headers $headers -TimeoutSec 12
::PS    if ($response.StatusCode -ge 200 -and $response.StatusCode -lt 300) { return @{ ok = $true; status = $response.StatusCode; message = '' } }
::PS    return @{ ok = $false; status = $response.StatusCode; message = ('The project answered with ' + $response.StatusCode + '. Check the project URL.') }
::PS  } catch {
::PS    $code = 0
::PS    try { $code = [int]$_.Exception.Response.StatusCode } catch { $code = 0 }
::PS    if ($code -eq 401 -or $code -eq 403) {
::PS      return @{ ok = $false; status = $code; message = 'The project answered but refused the key. Paste the publishable key exactly as it is (sb_publishable_...).' }
::PS    }
::PS    return @{ ok = $false; status = $code; message = 'Could not reach the project at that address. Check the URL and the internet connection.' }
::PS  }
::PS}
::PS
::PSfunction Read-Current {
::PS  foreach ($file in @($DataFile, $LocalFile)) {
::PS    if (-not (Test-Path -LiteralPath $file)) { continue }
::PS    $url = ''; $key = ''
::PS    foreach ($line in Get-Content -LiteralPath $file) {
::PS      if ($line -match '^\s*url\s*=\s*(.+)$') { $url = $Matches[1].Trim() }
::PS      if ($line -match '^\s*key\s*=\s*(.+)$') { $key = $Matches[1].Trim() }
::PS    }
::PS    if ($url) { return @{ url = $url; key = $key; file = $file } }
::PS  }
::PS  return @{ url = ''; key = ''; file = '' }
::PS}
::PS
::PS# ProgramData first (shared by every Windows user on this computer), then this
::PS# folder. The program reads the same two places in the same order.
::PSfunction Save-Site([string]$Url, [string]$Key) {
::PS  $body = "[site]`r`nurl=$Url`r`nkey=$Key`r`n"
::PS  $utf8 = New-Object System.Text.UTF8Encoding($false)
::PS  foreach ($file in @($DataFile, $LocalFile)) {
::PS    try {
::PS      $dir = Split-Path -Parent $file
::PS      if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
::PS      [System.IO.File]::WriteAllText($file, $body, $utf8)
::PS      return $file
::PS    } catch { continue }
::PS  }
::PS  return ''
::PS}
::PS
::PSWrite-Rule
::PSWrite-Host '   EG SOFT POS - connect to the site'
::PSWrite-Rule
::PSWrite-Host 'The program uploads the branch summary to the owner site. The site lives'
::PSWrite-Host 'on a Supabase project, and this is where that project is set for this'
::PSWrite-Host 'computer. Run this file again at any time to change it.'
::PSWrite-Host ''
::PS
::PS$current = Read-Current
::PSif ($current.url) {
::PS  Write-Host ('Current project: ' + $current.url)
::PS  Write-Host ('Stored in:       ' + $current.file)
::PS} else {
::PS  Write-Host 'No project is set on this computer yet: the program uses the project'
::PS  Write-Host 'that came with this build.'
::PS}
::PSWrite-Host ''
::PS
::PS# ---------- project URL ----------
::PS$url = ''
::PSwhile (-not $url) {
::PS  $answer = Read-Host 'Project URL (Project Settings > Data API, like https://abcdefgh.supabase.co), or Enter to cancel'
::PS  if (-not $answer) { Write-Host ''; Write-Host 'Cancelled. Nothing was changed.'; exit 0 }
::PS  $url = Clean-Url $answer
::PS  if (-not $url) { Write-Host '[X] That is not a web address. It has to look like https://abcdefgh.supabase.co'; Write-Host '' }
::PS}
::PS
::PS# ---------- publishable key ----------
::PS$key = ''
::PSwhile (-not $key) {
::PS  $answer = Read-Host 'Publishable key (Project Settings > API keys, sb_publishable_...), or Enter to cancel'
::PS  if (-not $answer) { Write-Host ''; Write-Host 'Cancelled. Nothing was changed.'; exit 0 }
::PS  $key = Clean-Key $answer
::PS  if (-not $key) { Write-Host '[X] That does not look like a key. Paste it exactly, with no spaces.'; Write-Host '' }
::PS}
::PS
::PSWrite-Host ''
::PSWrite-Host ('Checking ' + $url + ' ...')
::PS$check = Test-Project $url $key
::PSif (-not $check.ok) {
::PS  Write-Host ''
::PS  Write-Host ('[X] ' + $check.message)
::PS  $answer = Read-Host 'Save it anyway? [y/N]'
::PS  if ($answer -notmatch '^[Yy]$') { Write-Host ''; Write-Host 'Nothing was changed.'; exit 2 }
::PS}
::PS
::PS$saved = Save-Site $url $key
::PSif (-not $saved) {
::PS  Write-Host ''
::PS  Write-Host '[X] Could not write the settings file. Run this file as an administrator, or copy it next to the program and try again.'
::PS  exit 1
::PS}
::PS
::PSWrite-Host ''
::PSif ($check.ok) { Write-Host 'Done. The project answered and accepted the key.' }
::PSWrite-Host ('This computer now uploads to: ' + $url)
::PSWrite-Host ('Saved in: ' + $saved)
::PSWrite-Host ''
::PSWrite-Host 'Open the program (or press "reload" in it) and it will use this project'
::PSWrite-Host 'from the next upload. Nothing else to do.'
::PSexit 0
