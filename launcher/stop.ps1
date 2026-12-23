# Stops the light show server listening on the port, and the processes it started (audio helper, AirPlay receiver).
# Safety: it only stops the process that LISTENS on the port and whose command line runs main.js.
param([int]$Port = 4100)
$listener = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $listener) { Write-Host "The light show is not running on port $Port."; exit 0 }
$proc = Get-CimInstance Win32_Process -Filter "ProcessId = $($listener.OwningProcess)"
$cmd = [string]$proc.CommandLine
if ($proc.Name -notmatch '^node' -or $cmd -notmatch 'main\.js') {
  Write-Host "Port $Port is used by something that is not the light show ($($proc.Name)). Nothing was stopped."
  exit 1
}
Write-Host "Stopping the light show (process $($proc.ProcessId)) and the programs it started."
Set-Content -Path (Join-Path $env:TEMP "lightshow-stopped-$Port") -Value 'stopped'
& taskkill /PID $proc.ProcessId /T /F | Out-Null
Write-Host 'Stopped.'
