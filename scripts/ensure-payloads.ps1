param(
  [switch]$Force
)

$ErrorActionPreference = "Stop"

$RepoRoot = Split-Path -Parent $PSScriptRoot
$PayloadDir = Join-Path $RepoRoot "payloads\github-archives"
$SuperpowersZip = Join-Path $PayloadDir "superpowers-main.zip"
$SuperpowersSha = Join-Path $PayloadDir "superpowers-main.zip.sha256"
$SuperpowersUrl = "https://github.com/obra/superpowers/archive/refs/heads/main.zip"

$ExpectedEntries = @(
  ".opencode/plugins/superpowers.js",
  "package.json",
  "skills/using-superpowers/SKILL.md",
  "skills/writing-skills/SKILL.md",
  "skills/test-driven-development/SKILL.md"
)

function Test-ZipPayload {
  param([Parameter(Mandatory)][string]$ZipPath)

  if (-not (Test-Path -LiteralPath $ZipPath)) { return $false }

  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $zip = $null
  try {
    $zip = [System.IO.Compression.ZipFile]::OpenRead($ZipPath)
    $names = @($zip.Entries | ForEach-Object { $_.FullName -replace '\\', '/' })
    foreach ($expected in $ExpectedEntries) {
      $suffix = "/" + $expected
      $found = $false
      foreach ($name in $names) {
        if ($name.EndsWith($suffix, [System.StringComparison]::Ordinal)) {
          $found = $true
          break
        }
      }
      if (-not $found) { return $false }
    }
    return $true
  } catch {
    return $false
  } finally {
    if ($null -ne $zip) { $zip.Dispose() }
  }
}

function Get-FileSha256 {
  param([Parameter(Mandatory)][string]$FilePath)

  $stream = $null
  $sha = $null
  try {
    $stream = [System.IO.File]::OpenRead($FilePath)
    $sha = [System.Security.Cryptography.SHA256]::Create()
    $bytes = $sha.ComputeHash($stream)
    return (($bytes | ForEach-Object { $_.ToString("x2") }) -join "")
  } finally {
    if ($null -ne $sha) { $sha.Dispose() }
    if ($null -ne $stream) { $stream.Dispose() }
  }
}

New-Item -ItemType Directory -Force -Path $PayloadDir | Out-Null

if ((-not $Force) -and (Test-ZipPayload -ZipPath $SuperpowersZip)) {
  $hash = Get-FileSha256 -FilePath $SuperpowersZip
  Set-Content -Encoding ASCII -LiteralPath $SuperpowersSha -Value "$hash  superpowers-main.zip"
  Write-Host "[OK] superpowers payload already exists: $SuperpowersZip"
  Write-Host "     sha256: $hash"
  return
}

$tmp = "$SuperpowersZip.tmp"
if (Test-Path -LiteralPath $tmp) { Remove-Item -LiteralPath $tmp -Force }

Write-Host "[INFO] Downloading superpowers payload from GitHub..."
Write-Host "       $SuperpowersUrl"
Invoke-WebRequest -Uri $SuperpowersUrl -OutFile $tmp -UseBasicParsing

if (-not (Test-ZipPayload -ZipPath $tmp)) {
  Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue
  throw "Downloaded superpowers payload is invalid or missing expected files."
}

Move-Item -LiteralPath $tmp -Destination $SuperpowersZip -Force
$hash = Get-FileSha256 -FilePath $SuperpowersZip
Set-Content -Encoding ASCII -LiteralPath $SuperpowersSha -Value "$hash  superpowers-main.zip"

Write-Host "[OK] superpowers payload ready: $SuperpowersZip"
Write-Host "     sha256: $hash"
