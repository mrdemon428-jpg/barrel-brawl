# ======================================================================
#  Barrel Brawl - move the game from this PC to an always-on server (and back)
#  move-to-server.bat runs this. move-back-to-pc.bat runs it with -Back.
#  1. sets the server up and tests it (the game on this PC keeps running)
#  2. asks before switching, then stops the game here and starts it there
#  3. if the website does not answer from the server, it goes back to this PC by itself
#  Players' accounts are in the online database, so nothing of theirs is moved or lost.
# ======================================================================
param([switch]$Back, [string]$Address)
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
$Moved = Join-Path $PSScriptRoot 'moved-to-server.txt'
$Key = Join-Path $env:USERPROFILE '.ssh\barrel-brawl'
$Bat = Join-Path $PSScriptRoot 'start-nsw-server.bat'
$GitHubKeys = 'https://github.com/mrdemon428-jpg/barrel-brawl/settings/keys/new'
function Say($t, $c = 'Gray') { Write-Host $t -ForegroundColor $c }
function Stop-Here($t) { Say ''; Say "PROBLEM: $t" 'Red'; exit 1 }
function Get-SshArgs { return @('-i', $Key, '-o', 'IdentitiesOnly=yes', '-o', 'StrictHostKeyChecking=accept-new', '-o', 'ConnectTimeout=15', '-o', 'ServerAliveInterval=20') }
# runs one of the server script's jobs; shows what it prints and gives it back
function Invoke-Server($job) {
  $a = Get-SshArgs
  $script:out = @()
  & ssh @a -o BatchMode=yes $Address "$Sudo bash /usr/local/lib/barrel-brawl-setup.sh $job" | ForEach-Object { $script:out += $_; if ($_ -notlike 'PUBLISH-KEY*') { Write-Host $_ } }
  return ($LASTEXITCODE -eq 0)
}
function Test-Site {
  for ($i = 0; $i -lt 30; $i++) {
    try { $r = Invoke-WebRequest -UseBasicParsing 'https://tankevolution.com/health' -TimeoutSec 6; if ($r.Content -match '^ok \d+ online') { return $true } } catch { }
    Start-Sleep -Seconds 2
  }
  return $false
}
# the game running from THIS folder: its window (cmd), start script (powershell) and game (node)
function Get-Local {
  $all = Get-CimInstance Win32_Process
  $cmd = @($all | Where-Object { $_.Name -eq 'cmd.exe' -and $_.CommandLine -and $_.CommandLine.Contains($Bat) })
  $ps = @($all | Where-Object { $_.Name -eq 'powershell.exe' -and $_.CommandLine -and $_.CommandLine.Contains((Join-Path $PSScriptRoot 'start-nsw-server.ps1')) })
  $node = @($all | Where-Object { $_.Name -eq 'node.exe' -and ($ps.ProcessId -contains $_.ParentProcessId) })
  return @{cmd = $cmd; ps = $ps; node = $node}
}
function Stop-Local {
  $l = Get-Local
  foreach ($p in $l.cmd) { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue }   # so it is not started again
  foreach ($n in $l.node) {
    $port = (Get-NetTCPConnection -OwningProcess $n.ProcessId -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1).LocalPort
    if (-not $port) { continue }
    $online = 0
    try { if ((Invoke-WebRequest -UseBasicParsing "http://127.0.0.1:$port/health" -TimeoutSec 5).Content -match 'ok (\d+) online') { $online = [int]$Matches[1] } } catch { }
    if ($online) {
      Say "$online playing: giving them a 60 second warning (levels are saved)..." 'Yellow'
      New-Item -ItemType File -Force (Join-Path $env:TEMP "barrel-brawl-warn-$port") | Out-Null
      Start-Sleep -Seconds 60
    }
    New-Item -ItemType File -Force (Join-Path $env:TEMP "barrel-brawl-stop-$port") | Out-Null   # the game saves and stops by itself
  }
  for ($i = 0; $i -lt 60; $i++) { $l = Get-Local; if (-not $l.ps.Count -and -not $l.node.Count) { return $true }; Start-Sleep -Milliseconds 500 }
  return $false
}
function Start-Local {
  Remove-Item $Moved -ErrorAction SilentlyContinue
  if (-not (Get-Local).ps.Count) { Start-Process -FilePath $Bat -WorkingDirectory $PSScriptRoot -WindowStyle Minimized }
}

