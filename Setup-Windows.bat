@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
 echo Install Node.js 22.13 or newer from https://nodejs.org and run this file again.
 pause
 exit /b 1
)
call npm ci --no-audit --no-fund
if errorlevel 1 goto failed
call npm run setup
if errorlevel 1 goto failed
pause
exit /b 0
:failed
echo Setup stopped. Review the error above. Your existing server data has been preserved.
pause
exit /b 1
