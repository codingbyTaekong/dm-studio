@echo off
setlocal
cd /d "%~dp0" || exit /b 1
node scripts\startup.js boot install
set "rc=%errorlevel%"
pause
exit /b %rc%
