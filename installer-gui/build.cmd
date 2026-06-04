@echo off
setlocal enabledelayedexpansion

set "ROOT=%~dp0"
set "ISS=%ROOT%BluecodeEnv.iss"

if not exist "%ROOT%..\dist\mitc-bluecode-env.exe" (
  echo [ERROR] %ROOT%..\dist\mitc-bluecode-env.exe is missing.
  echo         Build it first via: npm run build:exe
  exit /b 1
)
if not exist "%ROOT%..\payloads\github-archives\superpowers-main.zip" (
  echo [ERROR] %ROOT%..\payloads\github-archives\superpowers-main.zip is missing.
  echo         Build it first via: npm run build:exe
  exit /b 1
)

powershell -NoProfile -ExecutionPolicy Bypass -File "%ROOT%..\scripts\apply-preinstall-defaults.ps1"
if errorlevel 1 exit /b %ERRORLEVEL%
if not exist "%ROOT%..\build\registry\managed-items.json" (
  echo [ERROR] %ROOT%..\build\registry\managed-items.json is missing.
  exit /b 1
)
if not exist "%ROOT%..\build\preinstall-defaults.iss" (
  echo [ERROR] %ROOT%..\build\preinstall-defaults.iss is missing.
  exit /b 1
)
if not exist "%ROOT%..\build\preinstall-plugin-entries.iss" (
  echo [ERROR] %ROOT%..\build\preinstall-plugin-entries.iss is missing.
  exit /b 1
)

set "ISCC=%LocalAppData%\Programs\Inno Setup 6\ISCC.exe"
if not exist "%ISCC%" set "ISCC=%ProgramFiles(x86)%\Inno Setup 6\ISCC.exe"
if not exist "%ISCC%" set "ISCC=%ProgramFiles%\Inno Setup 6\ISCC.exe"
if not exist "%ISCC%" (
  echo [ERROR] Inno Setup 6 ^(ISCC.exe^) is not installed.
  echo         Download from https://jrsoftware.org/isdl.php and install ^(default location^).
  echo         Then re-run %~nx0.
  exit /b 1
)

echo [INFO] Using ISCC: %ISCC%
echo [INFO] Compiling: %ISS%
"%ISCC%" "%ISS%"
set "RC=%ERRORLEVEL%"

if %RC% neq 0 (
  echo [ERROR] ISCC failed with exit code %RC%.
  exit /b %RC%
)

echo.
echo [OK] Build succeeded. Setup is in %ROOT%..\dist\
dir /b "%ROOT%..\dist\mitc-bluecode-windows-setup-*.exe"
exit /b 0
