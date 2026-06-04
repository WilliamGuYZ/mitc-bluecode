param(
  [string]$PreinstallPlugins = $env:MITC_PREINSTALL_PLUGINS,
  [string]$PreinstallConfig = $env:MITC_PREINSTALL_CONFIG
)

$ErrorActionPreference = "Stop"

$RepoRoot = Split-Path -Parent $PSScriptRoot
$SourceRegistryPath = Join-Path $RepoRoot "registry\managed-items.json"
$DefaultConfigPath = Join-Path $RepoRoot "config\release-preinstall.json"
$BuildDir = Join-Path $RepoRoot "build"
$BuildRegistryDir = Join-Path $BuildDir "registry"
$BuildRegistryPath = Join-Path $BuildRegistryDir "managed-items.json"
$BuildDefaultsPath = Join-Path $BuildDir "preinstall-defaults.json"
$InnoDefaultsPath = Join-Path $BuildDir "preinstall-defaults.iss"
$InnoPluginEntriesPath = Join-Path $BuildDir "preinstall-plugin-entries.iss"
$InnoSkillEntriesPath = Join-Path $BuildDir "preinstall-skill-entries.iss"

if ([string]::IsNullOrWhiteSpace($PreinstallConfig)) {
  $PreinstallConfig = $DefaultConfigPath
}

function Get-SafeInnoName {
  param([Parameter(Mandatory)][string]$Name)
  return (($Name -replace '[^A-Za-z0-9]', '_').ToLowerInvariant())
}

function Get-ItemComponent {
  param([Parameter(Mandatory)]$Item)
  if ($Item.component) { return [string]$Item.component }
  return [string]$Item.name
}

function Get-PluginDisplayName {
  param([Parameter(Mandatory)]$Item)
  if ($Item.PSObject.Properties["displayName"] -and -not [string]::IsNullOrWhiteSpace([string]$Item.displayName)) {
    return [string]$Item.displayName
  }
  if ($Item.PSObject.Properties["ui"] -and $Item.ui -and
      $Item.ui.PSObject.Properties["displayName"] -and
      -not [string]::IsNullOrWhiteSpace([string]$Item.ui.displayName)) {
    return [string]$Item.ui.displayName
  }
  $component = Get-ItemComponent -Item $Item
  if ($component -eq "omo") { return "Oh-My-OpenCode" }
  if ($component -eq "opencode-mem") { return "opencode-mem" }
  if ($component -eq "opencode-agent-memory") { return "opencode-agent-memory" }
  if ($component -eq "opencode-damage-control") { return "opencode-damage-control" }
  if ($component -eq "bluecode-guard") { return "bluecode-guard" }
  if ($component -eq "superpowers") { return "superpowers" }
  return $component
}

function Get-PluginDescription {
  param([Parameter(Mandatory)]$Item)
  if ($Item.PSObject.Properties["description"] -and -not [string]::IsNullOrWhiteSpace([string]$Item.description)) {
    return [string]$Item.description
  }
  if ($Item.PSObject.Properties["ui"] -and $Item.ui -and
      $Item.ui.PSObject.Properties["description"] -and
      -not [string]::IsNullOrWhiteSpace([string]$Item.ui.description)) {
    return [string]$Item.ui.description
  }
  return Get-PluginDisplayName -Item $Item
}

function Get-PluginSourceUrl {
  param([Parameter(Mandatory)]$Item)
  if ($Item.PSObject.Properties["sourceUrl"] -and -not [string]::IsNullOrWhiteSpace([string]$Item.sourceUrl)) {
    return [string]$Item.sourceUrl
  }
  if ($Item.PSObject.Properties["ui"] -and $Item.ui -and
      $Item.ui.PSObject.Properties["sourceUrl"] -and
      -not [string]::IsNullOrWhiteSpace([string]$Item.ui.sourceUrl)) {
    return [string]$Item.ui.sourceUrl
  }
  return ""
}

function Write-Utf8NoBom {
  param(
    [Parameter(Mandatory)][string]$Path,
    [Parameter(Mandatory)][string]$Text
  )
  [System.IO.File]::WriteAllText($Path, $Text, [System.Text.UTF8Encoding]::new($false))
}

function Escape-InnoDefineString {
  param([string]$Value)
  if ($null -eq $Value) { return "" }
  return (($Value -replace '"', '""') -replace "`r", " " -replace "`n", " ")
}

function Escape-PascalString {
  param([string]$Value)
  if ($null -eq $Value) { return "" }
  return (($Value -replace "'", "''") -replace "`r", " " -replace "`n", " ")
}

