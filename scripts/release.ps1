# =============================================================================
# release.ps1 — 一键发布 mitc-bluecode-install
#
# 串起：build:all → 生成 release 目录 → npm publish 到公司 registry。
#
# 使用（推荐三条高频命令）：
#   .\scripts\release.ps1 pack exe
#   .\scripts\release.ps1 pack release
#   .\scripts\release.ps1 publish release
#
# 兼容旧 GitLab 发布流（不推荐；当前 release 分发以 npm 为准）：
#   .\scripts\release.ps1 -ReleaseTitle "v1.1.0：禁用 C 盘、统一安装路径"
#   .\scripts\release.ps1 -ReleaseTitle "..." -SkipBuild     # 复用现有 zip
#   .\scripts\release.ps1 -ReleaseTitle "..." -Force         # 清理别名 tag / 重绑 tag / 重建 release
#   .\scripts\release.ps1 -ReleaseTitle "..." -DryRun        # 只打印将要做什么
#
# 默认从 package.json 读版本号。
#
# publish release 不动 git；只发布 pack-release.cmd 生成的 npm 包目录。
# =============================================================================

[CmdletBinding()]
param(
  [Parameter(Position = 0)]
  [string]$Command,
  [Parameter(Position = 1)]
  [string]$Target,
  [string]$ReleaseTitle,

  [string]$Version,
  [string]$Tag,
  [string]$ReleaseNotes = "",
  [string]$Branch       = "master",
  [string]$ReadmeRepoPath = "G:\mitc-bluecode-install",
  [string]$PreinstallPlugins,
  [switch]$SkipBuild,
  [switch]$Force,
  [switch]$DryRun,
  [Alias("h", "Help")]
  [switch]$ShowHelp
)

$ErrorActionPreference = "Stop"

# --- 发布常量 --------------------------------------------------------------
# GitLab 相关常量仅供历史 GitLab 发布流使用；当前 publish release 使用 npm。
$ProjectPath = "11084518/mitc-bluecode-install"
$PackageName = "mitc-bluecode-install"
$GitLabBase  = "https://gitlab.vmic.xyz"
$NpmPackageName = "@mitc/mitc-bluecode-install"
$NpmRegistry = "https://npm.vmic.xyz/"

# --- 路径推导 --------------------------------------------------------------
$RepoRoot    = Split-Path -Parent $PSScriptRoot
$PackageJson = Join-Path $RepoRoot "package.json"
$PreinstallConfigPath = Join-Path $RepoRoot "config\release-preinstall.json"
$VersionSpecified = $PSBoundParameters.ContainsKey("Version")

if (-not $Version) {
  if (-not (Test-Path -LiteralPath $PackageJson)) {
    throw "Missing package.json: $PackageJson"
  }
  $Version = (Get-Content -LiteralPath $PackageJson -Raw | ConvertFrom-Json).version
  if (-not $Version) { throw "package.json has no .version field" }
}
if (-not $Tag) { $Tag = "v$Version" }

$ZipName  = "$PackageName-$Version.zip"
$ZipPath  = Join-Path $RepoRoot "release\$ZipName"
$ReleaseDir = Join-Path $RepoRoot "release\$PackageName-$Version"

$ProjectIdEncoded = [uri]::EscapeDataString($ProjectPath)
$TagEncoded       = [uri]::EscapeDataString($Tag)

$ApiBase          = "$GitLabBase/api/v4/projects/$ProjectIdEncoded"
$ReleasePageUrl   = "$GitLabBase/$ProjectPath/-/releases/$Tag"
$PackageUrl       = "$ApiBase/packages/generic/$PackageName/$Version/$ZipName"

