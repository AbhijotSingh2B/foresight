param([Parameter(Mandatory = $true)][int]$ParentId)

Add-Type -AssemblyName System.Runtime.WindowsRuntime
[System.Threading.Thread]::CurrentThread.CurrentCulture = [System.Globalization.CultureInfo]::InvariantCulture

$managerType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager,Windows.Media.Control,ContentType=WindowsRuntime]
$boolType = [bool]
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
    $controls = $session.GetPlaybackInfo().Controls
    [pscustomobject]@{
        title = [string]$properties.Title
        artist = [string]$properties.Artist
        playing = ($session.GetPlaybackInfo().PlaybackStatus -eq 'Playing')
        position = $timeline.Position.TotalSeconds
        duration = $timeline.EndTime.TotalSeconds
        seekable = [bool]$controls.IsPlaybackPositionEnabled
        canNext = [bool]$controls.IsNextEnabled
        canPrev = [bool]$controls.IsPreviousEnabled
        updatedAt = if ($updated.Year -ge 2000) { $updated.ToUnixTimeMilliseconds() } else { $null }
    }
}

# One command per stdin line: toggle | next | prev | seek <100 ns ticks>.
function Send-Control($session, $line) {
    $parts = $line.Trim().Split(' ')
    switch ($parts[0]) {
        'toggle' { $null = Wait-WinRT ($session.TryTogglePlayPauseAsync()) $boolType }
        'next' { $null = Wait-WinRT ($session.TrySkipNextAsync()) $boolType }
        'prev' { $null = Wait-WinRT ($session.TrySkipPreviousAsync()) $boolType }
        'seek' { $null = Wait-WinRT ($session.TryChangePlaybackPositionAsync([long]$parts[1])) $boolType }
    }
}

$manager = $null
# Console.In is a synchronised reader: its ReadLineAsync blocks until a line comes. Read the raw stdin stream instead.
$stdin = New-Object System.IO.StreamReader([Console]::OpenStandardInput())
$reader = $stdin.ReadLineAsync()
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
    # Wait up to a second for a command; a command is run at once and answered with a fresh snapshot.
    if ($reader.Wait(1000)) {
        $command = $reader.Result
        if ($null -eq $command) { exit }
        $reader = $stdin.ReadLineAsync()
        try { if ($session) { Send-Control $session $command; Start-Sleep -Milliseconds 60 } } catch { }
    }
}
