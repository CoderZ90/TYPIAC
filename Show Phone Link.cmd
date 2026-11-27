@echo off
title Phone Wheel - Current Phone Link
cd /d "%~dp0"
"%~dp0target\release\phone-wheel.exe" --show-link
echo.
pause
