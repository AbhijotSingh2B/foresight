# Makes shortcuts for the light show. Run only when you want them:
#   powershell -ExecutionPolicy Bypass -File launcher\make-shortcuts.ps1                (Desktop: one icon, Light show Controller)
#   ... -Folder C:\some\folder                                                          (put them somewhere else, e.g. to test)
#   ... -StartAtLogin                                                                   (ALSO start the show when you log in to Windows)
#   ... -RemoveStartAtLogin                                                             (remove that again)
# Start at login is OFF unless you ask for it: the show then opens its window every time you sign in.
param([string]$Folder = [Environment]::GetFolderPath('Desktop'), [switch]$StartAtLogin, [switch]$RemoveStartAtLogin, [string]$StartupFolder = [Environment]::GetFolderPath('Startup'))
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$icon = Join-Path $PSScriptRoot 'light-show.ico'
$shell = New-Object -ComObject WScript.Shell
function New-Link($dir, $name, $target, $style, $arguments = '') {
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  $link = $shell.CreateShortcut((Join-Path $dir "$name.lnk"))
  $link.TargetPath = Join-Path $root $target
  $link.WorkingDirectory = $root
  $link.IconLocation = $icon
  $link.WindowStyle = $style
  $link.Save()
  Write-Host "Made $dir\$name.lnk"
}
$startupLink = Join-Path $StartupFolder 'Light show Controller.lnk'
if ($RemoveStartAtLogin) { Remove-Item $startupLink -ErrorAction SilentlyContinue; Write-Host 'Start at login removed.'; exit 0 }
New-Link $Folder 'Light show' 'Light show.bat' 1
New-Link $Folder 'Stop light show' 'Stop light show.bat' 7
New-Link $Folder 'Light show services' 'Light show services.bat' 7
if ($StartAtLogin) { New-Link $StartupFolder 'Light show Controller' $py 7 $controller }
