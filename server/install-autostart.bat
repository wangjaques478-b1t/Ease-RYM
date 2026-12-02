@echo off
rem One-time setup: install deps, add a Startup shortcut, start the bridge now.
rem Everything here is ASCII on purpose; the real (possibly non-ASCII) path
rem arrives at runtime through %~dp0, so Chinese folder names are fine.
setlocal
cd /d "%~dp0"

if not exist node_modules (
  echo Installing dependencies, this only happens once...
  call npm install --omit=dev
  if errorlevel 1 goto :failed
)

set "LNK=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\RYM-Netease-Bridge.lnk"

cscript //nologo "%~dp0create-shortcut.vbs" "%~dp0" "%LNK%"
if errorlevel 1 goto :failed

start "" wscript.exe "%~dp0start-silent.vbs"

echo.
echo Done. The bridge now starts silently with Windows.
echo If something goes wrong, check %~dp0bridge.log
echo To undo: run uninstall-autostart.bat
echo.
pause
exit /b 0

:failed
echo.
echo Setup failed. Check that Node.js is installed: node -v
echo.
pause
exit /b 1