# --- 输出辅助 --------------------------------------------------------------
function Write-Section([string]$t) {
  Write-Host ""
  Write-Host ("===== {0} =====" -f $t) -ForegroundColor Cyan
}
function Write-Ok   ([string]$t) { Write-Host "[OK] $t"     -ForegroundColor Green }
function Write-Info ([string]$t) { Write-Host "    $t" }
function Write-Warn ([string]$t) { Write-Host "[WARN] $t"   -ForegroundColor Yellow }
function Write-Plan ([string]$t) { Write-Host "[DRY-RUN] $t" -ForegroundColor Gray }
function Throw-Fail ([string]$t) {
  Write-Host "[FAIL] $t" -ForegroundColor Red
  throw $t
}
function Get-PreinstallSourceDescription {
  if ($PreinstallPlugins) {
    return "command-line override: $PreinstallPlugins"
  }
  if (Test-Path -LiteralPath $PreinstallConfigPath) {
    return "config file: $PreinstallConfigPath"
  }
  return "registry defaults"
}
function Invoke-WithPreinstallEnv {
  param(
    [Parameter(Mandatory)][scriptblock]$Script
  )
  $oldValue = $env:MITC_PREINSTALL_PLUGINS
  try {
    if ($PreinstallPlugins) {
      $env:MITC_PREINSTALL_PLUGINS = $PreinstallPlugins
      Write-Info "Preinstall source = command-line override: $PreinstallPlugins"
    } else {
      Remove-Item Env:MITC_PREINSTALL_PLUGINS -ErrorAction SilentlyContinue
      Write-Info ("Preinstall source = {0}" -f (Get-PreinstallSourceDescription))
    }
    & $Script
  } finally {
    if ($null -eq $oldValue) {
      Remove-Item Env:MITC_PREINSTALL_PLUGINS -ErrorAction SilentlyContinue
    } else {
      $env:MITC_PREINSTALL_PLUGINS = $oldValue
    }
  }
}
function Write-Usage {
  @"
Usage:
  .\scripts\release.ps1 pack exe
  .\scripts\release.ps1 pack release
  .\scripts\release.ps1 publish release
  # publish release 会发布 release\<version> 目录到 npm.vmic.xyz

Legacy usage:
  .\scripts\release.ps1 -ReleaseTitle "<title>"    # legacy GitLab flow, not recommended

Examples:
  .\scripts\release.ps1 pack exe
  .\scripts\release.ps1 pack release
  .\scripts\release.ps1 publish release
  .\scripts\release.ps1 pack release -PreinstallPlugins "superpowers,omo,bluecode-guard"
  .\scripts\release.ps1 publish release -version 1.3.0
  .\scripts\release.ps1 publish release -DryRun

Options:
  -ReleaseTitle     Legacy GitLab Release title. npm publish release does not use it.
  -Version          Override and sync version files (package.json/package-lock.json/BluecodeEnv.iss).
  -Tag              Legacy GitLab flow only.
  -ReleaseNotes     Release description body.
  -Branch           Legacy GitLab flow only.
  -ReadmeRepoPath   Legacy GitLab flow only.
  -PreinstallPlugins  Comma-separated plugin set that overrides config/release-preinstall.json. All listed plugins are default-selected; use "all" for all plugins.
  -SkipBuild        For `publish release`: reuse existing release\... directory without rebuilding.
                    Default is to rebuild. Use only when you are sure release\... is up-to-date.
                    Also used by the legacy GitLab flow.
  -Force            Legacy GitLab flow only.
  -DryRun           Print actions only. No npm publish.
  -h / -Help        Show this help and exit.

Environment:
  npm login --registry=https://npm.vmic.xyz/ must have been completed before publish release.

More details:
  See scripts/release-guide.md
"@ | Write-Host
}

function Load-TokenFromEnvFile {
  $envFile = Join-Path $PSScriptRoot ".env"
  if (-not (Test-Path -LiteralPath $envFile)) { return $null }
  $line = Get-Content -LiteralPath $envFile | Where-Object { $_ -match '^\s*GITLAB_TOKEN=' } | Select-Object -First 1
  if (-not $line) { return $null }
  return ($line -replace '^\s*GITLAB_TOKEN=', '').Trim()
}

function Set-JsonVersionWithNode {
  param(
    [Parameter(Mandatory)][string]$FilePath,
    [Parameter(Mandatory)][string]$NewVersion,
    [switch]$UpdateLockRoot
  )
  $code = @'
const fs = require("fs");
const filePath = process.argv[1];
const newVersion = process.argv[2];
const updateLockRoot = process.argv[3] === "lock";
const data = JSON.parse(fs.readFileSync(filePath, "utf8"));
data.version = newVersion;
if (updateLockRoot && data.packages && data.packages[""] && typeof data.packages[""] === "object") {
  data.packages[""].version = newVersion;
}
fs.writeFileSync(filePath, JSON.stringify(data, null, 2) + "\n", "utf8");
'@
  $mode = if ($UpdateLockRoot) { "lock" } else { "plain" }
  $output = & node -e $code $FilePath $NewVersion $mode 2>&1
  if ($LASTEXITCODE -ne 0) {
    Throw-Fail ("Failed to update version in {0}:`n{1}" -f $FilePath, (($output | Out-String).Trim()))
  }
}

