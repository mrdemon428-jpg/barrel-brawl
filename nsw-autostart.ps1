# ======================================================================
#  Barrel Brawl - start the NSW server by itself whenever you log in to Windows
#  autostart-on.bat runs this; autostart-off.bat runs it with -Remove.
#  It only adds (or removes) a shortcut in your Startup folder: no admin needed, nothing else changes.
# ======================================================================
param([switch]$Remove)
$lnk = Join-Path ([Environment]::GetFolderPath('Startup')) 'Barrel Brawl NSW server.lnk'
if ($Remove) {
  Remove-Item $lnk -ErrorAction SilentlyContinue
  Write-Host 'Autostart is OFF: the NSW server will not start by itself any more.' -ForegroundColor Yellow
  exit 0
}
$s = (New-Object -ComObject WScript.Shell).CreateShortcut($lnk)
$s.TargetPath = Join-Path $PSScriptRoot 'start-nsw-server.bat'
$s.WorkingDirectory = $PSScriptRoot
$s.WindowStyle = 7   # start minimised
$s.Description = 'Runs the Barrel Brawl NSW game server'
$s.Save()
Write-Host 'Autostart is ON: the NSW server starts by itself (minimised) every time you log in to Windows.' -ForegroundColor Green
