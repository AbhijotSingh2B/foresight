@echo off
rem Stops the light show (and its audio helper and AirPlay receiver) and nothing else.
if "%LIGHT_SHOW_PORT%"=="" set LIGHT_SHOW_PORT=4100
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0launcher\stop.ps1" -Port %LIGHT_SHOW_PORT%
ping -n 4 127.0.0.1 >nul