function Sync-VersionFiles {
  param(
    [Parameter(Mandatory)][string]$RepoRootPath,
    [Parameter(Mandatory)][string]$TargetVersion,
    [switch]$DryRunMode
  )
  $pkgPath = Join-Path $RepoRootPath "package.json"
  $lockPath = Join-Path $RepoRootPath "package-lock.json"
  $issPath = Join-Path $RepoRootPath "installer-gui\BluecodeEnv.iss"

  if ($DryRunMode) {
    Write-Plan "Set version=$TargetVersion in package.json"
    Write-Plan "Set version=$TargetVersion in package-lock.json (root + packages[''])"
    Write-Plan ("Set #define MyAppVersion '{0}' in installer-gui\\BluecodeEnv.iss" -f $TargetVersion)
    Write-Plan "Run node scripts\sync-version.mjs"
    return
  }

  if (-not (Test-Path -LiteralPath $pkgPath)) { Throw-Fail "Missing file: $pkgPath" }
  if (-not (Test-Path -LiteralPath $lockPath)) { Throw-Fail "Missing file: $lockPath" }
  if (-not (Test-Path -LiteralPath $issPath)) { Throw-Fail "Missing file: $issPath" }

  Set-JsonVersionWithNode -FilePath $pkgPath -NewVersion $TargetVersion
  Set-JsonVersionWithNode -FilePath $lockPath -NewVersion $TargetVersion -UpdateLockRoot

  $issContent = [System.IO.File]::ReadAllText($issPath, [System.Text.UTF8Encoding]::new($false))
  $pattern = '(?m)^(#define\s+MyAppVersion\s+")([^"]+)(".*)$'
  if (-not [regex]::IsMatch($issContent, $pattern)) {
    Throw-Fail "Cannot locate '#define MyAppVersion' in $issPath"
  }
  $nextIssContent = [regex]::Replace(
    $issContent,
    $pattern,
    {
      param($m)
      return "{0}{1}{2}" -f $m.Groups[1].Value, $TargetVersion, $m.Groups[3].Value
    },
    1
  )
  [System.IO.File]::WriteAllText($issPath, $nextIssContent, [System.Text.UTF8Encoding]::new($false))

  $syncScript = Join-Path $RepoRootPath "scripts\sync-version.mjs"
  if (-not (Test-Path -LiteralPath $syncScript)) { Throw-Fail "Missing file: $syncScript" }
  $syncOutput = & node $syncScript 2>&1
  if ($LASTEXITCODE -ne 0) {
    Throw-Fail ("sync-version.mjs failed:`n{0}" -f (($syncOutput | Out-String).Trim()))
  }
  if ($syncOutput) { Write-Ok (($syncOutput | Out-String).Trim()) }

  Write-Ok ("Version files synchronized to {0}" -f $TargetVersion)
}

if ($ShowHelp) {
  Write-Usage
  return
}

$verb = ""
if ($null -ne $Command) { $verb = $Command.Trim().ToLowerInvariant() }
$noun = ""
if ($null -ne $Target) { $noun = $Target.Trim().ToLowerInvariant() }
$isPackExe = ($verb -eq "pack" -and $noun -eq "exe")
$isPackRelease = ($verb -eq "pack" -and $noun -eq "release")
$isPublishRelease = ($verb -eq "publish" -and $noun -eq "release")

if (($verb -or $noun) -and -not ($isPackExe -or $isPackRelease -or $isPublishRelease)) {
  Throw-Fail "Unsupported command '$Command $Target'. Allowed: pack exe | pack release | publish release"
}

if ($VersionSpecified) {
  Sync-VersionFiles -RepoRootPath $RepoRoot -TargetVersion $Version -DryRunMode:$DryRun
}

if ($isPackExe) {
  if ($DryRun) {
    Write-Plan ("Preinstall source = {0}" -f (Get-PreinstallSourceDescription))
    Write-Plan "Run npm run build:exe then npm run build:setup in $RepoRoot"
    return
  }
  Push-Location $RepoRoot
  try {
    Invoke-WithPreinstallEnv {
      & npm run build:exe
      if ($LASTEXITCODE -ne 0) { Throw-Fail "npm run build:exe failed (exit $LASTEXITCODE)" }
      & npm run build:setup
      if ($LASTEXITCODE -ne 0) { Throw-Fail "npm run build:setup failed (exit $LASTEXITCODE)" }
    }
  } finally {
    Pop-Location
  }
  Write-Ok "pack exe completed"
  return
}

if ($isPackRelease) {
  if ($DryRun) {
    Write-Plan ("Preinstall source = {0}" -f (Get-PreinstallSourceDescription))
    Write-Plan "Run npm run build:all in $RepoRoot"
    return
  }
  Push-Location $RepoRoot
  try {
    Invoke-WithPreinstallEnv {
      & npm run build:all
      if ($LASTEXITCODE -ne 0) { Throw-Fail "npm run build:all failed (exit $LASTEXITCODE)" }
    }
  } finally {
    Pop-Location
  }
  Write-Ok "pack release completed"
  return
}

