#!/usr/bin/env bash
# ======================================================================
#  Barrel Brawl - turn an Oracle Cloud "Always Free" Ubuntu server into the 24/7 Sydney game server.
#  On the server, run:
#    curl -fsSL https://raw.githubusercontent.com/mrdemon428-jpg/barrel-brawl/main/oracle-setup.sh | sudo bash
#  It installs Node.js and Caddy (automatic HTTPS), downloads the game, asks for the same 3 settings
#  as on Render, and starts the server so it runs forever (and comes back after reboots).
#  Safe to run again: it updates and restarts.
# ======================================================================
set -euo pipefail
APP_DIR=/opt/barrel-brawl
REPO=https://github.com/mrdemon428-jpg/barrel-brawl.git
SERVER_NAME_DEFAULT="Sydney, Australia"
say() { printf '\n\033[1;36m== %s\033[0m\n' "$*"; }
if [ "$(id -u)" != 0 ]; then echo "Please run with sudo (see the top of this file)."; exit 1; fi
export DEBIAN_FRONTEND=noninteractive

say "1/7 Installing basics"
apt-get update -y -q
apt-get install -y -q curl git ca-certificates gnupg debian-keyring debian-archive-keyring apt-transport-https iptables-persistent

say "2/7 Installing Node.js 20"
if ! command -v node >/dev/null || [ "$(node -v | tr -d v | cut -d. -f1)" -lt 18 ]; then
  curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
  apt-get install -y -q nodejs
fi
node -v

say "3/7 Installing Caddy (gives the server a free HTTPS certificate)"
if ! command -v caddy >/dev/null; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -y -q && apt-get install -y -q caddy
fi

say "4/7 Downloading the game"
id barrelbrawl >/dev/null 2>&1 || useradd --system --home "$APP_DIR" --shell /usr/sbin/nologin barrelbrawl
if [ -d "$APP_DIR/.git" ]; then sudo -u barrelbrawl git -C "$APP_DIR" pull --ff-only -q || true
else git clone -q "$REPO" "$APP_DIR"; chown -R barrelbrawl: "$APP_DIR"; fi

say "5/7 Settings (use the SAME values as on Render)"
if [ ! -f "$APP_DIR/.env" ] || ! grep -q '^UPSTASH_REDIS_REST_TOKEN=..*' "$APP_DIR/.env"; then
  read -rp  "UPSTASH_REDIS_REST_URL (starts with https://): " KV_URL </dev/tty
  read -rsp "UPSTASH_REDIS_REST_TOKEN (hidden while you type/paste): " KV_TOKEN </dev/tty; echo
  read -rsp "ADMIN_PASSCODE (hidden while you type): " ADMIN </dev/tty; echo
  ( umask 077; printf 'ADMIN_PASSCODE=%s\nUPSTASH_REDIS_REST_URL=%s\nUPSTASH_REDIS_REST_TOKEN=%s\n' "$ADMIN" "$KV_URL" "$KV_TOKEN" > "$APP_DIR/.env" )
  chown barrelbrawl: "$APP_DIR/.env"
else
  echo "Settings already saved in $APP_DIR/.env (delete that file and run again to change them)."
fi

say "6/7 Opening the web ports on this server's own firewall"
for p in 80 443; do
  iptables -C INPUT -p tcp --dport "$p" -m state --state NEW -j ACCEPT 2>/dev/null || iptables -I INPUT 1 -p tcp --dport "$p" -m state --state NEW -j ACCEPT
done
netfilter-persistent save >/dev/null 2>&1 || true
IP=$(curl -fsS -4 https://api.ipify.org || curl -fsS -4 https://ifconfig.me)
HOST="$(echo "$IP" | tr . -).sslip.io"     # free name that points at this server, so it can get HTTPS
echo "Public address: https://$HOST"

say "7/7 Starting the game server (runs 24/7, restarts itself, updates from GitHub)"
cat > /etc/systemd/system/barrel-brawl.service <<EOF
[Unit]
Description=Barrel Brawl game server (Sydney)
After=network-online.target
Wants=network-online.target

[Service]
User=barrelbrawl
WorkingDirectory=$APP_DIR
Environment=PORT=3000
Environment=HOST=127.0.0.1
Environment=SERVER_ID=sydney
Environment="SERVER_NAME=$SERVER_NAME_DEFAULT"
Environment="SERVER_REGION=Oracle Cloud · always on"
Environment=SERVER_FLAG=🦘
Environment=PUBLIC_URL=https://$HOST
ExecStartPre=-/usr/bin/git -C $APP_DIR pull --ff-only -q
ExecStart=/usr/bin/node server.js
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF
cat > /etc/caddy/Caddyfile <<EOF
$HOST {
  encode gzip
  reverse_proxy 127.0.0.1:3000
}
EOF
# check GitHub for game updates every 10 minutes; restart only when there is something new
cat > /etc/cron.d/barrel-brawl-update <<EOF
*/10 * * * * root cd $APP_DIR && sudo -u barrelbrawl git fetch -q && [ "\$(sudo -u barrelbrawl git rev-parse HEAD)" != "\$(sudo -u barrelbrawl git rev-parse @{u})" ] && sudo -u barrelbrawl git pull -q --ff-only && systemctl restart barrel-brawl
EOF
systemctl daemon-reload
systemctl enable -q --now barrel-brawl
systemctl restart barrel-brawl
systemctl enable -q caddy
systemctl restart caddy

echo "Waiting for the HTTPS certificate and the game to start..."
ok=""
for i in $(seq 1 40); do
  if curl -fsS -m 5 "https://$HOST/health" >/dev/null 2>&1; then ok=1; break; fi
  sleep 3
done
if [ -n "$ok" ]; then
  printf '\n\033[1;32m  SYDNEY SERVER IS ONLINE:  https://%s\033[0m\n' "$HOST"
  echo "  It is now in every player's SERVERS list."
else
  echo
  echo "  The game is running, but https://$HOST is not reachable from the internet yet."
  echo "  Most likely the Oracle network rules for ports 80 and 443 are missing (step 3 of the guide)."
  echo "  Add them, then run this command again. Game log: sudo journalctl -u barrel-brawl -n 50"
fi
