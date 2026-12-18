@echo off
chcp 65001 >nul
cd /d "%~dp0"
call npm install --no-audit --no-fund
node scripts/start.ts
pause
