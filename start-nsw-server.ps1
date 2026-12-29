# ======================================================================
#  Barrel Brawl - run the NSW server on this PC
#  Double-click start-nsw-server.bat (it runs this). Keep the window open while people play;
#  close it (or press Ctrl+C) to switch the server off.
#  It gets a free public https link from Cloudflare and adds itself to the in-game server list.
#  -Forever (used by the .bat): never waits for a key press, and stops (so the .bat starts it again)
#  when the Cloudflare link drops or a game update is out and nobody is playing.
# ======================================================================
param([switch]$Forever)
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
# an unusual port, so it never clashes with other programs on this PC (next free one is used if taken)
$Port = 47010
while (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue) { $Port++ }
$Host.UI.RawUI.WindowTitle = 'Barrel Brawl - NSW server'
function Say($text, $color) {
  if ($color) { Write-Host $text -ForegroundColor $color } else { Write-Host $text }
  # also kept in a log file, so you can see later why it restarted
  if ($text) { try { Add-Content -Path (Join-Path $env:TEMP "barrel-brawl-nsw.log") -Value ("{0:yyyy-MM-dd HH:mm:ss}  {1}" -f (Get-Date), $text.Trim()) } catch { } }
}
# the game lives on an always-on server now: running it here too would split the players over two games
if (Test-Path 'moved-to-server.txt') { Say 'The game runs on your always-on server now, so it does not start here. To bring it back: move-back-to-pc.bat' 'Yellow'; exit 77 }
function Stop-WithMessage($text) { Say $text 'Red'; if (-not $Forever) { Read-Host 'Press Enter to close' }; exit 1 }
# pick up programs installed since this window opened
$env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')

# 0. Get the newest version of the game from GitHub (same code as the cloud servers)
if ((Test-Path '.git') -and (Get-Command git -ErrorAction SilentlyContinue)) {
  Say 'Checking for game updates...'
  try { git pull --ff-only --quiet 2>$null } catch { }
  if ($LASTEXITCODE -ne 0) { Say 'Could not update (no internet, or files were changed here). Using this copy.' 'Yellow' }
}

# 1. Node.js
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Stop-WithMessage 'Node.js is not installed. Install it from https://nodejs.org (LTS), then run this again.'
}

# 2. Cloudflare tunnel (free public link to this PC; nothing is opened on your router)
function Find-Cloudflared {
  $c = Get-Command cloudflared -ErrorAction SilentlyContinue
  if ($c) { return $c.Source }
  foreach ($p in @("$PSScriptRoot\tools\cloudflared.exe", "${env:ProgramFiles(x86)}\cloudflared\cloudflared.exe", "$env:ProgramFiles\cloudflared\cloudflared.exe")) { if (Test-Path $p) { return $p } }
  return $null
}
$cf = Find-Cloudflared
if (-not $cf) {
  # no installer / admin needed: Cloudflare's official single-file program, kept in this folder
  Say 'Downloading Cloudflare''s free tunnel program (cloudflared, ~60 MB, from Cloudflare''s GitHub)...' 'Yellow'
  New-Item -ItemType Directory -Force "$PSScriptRoot\tools" | Out-Null
  $arch = if ([Environment]::Is64BitOperatingSystem) { 'amd64' } else { '386' }
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  $ProgressPreference = 'SilentlyContinue'
  Invoke-WebRequest -UseBasicParsing "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-$arch.exe" -OutFile "$PSScriptRoot\tools\cloudflared.exe"
  $cf = Find-Cloudflared
  if (-not $cf) { Stop-WithMessage 'Could not download cloudflared. Check your internet and try again.' }
}

# 3. Settings (.env stays on this PC)
if (-not (Test-Path '.env')) {
  Copy-Item '.env.example' '.env'
  Say 'First time: fill in the settings in Notepad (same 3 values as on Render), save, close Notepad, then run this again.' 'Yellow'
  Start-Process notepad.exe '.env' -Wait
  exit 0
}
$envText = Get-Content '.env' -Raw
foreach ($k in 'ADMIN_PASSCODE', 'UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN') {
  if ($envText -notmatch "(?m)^\s*$k\s*=\s*\S") { Stop-WithMessage "$k is empty in the .env file. Open .env in Notepad, fill it in, save, and run this again." }
}

