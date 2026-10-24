@echo off
rem Remove the Startup shortcut and stop the running bridge.
setlocal
set "LNK=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\RYM-Netease-Bridge.lnk"

if exist "%LNK%" del "%LNK%" && echo Startup shortcut removed.

for /f "tokens=5" %%p in ('netstat -ano ^| findstr ":16300" ^| findstr "LISTENING"') do (
  taskkill /PID %%p /F >nul 2>&1 && echo Bridge process %%p stopped.
)

echo.
echo Done. To start it manually again, double-click start-silent.vbs
echo.
pause
