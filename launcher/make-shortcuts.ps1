# Makes the Desktop shortcut for the Light show Controller. Run only when you want it:
#   powershell -ExecutionPolicy Bypass -File launcher\make-shortcuts.ps1                (Desktop: one icon, Light show Controller)
#   ... -Folder C:\some\folder                                                          (put it somewhere else, e.g. to test)
#   ... -StartAtLogin                                                                   (ALSO open the Controller, which starts the show, when you log in to Windows)
#   ... -RemoveStartAtLogin                                                             (remove that again)
# Start at login is OFF unless you ask for it: the show then starts every time you sign in.
param([string]$Folder = [Environment]::GetFolderPath('Desktop'), [switch]$StartAtLogin, [switch]$RemoveStartAtLogin, [string]$StartupFolder = [Environment]::GetFolderPath('Startup'))
$icon = Join-Path $PSScriptRoot 'light-show.ico'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$shell = New-Object -ComObject WScript.Shell
function New-Link($dir, $name, $target, $style, $arguments = '') {
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  $link = $shell.CreateShortcut((Join-Path $dir "$name.lnk"))
  $link.TargetPath = $target
  $link.Arguments = $arguments
  $link.WorkingDirectory = $root
  $link.IconLocation = $icon
  $link.WindowStyle = $style
  $link.Save()
  Write-Host "Made $dir\$name.lnk"
}
$startupLink = Join-Path $StartupFolder 'Light show Controller.lnk'
if ($RemoveStartAtLogin) { Remove-Item $startupLink -ErrorAction SilentlyContinue; Write-Host 'Start at login removed.'; exit 0 }
# Straight to pythonw (no console, so no cmd window flashes): the audio helper's Python, or LIGHTSHOW_PYTHON, or pythonw on the PATH.
$py = $env:LIGHTSHOW_PYTHON
if (-not $py) { $py = Join-Path $env:USERPROFILE '.venvs\wled-lightshow\Scripts\pythonw.exe' }
if (-not (Test-Path $py)) { $found = Get-Command pythonw.exe -ErrorAction SilentlyContinue; if ($found) { $py = $found.Source } }
$controller = '"' + (Join-Path $PSScriptRoot 'controller.py') + '"'
New-Link $Folder 'Light show Controller' $py 1 $controller
if ($StartAtLogin) { New-Link $StartupFolder 'Light show Controller' $py 7 $controller }