# 4. Start the tunnel and wait for its link
$log = Join-Path $env:TEMP 'barrel-brawl-tunnel.log'
$url = $null; $tunnel = $null
# a permanent tunnel to your own domain (set up once; nsw-tunnel.txt holds "<tunnel name> <domain>")
$fixed = Join-Path $PSScriptRoot 'nsw-tunnel.txt'
if (Test-Path $fixed) {
  $parts = (Get-Content $fixed -Raw).Trim() -split '\s+'
  if ($parts.Count -ge 2) {
    if (Test-Path $log) { Remove-Item $log -Force }
    Say "Connecting $($parts[1]) to this PC (permanent Cloudflare tunnel)..."
    $tunnel = Start-Process -FilePath $cf -ArgumentList @('tunnel', '--no-autoupdate', 'run', '--url', "http://127.0.0.1:$Port", $parts[0]) -RedirectStandardError $log -WindowStyle Hidden -PassThru
    for ($i = 0; $i -lt 60 -and -not $url; $i++) {
      Start-Sleep -Milliseconds 500
      if ((Test-Path $log) -and (Select-String -Path $log -Pattern 'Registered tunnel connection' -Quiet -ErrorAction SilentlyContinue)) { $url = 'https://' + $parts[1] }
      if ($tunnel.HasExited) { break }
    }
    if (-not $url) { Say 'The permanent tunnel did not connect; using a temporary link instead.' 'Yellow'; if (-not $tunnel.HasExited) { Stop-Process -Id $tunnel.Id -Force } }
  }
}
# Cloudflare sometimes says "too many requests" for a moment: wait and try again
if (-not $url) { foreach ($pause in 0, 15, 30, 45, 60) {
  if ($pause) { Say "Cloudflare is busy, trying again in $pause seconds..." 'Yellow'; Start-Sleep -Seconds $pause }
  if (Test-Path $log) { Remove-Item $log -Force }
  Say 'Getting a public link from Cloudflare...'
  $tunnel = Start-Process -FilePath $cf -ArgumentList @('tunnel', '--no-autoupdate', '--url', "http://127.0.0.1:$Port") -RedirectStandardError $log -WindowStyle Hidden -PassThru
  for ($i = 0; $i -lt 60 -and -not $url; $i++) {
    Start-Sleep -Milliseconds 500
    if (Test-Path $log) {
      $m = Select-String -Path $log -Pattern 'https://[a-z0-9-]+\.trycloudflare\.com' -ErrorAction SilentlyContinue | Select-Object -First 1
      if ($m) { $url = $m.Matches[0].Value }
    }
    if ($tunnel.HasExited) { break }
  }
  if ($url) { break }
  if (-not $tunnel.HasExited) { Stop-Process -Id $tunnel.Id -Force }
} }
if (-not $url) { Stop-WithMessage "Could not get a link from Cloudflare. Check your internet and try again later. (Details: $log)" }

# 5. Run the game server
$env:PORT = "$Port"
$env:HOST = '127.0.0.1'          # only reachable through the Cloudflare link
$env:SERVER_ID = 'nsw'
$env:SERVER_KIND = 'home'
$env:PUBLIC_URL = $url
Say ''
Say '  NSW server is ONLINE' 'Green'
Say "  Link for other players: $url" 'Green'
Say "  YOU on this PC (zero lag):  http://127.0.0.1:$Port" 'Cyan'
Say '  It shows up in everyone''s SERVERS list. Keep this window open while people play.'
Say '  Close this window to switch it off.'
if ($Forever) { Say '  It restarts by itself if it crashes, if the link drops, or for game updates.' }
Say ''
# is there a newer version of the game? (checked every 2 minutes)
# either on GitHub, or already pulled into this folder since the game server started
function Get-Head { try { $h = git rev-parse HEAD 2>$null; if ($LASTEXITCODE -eq 0) { return $h } } catch { }; return '' }
function Test-Update {
  if (-not (Test-Path '.git') -or -not (Get-Command git -ErrorAction SilentlyContinue)) { return $false }
  if ($script:started -and (Get-Head) -ne $script:started) { return $true }
  try {
    git fetch --quiet 2>$null
    if ($LASTEXITCODE -ne 0) { return $false }
    return ((git rev-parse HEAD) -ne (git rev-parse '@{u}'))
  } catch { return $false }
}
function Get-Online {
  try { $h = (Invoke-WebRequest -UseBasicParsing "http://127.0.0.1:$Port/health" -TimeoutSec 5).Content; if ($h -match 'ok (\d+) online') { return [int]$Matches[1] } } catch { }
  return -1
}
$env:STOP_FILE = Join-Path $env:TEMP "barrel-brawl-stop-$Port"
$env:WARN_FILE = Join-Path $env:TEMP "barrel-brawl-warn-$Port"
$updateSeen = $null
Remove-Item $env:STOP_FILE -ErrorAction SilentlyContinue
$node = $null
try {
  $script:started = Get-Head   # the version this game server is running
  $node = Start-Process -FilePath (Get-Command node).Source -ArgumentList 'server.js' -NoNewWindow -PassThru
  $null = $node.Handle   # keeps the exit code readable after it stops
  $checked = Get-Date
  while (-not $node.HasExited) {
    Start-Sleep -Seconds 5
    if ($tunnel.HasExited) { Say 'The Cloudflare link dropped. Restarting to get a new one...' 'Yellow'; break }
    if ($Forever -and ((Get-Date) - $checked).TotalMinutes -ge 2) {
      $checked = Get-Date
      if (Test-Update) {
        $online = Get-Online
        if ($online -eq 0) { Say 'A game update is out and nobody is on. Restarting to install it...' 'Yellow'; break }
        # people are playing: wait up to 3 minutes for a quiet moment, then warn everyone and restart a minute later
        if (-not $updateSeen) { $updateSeen = Get-Date; Say "A game update is out. $online playing: waiting up to 3 minutes for a quiet moment..." 'Yellow' }
        elseif (((Get-Date) - $updateSeen).TotalMinutes -ge 3) {
          Say 'Warning everyone: restarting for the game update in 60 seconds (levels are saved)...' 'Yellow'
          New-Item -ItemType File -Force $env:WARN_FILE | Out-Null
          Start-Sleep -Seconds 60
          break
        }
      }
    }
  }
  if ($node.HasExited) { Say "The game server stopped (code $($node.ExitCode))." 'Yellow' }
}
finally {
  if ($node -and -not $node.HasExited) {
    # ask the game server to save and stop by itself (it watches for this file), then make sure it is gone
    New-Item -ItemType File -Force $env:STOP_FILE | Out-Null
    for ($i = 0; $i -lt 30 -and -not $node.HasExited; $i++) { Start-Sleep -Milliseconds 500 }
    if (-not $node.HasExited) { Stop-Process -Id $node.Id -Force -ErrorAction SilentlyContinue }
  }
  Remove-Item $env:STOP_FILE -ErrorAction SilentlyContinue
  if (-not $tunnel.HasExited) { Stop-Process -Id $tunnel.Id -Force -ErrorAction SilentlyContinue }
}
