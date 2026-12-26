# Downloads the binaries the app needs to run its own database, and puts them in place.
# Run it once (or let `npm run dist:win` run it for you). It skips anything already there
# and keeps the downloaded archives so a re-run never downloads them again.
param(
  [string]$PostgresUrl = 'https://get.enterprisedb.com/postgresql/postgresql-17.12-2-windows-x64-binaries.zip',
  [string]$PostgrestUrl = 'https://github.com/PostgREST/postgrest/releases/download/v12.2.12/postgrest-v12.2.12-windows-x86-64.zip'
)

$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$backend = Join-Path $root 'resources\backend'
$pgTarget = Join-Path $backend 'pgsql'
$binTarget = Join-Path $backend 'bin'
$cache = Join-Path $backend '.cache'
$work = Join-Path $env:TEMP ('egsoft-backend-' + [guid]::NewGuid().ToString('N'))

function Stop-Build([string]$message) {
  Write-Host ''
  Write-Host "FAILED: $message" -ForegroundColor Red
  Write-Host 'The build stops here so we do not ship an installer without its database files.'
  exit 1
}

function Download-File([string]$url, [string]$out) {
  if (Test-Path $out) {
    Write-Host "Already downloaded: $(Split-Path -Leaf $out)"
    return
  }
  if (Get-Command curl.exe -ErrorAction SilentlyContinue) {
    Write-Host "Downloading $(Split-Path -Leaf $out) ..."
    & curl.exe -L --fail --retry 3 --retry-delay 2 -C - -o $out $url
    if ($LASTEXITCODE -ne 0) { Stop-Build "could not download $url (curl exit code $LASTEXITCODE)" }
  } else {
    Write-Host "Downloading $(Split-Path -Leaf $out) ..."
    Invoke-WebRequest -Uri $url -OutFile $out -UseBasicParsing
  }
}

# 7-Zip ships inside the project (node_modules\7zip-bin) and is several times faster than
# Expand-Archive on an archive this size. Windows' own tar.exe is the next best. Both are
# optional: we fall back to Expand-Archive if neither is there.
function Expand-Fast([string]$zip, [string]$dest) {
  if (-not (Test-Path $zip)) { throw "the archive $zip is missing" }
  $size = (Get-Item $zip).Length
  Write-Host ("Archive size: {0:N0} bytes" -f $size)

  # tar.exe ships with Windows 10 and later, reads zip files and is much faster than
  # Expand-Archive. Native tools can write to stderr, so the global Stop preference is
  # relaxed for the duration of these calls.
  $previous = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    if (Get-Command tar.exe -ErrorAction SilentlyContinue) {
      Write-Host 'Unpacking with tar ...'
      & tar.exe -xf $zip -C $dest
      if ($LASTEXITCODE -eq 0) { Write-Host 'Unpacked.'; return }
      Write-Host "tar exited with $LASTEXITCODE, trying 7-Zip ..."
    }
    $sevenZip = Get-ChildItem -Path (Join-Path $root 'node_modules\7zip-bin') -Recurse -Filter '7za.exe' -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($sevenZip) {
      Write-Host 'Unpacking with 7-Zip ...'
      & $sevenZip.FullName x $zip "-o$dest" -y
      if ($LASTEXITCODE -eq 0) { Write-Host 'Unpacked.'; return }
      Write-Host "7-Zip exited with $LASTEXITCODE, trying Expand-Archive ..."
    }
    Write-Host 'Unpacking with Expand-Archive (slow) ...'
    Expand-Archive -Path $zip -DestinationPath $dest -Force
    Write-Host 'Unpacked.'
  } finally {
    $ErrorActionPreference = $previous
  }
}

New-Item -ItemType Directory -Force -Path $backend, $pgTarget, $binTarget, $cache, $work | Out-Null

# ---------- PostgreSQL 17 ----------
$postgresExe = Join-Path $pgTarget 'bin\postgres.exe'
if (Test-Path $postgresExe) {
  Write-Host 'PostgreSQL is already in place - skipping.'
} else {
  $zip = Join-Path $cache 'postgres-17.zip'
  Download-File $PostgresUrl $zip
  try {
    Expand-Fast $zip $work
  } catch {
    Stop-Build 'the PostgreSQL archive could not be opened'
  }
  $inner = Join-Path $work 'pgsql'
  if (-not (Test-Path (Join-Path $inner 'bin\postgres.exe'))) {
    Stop-Build 'the downloaded PostgreSQL archive does not contain pgsql\bin\postgres.exe'
  }
  Write-Host 'Copying PostgreSQL into the project ...'
  Copy-Item -Path $inner -Destination $backend -Recurse -Force
  Write-Host 'PostgreSQL 17 is ready in resources\backend\pgsql.'
}

# ---------- PostgREST ----------
$postgrestExe = Join-Path $binTarget 'postgrest.exe'
if (Test-Path $postgrestExe) {
  Write-Host 'PostgREST is already in place - skipping.'
} else {
  $zip = Join-Path $cache 'postgrest.zip'
  Download-File $PostgrestUrl $zip
  $pgrestWork = Join-Path $work 'postgrest'
  New-Item -ItemType Directory -Force -Path $pgrestWork | Out-Null
  try {
    Expand-Fast $zip $pgrestWork
  } catch {
    Stop-Build 'the PostgREST archive could not be opened'
  }
  $found = Get-ChildItem -Path $pgrestWork -Recurse -Filter 'postgrest.exe' | Select-Object -First 1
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
Write-Host 'All backend files are in place. Building the installer now.'
