# Downloads the binaries the app needs to run its own database, and puts them in place.
# Run it once (or let `npm run dist:win` run it for you). It skips anything already there.
param(
  [string]$PostgresUrl = 'https://get.enterprisedb.com/postgresql/postgresql-17.12-2-windows-x64-binaries.zip',
  [string]$PostgrestUrl = 'https://github.com/PostgREST/postgrest/releases/download/v12.2.12/postgrest-v12.2.12-windows-x86-64.zip'
)

$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$backend = Join-Path $root 'resources\backend'
$pgTarget = Join-Path $backend 'pgsql'
$binTarget = Join-Path $backend 'bin'
$work = Join-Path $env:TEMP ('egsoft-backend-' + [guid]::NewGuid().ToString('N'))

function Stop-Build([string]$message) {
  Write-Host ''
  Write-Host "FAILED: $message" -ForegroundColor Red
  Write-Host 'The build stops here so we do not ship an installer without its database files.'
  exit 1
}

function Download-File([string]$url, [string]$out) {
  if (Get-Command curl.exe -ErrorAction SilentlyContinue) {
    Write-Host "Downloading $url"
    & curl.exe -L --fail --retry 3 --retry-delay 2 -C - -o $out $url
    if ($LASTEXITCODE -ne 0) { Stop-Build "could not download $url (curl exit code $LASTEXITCODE)" }
  } else {
    Write-Host "Downloading $url"
    Invoke-WebRequest -Uri $url -OutFile $out -UseBasicParsing
  }
}

New-Item -ItemType Directory -Force -Path $backend, $pgTarget, $binTarget, $work | Out-Null

# ---------- PostgreSQL 17 ----------
$postgresExe = Join-Path $pgTarget 'bin\postgres.exe'
if (Test-Path $postgresExe) {
  Write-Host 'PostgreSQL is already in place - skipping the download.'
} else {
  Write-Host 'Downloading PostgreSQL 17 (about 300 MB, this takes a few minutes)...'
  $zip = Join-Path $work 'postgres.zip'
  try {
    Download-File $PostgresUrl $zip
  } catch {
    Stop-Build "could not download PostgreSQL from $PostgresUrl"
  }
  Write-Host 'Unpacking PostgreSQL...'
  try {
    Expand-Archive -Path $zip -DestinationPath $work -Force
  } catch {
    Stop-Build 'the PostgreSQL download finished but the archive could not be opened'
  }
  $inner = Join-Path $work 'pgsql'
  if (-not (Test-Path (Join-Path $inner 'bin\postgres.exe'))) {
    Stop-Build 'the downloaded PostgreSQL archive does not contain pgsql\bin\postgres.exe'
  }
  Copy-Item -Path $inner -Destination $backend -Recurse -Force
  Write-Host 'PostgreSQL 17 is ready in resources\backend\pgsql.'
}

# ---------- PostgREST ----------
$postgrestExe = Join-Path $binTarget 'postgrest.exe'
if (Test-Path $postgrestExe) {
  Write-Host 'PostgREST is already in place - skipping the download.'
} else {
  Write-Host 'Downloading PostgREST 12.2.12...'
  $zip = Join-Path $work 'postgrest.zip'
  try {
    Download-File $PostgrestUrl $zip
  } catch {
    Stop-Build "could not download PostgREST from $PostgrestUrl"
  }
  Write-Host 'Unpacking PostgREST...'
  try {
    Expand-Archive -Path $zip -DestinationPath (Join-Path $work 'postgrest') -Force
  } catch {
    Stop-Build 'the PostgREST download finished but the archive could not be opened'
  }
  $found = Get-ChildItem -Path (Join-Path $work 'postgrest') -Recurse -Filter 'postgrest.exe' | Select-Object -First 1
  if (-not $found) {
    Stop-Build 'the downloaded PostgREST archive does not contain postgrest.exe'
  }
  Copy-Item $found.FullName $postgrestExe -Force
  Write-Host 'PostgREST 12.2.12 is ready in resources\backend\bin.'
}

Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue

if (-not (Test-Path $postgresExe)) { Stop-Build 'PostgreSQL is still missing after the download step' }
if (-not (Test-Path $postgrestExe)) { Stop-Build 'PostgREST is still missing after the download step' }

Write-Host ''
Write-Host 'All backend files are in place. You can build the installer now.'
