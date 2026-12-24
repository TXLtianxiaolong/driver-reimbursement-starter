@echo off
setlocal
cd /d "%~dp0"
powershell.exe -NoProfile -File "%~dp0local\windows.ps1" %*
if errorlevel 1 pause
