@echo off
rem Barrel Brawl - run the game from this PC again (switches the server off first)
title Barrel Brawl - move back to this PC
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0move-to-server.ps1" -Back
pause
