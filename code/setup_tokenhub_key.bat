@echo off
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup_tokenhub_key.ps1"
echo.
echo --- window kept open so you can read the result above ---
pause