if ($isPublishRelease) {
  Write-Section "1/4 Pre-flight"
  Write-Info "Version       = $Version"
  Write-Info "Package       = $NpmPackageName"
  Write-Info "Registry      = $NpmRegistry"
  Write-Info "Release dir   = $ReleaseDir"
  if ($DryRun) { Write-Warn "DryRun mode: npm publish is simulated." }

  # publish release 默认始终重新 build：避免「源码改了但 release\ 目录还在 → 直接
  # 把上一次的旧产物 publish 上去」的隐性陷阱（曾经造成 1.5.9 发布时 launch.mjs /
  # upgrade.mjs 的 sanitize 修复没进 build，npm 上拿到的是缺修复的 exe）。
  # 需要复用既有 release\ 产物时显式加 -SkipBuild。
  $releasePackageJson = Join-Path $ReleaseDir "package.json"
  $forcePackRelease = [bool]$PreinstallPlugins -or (Test-Path -LiteralPath $PreinstallConfigPath)
  $artifactsMissing = (-not (Test-Path -LiteralPath $ReleaseDir)) -or (-not (Test-Path -LiteralPath $releasePackageJson))

  if ($SkipBuild) {
    if ($forcePackRelease) {
      Throw-Fail "-SkipBuild cannot be combined with -PreinstallPlugins or with an existing config\release-preinstall.json; preinstall overlay forces a rebuild."
    }
    if ($artifactsMissing) {
      Throw-Fail "-SkipBuild requested but release artifacts are missing or incomplete: $ReleaseDir. Drop -SkipBuild or run '.\scripts\release.ps1 pack release' first."
    }
    Write-Warn "-SkipBuild: reusing existing release artifacts in $ReleaseDir."
    Write-Warn "NOTE: stale binaries WILL be published if you forgot to rebuild."
  } else {
    Write-Info "Default: rebuilding release artifacts before publish (pass -SkipBuild to reuse existing release\... directory)."
    if ($DryRun) {
      Write-Plan ("Preinstall source = {0}" -f (Get-PreinstallSourceDescription))
      Write-Plan "Run npm run build:all in $RepoRoot"
    } else {
      Push-Location $RepoRoot
      try {
        Invoke-WithPreinstallEnv {
          & npm run build:all
          if ($LASTEXITCODE -ne 0) { Throw-Fail "npm run build:all failed (exit $LASTEXITCODE)" }
        }
      } finally {
        Pop-Location
      }
      Write-Ok "Release artifacts built"
    }
  }

  if (-not (Test-Path -LiteralPath $ReleaseDir)) {
    if ($DryRun) {
      Write-Warn "Release directory is still missing; metadata verification is skipped in DryRun."
    } else {
      Throw-Fail "Build completed but release directory was not found: $ReleaseDir"
    }
  }
  if (-not (Test-Path -LiteralPath $releasePackageJson)) {
    if ($DryRun) {
      Write-Warn "Release npm package metadata is still missing; metadata verification is skipped in DryRun."
    } else {
      Throw-Fail "Build completed but release npm package metadata was not found: $releasePackageJson"
    }
  } else {
    $releasePackage = Get-Content -LiteralPath $releasePackageJson -Raw | ConvertFrom-Json
    if ($releasePackage.name -ne $NpmPackageName) {
      Throw-Fail "Release package name mismatch: expected $NpmPackageName, got $($releasePackage.name)"
    }
    if ($releasePackage.version -ne $Version) {
      Throw-Fail "Release package version mismatch: expected $Version, got $($releasePackage.version)"
    }
    Write-Ok "Release npm package metadata verified"
  }

  Write-Section "2/4 Check npm login"
  if ($DryRun) {
    Write-Plan "npm whoami --registry=$NpmRegistry"
  } else {
    $whoamiOutput = & npm whoami "--registry=$NpmRegistry" 2>&1
    if ($LASTEXITCODE -ne 0) {
      Throw-Fail ("npm registry login check failed. Run 'npm login --registry={0}' first.`n{1}" -f $NpmRegistry, (($whoamiOutput | Out-String).Trim()))
    }
    Write-Ok ("npm login verified as {0}" -f (($whoamiOutput | Out-String).Trim()))
  }

  Write-Section "3/4 Publish npm package"
  if ($DryRun) {
    Write-Plan "npm publish --registry=$NpmRegistry in $ReleaseDir"
  } else {
    Push-Location $ReleaseDir
    try {
      & npm publish --registry=$NpmRegistry
      if ($LASTEXITCODE -ne 0) { Throw-Fail "npm publish failed (exit $LASTEXITCODE)" }
    } finally {
      Pop-Location
    }
    Write-Ok "npm publish completed"
  }

  Write-Section "4/4 Summary"
  Write-Host ""
  Write-Host "Package  : $NpmPackageName@$Version"
  Write-Host "Registry : $NpmRegistry"
  Write-Host "Command  : npm pack $NpmPackageName@latest --registry=$NpmRegistry --silent"
  Write-Host ""
  Write-Host "[ALL DONE]" -ForegroundColor Green
  return
}

