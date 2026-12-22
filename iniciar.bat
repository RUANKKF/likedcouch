@echo off
cd /d "%~dp0"
where node >nul 2>nul || (
  echo Instale o Node.js primeiro: https://nodejs.org
  pause
  exit /b 1
)
if not exist node_modules call npm install --omit=dev
node server.js
pause
