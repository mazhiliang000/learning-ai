@echo off
cd /d "%~dp0"
if not exist logs mkdir logs
start "WeiKun JXC" /min cmd /c "node server.js > logs\server.log 2>&1"