function Add-PluginAlias {
  param(
    [Parameter(Mandatory)][hashtable]$Index,
    [string]$Alias,
    [Parameter(Mandatory)]$Item
  )
  if ([string]::IsNullOrWhiteSpace($Alias)) { return }
  $Index[$Alias.Trim().ToLowerInvariant()] = $Item
}

function Resolve-PluginItem {
  param(
    [Parameter(Mandatory)][hashtable]$Index,
    [Parameter(Mandatory)][string]$Name,
    [Parameter(Mandatory)][array]$PluginNames
  )
  $key = $Name.Trim().ToLowerInvariant()
  if ($Index.ContainsKey($key)) { return $Index[$key] }
  $valid = ($PluginNames | Sort-Object) -join ","
  throw "Unknown preinstall plugin '$Name'. Valid plugins: $valid"
}

function Set-PluginRisk {
  param(
    [Parameter(Mandatory)]$Item,
    [string]$Risk
  )
  if ([string]::IsNullOrWhiteSpace($Risk)) {
    if ($Item.PSObject.Properties["ui"] -and $Item.ui.PSObject.Properties["risk"]) {
      $Item.ui.PSObject.Properties.Remove("risk")
    }
    return
  }
  if (-not $Item.PSObject.Properties["ui"] -or $null -eq $Item.ui) {
    $Item | Add-Member -MemberType NoteProperty -Name "ui" -Value ([pscustomobject]@{}) -Force
  }
  $Item.ui | Add-Member -MemberType NoteProperty -Name "risk" -Value $Risk -Force
}

function Set-PluginUi {
  param(
    [Parameter(Mandatory)]$Item,
    [string]$DisplayName,
    [string]$Description,
    [string]$Risk,
    [string]$SourceUrl,
    $Selection = $null
  )
  if (-not $Item.PSObject.Properties["ui"] -or $null -eq $Item.ui) {
    $Item | Add-Member -MemberType NoteProperty -Name "ui" -Value ([pscustomobject]@{}) -Force
  }
  if (-not [string]::IsNullOrWhiteSpace($DisplayName)) {
    $Item.ui | Add-Member -MemberType NoteProperty -Name "displayName" -Value $DisplayName -Force
  }
  if (-not [string]::IsNullOrWhiteSpace($Description)) {
    $Item.ui | Add-Member -MemberType NoteProperty -Name "description" -Value $Description -Force
  }
  if (-not [string]::IsNullOrWhiteSpace($SourceUrl)) {
    $Item.ui | Add-Member -MemberType NoteProperty -Name "sourceUrl" -Value $SourceUrl -Force
  } elseif ($Item.ui.PSObject.Properties["sourceUrl"]) {
    $Item.ui.PSObject.Properties.Remove("sourceUrl")
  }
  Set-PluginRisk -Item $Item -Risk $Risk

  if ($null -ne $Selection) {
    $hasVersion = ($null -ne $Selection.PSObject.Properties["version"]) -and -not [string]::IsNullOrWhiteSpace([string]$Selection.version)
    if ($hasVersion) {
      $Item.ui | Add-Member -MemberType NoteProperty -Name "version" -Value ([string]$Selection.version) -Force
    } elseif ($Item.ui.PSObject.Properties["version"]) {
      $Item.ui.PSObject.Properties.Remove("version")
    }
    $hasSize = ($null -ne $Selection.PSObject.Properties["size"]) -and -not [string]::IsNullOrWhiteSpace([string]$Selection.size)
    if ($hasSize) {
      $Item.ui | Add-Member -MemberType NoteProperty -Name "size" -Value ([string]$Selection.size) -Force
    } elseif ($Item.ui.PSObject.Properties["size"]) {
      $Item.ui.PSObject.Properties.Remove("size")
    }
    $hasCategory = ($null -ne $Selection.PSObject.Properties["category"]) -and -not [string]::IsNullOrWhiteSpace([string]$Selection.category)
    if ($hasCategory) {
      $Item.ui | Add-Member -MemberType NoteProperty -Name "category" -Value ([string]$Selection.category) -Force
    } elseif ($Item.ui.PSObject.Properties["category"]) {
      $Item.ui.PSObject.Properties.Remove("category")
    }
    if ($null -ne $Selection.PSObject.Properties["recommended"]) {
      $Item.ui | Add-Member -MemberType NoteProperty -Name "recommended" -Value ([bool]$Selection.recommended) -Force
    } elseif ($Item.ui.PSObject.Properties["recommended"]) {
      $Item.ui.PSObject.Properties.Remove("recommended")
    }
    $tagArr = @()
    if (($null -ne $Selection.PSObject.Properties["tags"]) -and $Selection.tags) {
      $tagArr = @($Selection.tags | ForEach-Object { [string]$_ } | Where-Object { -not [string]::IsNullOrWhiteSpace($_) })
    }
    if ($tagArr.Count -gt 0) {
      $Item.ui | Add-Member -MemberType NoteProperty -Name "tags" -Value $tagArr -Force
    } elseif ($Item.ui.PSObject.Properties["tags"]) {
      $Item.ui.PSObject.Properties.Remove("tags")
    }
  }
}

