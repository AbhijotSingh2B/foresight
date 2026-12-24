@echo off
rem Starts the light show without a terminal or Claude. Double-click it.
rem Optional: LIGHT_SHOW_PORT (default 4100) and SHOW_DATA (a data folder) for testing.
title Light show
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js was not found. Install it from https://nodejs.org and try again.
  pause
  exit /b 1
)
if not exist "node_modules\ws\package.json" (
  echo The project's npm packages are not installed. Open Foresight.bat to install them, or run: npm install
  pause
  exit /b 1
)
if "%LIGHT_SHOW_PORT%"=="" set LIGHT_SHOW_PORT=4100
rem Opens the page once the server answers (not before, so there is no error page).
start "" /b powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "%~dp0launcher\open-when-ready.ps1" -Port %LIGHT_SHOW_PORT%
node main.js --no-open --port %LIGHT_SHOW_PORT%
rem "Stop light show" leaves this marker so the window closes quietly instead of showing an error.
if exist "%TEMP%\lightshow-stopped-%LIGHT_SHOW_PORT%" (
  del "%TEMP%\lightshow-stopped-%LIGHT_SHOW_PORT%" >nul 2>nul
  exit /b 0
)
if errorlevel 1 (
  echo.
  echo The light show stopped because of an error. Details are above.
  pause
)
