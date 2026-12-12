@echo off
setlocal
cd /d "%~dp0"
if exist "compare\.venv\Scripts\python.exe" goto deps
py -3 -m venv compare\.venv
if errorlevel 1 goto failed
:deps
"compare\.venv\Scripts\python.exe" -m pip --disable-pip-version-check install -q -r compare\requirements.txt tzdata
if errorlevel 1 goto failed
call npm ci --prefix sor --no-audit --no-fund
if errorlevel 1 goto failed
pushd setup
call npm ci --no-audit --no-fund
if errorlevel 1 goto failed
call npm run build
if errorlevel 1 goto failed
popd
"compare\.venv\Scripts\python.exe" run_sor_local.py %*
if not errorlevel 1 exit /b 0
:failed
echo Local ix could not start. Check the message above.
pause
exit /b 1