function Get-DefaultMode {
  param([Parameter(Mandatory)]$Item)
  if ($Item.defaultSelected -ne $false) { return "default" }
  return "not-default"
}

function Get-DefaultSelectedFromEntry {
  param(
    [Parameter(Mandatory)]$Entry,
    [Parameter(Mandatory)][string]$Name
  )
  if ($Entry.PSObject.Properties["defaultSelected"]) {
    return [bool]$Entry.defaultSelected
  }
  if ($Entry.PSObject.Properties["mode"]) {
    $mode = ([string]$Entry.mode).Trim().ToLowerInvariant()
    if ($mode -eq "default") { return $true }
    if ($mode -eq "not-default") { return $false }
    throw "Invalid preinstall config entry '$Name': mode must be 'default' or 'not-default'."
  }
  throw "Invalid preinstall config entry '$Name': missing defaultSelected."
}

function Normalize-RecipeName {
  param([string]$Recipe)
  $value = ([string]$Recipe).Trim()
  $key = $value.ToLowerInvariant()
  if ($key -eq "oh-my-opencode" -or $key -eq "oh-my-openagent") { return "omo" }
  return $value
}

function Get-InstallSummary {
  param(
    [Parameter(Mandatory)]$Item,
    $Entry = $null
  )
  if ($Entry -and $Entry.PSObject.Properties["install"] -and $Entry.install) {
    $summary = Copy-JsonObject -Value $Entry.install
    if ($summary.PSObject.Properties["recipe"]) {
      $summary.recipe = Normalize-RecipeName -Recipe ([string]$summary.recipe)
    }
    return $summary
  }
  if ($Item.recipe) {
    return [ordered]@{
      type = "builtin"
      recipe = Normalize-RecipeName -Recipe ([string]$Item.recipe)
    }
  }
  return [ordered]@{
    type = [string]$Item.source.type
  }
}

function Copy-JsonObject {
  param([Parameter(Mandatory)]$Value)
  return ($Value | ConvertTo-Json -Depth 100 | ConvertFrom-Json)
}

function Get-EntryString {
  param($Entry, [string]$Name, [string]$Default = "")
  if ($Entry.PSObject.Properties[$Name] -and $null -ne $Entry.$Name) {
    return [string]$Entry.$Name
  }
  return $Default
}

function New-NpmPluginItem {
  param([Parameter(Mandatory)]$Entry)

  $name = Get-EntryString -Entry $Entry -Name "name"
  if ([string]::IsNullOrWhiteSpace($name)) {
    throw "Invalid preinstall npm plugin entry: missing name."
  }
  $component = Get-EntryString -Entry $Entry -Name "component" -Default $name
  $install = $Entry.install
  if (-not $install) {
    throw "Invalid preinstall npm plugin '$name': missing install."
  }
  $packageName = Get-EntryString -Entry $install -Name "package" -Default $name
  $spec = Get-EntryString -Entry $install -Name "spec" -Default $packageName

  $source = [ordered]@{
    type = "npm"
    package = $packageName
    spec = $spec
  }
  $registry = Get-EntryString -Entry $install -Name "registry"
  if (-not [string]::IsNullOrWhiteSpace($registry)) {
    $source.registry = $registry
  }
  $pluginEntry = Get-EntryString -Entry $install -Name "pluginEntry"
  if (-not [string]::IsNullOrWhiteSpace($pluginEntry)) {
    $source.pluginEntry = $pluginEntry
  }
  $version = Get-EntryString -Entry $install -Name "version"
  if (-not [string]::IsNullOrWhiteSpace($version)) {
    $source.version = $version
  }

  $installObject = [ordered]@{
    scope = "global"
    strategy = "bluecode-npm-plugin"
  }
  if ($install.PSObject.Properties["ignoreScripts"]) {
    $installObject.ignoreScripts = [bool]$install.ignoreScripts
  }
  if ($install.PSObject.Properties["retryCount"]) {
    $installObject.retryCount = [int]$install.retryCount
  }
  if ($install.PSObject.Properties["retryDelayMs"]) {
    $installObject.retryDelayMs = [int]$install.retryDelayMs
  }

  $item = [pscustomobject]([ordered]@{
    name = $name
    kind = "plugin"
    component = $component
    defaultSelected = $false
    source = [pscustomobject]$source
    install = [pscustomobject]$installObject
  })

  $recipe = Get-EntryString -Entry $Entry -Name "recipe"
  if ([string]::IsNullOrWhiteSpace($recipe) -and $install.PSObject.Properties["recipe"]) {
    $recipe = [string]$install.recipe
  }
  $recipe = Normalize-RecipeName -Recipe $recipe
  if (-not [string]::IsNullOrWhiteSpace($recipe)) {
    $item | Add-Member -MemberType NoteProperty -Name "recipe" -Value $recipe -Force
  }
  if ($install.PSObject.Properties["legacyPluginEntries"] -and $install.legacyPluginEntries) {
    $source.legacyPluginEntries = @($install.legacyPluginEntries | ForEach-Object { [string]$_ })
    $item.source = [pscustomobject]$source
  }
  if ($Entry.PSObject.Properties["compatibility"] -and $Entry.compatibility) {
    $item | Add-Member -MemberType NoteProperty -Name "compatibility" -Value (Copy-JsonObject -Value $Entry.compatibility) -Force
  }
  return $item
}

