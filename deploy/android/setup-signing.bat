@echo off
setlocal EnableExtensions
cd /d "%~dp0."
cd /d "..\.."
if not exist "package.json" goto :noroots
if not exist "scripts\setup-android-signing.mjs" goto :noroots

where node >nul 2>nul
if errorlevel 1 goto :nonode

echo Prowtege - Permanent Android Release Signing Setup
echo Creates or verifies a permanent release keystore outside git:
echo   %%USERPROFILE%%\.prowtege-signing\prowtege-release.keystore
echo.
node scripts\setup-android-signing.mjs %*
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
echo Signing setup failed. Read the message above.
pause
exit /b 1