if (-not $ReleaseTitle) {
  Throw-Fail "Missing required parameter -ReleaseTitle. Run .\scripts\release.ps1 -h for help."
}

$Token = $env:GITLAB_TOKEN
if (-not $Token) {
  $Token = Load-TokenFromEnvFile
}
if (-not $Token) {
  Throw-Fail "Missing required environment variable GITLAB_TOKEN. Set it before running release.ps1, or put GITLAB_TOKEN in scripts\.env."
}

$Headers = @{ "PRIVATE-TOKEN" = $Token }

# 跨 PS5.1 / PS7 都能识别 HTTP 状态码的小工具（Get 返回 $null 表示 404）
function Get-GitlabResource {
  param(
    [Parameter(Mandatory)][string]$Url,
    [Parameter(Mandatory)][hashtable]$ApiHeaders
  )
  try {
    return Invoke-RestMethod -Method Get -Uri $Url -Headers $ApiHeaders -ErrorAction Stop
  } catch {
    $status = 0
    if ($_.Exception -and $_.Exception.Response) {
      try { $status = [int]$_.Exception.Response.StatusCode } catch { $status = 0 }
    }
    if ($status -eq 404) { return $null }
    throw
  }
}

function Invoke-GitChecked {
  param(
    [Parameter(Mandatory)][string]$RepoPath,
    [Parameter(Mandatory)][string[]]$Arguments
  )
  $output = & git -C $RepoPath @Arguments 2>&1
  if ($LASTEXITCODE -ne 0) {
    Throw-Fail ("git -C {0} {1} failed.`n{2}" -f $RepoPath, ($Arguments -join " "), (($output | Out-String).Trim()))
  }
  return $output
}

function Get-OptionalGitOutput {
  param(
    [Parameter(Mandatory)][string]$RepoPath,
    [Parameter(Mandatory)][string[]]$Arguments
  )
  $output = & git -C $RepoPath @Arguments 2>$null
  if ($LASTEXITCODE -ne 0) { return $null }
  if (-not $output) { return $null }
  return (($output | Out-String).Trim())
}

function Get-LegacyAliasTags {
  param([Parameter(Mandatory)][string]$ReleaseVersion)
  if ($ReleaseVersion -match '^(\d+)\.(\d+)\.0$') {
    return @("v$($Matches[1]).$($Matches[2])")
  }
  return @()
}

function Wait-ForPackageUrl {
  param(
    [Parameter(Mandatory)][string]$Url,
    [Parameter(Mandatory)][hashtable]$ApiHeaders,
    [switch]$DryRunMode
  )
  if ($DryRunMode) {
    Write-Plan "HEAD $Url until HTTP 200"
    return
  }

  $lastStatus = "unknown"
  for ($attempt = 1; $attempt -le 6; $attempt++) {
    try {
      $response = Invoke-WebRequest -Method Head -Uri $Url -Headers $ApiHeaders -ErrorAction Stop
      if ($response.StatusCode -eq 200) {
        Write-Ok "Package URL verified (HTTP 200)"
        return
      }
      $lastStatus = $response.StatusCode
    } catch {
      if ($_.Exception -and $_.Exception.Response) {
        try { $lastStatus = [int]$_.Exception.Response.StatusCode } catch { $lastStatus = "unknown" }
      }
    }

    if ($attempt -lt 6) {
      Write-Warn ("Package URL not ready yet (attempt {0}/6, status {1}). Retrying in 2s..." -f $attempt, $lastStatus)
      Start-Sleep -Seconds 2
    }
  }

  Throw-Fail "Package URL did not become available (HTTP 200): $Url"
}

function Remove-GitlabReleaseIfExists {
  param(
    [Parameter(Mandatory)][string]$TagName,
    [Parameter(Mandatory)][string]$ProjectApiBase,
    [Parameter(Mandatory)][hashtable]$ApiHeaders,
    [switch]$DryRunMode
  )
  $encodedTag = [uri]::EscapeDataString($TagName)
  $releaseApi = "$ProjectApiBase/releases/$encodedTag"
  $existing = Get-GitlabResource -Url $releaseApi -ApiHeaders $ApiHeaders
  if (-not $existing) { return $false }
  if ($DryRunMode) {
    Write-Plan "DELETE $releaseApi"
  } else {
    Invoke-RestMethod -Method Delete -Uri $releaseApi -Headers $ApiHeaders | Out-Null
    Write-Ok "Deleted existing release for $TagName"
  }
  return $true
}

