@echo off
cd /d "%~dp0sor"
call npm ci || exit /b 1
py -3 app.py --preview-as S5
