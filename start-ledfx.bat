@echo off
rem Starts LedFx for comparing with the light show. Close this window to stop it.
cd /d "%USERPROFILE%\.tools\ledfx"
start "" /min cmd /c "timeout /t 8 >nul & start http://127.0.0.1:8888"
"app\LedFx-2.2.1\LedFx.exe" --offline --no-tray --host 127.0.0.1 --port 8888 -c "%USERPROFILE%\.tools\ledfx\config"