if (-not (Test-Path -LiteralPath $SourceRegistryPath)) {
  throw "Missing registry: $SourceRegistryPath"
}

$registry = Get-Content -LiteralPath $SourceRegistryPath -Raw | ConvertFrom-Json
if (-not $registry.items) { throw "Invalid registry: missing items" }

$pluginItems = @($registry.items | Where-Object { $_.kind -eq "plugin" })
$pluginNames = @($pluginItems | ForEach-Object { Get-ItemComponent -Item $_ })
$pluginIndex = @{}
foreach ($item in $pluginItems) {
  Add-PluginAlias -Index $pluginIndex -Alias (Get-ItemComponent -Item $item) -Item $item
  Add-PluginAlias -Index $pluginIndex -Alias $item.name -Item $item
  if ($item.source) {
    Add-PluginAlias -Index $pluginIndex -Alias $item.source.package -Item $item
    Add-PluginAlias -Index $pluginIndex -Alias $item.source.pluginEntry -Item $item
  }
}

$skillItems = @($registry.items | Where-Object { $_.kind -eq "skill" })
$skillNames = @($skillItems | ForEach-Object { Get-ItemComponent -Item $_ })
$skillIndex = @{}
foreach ($item in $skillItems) {
  Add-PluginAlias -Index $skillIndex -Alias (Get-ItemComponent -Item $item) -Item $item
  Add-PluginAlias -Index $skillIndex -Alias $item.name -Item $item
  if ($item.source) {
    Add-PluginAlias -Index $skillIndex -Alias $item.source.slug -Item $item
    Add-PluginAlias -Index $skillIndex -Alias $item.source.query -Item $item
    Add-PluginAlias -Index $skillIndex -Alias $item.source.expectedSkillName -Item $item
  }
}

$hasCommandOverride = -not [string]::IsNullOrWhiteSpace($PreinstallPlugins)
$hasConfig = (Test-Path -LiteralPath $PreinstallConfig)
$selected = @{}
$selectedOrder = @()
$selectedSkills = @{}
$selectedSkillOrder = @()
$hasConfiguredSkills = $false
$source = "registry"