function Get-ReadmeReplacement {
  param(
    [Parameter(Mandatory)][string]$OriginalContent,
    [Parameter(Mandatory)][string]$ResolvedTag,
    [Parameter(Mandatory)][string]$ResolvedReleaseUrl,
    [Parameter(Mandatory)][string]$ResolvedPackageUrl,
    [Parameter(Mandatory)][string]$ResolvedZipName
  )
  $lineEnding = if ($OriginalContent -match "`r`n") { "`r`n" } else { "`n" }
  $startMarker = "## 快速下载"
  $endMarker   = "## 安装演示"
  $startIdx = $OriginalContent.IndexOf($startMarker)
  $endIdx   = $OriginalContent.IndexOf($endMarker)
  if ($startIdx -lt 0) { Throw-Fail "README 未找到锚点 '$startMarker'" }
  if ($endIdx -lt 0)   { Throw-Fail "README 未找到锚点 '$endMarker'" }
  if ($endIdx -le $startIdx) {
    Throw-Fail "README 锚点顺序异常（'$endMarker' 出现在 '$startMarker' 之前）"
  }

  $newBlock =
    "## 快速下载$lineEnding$lineEnding" +
    "- **当前版本**：$ResolvedTag$lineEnding" +
    "- **完整 Release 页面**（含变更说明、附件列表）：[点此跳转]($ResolvedReleaseUrl)$lineEnding" +
    "- **直接下载安装包**：[点此下载 $ResolvedZipName]($ResolvedPackageUrl)$lineEnding$lineEnding"

  $head = $OriginalContent.Substring(0, $startIdx)
  $tail = $OriginalContent.Substring($endIdx)
  return @{
    LineEnding = $lineEnding
    NewBlock   = $newBlock
    NewContent = $head + $newBlock + $tail
  }
}

# --- Step 1: Pre-flight ---------------------------------------------------
Write-Section "1/7 Pre-flight"
Write-Info "Version       = $Version"
Write-Info "Tag           = $Tag"
Write-Info "Branch        = $Branch"
Write-Info "Zip           = $ZipPath"
Write-Info "Project (API) = $ProjectPath"
Write-Info "README repo   = $ReadmeRepoPath"
if ($DryRun) { Write-Warn "DryRun mode: write, delete, tag move, and push operations are simulated." }

if (-not (Test-Path -LiteralPath $ReadmeRepoPath)) {
  Throw-Fail "README repo path does not exist: $ReadmeRepoPath"
}

Invoke-GitChecked -RepoPath $ReadmeRepoPath -Arguments @("fetch", "origin", "--tags")
$repoStatus = Invoke-GitChecked -RepoPath $ReadmeRepoPath -Arguments @("status", "--porcelain")
if ($repoStatus) {
  Throw-Fail "$ReadmeRepoPath has uncommitted changes. Commit or stash them first:`n$($repoStatus -join "`n")"
}
Write-Ok "README repo working tree is clean"

$existingTags = Invoke-GitChecked -RepoPath $ReadmeRepoPath -Arguments @("tag", "-l")
$legacyAliasTags = @(Get-LegacyAliasTags -ReleaseVersion $Version | Where-Object { $existingTags -contains $_ })
if ($legacyAliasTags.Count -gt 0 -and -not $Force) {
  Throw-Fail ("Legacy alias tags exist in the install repo: {0}. Re-run with -Force to delete them." -f ($legacyAliasTags -join ", "))
}
if ($legacyAliasTags.Count -gt 0) {
  Write-Warn ("Legacy alias tags scheduled for cleanup: {0}" -f ($legacyAliasTags -join ", "))
}

# --- Step 2: Build --------------------------------------------------------
Write-Section "2/7 Build"
if ($SkipBuild) {
  if (-not (Test-Path -LiteralPath $ZipPath)) {
    Throw-Fail "SkipBuild was specified but zip is missing: $ZipPath. Run '.\scripts\release.ps1 pack release' first."
  }
  $ageMin = [Math]::Round((New-TimeSpan (Get-Item $ZipPath).LastWriteTime (Get-Date)).TotalMinutes, 1)
  Write-Ok "Reusing existing zip because -SkipBuild was specified"
  Write-Info "Zip age (minutes): $ageMin"
} else {
  if ($DryRun) {
    Write-Plan "Run npm run build:all in $RepoRoot"
  } else {
    Push-Location $RepoRoot
    try {
      & npm run build:all
      if ($LASTEXITCODE -ne 0) { Throw-Fail "npm run build:all failed (exit $LASTEXITCODE)" }
    } finally {
      Pop-Location
    }
  }
  Write-Ok "Build completed"
}

if (-not $DryRun -and -not (Test-Path -LiteralPath $ZipPath)) {
  Throw-Fail "Build completed but zip was not found: $ZipPath"
}

# --- Step 3: Upload package -----------------------------------------------
Write-Section "3/7 Upload package"
Write-Info "Package URL = $PackageUrl"
if ($DryRun) {
  Write-Plan "PUT $PackageUrl  ContentType=application/zip  InFile=$ZipPath"
} else {
  $uploadResponse = Invoke-WebRequest -Method Put -Uri $PackageUrl -Headers $Headers `
    -InFile $ZipPath -ContentType "application/zip"
  if ($uploadResponse.StatusCode -ne 201 -and $uploadResponse.StatusCode -ne 200) {
    Throw-Fail "Package upload failed with HTTP $($uploadResponse.StatusCode)"
  }
  Write-Ok "Package upload returned HTTP $($uploadResponse.StatusCode)"
}
Wait-ForPackageUrl -Url $PackageUrl -ApiHeaders $Headers -DryRunMode:$DryRun

