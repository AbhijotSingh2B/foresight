param([Parameter(Mandatory = $true)][int]$ParentId)

Add-Type -AssemblyName System.Runtime.WindowsRuntime
[System.Threading.Thread]::CurrentThread.CurrentCulture = [System.Globalization.CultureInfo]::InvariantCulture

$managerType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager,Windows.Media.Control,ContentType=WindowsRuntime]
$boolType = [bool]
$propertiesType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties,Windows.Media.Control,ContentType=WindowsRuntime]
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' } | Select-Object -First 1
$streamType = [Windows.Storage.Streams.IRandomAccessStreamWithContentType,Windows.Storage.Streams,ContentType=WindowsRuntime]
# PowerShell sees the opened stream as a bare COM object, with no Size and no fit for AsStreamForRead: both have to be
# reached through their Windows interfaces.
$streamSize = [Windows.Storage.Streams.IRandomAccessStream,Windows.Storage.Streams,ContentType=WindowsRuntime].GetProperty('Size')
$inputType = [Windows.Storage.Streams.IInputStream,Windows.Storage.Streams,ContentType=WindowsRuntime]
$asNetStream = [System.IO.WindowsRuntimeStreamExtensions].GetMethod('AsStreamForRead', [Type[]]@($inputType))
$maxArt = 1000000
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
    $script:thumbnail = $properties.Thumbnail
    [pscustomobject]@{
        title = [string]$properties.Title
        artist = [string]$properties.Artist
        album = [string]$properties.AlbumTitle
        playing = ($session.GetPlaybackInfo().PlaybackStatus -eq 'Playing')
        position = $timeline.Position.TotalSeconds
        duration = $timeline.EndTime.TotalSeconds
        seekable = [bool]$controls.IsPlaybackPositionEnabled
        canNext = [bool]$controls.IsNextEnabled
        canPrev = [bool]$controls.IsPreviousEnabled
        updatedAt = if ($updated.Year -ge 2000) { $updated.ToUnixTimeMilliseconds() } else { $null }
    }
}

# Cover image: asked for when the song changes, never waited for. Each tick only checks whether the open has finished
# (about 8 ticks at most), then reads at most $maxArt bytes and sends one { art, title, artist } line.
# Chrome changes the title first and the picture seconds later, so the first picture can be the last song's. It is asked
# for again this many seconds after the change, and sent again only when it is another picture.
$artChecks = 1, 2, 3, 5, 8, 13, 20, 30

function Update-Art($snapshot, $now) {
    $key = "$($snapshot.title)|$($snapshot.artist)|$([math]::Round($snapshot.duration))"
    if ($key -ne $script:lastArtKey) {
        $script:lastArtKey = $key
        $script:artSince = $now
        $script:artNext = 0
        $script:sentArt = $null
        Start-Art $snapshot
    } elseif ($script:artNext -lt $artChecks.Count -and $null -eq $script:artTask -and ($now - $script:artSince).TotalSeconds -ge $artChecks[$script:artNext]) {
        $script:artNext++
        Start-Art $snapshot
    }
}

function Start-Art($snapshot) {
    $script:artTask = $null
    if ($null -eq $script:thumbnail) { return }
    try {
        $script:artTask = $asTask.MakeGenericMethod($streamType).Invoke($null, @($script:thumbnail.OpenReadAsync()))
        $script:artTitle = $snapshot.title
        $script:artArtist = $snapshot.artist
        $script:artTicks = 8
    } catch { $script:artTask = $null }
}

function Step-Art {
    if ($null -eq $script:artTask) { return }
    if (-not $script:artTask.IsCompleted) {
        $script:artTicks--
        if ($script:artTicks -le 0) { $script:artTask = $null }
        return
    }
    $task = $script:artTask
    $script:artTask = $null
    try {
        if ($task.IsFaulted -or $task.IsCanceled) { return }
        $stream = $task.Result
        $size = $streamSize.GetValue($stream)
        $net = $asNetStream.Invoke($null, @($stream))
        if ($size -le 0 -or $size -gt $maxArt) { $net.Dispose(); return }
        $buffer = New-Object byte[] ([int]$size)
        $got = 0
        while ($got -lt $buffer.Length) {
            $n = $net.Read($buffer, $got, $buffer.Length - $got)
            if ($n -le 0) { break }
            $got += $n
        }
        $net.Dispose()
        if ($got -gt 0) {
            $art = [Convert]::ToBase64String($buffer, 0, $got)
            if ($art -ceq $script:sentArt) { return }
            $script:sentArt = $art
            Write-Line ([pscustomobject]@{ art = $art; title = $script:artTitle; artist = $script:artArtist } | ConvertTo-Json -Compress)
        }
    } catch { }
}

# One command per stdin line: toggle | next | prev | cover | seek <100 ns ticks>.
function Send-Control($session, $line) {
    $parts = $line.Trim().Split(' ')
    switch ($parts[0]) {
        'toggle' { $null = Wait-WinRT ($session.TryTogglePlayPauseAsync()) $boolType }
        'next' { $null = Wait-WinRT ($session.TrySkipNextAsync()) $boolType }
        'cover' { $script:lastArtKey = $null } # as for a new song: read now, and a few times after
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
        if ($session) {
            $snapshot = Get-Snapshot $session
            $line = $snapshot | ConvertTo-Json -Compress
            Update-Art $snapshot (Get-Date)
        }
    } catch {
        $manager = $null
    }
    Write-Line $line
    Step-Art
    # Wait up to a second for a command; a command is run at once and answered with a fresh snapshot.
    if ($reader.Wait(1000)) {
        $command = $reader.Result
        if ($null -eq $command) { exit }
        $reader = $stdin.ReadLineAsync()
        try { if ($session) { Send-Control $session $command; Start-Sleep -Milliseconds 60 } } catch { }
    }
}