if ($hasCommandOverride) {
  $source = "command-line"
  $raw = $PreinstallPlugins.Trim()
  if ($raw -eq "all") {
    foreach ($item in $pluginItems) {
      $component = Get-ItemComponent -Item $item
      $selected[$component.ToLowerInvariant()] = [pscustomobject]@{
        item = $item
        defaultSelected = $true
        risk = ""
        description = Get-PluginDescription -Item $item
        displayName = Get-PluginDisplayName -Item $item
        sourceUrl = Get-PluginSourceUrl -Item $item
        install = Get-InstallSummary -Item $item
        requestedName = $component
      }
      $selectedOrder += $component.ToLowerInvariant()
    }
  } else {
    $requested = @($raw -split "," | ForEach-Object { $_.Trim() } | Where-Object { $_ })
    if ($requested.Count -eq 0) { throw "-PreinstallPlugins was provided but no plugin names were parsed." }
    foreach ($entry in $requested) {
      $item = Resolve-PluginItem -Index $pluginIndex -Name $entry -PluginNames $pluginNames
      $component = Get-ItemComponent -Item $item
      $selected[$component.ToLowerInvariant()] = [pscustomobject]@{
        item = $item
        defaultSelected = $true
        risk = ""
        description = Get-PluginDescription -Item $item
        displayName = Get-PluginDisplayName -Item $item
        sourceUrl = Get-PluginSourceUrl -Item $item
        install = Get-InstallSummary -Item $item
        requestedName = $entry
      }
      $selectedOrder += $component.ToLowerInvariant()
    }
  }
} elseif ($hasConfig) {
  $source = "config"
  $config = Get-Content -LiteralPath $PreinstallConfig -Raw -Encoding UTF8 | ConvertFrom-Json
  if (-not $config.PSObject.Properties["preinstallPlugins"]) {
    throw "Invalid preinstall config: missing preinstallPlugins in $PreinstallConfig"
  }
  if ($config.preinstallPlugins -is [string] -and $config.preinstallPlugins -eq "all") {
    foreach ($item in $pluginItems) {
      $component = Get-ItemComponent -Item $item
      $selected[$component.ToLowerInvariant()] = [pscustomobject]@{
        item = Copy-JsonObject -Value $item
        defaultSelected = $item.defaultSelected -ne $false
        risk = ""
        description = Get-PluginDescription -Item $item
        displayName = Get-PluginDisplayName -Item $item
        sourceUrl = Get-PluginSourceUrl -Item $item
        install = Get-InstallSummary -Item $item
        requestedName = $component
      }
      $selectedOrder += $component.ToLowerInvariant()
    }
  } else {
    $entries = @($config.preinstallPlugins)
    if ($entries.Count -eq 0) { throw "Invalid preinstall config: preinstallPlugins must not be empty." }
    foreach ($entry in $entries) {
      if (-not $entry.PSObject.Properties["name"]) { throw "Invalid preinstall config entry: missing name." }
      $defaultSelected = Get-DefaultSelectedFromEntry -Entry $entry -Name ([string]$entry.name)
      $installType = "builtin"
      if ($entry.PSObject.Properties["install"] -and $entry.install -and $entry.install.PSObject.Properties["type"]) {
        $installType = ([string]$entry.install.type).Trim().ToLowerInvariant()
      }
      if ([string]::IsNullOrWhiteSpace($installType)) { $installType = "builtin" }

      if ($installType -eq "npm") {
        $item = New-NpmPluginItem -Entry $entry
      } elseif ($installType -eq "builtin") {
        $lookupName = [string]$entry.name
        if ($entry.PSObject.Properties["install"] -and $entry.install -and
            $entry.install.PSObject.Properties["recipe"] -and
            $pluginIndex.ContainsKey(([string]$entry.install.recipe).Trim().ToLowerInvariant())) {
          $lookupName = [string]$entry.install.recipe
        }
        $item = Copy-JsonObject -Value (Resolve-PluginItem -Index $pluginIndex -Name $lookupName -PluginNames $pluginNames)
      } else {
        throw "Invalid preinstall config entry '$($entry.name)': install.type must be 'builtin' or 'npm'."
      }

      $component = Get-ItemComponent -Item $item
      $key = $component.ToLowerInvariant()
      if ($selected.ContainsKey($key)) {
        throw "Duplicate preinstall plugin '$component' in $PreinstallConfig"
      }
      $risk = ""
      if ($entry.PSObject.Properties["risk"]) { $risk = [string]$entry.risk }
      $description = ""
      if ($entry.PSObject.Properties["description"]) { $description = [string]$entry.description }
      if ([string]::IsNullOrWhiteSpace($description)) { $description = Get-PluginDescription -Item $item }
      $displayName = ""
      if ($entry.PSObject.Properties["displayName"]) { $displayName = [string]$entry.displayName }
      if ([string]::IsNullOrWhiteSpace($displayName)) { $displayName = Get-PluginDisplayName -Item $item }
      $sourceUrl = ""
      if ($entry.PSObject.Properties["sourceUrl"]) { $sourceUrl = [string]$entry.sourceUrl }
      if ([string]::IsNullOrWhiteSpace($sourceUrl)) { $sourceUrl = Get-PluginSourceUrl -Item $item }
      $selected[$key] = [pscustomobject]@{
        item = $item
        defaultSelected = $defaultSelected
        risk = $risk
        description = $description
        displayName = $displayName
        sourceUrl = $sourceUrl
        install = Get-InstallSummary -Item $item -Entry $entry
        requestedName = [string]$entry.name
      }
      $selectedOrder += $key
    }
  }
  if ($config.PSObject.Properties["preinstallSkills"]) {
    $hasConfiguredSkills = $true
    $skillEntries = @($config.preinstallSkills)
    foreach ($entry in $skillEntries) {
      if (-not $entry.PSObject.Properties["name"]) { throw "Invalid preinstall skill config entry: missing name." }
      $defaultSelected = Get-DefaultSelectedFromEntry -Entry $entry -Name ([string]$entry.name)
      $item = Copy-JsonObject -Value (Resolve-PluginItem -Index $skillIndex -Name ([string]$entry.name) -PluginNames $skillNames)
      $component = Get-ItemComponent -Item $item
      $key = $component.ToLowerInvariant()
      if ($selectedSkills.ContainsKey($key)) {
        throw "Duplicate preinstall skill '$component' in $PreinstallConfig"
      }
      $risk = ""
      if ($entry.PSObject.Properties["risk"]) { $risk = [string]$entry.risk }
      $description = ""
      if ($entry.PSObject.Properties["description"]) { $description = [string]$entry.description }
      if ([string]::IsNullOrWhiteSpace($description)) { $description = Get-PluginDescription -Item $item }
      $displayName = ""
      if ($entry.PSObject.Properties["displayName"]) { $displayName = [string]$entry.displayName }
      if ([string]::IsNullOrWhiteSpace($displayName)) { $displayName = Get-PluginDisplayName -Item $item }
      $sourceUrl = ""
      if ($entry.PSObject.Properties["sourceUrl"]) { $sourceUrl = [string]$entry.sourceUrl }
      if ([string]::IsNullOrWhiteSpace($sourceUrl)) { $sourceUrl = Get-PluginSourceUrl -Item $item }
      $version = ""
      if ($entry.PSObject.Properties["version"]) { $version = [string]$entry.version }
      $size = ""
      if ($entry.PSObject.Properties["size"]) { $size = [string]$entry.size }
      $category = ""
      if ($entry.PSObject.Properties["category"]) { $category = [string]$entry.category }
      $recommended = $false
      if ($entry.PSObject.Properties["recommended"]) { $recommended = [bool]$entry.recommended }
      $tags = @()
      if ($entry.PSObject.Properties["tags"] -and $entry.tags) {
        $tags = @($entry.tags | ForEach-Object { [string]$_ } | Where-Object { -not [string]::IsNullOrWhiteSpace($_) })
      }
      $selectedSkills[$key] = [pscustomobject]@{
        item = $item
        defaultSelected = $defaultSelected
        risk = $risk
        description = $description
        displayName = $displayName
        sourceUrl = $sourceUrl
        version = $version
        size = $size
        category = $category
        recommended = $recommended
        tags = $tags
        requestedName = [string]$entry.name
      }
      $selectedSkillOrder += $key
    }
  }
} else {
  foreach ($item in $pluginItems) {
    $component = Get-ItemComponent -Item $item
    $selected[$component.ToLowerInvariant()] = [pscustomobject]@{
      item = $item
      defaultSelected = $item.defaultSelected -ne $false
      risk = ""
      sourceUrl = Get-PluginSourceUrl -Item $item
      install = Get-InstallSummary -Item $item
      requestedName = $component
    }
    $selectedOrder += $component.ToLowerInvariant()
  }
}

