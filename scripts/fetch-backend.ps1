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

# التنزيل والفتح: التنزيل الكبير على رَنَّر جيتهاب بيرجع ملف ناقص من غير ما يرمي
# خطأ، فالملف بيتأكد منه (الحجم وأول بايتين) وبعدين بيتفتح بـ tar، ولو فشل
# بيتعاد التنزيل. من غير كده البناء بيقف عند «the archive could not be opened».
function Get-ZipFile([string]$url, [string]$outFile, [int]$minMb) {
  for ($attempt = 1; $attempt -le 3; $attempt++) {
    if (Test-Path $outFile) { Remove-Item $outFile -Force -ErrorAction SilentlyContinue }
    Write-Host ("Downloading (attempt {0} of 3)..." -f $attempt)
    & curl.exe --fail --location --retry 3 --retry-delay 5 --silent --show-error --output $outFile $url
    if ($LASTEXITCODE -ne 0) {
      Write-Host ("The download failed (curl exit {0})." -f $LASTEXITCODE)
      continue
    }
    if (-not (Test-Path $outFile)) { continue }
    $sizeMb = [math]::Round((Get-Item $outFile).Length / 1MB, 0)
    $fs = [System.IO.File]::OpenRead($outFile)
    $head = New-Object byte[] 2
    $read = $fs.Read($head, 0, 2)
    $fs.Close()
    $isZip = ($read -eq 2 -and $head[0] -eq 0x50 -and $head[1] -eq 0x4B)
    Write-Host ("Downloaded {0} MB (zip file: {1})." -f $sizeMb, $isZip)
    if ($sizeMb -ge $minMb -and $isZip) { return $outFile }
    Write-Host 'The file came back incomplete - downloading it again.'
  }
  Stop-Build "could not download a complete archive from $url"
}

function Expand-ZipFile([string]$zip, [string]$dest) {
  New-Item -ItemType Directory -Force -Path $dest | Out-Null
  & tar.exe -xf $zip -C $dest
  if ($LASTEXITCODE -eq 0) { return }
  Write-Host 'tar could not open it - trying Expand-Archive.'
  try {
    Expand-Archive -Path $zip -DestinationPath $dest -Force
  } catch {
    Stop-Build 'the archive could not be opened after three downloads'
  }
}

# ---------- PostgreSQL 17 ----------
$postgresExe = Join-Path $pgTarget 'bin\postgres.exe'
if (Test-Path $postgresExe) {
  Write-Host 'PostgreSQL is already in place - skipping the download.'
} else {
  Write-Host 'Downloading PostgreSQL 17 (about 300 MB, this takes a few minutes)...'
  $zip = Join-Path $work 'postgres.zip'
  Get-ZipFile -url $PostgresUrl -outFile $zip -minMb 200
  Write-Host 'Unpacking PostgreSQL...'
  Expand-ZipFile -zip $zip -dest $work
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
  Get-ZipFile -url $PostgrestUrl -outFile $zip -minMb 3
  Write-Host 'Unpacking PostgREST...'
  Expand-ZipFile -zip $zip -dest (Join-Path $work 'postgrest')
  $found = Get-ChildItem -Path (Join-Path $work 'postgrest') -Recurse -Filter 'postgrest.exe' | Select-Object -First 1
  if (-not $found) {
    Stop-Build 'the downloaded PostgREST archive does not contain postgrest.exe'
  }
  Copy-Item $found.FullName $postgrestExe -Force
  Write-Host 'PostgREST 12.2.12 is ready in resources\backend\bin.'
}


# postgrest.exe بيستورد LIBPQ.dll (اتأكدت من جدول الاستيراد في الملف نفسه)، وبيقفل
# بـ 0xC0000135 «مكتبة مش موجودة» لو مش لاقيها. مكتبات بوستجريس لازم تبقى جنبه في bin،
# والخطوة دي بتشتغل كل مرة حتى لو الملفين كانوا متحمّلين قبل كده أو جايين من الكاش.
$pgBinDir = Join-Path $pgTarget 'bin'
if (-not (Test-Path $pgBinDir)) { Stop-Build 'the PostgreSQL client libraries folder is missing, PostgREST cannot start without it' }
$dllCount = 0
Get-ChildItem -Path $pgBinDir -Filter '*.dll' -File | ForEach-Object {
  $target = Join-Path $binTarget $_.Name
  if (-not (Test-Path $target) -or (Get-Item $target).Length -ne $_.Length) {
    Copy-Item $_.FullName $target -Force
  }
  $dllCount++
}
Write-Host ("Copied {0} database client libraries next to PostgREST." -f $dllCount)
if (-not (Test-Path (Join-Path $binTarget 'libpq.dll'))) { Stop-Build 'libpq.dll is still missing next to PostgREST' }

Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue

if (-not (Test-Path $postgresExe)) { Stop-Build 'PostgreSQL is still missing after the download step' }
if (-not (Test-Path $postgrestExe)) { Stop-Build 'PostgREST is still missing after the download step' }

$sizeMb = [math]::Round(((Get-ChildItem -Path $backend -Recurse -File | Measure-Object -Property Length -Sum).Sum / 1MB), 0)
Write-Host ''
Write-Host "Backend files ready in resources\backend ($sizeMb MB). You can build the installer now."
