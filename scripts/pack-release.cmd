@echo off
setlocal enabledelayedexpansion

rem ============================================================================
rem pack-release.cmd
rem Aggregate everything users need into release\mitc-bluecode-install-<version>.zip:
rem   - mitc-bluecode-windows-setup-<version>.exe   (Windows GUI installer)
rem   - mitc-bluecode-mac-install-<version>.sh      (macOS CLI installer)
rem   - README.md                                   (user manual, copied from installer-gui\USER-GUIDE.md)
rem   - LICENSE                                     (internal distribution notice)
rem   - SECURITY_INTERCEPTION.md                    (security interception notes)
rem   - package.json                                (npm package metadata for @mitc/mitc-bluecode-install)
rem   - cli\                                        (mjs sources + node_modules for
rem                                                  CLI / agent users)
rem
rem Prerequisites:
rem   1. dist\mitc-bluecode-env.exe must exist (npm run build:exe).
rem   2. dist\mitc-bluecode-windows-setup-<version>.exe must exist (installer-gui\build.cmd).
rem   3. npm available on PATH (used to install runtime deps into cli\).
rem
rem Note: We intentionally run a fresh `npm install --omit=dev` inside cli\ to
rem strip the heavy @yao-pkg/pkg dev dep (~30 MB) from the shipped tree, so the
rem release zip stays small (~14 MB compressed instead of ~35 MB).
rem
rem Usage:
rem   scripts\pack-release.cmd
rem ============================================================================

set "ROOT=%~dp0..\"
pushd "%ROOT%" >nul

node "%ROOT%\scripts\sync-version.mjs"
if errorlevel 1 (
  popd & exit /b %ERRORLEVEL%
)

rem --- 1. Read version from package.json ------------------------------------
for /f "usebackq tokens=*" %%V in (`node -p "require('./package.json').version"`) do set "VER=%%V"
if "%VER%"=="" (
  echo [ERROR] Failed to read version from package.json.
  popd & exit /b 1
)
echo [INFO] Release version: %VER%

set "RELEASE_NAME=mitc-bluecode-install-%VER%"
set "RELEASE_DIR=%ROOT%release\%RELEASE_NAME%"
set "ZIP_OUT=%ROOT%release\%RELEASE_NAME%.zip"
set "WIN_SETUP_EXE=%ROOT%dist\mitc-bluecode-windows-setup-%VER%.exe"
set "USER_GUIDE=%ROOT%installer-gui\USER-GUIDE.md"
set "SECURITY_DOC=%ROOT%SECURITY_INTERCEPTION.md"
set "INSTALL_CLI_MD=%ROOT%installer-gui\INSTALL-CLI.md"
set "USER_GUIDE_IMAGES=%ROOT%installer-gui\images"
set "MAC_INSTALL_SH=%ROOT%scripts\mac_install.sh"

rem --- 2. Pre-flight checks --------------------------------------------------
if not exist "%ROOT%payloads\github-archives\superpowers-main.zip" (
  echo [ERROR] Missing: %ROOT%payloads\github-archives\superpowers-main.zip
  echo         Build the payload first: npm run build:exe
  popd & exit /b 1
)
powershell -NoProfile -ExecutionPolicy Bypass -File "%ROOT%scripts\apply-preinstall-defaults.ps1"
if errorlevel 1 (
  popd & exit /b %ERRORLEVEL%
)
if not exist "%ROOT%build\registry\managed-items.json" (
  echo [ERROR] Missing: %ROOT%build\registry\managed-items.json
  echo         Build the overlay registry first: npm run build:exe
  popd & exit /b 1
)
if not exist "%WIN_SETUP_EXE%" (
  echo [ERROR] Missing: %WIN_SETUP_EXE%
  echo         Build the setup first: installer-gui\build.cmd
  popd & exit /b 1
)
if not exist "%USER_GUIDE%" (
  echo [ERROR] Missing: %USER_GUIDE%
  popd & exit /b 1
)
if not exist "%SECURITY_DOC%" (
  echo [ERROR] Missing: %SECURITY_DOC%
  popd & exit /b 1
)
if not exist "%INSTALL_CLI_MD%" (
  echo [ERROR] Missing: %INSTALL_CLI_MD%
  popd & exit /b 1
)
if not exist "%MAC_INSTALL_SH%" (
  echo [ERROR] Missing: %MAC_INSTALL_SH%
  popd & exit /b 1
)
where npm >nul 2>nul
if errorlevel 1 (
  echo [ERROR] npm is not on PATH. Install Node.js 20+ before running this script.
  popd & exit /b 1
)

rem --- 3. Reset release dir -------------------------------------------------
if exist "%ROOT%release\%RELEASE_NAME%" rd /s /q "%ROOT%release\%RELEASE_NAME%"
if exist "%ZIP_OUT%" del /q "%ZIP_OUT%"
mkdir "%RELEASE_DIR%" >nul
mkdir "%RELEASE_DIR%\cli" >nul

rem --- 4. Copy top-level user-facing files ----------------------------------
echo [INFO] Copying Windows setup, macOS installer script, README.md, and SECURITY_INTERCEPTION.md ...
copy /y "%WIN_SETUP_EXE%"  "%RELEASE_DIR%\mitc-bluecode-windows-setup-%VER%.exe" >nul
copy /y "%USER_GUIDE%"     "%RELEASE_DIR%\README.md"                             >nul
copy /y "%SECURITY_DOC%"   "%RELEASE_DIR%\SECURITY_INTERCEPTION.md"              >nul
copy /y "%MAC_INSTALL_SH%" "%RELEASE_DIR%\mitc-bluecode-mac-install-%VER%.sh"    >nul
if exist "%USER_GUIDE_IMAGES%" (
  echo [INFO] Copying USER-GUIDE images ...
  xcopy /e /y /q /i "%USER_GUIDE_IMAGES%" "%RELEASE_DIR%\images" >nul
)

