#!/usr/bin/env bash
# ======================================================================
#  Barrel Brawl - runs the game on an always-on Ubuntu server.
#  You don't run this yourself: move-to-server.bat (on the PC) uploads it and runs it.
#    prepare  install everything and test it, without touching the live game
#    start    switch the game and the tankevolution.com link on
#    stop     switch both off (the game saves first)
#    canpush  check that the PUBLISH button will work from here
#  Nothing is opened to the internet except SSH: players come in through the Cloudflare link.
#  Safe to run again.
# ======================================================================
set -euo pipefail
APP=/opt/barrel-brawl
KEEP=/var/lib/barrel-brawl          # keys and settings that are not part of the game folder
UP=/root/barrel-brawl-upload        # where move-to-server puts its files
REPO=https://github.com/mrdemon428-jpg/barrel-brawl.git
PUSH=git@github.com:mrdemon428-jpg/barrel-brawl.git
PORT=47010
ME=barrelbrawl
say(){ printf '\n== %s\n' "$*"; }
die(){ printf '\nPROBLEM: %s\n' "$*" >&2; exit 1; }
as(){ runuser -u "$ME" -- env HOME="$KEEP" "$@"; }
healthy(){ for _ in $(seq 1 "$2"); do curl -fsS -m 4 "http://127.0.0.1:$1/health" >/dev/null 2>&1 && return 0; sleep 1; done; return 1; }
[ "$(id -u)" = 0 ] || die "this has to run as root"
export DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=a
cd /

