# Lists every light show server running on this PC (node running main.js), as JSON:
# [{ pid, ports, cmd, started, parent }]. Read only.
$shows = Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match 'main\.js' }
$listen = Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue
$out = foreach ($s in $shows) {
  $id = $s.ProcessId
  $ports = @($listen | Where-Object { $_.OwningProcess -eq $id } | ForEach-Object { $_.LocalPort })
  $parent = Get-CimInstance Win32_Process -Filter "ProcessId = $($s.ParentProcessId)" -ErrorAction SilentlyContinue
  [pscustomobject]@{ pid = $id; ports = $ports; cmd = [string]$s.CommandLine; started = $s.CreationDate.ToString('s'); parent = [string]$parent.CommandLine }
}
if (-not $out) { '[]' } else { ConvertTo-Json -InputObject @($out) -Compress }