# --- Step 4: Rewrite README + push ----------------------------------------
Write-Section "4/7 Rewrite README + push"
$readmePath = Join-Path $ReadmeRepoPath "README.md"
if (-not (Test-Path -LiteralPath $readmePath)) {
  Throw-Fail "README not found: $readmePath"
}

$readmeOriginal = [System.IO.File]::ReadAllText($readmePath, [System.Text.UTF8Encoding]::new($false))
$readmeRewrite = Get-ReadmeReplacement `
  -OriginalContent $readmeOriginal `
  -ResolvedTag $Tag `
  -ResolvedReleaseUrl $ReleasePageUrl `
  -ResolvedPackageUrl $PackageUrl `
  -ResolvedZipName $ZipName
$readmeNew = $readmeRewrite.NewContent
$readmeHeadCommit = $null

if ($readmeNew -eq $readmeOriginal) {
  Write-Ok "README already points at the current version"
} else {
  if ($DryRun) {
    Write-Plan "Write $readmePath, then git add/commit/push in $ReadmeRepoPath"
    Write-Info "New quick-download block preview:"
    $readmeRewrite.NewBlock -split "`r?`n" | ForEach-Object { Write-Info "  | $_" }
  } else {
    [System.IO.File]::WriteAllText($readmePath, $readmeNew, [System.Text.UTF8Encoding]::new($false))
    Invoke-GitChecked -RepoPath $ReadmeRepoPath -Arguments @("add", "README.md") | Out-Null
    Invoke-GitChecked -RepoPath $ReadmeRepoPath -Arguments @("commit", "-m", ("Release {0}: update download entry." -f $Tag)) | Out-Null
    Invoke-GitChecked -RepoPath $ReadmeRepoPath -Arguments @("push", "origin", $Branch) | Out-Null
    Write-Ok "README updated, committed, and pushed"
  }
}

$readmeHeadCommit = Get-OptionalGitOutput -RepoPath $ReadmeRepoPath -Arguments @("rev-parse", "HEAD")
if (-not $readmeHeadCommit) {
  Throw-Fail "Unable to resolve README repo HEAD commit"
}
Write-Info "README commit = $readmeHeadCommit"

# --- Step 5: Align tags ---------------------------------------------------
Write-Section "5/7 Align tags"
if ($legacyAliasTags.Count -gt 0) {
  foreach ($legacyTag in $legacyAliasTags) {
    [void](Remove-GitlabReleaseIfExists -TagName $legacyTag -ProjectApiBase $ApiBase -ApiHeaders $Headers -DryRunMode:$DryRun)
    if ($DryRun) {
      Write-Plan "git -C $ReadmeRepoPath tag -d $legacyTag"
      Write-Plan "git -C $ReadmeRepoPath push origin :refs/tags/$legacyTag"
    } else {
      $localLegacyCommit = Get-OptionalGitOutput -RepoPath $ReadmeRepoPath -Arguments @("rev-parse", "-q", "--verify", "refs/tags/$legacyTag^{commit}")
      if ($localLegacyCommit) {
        Invoke-GitChecked -RepoPath $ReadmeRepoPath -Arguments @("tag", "-d", $legacyTag) | Out-Null
      }
      Invoke-GitChecked -RepoPath $ReadmeRepoPath -Arguments @("push", "origin", ":refs/tags/$legacyTag") | Out-Null
      Write-Ok "Deleted legacy alias tag $legacyTag"
    }
  }
}

$existingTagCommit = Get-OptionalGitOutput -RepoPath $ReadmeRepoPath -Arguments @("rev-parse", "-q", "--verify", "refs/tags/$Tag^{commit}")
if ($existingTagCommit -and $existingTagCommit -ne $readmeHeadCommit -and -not $Force) {
  Throw-Fail ("Tag {0} already points at {1}, but README now lives at {2}. Re-run with -Force to retarget it." -f $Tag, $existingTagCommit, $readmeHeadCommit)
}

$tagMessage = "{0}`n`n{1}" -f $Tag, $ReleaseTitle
if (-not $existingTagCommit) {
  if ($DryRun) {
    Write-Plan "git -C $ReadmeRepoPath tag -a $Tag -m <message> $readmeHeadCommit"
    Write-Plan "git -C $ReadmeRepoPath push origin refs/tags/$Tag"
  } else {
    Invoke-GitChecked -RepoPath $ReadmeRepoPath -Arguments @("tag", "-a", $Tag, "-m", $tagMessage, $readmeHeadCommit) | Out-Null
    Invoke-GitChecked -RepoPath $ReadmeRepoPath -Arguments @("push", "origin", "refs/tags/$Tag") | Out-Null
    Write-Ok "Created tag $Tag at README commit"
  }
} elseif ($existingTagCommit -ne $readmeHeadCommit) {
  if ($DryRun) {
    Write-Plan "git -C $ReadmeRepoPath tag -fa $Tag -m <message> $readmeHeadCommit"
    Write-Plan "git -C $ReadmeRepoPath push origin refs/tags/$Tag --force"
  } else {
    Invoke-GitChecked -RepoPath $ReadmeRepoPath -Arguments @("tag", "-fa", $Tag, "-m", $tagMessage, $readmeHeadCommit) | Out-Null
    Invoke-GitChecked -RepoPath $ReadmeRepoPath -Arguments @("push", "origin", "refs/tags/$Tag", "--force") | Out-Null
    Write-Ok "Retargeted tag $Tag to README commit"
  }
} else {
  Write-Ok "Tag $Tag already points at the README commit"
}

# --- Step 6: Rebuild release ----------------------------------------------
Write-Section "6/7 Rebuild release"
$releaseApi = "$ApiBase/releases/$TagEncoded"
$existingRelease = Get-GitlabResource -Url $releaseApi -ApiHeaders $Headers
if ($existingRelease -and -not $Force) {
  Throw-Fail "Release for $Tag already exists. Re-run with -Force to recreate it against the current tag."
}
if ($existingRelease) {
  [void](Remove-GitlabReleaseIfExists -TagName $Tag -ProjectApiBase $ApiBase -ApiHeaders $Headers -DryRunMode:$DryRun)
}

$releaseBody = @{
  name        = $ReleaseTitle
  tag_name    = $Tag
  description = $ReleaseNotes
  assets      = @{
    links = @(
      @{
        name              = $ZipName
        url               = $PackageUrl
        link_type         = "package"
        direct_asset_path = "/$ZipName"
      }
    )
  }
} | ConvertTo-Json -Depth 6 -Compress

if ($DryRun) {
  Write-Plan "POST $ApiBase/releases body=$releaseBody"
} else {
  $createdRelease = Invoke-RestMethod -Method Post -Uri "$ApiBase/releases" -Headers $Headers `
    -Body $releaseBody -ContentType "application/json"
  Write-Ok ("Release created: tag={0} title={1}" -f $createdRelease.tag_name, $createdRelease.name)

  $verifiedRelease = Get-GitlabResource -Url $releaseApi -ApiHeaders $Headers
  if (-not $verifiedRelease) {
    Throw-Fail "Release verification failed: API did not return the rebuilt release"
  }
  if ($verifiedRelease.commit.id -ne $readmeHeadCommit) {
    Throw-Fail ("Release commit mismatch. Expected {0}, got {1}" -f $readmeHeadCommit, $verifiedRelease.commit.id)
  }
  Write-Ok ("Release commit verified: {0}" -f $verifiedRelease.commit.short_id)
}

# --- Step 7: Summary ------------------------------------------------------
Write-Section "7/7 Summary"
Write-Host ""
Write-Host "Release page  : $ReleasePageUrl"
Write-Host "Package URL   : $PackageUrl"
Write-Host "README commit : $readmeHeadCommit"
Write-Host ""
Write-Host "[ALL DONE]" -ForegroundColor Green