if (-not (Get-Command ssh -ErrorAction SilentlyContinue)) { Stop-Here 'Windows'' SSH program is missing (Settings > System > Optional features > OpenSSH Client).' }
if ($Back -and -not $Address) {
  if (-not (Test-Path $Moved)) { Stop-Here 'The game is not on a server, it already runs from this PC.' }
  $Address = (Get-Content $Moved -Raw).Trim()
}
if (-not $Address) {
  Say ''
  Say 'This moves the game to an always-on server. First it only sets up and tests; it asks again before switching.' 'Cyan'
  $Address = (Read-Host 'The server''s IP address').Trim()
}
if ($Address -notmatch '^([a-z_][a-z0-9_-]*@)?[A-Za-z0-9][A-Za-z0-9.-]*$') { Stop-Here 'That does not look like a server address (example: 203.0.113.10).' }
if ($Address -notmatch '@') { $Address = "root@$Address" }
$Sudo = if ($Address -like 'root@*') { '' } else { 'sudo' }

if ($Back) {
  Say 'Switching the server off...' 'Cyan'
  if (-not (Invoke-Server 'stop')) {
    Say 'The server did not answer. Only carry on if you deleted it or switched it off, or two games would run at once.' 'Yellow'
    if ((Read-Host 'Type YES if it is off') -cne 'YES') { exit 1 }
  }
  Start-Local
  & (Join-Path $PSScriptRoot 'nsw-autostart.ps1')
  if (Test-Site) { Say 'The game runs from this PC again.' 'Green'; exit 0 }
  Stop-Here 'tankevolution.com does not answer yet. Look at the NSW server window.'
}
if (Test-Path $Moved) { Say 'The game is already on a server. This updates that setup.' 'Yellow' }

# what has to be on this PC
$envFile = Join-Path $PSScriptRoot '.env'; $fixed = Join-Path $PSScriptRoot 'nsw-tunnel.txt'
if (-not (Test-Path $envFile) -or -not (Test-Path $fixed)) { Stop-Here 'Run this from the Barrel Brawl folder that runs the game (.env or nsw-tunnel.txt is missing here).' }
$tunnels = @(Get-ChildItem (Join-Path $env:USERPROFILE '.cloudflared') -Filter '*.json' -ErrorAction SilentlyContinue | Where-Object { $_.BaseName -match '^[0-9a-f-]{36}$' })
if ($tunnels.Count -ne 1) { Stop-Here "Expected one Cloudflare link file on this PC, found $($tunnels.Count)." }
$keep = @(Get-Content $envFile -Encoding UTF8 | Where-Object { $_ -match '^\s*(ADMIN_PASSCODE|UPSTASH_REDIS_REST_URL|UPSTASH_REDIS_REST_TOKEN|SERVER_NAME)\s*=\s*\S' } | ForEach-Object { ($_ -replace '^\s*([A-Z_]+)\s*=\s*(.*?)\s*$', '$1=$2') -replace '^([A-Z_]+)=(["''])(.*)\2$', '$1=$3' })
foreach ($k in 'ADMIN_PASSCODE', 'UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN') { if (-not ($keep -like "$k=*")) { Stop-Here "$k is missing in the .env file." } }

# a key, so the server's password is typed at most once
New-Item -ItemType Directory -Force (Split-Path $Key) | Out-Null
if (-not (Test-Path $Key)) { & ssh-keygen -q -t ed25519 -N '""' -C barrel-brawl -f $Key; if ($LASTEXITCODE -ne 0) { Stop-Here 'Could not make a key.' } }
$pub = (Get-Content "$Key.pub" -Raw).Trim()
$a = Get-SshArgs
Say 'Connecting to the server...' 'Cyan'
& ssh @a -o BatchMode=yes $Address 'true'
if ($LASTEXITCODE -ne 0) {
  Say ''
  Say 'Now type the server''s password (from the hosting website). You won''t see it while you type. Then press Enter.' 'Yellow'
  & ssh @a -o PreferredAuthentications=password,keyboard-interactive $Address "umask 077; mkdir -p ~/.ssh; echo '$pub' >> ~/.ssh/authorized_keys"
  if ($LASTEXITCODE -ne 0) { Say 'If the host asks for an SSH key instead of a password, give it this line:'; Say $pub; Stop-Here 'Could not log in to the server. Check the address and password, then run this again.' }
}

