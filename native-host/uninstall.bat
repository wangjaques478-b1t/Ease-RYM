@echo off
chcp 65001 >nul
node "%~dp0uninstall-host.js"
pause