$outputItems = @()
$includedPlugins = @()
$excludedPlugins = @()
$includedSkills = @()
$excludedSkills = @()
$riskLines = @()
$emittedPluginKeys = @{}
$emittedSkillKeys = @{}

foreach ($item in $registry.items) {
  if ($item.kind -ne "plugin") {
    if ($item.kind -eq "skill" -and $hasConfiguredSkills) {
      $component = Get-ItemComponent -Item $item
      $key = $component.ToLowerInvariant()
      if (-not $selectedSkills.ContainsKey($key)) {
        $excludedSkills += $component
        continue
      }
      $selection = $selectedSkills[$key]
      $emittedSkillKeys[$key] = $true
      $item = $selection.item
      $defaultSelected = [bool]$selection.defaultSelected
      $item.defaultSelected = $defaultSelected
      Set-PluginUi -Item $item -DisplayName $selection.displayName -Description $selection.description -Risk $selection.risk -SourceUrl $selection.sourceUrl -Selection $selection
      $outputItems += $item
      continue
    }
    $outputItems += $item
    continue
  }

  $component = Get-ItemComponent -Item $item
  $key = $component.ToLowerInvariant()
  if (-not $selected.ContainsKey($key)) {
    $excludedPlugins += $component
    continue
  }

  $selection = $selected[$key]
  $emittedPluginKeys[$key] = $true
  $item = $selection.item
  $defaultSelected = [bool]$selection.defaultSelected
  $item.defaultSelected = $defaultSelected
  Set-PluginUi -Item $item -DisplayName $selection.displayName -Description $selection.description -Risk $selection.risk -SourceUrl $selection.sourceUrl
  $outputItems += $item

  $includedPlugins += [ordered]@{
    name = $component
    requestedName = $selection.requestedName
    displayName = $selection.displayName
    description = $selection.description
    sourceUrl = $selection.sourceUrl
    defaultSelected = $defaultSelected
    risk = $selection.risk
    install = $selection.install
  }
  if (-not [string]::IsNullOrWhiteSpace($selection.risk)) {
    $riskLines += ("{0}: {1}" -f (Get-PluginDisplayName -Item $item), $selection.risk)
  }
}