echo [INFO] Writing npm package LICENSE ...
powershell -NoProfile -Command "$text = @('MITC BlueCode internal distribution package.','','Copyright (c) vivo MITC. All rights reserved.','','This package is intended for internal installation and distribution only.') -join [Environment]::NewLine; [System.IO.File]::WriteAllText('%RELEASE_DIR%\LICENSE', $text + [Environment]::NewLine, [System.Text.UTF8Encoding]::new($false))"
if errorlevel 1 (
  echo [ERROR] Failed to write release LICENSE.
  popd & exit /b 1
)

echo [INFO] Writing npm package metadata for @mitc/mitc-bluecode-install ...
powershell -NoProfile -Command "$authorName = -join ([char[]](0x738B,0x4FCA,0x6770,0x2D,0x31,0x31,0x30,0x38,0x34,0x35,0x31,0x38)); $pkg = [ordered]@{ name='@mitc/mitc-bluecode-install'; version='%VER%'; description='MITC BlueCode release installer package for Windows and macOS.'; author=[ordered]@{ name=$authorName; url='https://mitc-skillhub.vmic.xyz' }; homepage='https://mitc-skillhub.vmic.xyz'; license='SEE LICENSE IN LICENSE'; private=$false; keywords=@('mitc','bluecode','installer','release'); files=@('mitc-bluecode-windows-setup-*.exe','mitc-bluecode-mac-install-*.sh','README.md','SECURITY_INTERCEPTION.md','LICENSE','images','cli') }; $json = $pkg | ConvertTo-Json -Depth 8; [System.IO.File]::WriteAllText('%RELEASE_DIR%\package.json', $json + [Environment]::NewLine, [System.Text.UTF8Encoding]::new($false))"
if errorlevel 1 (
  echo [ERROR] Failed to write release package.json.
  popd & exit /b 1
)

rem --- 5. Build cli\ subtree -------------------------------------------------
echo [INFO] Assembling cli\ ...
xcopy /e /y /q /i "%ROOT%bin"      "%RELEASE_DIR%\cli\bin"      >nul
xcopy /e /y /q /i "%ROOT%src"      "%RELEASE_DIR%\cli\src"      >nul
xcopy /e /y /q /i "%ROOT%build\registry" "%RELEASE_DIR%\cli\registry" >nul
xcopy /e /y /q /i "%ROOT%recipes"  "%RELEASE_DIR%\cli\recipes"  >nul
xcopy /e /y /q /i "%ROOT%payloads" "%RELEASE_DIR%\cli\payloads" >nul
copy /y "%ROOT%package.json"      "%RELEASE_DIR%\cli\package.json" >nul
if exist "%ROOT%package-lock.json" copy /y "%ROOT%package-lock.json" "%RELEASE_DIR%\cli\package-lock.json" >nul
copy /y "%INSTALL_CLI_MD%"        "%RELEASE_DIR%\cli\INSTALL.md"   >nul

rem mac sandbox-exec profile (consumed at init time by src/runtime.mjs on macOS).
rem We ship ONLY this single file into cli\scripts\ -- not the whole scripts\
rem dir, because mac_install.sh lives at the release top level and the rest of
rem scripts\ is build/release tooling that end users do not need.
mkdir "%RELEASE_DIR%\cli\scripts" >nul 2>&1
if exist "%ROOT%scripts\bluecode-sandbox.sb" (
  copy /y "%ROOT%scripts\bluecode-sandbox.sb" "%RELEASE_DIR%\cli\scripts\bluecode-sandbox.sb" >nul
) else (
  echo [WARN] scripts\bluecode-sandbox.sb missing; macOS sandbox feature will be unavailable in this release.
)

echo [INFO] Installing runtime-only deps into cli\node_modules ...
pushd "%RELEASE_DIR%\cli" >nul
call npm install --omit=dev --no-audit --no-fund --loglevel=error
if errorlevel 1 (
  popd
  echo [ERROR] npm install --omit=dev failed inside cli\.
  popd & exit /b 1
)
popd >nul

rem npm leaves empty namespace dirs (e.g. @babel, @yao-pkg) when their packages
rem are dev-only and skipped; sweep them so the shipped tree stays clean.
echo [INFO] Sweeping empty namespace dirs in cli\node_modules ...
powershell -NoProfile -Command "Get-ChildItem -LiteralPath '%RELEASE_DIR%\cli\node_modules' -Directory | Where-Object { -not (Get-ChildItem -LiteralPath $_.FullName -Recurse -File -ErrorAction SilentlyContinue) } | Remove-Item -Recurse -Force"

rem --- 6. Compress to zip ----------------------------------------------------
echo [INFO] Creating zip ...
powershell -NoProfile -Command "Compress-Archive -Path '%RELEASE_DIR%' -DestinationPath '%ZIP_OUT%' -CompressionLevel Optimal -Force"
if errorlevel 1 (
  echo [ERROR] Compress-Archive failed.
  popd & exit /b 1
)

rem --- 7. Summary ------------------------------------------------------------
echo.
echo ===========================================================================
echo [OK] Release package ready
echo      Folder: %RELEASE_DIR%
echo      Zip:    %ZIP_OUT%
echo ===========================================================================
for %%F in ("%ZIP_OUT%") do echo      Size:   %%~zF bytes
echo.
echo Local artifacts are ready. Publish via:
echo    powershell -ExecutionPolicy Bypass -File scripts\release.ps1 publish release -version %VER%
echo.
popd >nul
exit /b 0
