@echo off
title A.X.I.S. dev launcher
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "scripts\start-dev.ps1"
echo.
pause