foreach ($key in $selectedSkillOrder) {
  if ($emittedSkillKeys.ContainsKey($key)) { continue }
  $selection = $selectedSkills[$key]
  $item = $selection.item
  $component = Get-ItemComponent -Item $item
  $defaultSelected = [bool]$selection.defaultSelected
  $item.defaultSelected = $defaultSelected
  Set-PluginUi -Item $item -DisplayName $selection.displayName -Description $selection.description -Risk $selection.risk -SourceUrl $selection.sourceUrl -Selection $selection
  $outputItems += $item
}

foreach ($key in $selectedOrder) {
  if ($emittedPluginKeys.ContainsKey($key)) { continue }
  $selection = $selected[$key]
  $item = $selection.item
  $component = Get-ItemComponent -Item $item
  $defaultSelected = [bool]$selection.defaultSelected
  $item.defaultSelected = $defaultSelected
  Set-PluginUi -Item $item -DisplayName $selection.displayName -Description $selection.description -Risk $selection.risk -SourceUrl $selection.sourceUrl
  $outputItems += $item

  $includedPlugins += [ordered]@{
    name = $component
    requestedName = $selection.requestedName
    displayName = $selection.displayName
    description = $selection.description
    sourceUrl = $selection.sourceUrl
    defaultSelected = $defaultSelected
    risk = $selection.risk
    install = $selection.install
  }
  if (-not [string]::IsNullOrWhiteSpace($selection.risk)) {
    $riskLines += ("{0}: {1}" -f (Get-PluginDisplayName -Item $item), $selection.risk)
  }
}

$registry.items = @($outputItems)

New-Item -ItemType Directory -Force -Path $BuildRegistryDir | Out-Null

Write-Utf8NoBom -Path $BuildRegistryPath -Text (($registry | ConvertTo-Json -Depth 100) + "`n")

$includedPlugins = @()
$includedPluginKeys = @{}
foreach ($key in $selectedOrder) {
  if ($includedPluginKeys.ContainsKey($key)) { continue }
  if (-not $selected.ContainsKey($key)) { continue }
  $selection = $selected[$key]
  $component = Get-ItemComponent -Item $selection.item
  $defaultSelected = [bool]$selection.defaultSelected
  $includedPluginKeys[$key] = $true
  $includedPlugins += [ordered]@{
    name = $component
    requestedName = $selection.requestedName
    displayName = $selection.displayName
    description = $selection.description
    sourceUrl = $selection.sourceUrl
    defaultSelected = $defaultSelected
    risk = $selection.risk
    install = $selection.install
  }
}

$includedSkills = @()
$includedSkillKeys = @{}
foreach ($key in $selectedSkillOrder) {
  if ($includedSkillKeys.ContainsKey($key)) { continue }
  if (-not $selectedSkills.ContainsKey($key)) { continue }
  $selection = $selectedSkills[$key]
  $component = Get-ItemComponent -Item $selection.item
  $defaultSelected = [bool]$selection.defaultSelected
  $includedSkillKeys[$key] = $true
  $skillEntry = [ordered]@{
    name = $component
    requestedName = $selection.requestedName
    displayName = $selection.displayName
    description = $selection.description
    sourceUrl = $selection.sourceUrl
    defaultSelected = $defaultSelected
    risk = $selection.risk
  }
  $hasVersion = ($null -ne $selection.PSObject.Properties["version"]) -and -not [string]::IsNullOrWhiteSpace([string]$selection.version)
  if ($hasVersion) { $skillEntry.version = [string]$selection.version } else { $skillEntry.version = "" }
  $hasSize = ($null -ne $selection.PSObject.Properties["size"]) -and -not [string]::IsNullOrWhiteSpace([string]$selection.size)
  if ($hasSize) { $skillEntry.size = [string]$selection.size } else { $skillEntry.size = "" }
  $hasCategory = ($null -ne $selection.PSObject.Properties["category"]) -and -not [string]::IsNullOrWhiteSpace([string]$selection.category)
  if ($hasCategory) { $skillEntry.category = [string]$selection.category } else { $skillEntry.category = "" }
  $hasRecommended = ($null -ne $selection.PSObject.Properties["recommended"])
  if ($hasRecommended) { $skillEntry.recommended = [bool]$selection.recommended } else { $skillEntry.recommended = $false }
  $tagsArr = @()
  if ($null -ne $selection.PSObject.Properties["tags"] -and $selection.tags) {
    $tagsArr = @($selection.tags | ForEach-Object { [string]$_ } | Where-Object { -not [string]::IsNullOrWhiteSpace($_) })
  }
  $skillEntry.tags = $tagsArr
  $includedSkills += $skillEntry
}

