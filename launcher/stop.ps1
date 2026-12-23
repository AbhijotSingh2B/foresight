# Stops a light show server and the processes it started (audio helper, AirPlay receiver).
#   stop.ps1 -Port 4100        the show LISTENING on that port
#   stop.ps1 -ProcessId 1234   one show by its process id (for one that has no port yet)
# Safety: it only stops a process that is node running main.js; anything else is left alone.
param([int]$Port = 4100, [int]$ProcessId = 0)
if ($ProcessId -gt 0) {
  $id = $ProcessId
} else {
  $listener = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $listener) { Write-Host "The light show is not running on port $Port."; exit 0 }
  $id = $listener.OwningProcess
}
$proc = Get-CimInstance Win32_Process -Filter "ProcessId = $id"
if (-not $proc) { Write-Host "No process $id."; exit 0 }
$cmd = [string]$proc.CommandLine
if ($proc.Name -notmatch '^node' -or $cmd -notmatch 'main\.js') {
  Write-Host "Process $id is not the light show ($($proc.Name)). Nothing was stopped."
  exit 1
}
Write-Host "Stopping the light show (process $($proc.ProcessId)) and the programs it started."
if ($ProcessId -le 0) { Set-Content -Path (Join-Path $env:TEMP "lightshow-stopped-$Port") -Value 'stopped' }
& taskkill /PID $proc.ProcessId /T /F | Out-Null
Write-Host 'Stopped.'
