# How find-shows.ps1 and stop.ps1 tell this project's show from any other node program.
# A command line like `node --watch main.js` has no folder in it, so each running show writes a marker file
# (modules/server/show-marker.js). A full path to main.js inside a light show folder counts too.
$markerDir = Join-Path $env:TEMP 'lightshow-shows'
$markers = @(Get-ChildItem -Path $markerDir -Filter '*.json' -ErrorAction SilentlyContinue | ForEach-Object {
  try { Get-Content -Path $_.FullName -Raw | ConvertFrom-Json } catch { }
})

function Test-LightShow($proc) {
  if (-not $proc -or $proc.Name -notmatch '^node') { return $false }
  $cmd = [string]$proc.CommandLine
  if ($cmd -notmatch 'main\.js') { return $false }
  $epoch = [datetime]'1970-01-01T00:00:00'
  foreach ($m in $markers) {
    if ($m.pid -ne $proc.ProcessId -and $m.watcher -ne $proc.ProcessId) { continue }
    # A process younger than the marker only reuses the number of a show that has gone.
    if ($proc.CreationDate.ToUniversalTime() -le $epoch.AddMilliseconds([double]$m.at + 1000)) { return $true }
  }
  if ($cmd -match '"([A-Za-z]:[^"]*[\\/])main\.js"' -or $cmd -match '\s([A-Za-z]:[^\s"]*[\\/])main\.js') {
    return Test-Path -LiteralPath (Join-Path $Matches[1] 'modules\server\show-loop.js')
  }
  return $false
}
