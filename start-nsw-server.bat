@echo off
rem Barrel Brawl - double-click to run the NSW server on this PC
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-nsw-server.ps1"
