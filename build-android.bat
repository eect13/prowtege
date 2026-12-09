@echo off
REM Convenience launcher at repo root - delegates to deploy\android\build-apk.bat
call "%~dp0deploy\android\build-apk.bat" %*
exit /b %ERRORLEVEL%
