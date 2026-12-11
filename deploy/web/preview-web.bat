@echo off
setlocal EnableExtensions
cd /d "%~dp0."
cd /d "..\.."
if not exist "package.json" goto :noroots
if not exist "scripts\preview-web.mjs" goto :noroots

where node >nul 2>nul
if errorlevel 1 goto :nonode

echo Prowtege - 1-Click Local Web Preview
echo Auto-builds if needed, starts local server, and opens your browser.
echo Tip: run "preview-web.bat --lan" to preview on your phone over Wi-Fi.
echo.
node scripts\preview-web.mjs %*
if errorlevel 1 goto :fail
exit /b 0

:noroots
echo ERROR: Could not find the Prowtege repo root.
pause
exit /b 1

:nonode
echo Node.js 22 or newer is required.
start https://nodejs.org
pause
exit /b 1

:fail
echo.
echo Preview failed. Read the message above.
pause
exit /b 1
