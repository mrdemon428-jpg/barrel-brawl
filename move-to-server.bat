@echo off
rem Barrel Brawl - move the game from this PC to an always-on server
title Barrel Brawl - move to a server
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0move-to-server.ps1"
pause
