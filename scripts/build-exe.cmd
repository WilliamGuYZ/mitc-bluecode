@echo off
setlocal
set "ROOT=%~dp0.."

node "%ROOT%\scripts\sync-version.mjs"
if errorlevel 1 exit /b %ERRORLEVEL%

powershell -NoProfile -ExecutionPolicy Bypass -File "%ROOT%\scripts\ensure-payloads.ps1" -Force
if errorlevel 1 exit /b %ERRORLEVEL%

powershell -NoProfile -ExecutionPolicy Bypass -File "%ROOT%\scripts\apply-preinstall-defaults.ps1"
if errorlevel 1 exit /b %ERRORLEVEL%

set "OVERLAY=%ROOT%\build\registry\managed-items.json"

call pkg "%ROOT%\bin\mitc-bluecode-env.mjs" --targets node20-win-x64 --output "%ROOT%\dist\mitc-bluecode-env.exe"
set "RC=%ERRORLEVEL%"

if not exist "%ROOT%\dist\registry" mkdir "%ROOT%\dist\registry"
powershell -NoProfile -Command "Copy-Item -LiteralPath '%OVERLAY%' -Destination '%ROOT%\dist\registry\managed-items.json' -Force"
if errorlevel 1 exit /b %ERRORLEVEL%

exit /b %RC%