prepare(){
  say "1/6 Installing programs (takes a few minutes the first time)"
  if command -v cloud-init >/dev/null; then cloud-init status --wait >/dev/null 2>&1 || true; fi   # a new server first finishes setting itself up
  echo 'DPkg::Lock::Timeout "300";' > /etc/apt/apt.conf.d/90barrel-brawl
  apt-get update -q
  apt-get install -y -q curl git ca-certificates gnupg ufw openssh-client
  if ! command -v node >/dev/null || [ "$(node -v | tr -d v | cut -d. -f1)" -lt 20 ]; then
    curl -fsSL https://deb.nodesource.com/setup_24.x -o /tmp/nodesource.sh && bash /tmp/nodesource.sh && apt-get install -y -q nodejs
  fi
  if ! command -v cloudflared >/dev/null; then
    mkdir -p --mode=0755 /usr/share/keyrings
    curl -fsSL https://pkg.cloudflare.com/cloudflare-public-v2.gpg -o /usr/share/keyrings/cloudflare-public-v2.gpg
    echo "deb [signed-by=/usr/share/keyrings/cloudflare-public-v2.gpg] https://pkg.cloudflare.com/cloudflared any main" > /etc/apt/sources.list.d/cloudflared.list
    apt-get update -q && apt-get install -y -q cloudflared
  fi
  echo "node $(node -v), $(cloudflared --version | head -n1)"

  say "2/6 Downloading the game"
  id "$ME" >/dev/null 2>&1 || useradd --system --home-dir "$KEEP" --shell /usr/sbin/nologin "$ME"
  mkdir -p "$KEEP" "$APP"; chown "$ME": "$KEEP" "$APP"; chmod 700 "$KEEP"
  if [ -d "$APP/.git" ]; then as git -C "$APP" pull --ff-only -q
  else as git clone -q "$REPO" "$APP"; fi

  say "3/6 Settings"
  if [ -f "$UP/env" ]; then install -m 600 -o "$ME" "$UP/env" "$APP/.env"; fi
  if [ -f "$UP/tunnel.json" ]; then install -m 600 -o "$ME" "$UP/tunnel.json" "$KEEP/tunnel.json"; fi
  rm -rf "$UP"
  [ -s "$APP/.env" ] && [ -s "$KEEP/tunnel.json" ] || die "the settings did not arrive"
  local id; id=$(sed -n 's/.*"TunnelID" *: *"\([0-9a-fA-F-]*\)".*/\1/p' "$KEEP/tunnel.json")
  [ -n "$id" ] || die "the Cloudflare link file looks wrong"
  printf 'tunnel: %s\ncredentials-file: %s\ningress:\n  - service: http://127.0.0.1:%s\n' "$id" "$KEEP/tunnel.json" "$PORT" > "$KEEP/tunnel.yml"
  # the PUBLISH button needs its own key for GitHub (added to the game's GitHub page by its owner)
  [ -f "$KEEP/publish-key" ] || as ssh-keygen -q -t ed25519 -N "" -C barrel-brawl-server -f "$KEEP/publish-key"
  curl -fsS https://api.github.com/meta | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{for(const k of JSON.parse(s).ssh_keys)console.log("github.com "+k)})' > "$KEEP/github-host"
  [ -s "$KEEP/github-host" ] || die "could not get GitHub's keys"
  as git -C "$APP" remote set-url --push origin "$PUSH"
  as git -C "$APP" config core.sshCommand "ssh -i $KEEP/publish-key -o IdentitiesOnly=yes -o BatchMode=yes -o UserKnownHostsFile=$KEEP/github-host"

  say "4/6 Making it start by itself"
  cat > /etc/systemd/system/barrel-brawl.service <<EOF
[Unit]
Description=Barrel Brawl game server
After=network-online.target
Wants=network-online.target
StartLimitIntervalSec=0

[Service]
User=$ME
WorkingDirectory=$APP
RuntimeDirectory=barrel-brawl
Environment=HOME=$KEEP PORT=$PORT HOST=127.0.0.1 SERVER_ID=nsw PUBLIC_URL=https://tankevolution.com
Environment="SERVER_REGION=Sydney, always on" SERVER_FLAG=🦘
Environment=STOP_FILE=/run/barrel-brawl/stop WARN_FILE=/run/barrel-brawl/warn
ExecStartPre=-/usr/bin/timeout 40 /usr/bin/git pull --ff-only -q
ExecStart=/usr/bin/node server.js
Restart=always
RestartSec=3
TimeoutStopSec=30
NoNewPrivileges=true
PrivateTmp=true
ProtectHome=true

[Install]
WantedBy=multi-user.target
EOF
  cat > /etc/systemd/system/barrel-brawl-tunnel.service <<EOF
[Unit]
Description=Barrel Brawl link to tankevolution.com
After=network-online.target
Wants=network-online.target
StartLimitIntervalSec=0

[Service]
User=$ME
ExecStart=$(command -v cloudflared) --no-autoupdate --config $KEEP/tunnel.yml tunnel run
Restart=always
RestartSec=5
NoNewPrivileges=true
ProtectHome=true

[Install]
WantedBy=multi-user.target
EOF
  cat > /etc/systemd/system/barrel-brawl-update.service <<EOF
[Unit]
Description=Barrel Brawl: install a published update

[Service]
Type=oneshot
ExecStart=/bin/bash /usr/local/lib/barrel-brawl-update.sh
EOF
  cat > /etc/systemd/system/barrel-brawl-update.timer <<EOF
[Unit]
Description=Barrel Brawl: look for a published update every 2 minutes

[Timer]
OnBootSec=3min
OnUnitInactiveSec=2min

[Install]
WantedBy=timers.target
EOF
  # updates: straight away when nobody is on, otherwise after a 60 second warning (starting the game pulls the new version)
  cat > /usr/local/lib/barrel-brawl-update.sh <<EOF
cd $APP || exit 0
g(){ runuser -u $ME -- env HOME=$KEEP git "\$@"; }
new(){ [ "\$(g rev-parse HEAD)" != "\$(g rev-parse origin/main)" ]; }
g fetch -q origin || exit 0
new || exit 0
n=\$(curl -fsS -m 5 http://127.0.0.1:$PORT/health | sed -n 's/^ok \([0-9]*\) online.*/\1/p')
if [ "\${n:-0}" != 0 ]; then touch /run/barrel-brawl/warn; chown $ME: /run/barrel-brawl/warn; sleep 65; fi
new && systemctl restart barrel-brawl
exit 0
EOF
  systemctl daemon-reload

  say "5/6 Locking the door (only SSH stays open)"
  ufw allow OpenSSH >/dev/null; ufw --force enable >/dev/null; ufw status | head -n 1

  say "6/6 Test run (separate from the live game, nothing is saved)"
  local url tok log=/tmp/barrel-brawl-test.log t ok=1
  url=$(sed -n 's/^UPSTASH_REDIS_REST_URL=//p' "$APP/.env"); tok=$(sed -n 's/^UPSTASH_REDIS_REST_TOKEN=//p' "$APP/.env")
  printf 'header = "Authorization: Bearer %s"\n' "$tok" | curl -fsS -m 10 -K - -d '["PING"]' "$url" | grep -q PONG || die "this server cannot reach the player database"
  echo "player database: OK"
  as mkdir -p "$KEEP/test"
  ( cd "$APP" && exec runuser -u "$ME" -- env HOME="$KEEP" PORT=47011 HOST=127.0.0.1 DATA_DIR="$KEEP/test" UPSTASH_REDIS_REST_URL= UPSTASH_REDIS_REST_TOKEN= node server.js ) > "$log" 2>&1 & t=$!
  healthy 47011 30 || ok=0
  pkill -TERM -P "$t" 2>/dev/null || true; kill "$t" 2>/dev/null || true; wait "$t" 2>/dev/null || true
  rm -rf "$KEEP/test"
  [ "$ok" = 1 ] || { tail -n 20 "$log"; die "the game did not start on this server"; }
  echo "game: OK"
  printf '\nPUBLISH-KEY %s\n' "$(cat "$KEEP/publish-key.pub")"
  echo "PREPARED"
}
start(){
  systemctl enable -q barrel-brawl barrel-brawl-tunnel barrel-brawl-update.timer
  systemctl restart barrel-brawl
  healthy "$PORT" 60 || { journalctl -u barrel-brawl -n 20 --no-pager; die "the game did not start"; }
  systemctl restart barrel-brawl-tunnel barrel-brawl-update.timer
  echo "STARTED"
}
stop(){
  systemctl disable -q --now barrel-brawl-update.timer barrel-brawl-tunnel barrel-brawl
  echo "STOPPED"
}
canpush(){ as git -C "$APP" push --dry-run -q origin origin/main:refs/heads/main && echo "CANPUSH"; }

case "${1:-}" in prepare|start|stop|canpush) "$1";; *) die "say prepare, start, stop or canpush";; esac