$defaultPlugins = @($includedPlugins | Where-Object { $_.defaultSelected } | ForEach-Object { $_.name })
$defaults = [ordered]@{
  schemaVersion = 1
  generatedAt = (Get-Date).ToUniversalTime().ToString("o")
  source = $source
  configPath = $(if ($hasConfig) { $PreinstallConfig } else { $null })
  plugins = $includedPlugins
  skills = $includedSkills
  excludedPlugins = @($excludedPlugins | Sort-Object)
  excludedSkills = @($excludedSkills | Sort-Object)
}
Write-Utf8NoBom -Path $BuildDefaultsPath -Text (($defaults | ConvertTo-Json -Depth 16) + "`n")

$lines = @(
  "; Auto-generated by scripts\apply-preinstall-defaults.ps1. Do not edit.",
  ("#define PreinstallPluginCsv ""{0}""" -f ($defaultPlugins -join ","))
)
Write-Utf8NoBom -Path $InnoDefaultsPath -Text (($lines -join "`r`n") + "`r`n")

$entryLines = @("// Auto-generated by scripts\apply-preinstall-defaults.ps1. Do not edit.")
foreach ($plugin in $includedPlugins) {
  $checked = $(if ($plugin.defaultSelected) { "1" } else { "0" })
  $entryLines += ("  AddGeneratedPreinstallPlugin('{0}', '{1}', '{2}', '{3}', '{4}', {5});" -f
    (Escape-PascalString -Value $plugin.name),
    (Escape-PascalString -Value $plugin.displayName),
    (Escape-PascalString -Value $plugin.description),
    (Escape-PascalString -Value $plugin.risk),
    (Escape-PascalString -Value $plugin.sourceUrl),
    $checked)
}
Write-Utf8NoBom -Path $InnoPluginEntriesPath -Text (($entryLines -join "`r`n") + "`r`n")

$skillEntryLines = @("// Auto-generated by scripts\apply-preinstall-defaults.ps1. Do not edit.")
foreach ($skill in $includedSkills) {
  $checked = $(if ($skill.defaultSelected) { "1" } else { "0" })
  $recommendedFlag = $(if ([bool]$skill.recommended) { "1" } else { "0" })
  $tagsJoined = ""
  if ($skill.tags) { $tagsJoined = (@($skill.tags) -join "|") }
  $skillEntryLines += ("  AddGeneratedPreinstallSkill('{0}', '{1}', '{2}', '{3}', '{4}', {5}, '{6}', '{7}', '{8}', {9}, '{10}');" -f
    (Escape-PascalString -Value $skill.name),
    (Escape-PascalString -Value $skill.displayName),
    (Escape-PascalString -Value $skill.description),
    (Escape-PascalString -Value $skill.risk),
    (Escape-PascalString -Value $skill.sourceUrl),
    $checked,
    (Escape-PascalString -Value $skill.version),
    (Escape-PascalString -Value $skill.size),
    (Escape-PascalString -Value $skill.category),
    $recommendedFlag,
    (Escape-PascalString -Value $tagsJoined))
}
Write-Utf8NoBom -Path $InnoSkillEntriesPath -Text (($skillEntryLines -join "`r`n") + "`r`n")

Write-Host "[OK] Preinstall defaults generated"
Write-Host "     Source:   $source"
if ($source -eq "config") { Write-Host "     Config:   $PreinstallConfig" }
Write-Host "     Registry: $BuildRegistryPath"
Write-Host "     Inno:     $InnoDefaultsPath"
Write-Host "     InnoData: $InnoPluginEntriesPath"
Write-Host ("     Plugins:  {0}" -f (($includedPlugins | ForEach-Object { "{0}:defaultSelected={1}" -f $_.name, $_.defaultSelected } | Sort-Object) -join ","))
Write-Host ("     Skills:   {0}" -f (($includedSkills | ForEach-Object { "{0}:defaultSelected={1}" -f $_.name, $_.defaultSelected } | Sort-Object) -join ","))
