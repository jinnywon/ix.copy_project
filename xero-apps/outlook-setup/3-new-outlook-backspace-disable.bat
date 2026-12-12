@echo off
setlocal EnableExtensions
chcp 65001 >nul
title New Outlook Backspace guard - install / update
rem Downloaded from https://ix.timelesscommercial.com.au/apps/Timeless_App.html (Apps page, Outlook Updates).
rem Fetches the installer files from ix into a local folder and runs the installer. Nothing else to do.
rem Source of the files: Outlook repo deploy-staff/ (copied into ix xero-apps/outlook-setup/ when they change).
set "D=%LOCALAPPDATA%\Timeless\backspace-guard-setup"
if not exist "%D%" mkdir "%D%"
echo New Outlook Backspace guard - install / update
echo.
echo Downloading the installer files from ix ...
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ProgressPreference='SilentlyContinue'; [Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12; $b='https://ix.timelesscommercial.com.au/apps/outlook-setup/'; $d='%D%'; try { foreach($f in @('AutoHotkey64.exe','OUTLOOK_backspace_guard.ahk','install-backspace-guard.ps1')){ Invoke-WebRequest -UseBasicParsing -Uri ($b+$f+'?v='+(Get-Random)) -OutFile (Join-Path $d $f) }; Get-ChildItem $d | Unblock-File; exit 0 } catch { Write-Host $_; exit 1 }"
if errorlevel 1 (
  echo.
  echo Download failed. Check the internet connection and try again, or ask Brian.
  pause
  exit /b 1
)
powershell -NoProfile -ExecutionPolicy Bypass -File "%D%\install-backspace-guard.ps1"
exit /b 0