# upload: the setup script, the settings and the Cloudflare link
$tmp = Join-Path $env:TEMP ('bb-move-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory $tmp | Out-Null
try {
  [IO.File]::WriteAllText("$tmp\env", (($keep -join "`n") + "`n"), (New-Object Text.UTF8Encoding $false))
  Copy-Item $tunnels[0].FullName "$tmp\tunnel.json"
  [IO.File]::WriteAllText("$tmp\setup.sh", ([IO.File]::ReadAllText((Join-Path $PSScriptRoot 'server-setup.sh')) -replace "`r", ''), (New-Object Text.UTF8Encoding $false))
  & ssh @a -o BatchMode=yes $Address 'rm -rf ~/bb-up && mkdir -m 700 ~/bb-up'
  if ($LASTEXITCODE -ne 0) { Stop-Here 'Could not write to the server.' }
  & scp -q @a -o BatchMode=yes "$tmp\env" "$tmp\tunnel.json" "$tmp\setup.sh" "${Address}:bb-up/"
  if ($LASTEXITCODE -ne 0) { Stop-Here 'Could not upload to the server.' }
} finally { Remove-Item -Recurse -Force $tmp }
& ssh @a -o BatchMode=yes $Address "$Sudo install -m 755 ~/bb-up/setup.sh /usr/local/lib/barrel-brawl-setup.sh && $Sudo rm -rf /root/barrel-brawl-upload && $Sudo mv ~/bb-up /root/barrel-brawl-upload"
if ($LASTEXITCODE -ne 0) { Stop-Here 'Could not put the files in place on the server.' }
if (-not (Invoke-Server 'prepare') -or $out -notcontains 'PREPARED') { Stop-Here 'The setup did not finish. Nothing has changed: the game still runs from where it was.' }
$pubKey = ($out | Where-Object { $_ -like 'PUBLISH-KEY *' } | Select-Object -Last 1) -replace '^PUBLISH-KEY ', ''

# the PUBLISH button: the server needs permission on GitHub, which only the owner can give
while (-not (Invoke-Server 'canpush')) {
  Say ''
  Say 'One thing for the PUBLISH button. On the GitHub page that opens:' 'Cyan'
  Say '  1. Title: game server     2. Key: press Ctrl+V (it is copied)     3. Tick "Allow write access"     4. Add key'
  Say $pubKey 'DarkGray'
  Set-Clipboard $pubKey
  Start-Process $GitHubKeys
  if ((Read-Host 'Press Enter when it is added (or type SKIP: everything works except the PUBLISH button)') -eq 'SKIP') { break }
}

Say ''
Say 'The server is ready and tested.' 'Green'
if ((Read-Host 'Type MOVE to switch the game over now (about a minute offline), or just press Enter to stop here') -ne 'MOVE') { Say 'Nothing was switched. Run this again whenever you like.'; exit 0 }
$ok = $false
if (-not (Stop-Local)) { Say 'The game on this PC did not stop. Close the "Barrel Brawl - NSW server" window, then run this again.' 'Red'; exit 1 }
Set-Content -Path $Moved -Value $Address -Encoding ASCII
try { if (Invoke-Server 'start') { $ok = Test-Site } } catch { Say $_ 'Red' }
if (-not $ok) {
  Say 'The website did not answer from the server. Going back to this PC...' 'Yellow'
  $off = Invoke-Server 'stop'
  Start-Local
  if (-not $off) { Say 'Could not switch the server''s copy off: turn that server off on the hosting website.' 'Red' }
  Stop-Here 'The move did not work, so the game runs from this PC again. Tell Claude what it says above.'
}
& (Join-Path $PSScriptRoot 'nsw-autostart.ps1') -Remove
Say ''
Say 'DONE! tankevolution.com now runs on the server. You can switch this PC off.' 'Green'
Say 'To go back: double-click move-back-to-pc.bat'
