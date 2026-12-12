@echo off
setlocal EnableExtensions
chcp 65001 >nul
title OUTLOOK Bar - install / update
rem  2026-10-16: installs from ix only (bar, program files, icon). The old company
rem  SharePoint folder is no longer used.

set "URL=https://ix.timelesscommercial.com.au/apps/OUTLOOK_bar.ahk"
set "ICOURL=https://ix.timelesscommercial.com.au/apps/outlook.ico"
set "NODEDIR=%LOCALAPPDATA%\node-lts"

rem  Use an existing install if this PC has one, else %USERPROFILE%\OUTLOOK Bar\Outlook.
set "DESTDIR="
for %%D in (
  "%USERPROFILE%\OUTLOOK Bar\Outlook"
  "%OneDrive%\Document\GitHub\Outlook"
  "%OneDrive%\Documents\GitHub\Outlook"
  "%USERPROFILE%\OneDrive\Document\GitHub\Outlook"
  "%USERPROFILE%\OneDrive\Documents\GitHub\Outlook"
  "%USERPROFILE%\Documents\GitHub\Outlook"
  "%USERPROFILE%\Documents\Outlook"
  "%USERPROFILE%\Outlook"
  "%USERPROFILE%\Desktop\Outlook"
  "%OneDrive%\Documents\Outlook"
  "%OneDrive%\Desktop\Outlook"
) do (
  if not defined DESTDIR if exist "%%~D\src\index.js" set "DESTDIR=%%~D"
)
if not defined DESTDIR set "DESTDIR=%USERPROFILE%\OUTLOOK Bar\Outlook"
if not exist "%DESTDIR%\src" mkdir "%DESTDIR%\src"

