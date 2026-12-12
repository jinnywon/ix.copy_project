@echo off
setlocal EnableExtensions
title Classic Outlook - Backspace archive OFF
rem Downloaded from https://ix.timelesscommercial.com.au/apps/Timeless_App.html (Apps page, Outlook Updates).
rem Same setting as the SharePoint "- 2 - Classic Backspace disable.bat": the Backspace key stops
rem moving mail to Archive in CLASSIC Outlook. New Outlook needs "3 - New Outlook Backspace disable".
echo ========================================
echo  Classic Outlook - Backspace archive OFF
echo ========================================
echo.
reg add "HKCU\Software\Microsoft\Office\16.0\Outlook\Options" /v DisableOneClickArchive /t REG_DWORD /d 1 /f >nul
if errorlevel 1 (
  echo RESULT: FAILED - ask Brian.
) else (
  echo RESULT: OK - Backspace no longer moves mail to Archive.
  echo Close and reopen classic Outlook once.
)
echo.
echo NOTE: classic Outlook only. For new Outlook run "3 - New Outlook Backspace disable".
echo.
pause
exit /b 0
