@echo off
REM Convenience launcher at repo root - delegates to deploy\windows\build-windows.bat
call "%~dp0deploy\windows\build-windows.bat" %*
exit /b %ERRORLEVEL%
