@echo off
rem ThreeCore Tour Guide - one-click start (Windows). Double-click it or run it from a terminal.
setlocal
cd /d "%~dp0"
title ThreeCore Tour Guide

rem ---- 1) Python environment (the "py" launcher avoids picking the ESP-IDF Python by mistake)
if exist ".venv\Scripts\python.exe" goto have_venv
echo Creating the Python environment in .venv ...
py -3 -m venv .venv >nul 2>&1
if exist ".venv\Scripts\python.exe" goto have_venv
python -m venv .venv >nul 2>&1
if exist ".venv\Scripts\python.exe" goto have_venv
echo.
echo ERROR: Python 3.10 or newer was not found.
echo Install it from https://www.python.org/downloads/ and tick "Add python.exe to PATH", then run start.bat again.
pause
exit /b 1

:have_venv
set "PY=.venv\Scripts\python.exe"
"%PY%" -c "import sys; sys.exit(0 if sys.version_info >= (3, 10) else 1)"
if errorlevel 1 (
  echo ERROR: the Python in .venv is older than 3.10. Delete the .venv folder and install a newer Python.
  pause
  exit /b 1
)
echo Installing / checking packages ...
"%PY%" -m pip install --disable-pip-version-check -q -r requirements.txt
if errorlevel 1 (
  echo ERROR: installing the packages failed. Check the internet connection and try again.
  pause
  exit /b 1
)

rem ---- 2) .env with the settings (created once, never committed)
if exist ".env" goto have_env
copy /y ".env.example" ".env" >nul
echo.
echo Created tour_guide_app\.env from .env.example.
set "GKEY="
set /p "GKEY=Paste your Gemini API key and press Enter (or just press Enter for offline mode): "
if not defined GKEY goto have_env
"%PY%" -c "import re,sys; p='.env'; s=open(p,encoding='utf-8').read(); s=re.sub(r'(?m)^GEMINI_API_KEY=.*$', lambda m: 'GEMINI_API_KEY='+sys.argv[1].strip(), s); open(p,'w',encoding='utf-8').write(s)" "%GKEY%"
echo Saved the key in .env

:have_env
rem ---- 3) Start (the browser opens once the server is up)
echo.
echo Starting... Phones on the same hotspot use the addresses printed below.
echo If phones cannot connect: set the hotspot network to "Private" in Windows and allow Python in the firewall.
echo Press Ctrl+C to stop.
echo.
start "" cmd /c "timeout /t 5 /nobreak >nul & start http://localhost:5000/qr"
"%PY%" app.py
pause
