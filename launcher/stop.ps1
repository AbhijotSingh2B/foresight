# Stops a light show server and the processes it started (audio helper, AirPlay receiver).
#   stop.ps1 -Port 4100        the show LISTENING on that port
#   stop.ps1 -ProcessId 1234   one show by its process id (for one that has no port yet)
# Safety: it only stops a process that is this project's show (see shows.ps1); anything else is left alone.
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
. (Join-Path $PSScriptRoot 'shows.ps1')
if (-not (Test-LightShow $proc)) {
  Write-Host "Process $id is not the light show ($($proc.Name)). Nothing was stopped."
  exit 1
}
Write-Host "Stopping the light show (process $($proc.ProcessId)) and the programs it started."
if ($ProcessId -le 0) { Set-Content -Path (Join-Path $env:TEMP "lightshow-stopped-$Port") -Value 'stopped' }
# It is stopped by force, so let it save first: it takes the request file away when it has. Never waits long.
$marker = $markers | Where-Object { $_.pid -eq $proc.ProcessId -and $_.saves } | Select-Object -First 1
if ($marker) {
  $request = Join-Path $markerDir "$($proc.ProcessId).save"
  Set-Content -Path $request -Value 'save'
  for ($i = 0; $i -lt 40 -and (Test-Path $request); $i++) { Start-Sleep -Milliseconds 50 }
  Remove-Item $request -ErrorAction SilentlyContinue
}
& taskkill /PID $proc.ProcessId /T /F | Out-Null
Write-Host 'Stopped.'