rem  Program files from ix (the admin's own GitHub clone is left alone)
echo %DESTDIR% | find /i "GitHub" >nul && goto :srcdone
echo   Getting the program from ix... / 프로그램 받는 중...
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ProgressPreference='SilentlyContinue'; [Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12; $b='https://ix.timelesscommercial.com.au/apps/outlook-src/'; $d='%DESTDIR%'; try { foreach($f in @('ai.js','auth.js','flagged.js','graph.js','graph-read.js','index.js','outlook-detect.js','outlook-read.js','review-daily.js','srcver.js','unflag-server.js')){ Invoke-WebRequest -UseBasicParsing -Uri ($b+$f+'?v='+(Get-Random)) -OutFile (Join-Path $d ('src\'+$f)) }; Invoke-WebRequest -UseBasicParsing -Uri ($b+'package.json?v='+(Get-Random)) -OutFile (Join-Path $d 'package.json'); exit 0 } catch { exit 1 }"
if errorlevel 1 goto :dlfail
:srcdone
if not exist "%DESTDIR%\src\index.js" goto :dlfail

rem  Settings: only the Microsoft sign-in app (not a secret). No AI key on staff PCs -
rem  Flagged Summary is summarised by ix (the bar sends its Microsoft sign-in, company mailboxes only).
rem  tenant "organizations" = any company account (Timeless and TeamForce) - the sign-in app is multi-organisation.
rem  A config made by this installer (no AI key, 3 settings) is rewritten; a full config (admin / older PCs) is kept.
powershell -NoProfile -ExecutionPolicy Bypass -Command "$f='%DESTDIR%\config.json'; $keep=$false; if(Test-Path $f){ try { $c=Get-Content -Raw $f | ConvertFrom-Json; $keep=($c.PSObject.Properties.Name.Count -gt 3) } catch {} }; if(-not $keep){ [IO.File]::WriteAllText($f, '{ \"clientId\": \"5ad21aee-e436-473e-b4b6-7cee0ca80020\", \"tenant\": \"organizations\", \"summaryEnabled\": true }') }"
:havefolder

set "DEST=%DESTDIR%\OUTLOOK_bar.ahk"
echo.
echo   OUTLOOK Bar - install / update
echo   Folder: %DESTDIR%
echo.

rem  ---- [1/3] Node.js (fully automatic - no admin rights needed) ----
where node >nul 2>nul
if not errorlevel 1 goto :havenode
if exist "%ProgramFiles%\nodejs\node.exe" (
  set "PATH=%ProgramFiles%\nodejs;%PATH%"
  goto :havenode
)
if exist "%NODEDIR%\node.exe" (
  set "PATH=%NODEDIR%;%PATH%"
  goto :havenode
)
echo   [1/3] Installing Node.js... please wait 1-3 min, do NOT close this window
echo          Node.js 설치 중... 1~3분 걸려요. 창을 닫지 마세요
set "NARCH=win-x64"
if /i "%PROCESSOR_ARCHITECTURE%"=="ARM64" set "NARCH=win-arm64"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ProgressPreference='SilentlyContinue'; $ErrorActionPreference='Stop'; [Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12; $b='https://nodejs.org/dist/latest-v24.x/'; $s=(Invoke-WebRequest -UseBasicParsing ($b+'SHASUMS256.txt')).Content; $n=[regex]::Match($s,'node-v[0-9.]+-%NARCH%\.zip').Value; if(-not $n){exit 1}; $z=Join-Path $env:TEMP 'node-lts.zip'; Invoke-WebRequest -UseBasicParsing ($b+$n) -OutFile $z; $t=Join-Path $env:TEMP 'node-lts-unzip'; if(Test-Path $t){Remove-Item $t -Recurse -Force}; Expand-Archive -Path $z -DestinationPath $t -Force; $i=Get-ChildItem $t -Directory | Select-Object -First 1; $d='%NODEDIR%'; if(Test-Path $d){Remove-Item $d -Recurse -Force}; Move-Item $i.FullName $d; Remove-Item $z -Force; Remove-Item $t -Recurse -Force"
if exist "%NODEDIR%\node.exe" (
  set "PATH=%NODEDIR%;%PATH%"
  goto :havenode
)
goto :nodefail
:havenode
rem  Make portable Node available to the bar later too (user PATH, one time)
if exist "%NODEDIR%\node.exe" powershell -NoProfile -ExecutionPolicy Bypass -Command "$d='%NODEDIR%'; $p=[Environment]::GetEnvironmentVariable('Path','User'); if(-not $p){$p=''}; if($p -notlike ('*'+$d+'*')){[Environment]::SetEnvironmentVariable('Path',($p.TrimEnd(';')+';'+$d),'User')}"

rem  ---- [2/3] npm install (first time only) ----
if exist "%DESTDIR%\node_modules" goto :havedeps
echo   [2/3] Preparing files... (one time, 1-3 min / 처음 한 번, 1~3분)
pushd "%DESTDIR%"
call npm install
popd
:havedeps

rem  ---- Microsoft sign-in (once per PC) - the bar reads mail through the cloud (Graph),
rem       so it works with classic AND new Outlook, even when Outlook is closed.
set "LOGINSTATE="
for /f "usebackq delims=" %%L in (`node "%DESTDIR%\src\index.js" --check-login 2^>nul`) do set "LOGINSTATE=%%L"
if /i "%LOGINSTATE%"=="LOGIN=ok" goto :haveauth
echo.
echo   Sign in to your company email (one time). A code will appear below -
echo   a browser window opens; sign in with your work email and enter the code.
echo   회사 메일 로그인 (처음 한 번). 아래에 코드가 나오면, 열리는 브라우저에서
echo   회사 메일로 로그인한 뒤 그 코드를 입력하세요.
echo.
start https://microsoft.com/devicelogin
pushd "%DESTDIR%"
node src\index.js --login
popd
:haveauth


rem  ---- AutoHotkey v2 (auto install if missing - no admin needed) ----
call :findahk
if defined AHKEXE goto :haveahk
echo   Installing AutoHotkey... (one time, 1 min / 자동 설치 - 처음 한 번, 1분)
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ProgressPreference='SilentlyContinue'; [Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12; try { Invoke-WebRequest -UseBasicParsing 'https://www.autohotkey.com/download/ahk-v2.exe' -OutFile ($env:TEMP+'\ahk-v2-setup.exe'); exit 0 } catch { exit 1 }"
if not exist "%TEMP%\ahk-v2-setup.exe" goto :ahkfail
start /wait "" "%TEMP%\ahk-v2-setup.exe" /silent
call :findahk
if not defined AHKEXE goto :ahkfail
:haveahk

rem  ---- [3/3] download the latest bar (cache-busted) ----
echo   [3/3] Getting the latest bar...
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ProgressPreference='SilentlyContinue'; [Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12; try { Invoke-WebRequest -UseBasicParsing -Uri ('%URL%?v=' + (Get-Random)) -OutFile '%DEST%'; exit 0 } catch { exit 1 }"
if errorlevel 1 goto :dlfail

rem  Outlook logo for the desktop shortcut (best effort)
if not exist "%DESTDIR%\outlook.ico" powershell -NoProfile -ExecutionPolicy Bypass -Command "$ProgressPreference='SilentlyContinue'; try { [Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12; Invoke-WebRequest -UseBasicParsing -Uri ('%ICOURL%?v=' + (Get-Random)) -OutFile '%DESTDIR%\outlook.ico' } catch {}"

rem  Desktop shortcut (with Outlook icon when available)
powershell -NoProfile -ExecutionPolicy Bypass -Command "$w=New-Object -ComObject WScript.Shell; $l=$w.CreateShortcut([Environment]::GetFolderPath('Desktop')+'\OUTLOOK Bar.lnk'); $l.TargetPath='%DEST%'; $l.WorkingDirectory='%DESTDIR%'; if(Test-Path '%DESTDIR%\outlook.ico'){$l.IconLocation='%DESTDIR%\outlook.ico,0'}; $l.Save()"
ie4uinit.exe -show >nul 2>nul

echo.
echo   Done! Starting the bar... / 완료! 바를 켭니다...
start "" "%AHKEXE%" "%DEST%"
timeout /t 3 >nul
exit /b 0

:findahk
set "AHKEXE="
if exist "%LocalAppData%\Programs\AutoHotkey\v2\AutoHotkey64.exe" set "AHKEXE=%LocalAppData%\Programs\AutoHotkey\v2\AutoHotkey64.exe"
if not defined AHKEXE if exist "%ProgramFiles%\AutoHotkey\v2\AutoHotkey64.exe" set "AHKEXE=%ProgramFiles%\AutoHotkey\v2\AutoHotkey64.exe"
if not defined AHKEXE if exist "%LocalAppData%\Programs\AutoHotkey\v2\AutoHotkey32.exe" set "AHKEXE=%LocalAppData%\Programs\AutoHotkey\v2\AutoHotkey32.exe"
if not defined AHKEXE if exist "%ProgramFiles%\AutoHotkey\v2\AutoHotkey32.exe" set "AHKEXE=%ProgramFiles%\AutoHotkey\v2\AutoHotkey32.exe"
exit /b 0

:ahkfail
echo.
echo   Could not install AutoHotkey automatically.
echo   A download page will open - install v2, then run this file again.
echo   AutoHotkey 자동 설치에 실패했어요. 열리는 페이지에서 v2 설치 후 다시 실행하세요.
echo.
start https://www.autohotkey.com
pause
exit /b 1

:nodefail
echo.
echo   Could not install Node.js automatically.
echo   A download page will open - install it, then run this file again.
echo   Node.js 자동 설치에 실패했어요. 열리는 페이지에서 설치 후 다시 실행하세요.
echo.
start https://nodejs.org
pause
exit /b 1

:dlfail
echo.
echo   Download FAILED. Check your internet connection and run this again.
echo   다운로드 실패 - 인터넷 확인 후 다시 실행하세요.
echo.
pause
exit /b 1
