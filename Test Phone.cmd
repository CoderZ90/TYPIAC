@echo off
title Phone Wheel - Test Mode
cd /d "%~dp0"
"%~dp0target\release\phone-wheel.exe" --dry-run
echo.
pause
