$uninsCandidates = @(
  "$env:LocalAppData\Programs\BluecodeEnv\unins000.exe",
  "G:\mitc-bluecode-env\unins000.exe",
  "G:\BluecodeEnv\unins000.exe",
  "G:\bluecode-launch\dist\BluecodeEnv\unins000.exe"
)
foreach ($u in $uninsCandidates) {
  if (Test-Path $u) { & $u /VERYSILENT /SUPPRESSMSGBOXES; Start-Sleep 3 }
}
G:\bluecode-launch\dist\mitc-bluecode-env.exe uninstall `
  --config-dir "G:\.config\bluecode" --data-root "G:\.bluecode-env" `
  --confirm --silent
foreach ($p in @("G:\.config\bluecode","G:\.bluecode-env","$env:LocalAppData\Programs\BluecodeEnv")) {
  if (Test-Path $p) { Remove-Item -Force -Recurse -ErrorAction SilentlyContinue $p }
}
@("XDG_CONFIG_HOME","XDG_CACHE_HOME","OPENCODE_CONFIG_DIR","BLUECODE_CONFIG_DIR","BLUECODE_ENV_HOME") | % {
  $v=[Environment]::GetEnvironmentVariable($_,"User"); if([string]::IsNullOrEmpty($v)){"OK $_ cleared"}else{"FAIL $_=$v"}
}