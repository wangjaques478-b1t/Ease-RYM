@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo ========================================
echo   RYM x NetEase Bridge
echo ========================================
if not exist node_modules (
  echo Installing dependencies...
  call npm install --omit=dev
)
echo.
node server.js
pause
