@echo off
rem Barrel Brawl - make the NSW server start by itself every time you log in to Windows
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0nsw-autostart.ps1"
pause
