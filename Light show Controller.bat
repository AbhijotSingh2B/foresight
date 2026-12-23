@echo off
rem (The Desktop shortcut goes straight to pythonw, so it opens no cmd window; this file is the fallback.)
rem The Light show Controller: starts the show if it is not running, and Start / Stop / Restart for the show and each service
rem (AirPlay, audio helper, ESP32 stream, phone remote, genre lookup). It stays open while the show runs and waits while it restarts. Uses the same Python as the audio helper; no packages.
cd /d "%~dp0"
if "%LIGHT_SHOW_PORT%"=="" set LIGHT_SHOW_PORT=4100
set PY=%LIGHTSHOW_PYTHON%
if "%PY%"=="" set PY=%USERPROFILE%\.venvs\wled-lightshow\Scripts\pythonw.exe
if not exist "%PY%" set PY=pythonw
start "" "%PY%" "%~dp0launcher\controller.py" --port %LIGHT_SHOW_PORT%
