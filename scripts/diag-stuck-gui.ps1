# Capture diagnostics while the BlueCode GUI installer is stuck.
# Important: keep the GUI open when running this script. Inno Setup removes
# its temporary directory after the GUI exits.
#
# Usage:
#   powershell -NoProfile -ExecutionPolicy Bypass -File "G:\bluecode-launch\.worktree\default_bluecode_install_mode\scripts\diag-stuck-gui.ps1"

$ErrorActionPreference = "Continue"

$Diag = Join-Path $env:USERPROFILE ("Desktop\bluecode-stuck-diag-" + (Get-Date -Format "yyyyMMdd-HHmmss"))
New-Item -Force -ItemType Directory -Path $Diag | Out-Null

function DiagPath([string]$Name) {
  return Join-Path $Diag $Name
}

Write-Host ("Diag dir: " + $Diag)

# 1. Process tree: setup.exe / cmd.exe / mitc-bluecode-env.exe / conhost.
Write-Host "[1/6] Capture process tree"
$procs = Get-CimInstance Win32_Process | Where-Object {
  $_.Name -match '(?i)mitc-bluecode-env|setup|^cmd\.exe$|conhost|inno|^_iu'
}
$procs |
  Select-Object ProcessId, ParentProcessId, Name, CreationDate, ExecutablePath, CommandLine |
  Format-List | Out-File (DiagPath "01-processes.txt") -Encoding UTF8

Get-CimInstance Win32_Process |
  Select-Object ProcessId, ParentProcessId, Name |
  Sort-Object ProcessId |
  Format-Table -AutoSize | Out-String |
  Out-File (DiagPath "01-processes-all.txt") -Encoding UTF8

# 2. Inno Setup temp dirs: %TEMP%\is-*.tmp.
Write-Host "[2/6] Copy Inno temp files"
$innoListing = DiagPath "02-inno-tmp-listing.txt"
$innoTmpDirs = Get-ChildItem $env:TEMP -Directory -Filter "is-*.tmp" -ErrorAction SilentlyContinue

"# Inno Setup temp dir candidates" | Out-File $innoListing -Encoding UTF8
foreach ($d in $innoTmpDirs) {
  ("=== " + $d.FullName + " LastWriteTime=" + $d.LastWriteTime + " ===") |
    Out-File $innoListing -Append -Encoding UTF8

  Get-ChildItem $d.FullName -ErrorAction SilentlyContinue |
    Select-Object Name, Length, LastWriteTime |
    Format-Table -AutoSize | Out-String |
    Out-File $innoListing -Append -Encoding UTF8

  foreach ($file in "bluecode-progress.log", "bluecode-exit.txt", "bluecode-runner.log", "bluecode-runner.cmd") {
    $src = Join-Path $d.FullName $file
    if (Test-Path $src) {
      $dst = DiagPath ("02-" + $d.Name + "-" + $file)
      Copy-Item $src $dst -Force -ErrorAction SilentlyContinue
    }
  }
}

if (-not $innoTmpDirs) {
  "No is-*.tmp dir found. The GUI may have already exited and Inno may have cleaned temp files." |
    Out-File $innoListing -Append -Encoding UTF8
}

# 3. Inno Setup logs.
Write-Host "[3/6] Copy Inno setup logs"
Get-ChildItem $env:TEMP -Filter "Setup Log *.txt" -ErrorAction SilentlyContinue |
  Sort-Object LastWriteTime -Descending |
  Select-Object -First 3 |
  ForEach-Object {
    Copy-Item $_.FullName (DiagPath ("03-" + $_.Name)) -Force -ErrorAction SilentlyContinue
  }

# 4. mitc-bluecode-env init logs.
Write-Host "[4/6] Copy init logs"
$reportsCandidates = @(
  "G:\mitc-bluecode\.bluecode-env\reports",
  (Join-Path $env:USERPROFILE ".bluecode-env\reports"),
  (Join-Path $env:LOCALAPPDATA "bluecode-env\reports")
) | Where-Object { Test-Path $_ }

foreach ($d in $reportsCandidates) {
  Get-ChildItem $d -Filter "init-*.log" -ErrorAction SilentlyContinue |
    Sort-Object LastWriteTime -Descending |
    Select-Object -First 3 |
    ForEach-Object {
      Copy-Item $_.FullName (DiagPath ("04-init-" + $_.Name)) -Force -ErrorAction SilentlyContinue
    }
}

# 5. Installed exe version and timestamp.
Write-Host "[5/6] Inspect installed exe"
$exeInfo = DiagPath "05-installed-exe.txt"
$installCandidates = @(
  "G:\mitc-bluecode\mitc-bluecode-env.exe",
  (Join-Path $env:LOCALAPPDATA "Programs\mitc-bluecode\mitc-bluecode-env.exe")
) | Where-Object { Test-Path $_ }

"# Installed mitc-bluecode-env.exe candidates" | Out-File $exeInfo -Encoding UTF8
foreach ($p in $installCandidates) {
  $f = Get-Item $p
  $lines = @(
    $f.FullName,
    ("  LastWriteTime  = " + $f.LastWriteTime),
    ("  Length         = " + $f.Length),
    ("  FileVersion    = " + $f.VersionInfo.FileVersion),
    ("  ProductVersion = " + $f.VersionInfo.ProductVersion),
    ""
  )
  $lines | Out-File $exeInfo -Append -Encoding UTF8
}

if (-not $installCandidates) {
  "No installed exe candidate found." | Out-File $exeInfo -Append -Encoding UTF8
}

# 6. state.json and manifest.json.
Write-Host "[6/6] Copy state and manifest"
$stateCandidates = @(
  "G:\mitc-bluecode\.bluecode-env",
  (Join-Path $env:USERPROFILE ".bluecode-env"),
  (Join-Path $env:LOCALAPPDATA "bluecode-env")
) | Where-Object { Test-Path $_ }

foreach ($d in $stateCandidates) {
  foreach ($name in "state.json", "manifest.json") {
    $src = Join-Path $d $name
    if (Test-Path $src) {
      $safeDir = ($d -replace '[:\\]', '_').Trim('_')
      Copy-Item $src (DiagPath ("06-" + $safeDir + "-" + $name)) -Force -ErrorAction SilentlyContinue
    }
  }
}

Write-Host ""
Write-Host "==============================================================="
Write-Host "Diagnostics saved to:"
Write-Host ("  " + $Diag)
Write-Host ""
Write-Host "Please send the whole directory, or paste these files:"
Write-Host "  - 01-processes.txt"
Write-Host "  - 02-inno-tmp-listing.txt"
Write-Host "  - 02-is-*.tmp-bluecode-progress.log"
Write-Host "  - 02-is-*.tmp-bluecode-exit.txt"
Write-Host "  - 02-is-*.tmp-bluecode-runner.log"
Write-Host "  - 02-is-*.tmp-bluecode-runner.cmd"
Write-Host "  - 03-Setup Log *.txt"
Write-Host "  - 04-init-*.log"
Write-Host "  - 05-installed-exe.txt"
Write-Host "==============================================================="
