@echo off
rem Barrel Brawl - stop the NSW server from starting by itself
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0nsw-autostart.ps1" -Remove
pause
