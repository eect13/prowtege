@echo off
setlocal EnableExtensions
cd /d "%~dp0."
cd /d "..\.."
if not exist "package.json" goto :noroots

if exist "src-tauri\target\release\prowtege.exe" (
  start "" "src-tauri\target\release\prowtege.exe"
  exit /b 0
)
if exist "src-tauri\target\release\Prowtege.exe" (
  start "" "src-tauri\target\release\Prowtege.exe"
  exit /b 0
)

echo Install Prowtege first.
echo Double-click build-windows.bat at the repo root, then run the setup under:
echo   builds\windows\
echo After install, launch Prowtege from the Start menu or Desktop.
echo.
pause
exit /b 1

:noroots
echo ERROR: Could not find the Prowtege repo root.
pause
exit /b 1
