@echo off
REM 1-click local web preview - builds if needed, starts local HTTP server, and opens browser
call "%~dp0deploy\web\preview-web.bat" %*
exit /b %ERRORLEVEL%
