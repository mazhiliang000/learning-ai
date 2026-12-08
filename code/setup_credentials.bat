@echo off
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup_credentials.ps1"
echo.
echo --- window kept open so you can read the result above ---
pause
