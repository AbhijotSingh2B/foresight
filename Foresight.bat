@echo off
rem (The Desktop shortcut goes straight to pythonw, so it opens no cmd window; this file is the fallback.)
rem Foresight: starts the show if it is not running, and Start / Stop / Restart for the show and each service
rem (AirPlay, audio helper, ESP32 stream, phone remote, genre lookup). It stays open while the show runs and waits while it restarts. Uses the same Python as the audio helper; no packages.
cd /d "%~dp0"
if "%LIGHT_SHOW_PORT%"=="" set LIGHT_SHOW_PORT=4100
call :find
if defined PY goto open
rem Foresight itself needs Python; once it is open, it installs everything else (launcher\deps.py).
echo Foresight needs Python 3.12, which was not found on this PC.
where winget >nul 2>nul
if errorlevel 1 goto byhand
set ANSWER=
set /p ANSWER=Install it now with winget, the Windows installer? This accepts its licence terms. [y/N] 
if /i not "%ANSWER%"=="y" goto byhand
winget install -e --source winget --id Python.Python.3.12 --scope user --accept-package-agreements --accept-source-agreements
call :find
if defined PY goto open
:byhand
echo Install Python 3.12 from https://www.python.org/downloads/windows/ and open Foresight again.
pause
exit /b 1
:open
start "" "%PY%" "%~dp0launcher\controller.py" --port %LIGHT_SHOW_PORT%
exit /b 0

rem The audio helper's Python first, then a normal install. The WindowsApps ones only open the Microsoft Store.
:find
set "PY="
for %%P in ("%LIGHTSHOW_PYTHON%" "%USERPROFILE%\.venvs\wled-lightshow\Scripts\pythonw.exe" "%LOCALAPPDATA%\Programs\Python\Python312\pythonw.exe" "%ProgramFiles%\Python312\pythonw.exe") do if not defined PY if exist "%%~P" set "PY=%%~P"
for /f "delims=" %%P in ('where pythonw 2^>nul ^| findstr /v /i WindowsApps') do if not defined PY set "PY=%%P"
exit /b 0
