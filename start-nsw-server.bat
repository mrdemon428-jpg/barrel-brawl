@echo off
rem Barrel Brawl - double-click to run the NSW server on this PC.
rem It keeps itself running: if it crashes, the Cloudflare link drops, or a game update comes out,
rem it starts again by itself. Close this window to switch it off.
title Barrel Brawl - NSW server
cd /d "%~dp0"
:again
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-nsw-server.ps1" -Forever
if %errorlevel%==77 pause & exit /b
echo.
echo  Restarting the NSW server in 10 seconds... (close this window to switch it off)
timeout /t 10 /nobreak >nul
goto again
