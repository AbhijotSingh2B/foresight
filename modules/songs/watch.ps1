param([Parameter(Mandatory = $true)][int]$ParentId)

Add-Type -AssemblyName System.Runtime.WindowsRuntime
[System.Threading.Thread]::CurrentThread.CurrentCulture = [System.Globalization.CultureInfo]::InvariantCulture

$managerType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager,Windows.Media.Control,ContentType=WindowsRuntime]
$propertiesType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties,Windows.Media.Control,ContentType=WindowsRuntime]
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' } | Select-Object -First 1
$stdout = [Console]::OpenStandardOutput()
$utf8 = New-Object System.Text.UTF8Encoding $false

function Wait-WinRT($operation, $resultType) {
    $task = $asTask.MakeGenericMethod($resultType).Invoke($null, @($operation))
    if (-not $task.Wait(5000)) { throw 'WinRT call timed out' }
    $task.Result
}

function Write-Line($text) {
    $bytes = $utf8.GetBytes($text + "`n")
    $stdout.Write($bytes, 0, $bytes.Length)
    $stdout.Flush()
}

function Get-Session($manager) {
    $playing = @($manager.GetSessions()) | Where-Object { $_.GetPlaybackInfo().PlaybackStatus -eq 'Playing' } | Select-Object -First 1
    if ($playing) { return $playing }
    $manager.GetCurrentSession()
}

function Get-Snapshot($session) {
    $properties = Wait-WinRT ($session.TryGetMediaPropertiesAsync()) $propertiesType
    $timeline = $session.GetTimelineProperties()
    $updated = $timeline.LastUpdatedTime
    [pscustomobject]@{
        title = [string]$properties.Title
        artist = [string]$properties.Artist
        playing = ($session.GetPlaybackInfo().PlaybackStatus -eq 'Playing')
        position = $timeline.Position.TotalSeconds
        duration = $timeline.EndTime.TotalSeconds
        updatedAt = if ($updated.Year -ge 2000) { $updated.ToUnixTimeMilliseconds() } else { $null }
    }
}

$manager = $null
while (Get-Process -Id $ParentId -ErrorAction SilentlyContinue) {
    $line = 'null'
    try {
        if ($null -eq $manager) { $manager = Wait-WinRT ($managerType::RequestAsync()) $managerType }
        $session = Get-Session $manager
        if ($session) { $line = Get-Snapshot $session | ConvertTo-Json -Compress }
    } catch {
        $manager = $null
    }
    Write-Line $line
    Start-Sleep -Seconds 1
}
