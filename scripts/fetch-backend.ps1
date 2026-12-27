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

New-Item -ItemType Directory -Force -Path $backend, $pgTarget, $binTarget, $work | Out-Null

# ---------- PostgreSQL 17 ----------
$postgresExe = Join-Path $pgTarget 'bin\postgres.exe'
if (Test-Path $postgresExe) {
  Write-Host 'PostgreSQL is already in place - skipping the download.'
} else {
  Write-Host 'Downloading PostgreSQL 17 (about 300 MB, this takes a few minutes)...'
  $zip = Join-Path $work 'postgres.zip'
  # curl.exe is on every Windows runner and handles a file this size far better
  # than Invoke-WebRequest, which buffers it in memory.
  & curl.exe -L --fail --retry 5 --retry-delay 5 --retry-all-errors -o $zip $PostgresUrl
  if ($LASTEXITCODE -ne 0 -or -not (Test-Path $zip)) {
    Stop-Build "could not download PostgreSQL from $PostgresUrl"
  }
  $size = (Get-Item $zip).Length
  Write-Host ("Downloaded {0:N0} bytes" -f $size)
  if ($size -lt 200MB) {
    Stop-Build 'the PostgreSQL download is much smaller than it should be'
  }

  # Only the parts the app calls are unpacked: bin, lib, share and the files at
  # the top of pgsql. Expanding the whole archive fails on this runner because
  # the pgAdmin folders inside it have paths longer than Windows allows, and
  # pgAdmin is not used anyway.
  Write-Host 'Unpacking PostgreSQL...'
  try {
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $archive = [System.IO.Compression.ZipFile]::OpenRead($zip)
    $wanted = @('pgsql/bin/', 'pgsql/lib/', 'pgsql/share/')
    $count = 0
    foreach ($entry in $archive.Entries) {
      $name = $entry.FullName.Replace('\', '/')
      if ([string]::IsNullOrEmpty($entry.Name)) { continue }
      $take = $false
      foreach ($w in $wanted) { if ($name.StartsWith($w)) { $take = $true; break } }
      if (-not $take -and $name.StartsWith('pgsql/') -and -not $name.Substring(6).Contains('/')) { $take = $true }
      if (-not $take) { continue }
      $dest = Join-Path $work $name
      $dir = Split-Path -Parent $dest
      if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
      [System.IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $dest, $true)
      $count++
    }
    $archive.Dispose()
    Write-Host ("Unpacked {0} files" -f $count)
  } catch {
    Stop-Build ("the PostgreSQL archive could not be opened: " + $_.Exception.Message)
  }

  $inner = Join-Path $work 'pgsql'
  if (-not (Test-Path (Join-Path $inner 'bin\postgres.exe'))) {
    Stop-Build 'the downloaded PostgreSQL archive does not contain pgsql\bin\postgres.exe'
  }
  Copy-Item -Path $inner -Destination $backend -Recurse -Force
  # الأدوات اللي البرنامج مش بيستخدمها بتتشال: pgAdmin لوحده 780 ميجا، والبرنامج
  # بينده initdb و postgres و pg_ctl بس (وبيحتاج lib و share عشان initdb).
  # من غير الشيل ده المثبّت بيطلع أكبر من اللازم بمرتين.
  $notNeeded = @('pgAdmin 4', 'doc', 'include', 'StackBuilder', 'pgAdmin_3rd_party_licenses.txt')
  foreach ($item in $notNeeded) {
    $path = Join-Path $pgTarget $item
    if (Test-Path $path) { Remove-Item -Path $path -Recurse -Force -ErrorAction SilentlyContinue }
  }
  Write-Host 'PostgreSQL 17 is ready in resources\backend\pgsql.'
}

# ---------- PostgREST ----------
$postgrestExe = Join-Path $binTarget 'postgrest.exe'
if (Test-Path $postgrestExe) {
  Write-Host 'PostgREST is already in place - skipping the download.'
} else {
  Write-Host 'Downloading PostgREST 12.2.12...'
  $zip = Join-Path $work 'postgrest.zip'
  # The release link redirects to a signed URL, so let curl follow it rather
  # than trusting Invoke-WebRequest with a file of this kind.
  & curl.exe -L --fail --retry 5 --retry-delay 3 --retry-all-errors -o $zip $PostgrestUrl
  if ($LASTEXITCODE -ne 0 -or -not (Test-Path $zip)) {
    Stop-Build "could not download PostgREST from $PostgrestUrl"
  }
  if ((Get-Item $zip).Length -lt 1MB) {
    Stop-Build 'the PostgREST download is much smaller than it should be'
  }
  Write-Host 'Unpacking PostgREST...'
  $pgRestDir = Join-Path $work 'postgrest'
  New-Item -ItemType Directory -Force -Path $pgRestDir | Out-Null
  try {
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $archive = [System.IO.Compression.ZipFile]::OpenRead($zip)
    foreach ($entry in $archive.Entries) {
      if ([string]::IsNullOrEmpty($entry.Name)) { continue }
      $dest = Join-Path $pgRestDir $entry.Name
      [System.IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $dest, $true)
    }
    $archive.Dispose()
  } catch {
    Stop-Build ("the PostgREST archive could not be opened: " + $_.Exception.Message)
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

$sizeMb = [math]::Round(((Get-ChildItem -Path $backend -Recurse -File | Measure-Object -Property Length -Sum).Sum / 1MB), 0)
Write-Host ''
Write-Host "Backend files ready in resources\backend ($sizeMb MB). You can build the installer now."
