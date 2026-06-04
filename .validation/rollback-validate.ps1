# 1) 真 rollback（删 env / 移 shim / 保留数据）
& "G:\bluecode\.bluecode-env\rollback.cmd"

# 2) 验证 4 件事
@("XDG_CONFIG_HOME","XDG_CACHE_HOME","OPENCODE_CONFIG_DIR","BLUECODE_CONFIG_DIR","BLUECODE_ENV_HOME") | ForEach-Object {
  $v = [Environment]::GetEnvironmentVariable($_,"User")
  if ([string]::IsNullOrEmpty($v)) { "OK   $_ deleted (matches pre-install null)" } else { "FAIL $_=$v" }
}
# shim 应移除
@("mitc-bluecode.cmd","mitc-bluecode.ps1") | % {
  $p = "$env:LocalAppData\Microsoft\WindowsApps\$_"
  if (Test-Path $p) { "FAIL $_ still exists" } else { "OK   $_ removed" }
}
# dataRoot 应保留
Test-Path "G:\bluecode\.bluecode-env\manifest.json"            # 期望 True
Test-Path "G:\bluecode\.bluecode-env\pre-install-snapshot.json" # 期望 True

# 3) 双击 setup.exe 再装一遍（默认走完即可）
# 4) 装完后验证 snapshot 没被覆盖
$first  = (Get-Content "G:\bluecode\.bluecode-env\pre-install-snapshot.json" | ConvertFrom-Json).capturedAt
"snapshot.capturedAt = $first  (应该是你第一次装的时间 2026-05-05T08:23:27.717Z)"