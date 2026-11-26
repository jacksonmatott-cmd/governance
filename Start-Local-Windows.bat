@echo off
setlocal
cd /d "%~dp0"
if not exist node_modules call npm ci --no-audit --no-fund
if errorlevel 1 exit /b 1
echo Local testing only. Open http://localhost:3000 after the server starts.
echo Owner setup key for local testing: local-development-owner-key
call npm run dev
pause
