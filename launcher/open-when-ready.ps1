# Waits (up to 60 s) until the light show page answers, then opens it in the default browser.
param([int]$Port = 4100)
$url = "http://127.0.0.1:$Port/"
for ($i = 0; $i -lt 120; $i++) {
  try {
    $r = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 2
    if ($r.StatusCode -eq 200) { Start-Process $url; exit 0 }
  } catch { }
  Start-Sleep -Milliseconds 500
}
