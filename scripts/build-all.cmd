@echo off
setlocal
set "ROOT=%~dp0.."
pushd "%ROOT%" >nul

echo ============================================================================
echo [build-all 1/3] npm run build:exe   ^(pkg -^> dist\mitc-bluecode-env.exe^)
echo ============================================================================
call npm run build:exe
if errorlevel 1 goto :fail

echo.
echo ============================================================================
echo [build-all 2/3] npm run build:setup   ^(ISCC -^> dist\mitc-bluecode-windows-setup-*.exe^)
echo ============================================================================
call npm run build:setup
if errorlevel 1 goto :fail

echo.
echo ============================================================================
echo [build-all 3/3] npm run build:zip   ^(release\mitc-bluecode-install-*.zip^)
echo ============================================================================
call npm run build:zip
if errorlevel 1 goto :fail

echo.
echo ============================================================================
echo [build-all OK] Key outputs ^(dir /tw = last write time — 请用此项判断是否刚重建^):
echo ============================================================================
if exist "dist\mitc-bluecode-env.exe" (dir /tw "dist\mitc-bluecode-env.exe") else (echo   [WARN] dist\mitc-bluecode-env.exe missing)
dir /tw "dist\mitc-bluecode-windows-setup-*.exe" 2>nul
if errorlevel 1 echo   [WARN] dist\mitc-bluecode-windows-setup-*.exe not found

popd >nul
exit /b 0

:fail
echo.
echo [build-all FAILED] See errors above.
popd >nul
exit /b 1
