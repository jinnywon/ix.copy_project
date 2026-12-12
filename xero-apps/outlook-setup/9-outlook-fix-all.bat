@echo off
setlocal EnableExtensions
chcp 65001 >nul
title Timeless Outlook update - fix all (greeting keys + Outlook restart)
rem Downloaded from https://ix.timelesscommercial.com.au/apps/Timeless_App.html (Apps page, Outlook Updates).
rem One run: greeting keys program updated + restarted, Outlook closed / add-in cache cleared / started again.
rem Save your work in Outlook first - it is closed and reopened. Drafts are kept.
set "D=%LOCALAPPDATA%\Timeless\outlook-fix"
if not exist "%D%" mkdir "%D%"
echo Timeless Outlook update - fix all
echo.
echo Outlook will be closed and reopened (drafts are kept). Downloading ...
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ProgressPreference='SilentlyContinue'; [Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12; try { Invoke-WebRequest -UseBasicParsing -Uri ('https://ix.timelesscommercial.com.au/apps/outlook-setup/outlook-fix.ps1?v='+(Get-Random)) -OutFile '%D%\outlook-fix.ps1'; Unblock-File '%D%\outlook-fix.ps1'; exit 0 } catch { Write-Host $_; exit 1 }"
if errorlevel 1 (
  echo.
  echo Download failed. Check the internet connection and try again, or ask Brian.
  pause
  exit /b 1
)
powershell -NoProfile -ExecutionPolicy Bypass -File "%D%\outlook-fix.ps1"
exit /b 0
