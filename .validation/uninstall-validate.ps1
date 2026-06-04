# 1) 命令行 uninstall（必须显式给路径，因为 uninstall 完后 env 会被清，
#    所以这里不能依赖 env fallback）
G:\bluecode-launch\dist\mitc-bluecode-env.exe uninstall `
  --config-dir "G:\bluecode\.config\bluecode" `
  --data-root  "G:\bluecode\.bluecode-env" `
  --confirm --purge-data --silent

Write-Host ""
Write-Host "=== HKCU env 验证（应该全部恢复到 pre-install null）===" -ForegroundColor Cyan
@("XDG_CONFIG_HOME","XDG_CACHE_HOME","OPENCODE_CONFIG_DIR","BLUECODE_CONFIG_DIR","BLUECODE_ENV_HOME") | ForEach-Object {
  $v = [Environment]::GetEnvironmentVariable($_,"User")
  if ([string]::IsNullOrEmpty($v)) { "OK   $_ deleted" } else { "FAIL $_=$v" }
}

Write-Host ""
Write-Host "=== Shim 验证（应该全部 removed）===" -ForegroundColor Cyan
@("mitc-bluecode.cmd","mitc-bluecode.ps1","bluecode-test.cmd","bluecode-test.ps1") | ForEach-Object {
  $p = "$env:LocalAppData\Microsoft\WindowsApps\$_"
  if (Test-Path $p) { "FAIL $_ still exists" } else { "OK   $_ removed" }
}

Write-Host ""
Write-Host "=== dataRoot 验证（应该被 --purge-data 清空）===" -ForegroundColor Cyan
foreach ($p in @(
  "G:\bluecode\.bluecode-env",
  "G:\bluecode\.bluecode-env\manifest.json",
  "G:\bluecode\.bluecode-env\pre-install-snapshot.json"
)) {
  if (Test-Path $p) { "FAIL  $p still exists" } else { "OK    $p removed" }
}

Write-Host ""
Write-Host "=== 安装目录残留（预期 install dir 还在，需控制面板/unins000 才能彻底清）===" -ForegroundColor Cyan
$instDir = "$env:LocalAppData\Programs\BluecodeEnv"
if (Test-Path $instDir) { "INFO  $instDir 仍存在（如需彻底清，跑控制面板卸载）" } else { "OK    $instDir 已被清" }