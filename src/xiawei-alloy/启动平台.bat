@echo off
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js 18+ not found.
  pause
  exit /b 1
)
if not exist logs mkdir logs
start "WeiKun JXC" /min cmd /c "node server.js > logs\server.log 2>&1"
timeout /t 2 >nul
start "" "http://localhost:8080/"
