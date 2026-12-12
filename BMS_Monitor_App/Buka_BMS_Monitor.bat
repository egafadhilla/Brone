@echo off
title BMS BRONE V2 - Debug & Monitoring Console
cd /d "%~dp0"
python start_bms_app.py
if errorlevel 1 (
  echo.
  echo Pastikan Python 3 sudah terpasang di PATH Windows.
  pause
)
