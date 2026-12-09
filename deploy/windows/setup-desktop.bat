@echo off
setlocal EnableExtensions
cd /d "%~dp0."
cd /d "..\.."
if not exist "package.json" goto :noroots
if not exist "scripts\desktop-setup.mjs" goto :noroots

where node >nul 2>nul
if errorlevel 1 goto :nonode

echo Running Prowtege desktop setup...
echo This installs Rust if missing and opens the desktop dev window.
echo.
node scripts\desktop-setup.mjs --run
if errorlevel 1 goto :fail
echo.
pause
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
echo Setup failed. Read the message above.
pause
exit /b 1
