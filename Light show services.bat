@echo off
rem Opens the small services window: status plus Start / Stop / Restart for AirPlay, the audio helper, the ESP32 stream and more.
rem It stays open while the show runs (and waits while it restarts). Uses the same Python as the audio helper; no packages.
cd /d "%~dp0"
if "%LIGHT_SHOW_PORT%"=="" set LIGHT_SHOW_PORT=4100
set PY=%LIGHTSHOW_PYTHON%
if "%PY%"=="" set PY=%USERPROFILE%\.venvs\wled-lightshow\Scripts\pythonw.exe
if not exist "%PY%" set PY=pythonw
start "" "%PY%" "%~dp0launcher\services_window.py" --port %LIGHT_SHOW_PORT%
