# Barrel Brawl

An online arena tank battler. Up to 8 players per arena; bots fill the empty seats.
Level up, spend stat points, pick upgrades from a 34-tank tree, earn gems from kills and
open skin crates. The admin account (`@Ur_Fries`) gets the Tank Lab for making, editing and
publishing tanks and changing World Rules for everyone.

## Run it on your computer

Needs [Node.js](https://nodejs.org) 18 or newer. No `npm install` needed: it has no dependencies.

```bash
# Windows PowerShell
$env:ADMIN_PASSCODE = "pick-a-secret-passcode"; node server.js

# macOS / Linux
ADMIN_PASSCODE="pick-a-secret-passcode" node server.js
```

Then open http://localhost:3000. Other people on the same Wi-Fi can join with
`http://<your computer's local IP>:3000`.

## Settings (environment variables)

| Name | What it does | Default |
|---|---|---|
| `PORT` | Port the server listens on (hosts usually set this for you) | `3000` |
| `ADMIN_PASSCODE` | Passcode for the `Ur_Fries` admin account. Without it nobody can log in as the admin and the Tank Lab is unavailable. Nobody can sign up with that name. | (none) |
| `DATA_DIR` | Folder where everything is saved (`db.json`): accounts, gems, skins, saved runs, Lab tanks, World Rules | `./data` |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | Optional: also save to a free [Upstash](https://upstash.com) Redis database, for hosts that wipe files on restart | (off) |

### Real money shop (Stripe)

Put `STRIPE_KEY=` and your Stripe secret key in `.env` and restart the server. With a test key (`sk_test_...`) only the admin sees a working shop; with a live key (`sk_live_...`) everyone does. Without a key it stays hidden from players. Prices are in `PACKS` in `public/core.js`. Never put the key anywhere else.

## Always-on server (what tankevolution.com should run on)

1. Rent a small Ubuntu 24.04 server in Sydney (1 GB memory is enough to start).
2. In the Barrel Brawl folder on the PC, double-click `move-to-server.bat` and type the server's IP address.
   It sets the server up, tests it, and asks before switching. If the website doesn't answer afterwards, it goes back to the PC.
3. `move-back-to-pc.bat` brings the game back to the PC.

Published updates install themselves within about 2 minutes. On the server: `sudo journalctl -u barrel-brawl -n 50` shows the game's log.

## Putting it online for free: Render + Upstash

1. **Upstash** (free database for saved data): create a Redis database, open its **REST API** section and copy
   `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`.
2. **Render**: New → **Blueprint** → pick this repository (it reads `render.yaml`: free web service,
   `node server.js`, health check `/health`). Fill in `ADMIN_PASSCODE` and the two Upstash values.
3. Render gives you a `https://barrel-brawl-….onrender.com` link to share.

`render.yaml` sets up **two servers**: US West (Oregon) and Asia / Oceania (Singapore, the closest free
region to Australia). Both use the shared `barrel-brawl-shared` settings group and the same Upstash
database, so accounts, gems, skins, Lab tanks and World Rules are the same everywhere. In the game, the
**🌍 SERVERS** button lists every server with its ping and player count, lets you pick an arena, and
hops you to another server already logged in. To add a region, copy a service block in `render.yaml`
and give it its own `SERVER_ID` / `SERVER_NAME`.

Free-plan notes: after 15 minutes with nobody connected a server sleeps, and the next visitor waits
about a minute while it wakes up. All free services share Render's 750 free hours a month, but
sleeping servers don't use any. Saved data is safe in Upstash (written at most every 30 s, within
~2 s for sign-ups, gems and purchases, and on shutdown).

## Other hosts

The game needs a host that runs a **Node.js server with WebSockets** and keeps files between
restarts (or the Upstash settings above). GitHub Pages can't run it: it only hosts static pages.

Good options: Render, Railway or Fly.io. On any of them:

1. Create a new web service from this GitHub repository.
2. Start command: `node server.js` (no build step).
3. Set `ADMIN_PASSCODE` as a secret environment variable.
4. Attach a **persistent disk / volume** and set `DATA_DIR` to its mount path (for example `/data`).
   Without a persistent disk, accounts and Lab tanks are wiped every time the server restarts or redeploys.

### Railway (set up for this repo)

1. New Project → Deploy from GitHub repo → `barrel-brawl` (start command and health check come from `railway.json`).
2. Attach a **Volume** to the service (any mount path, e.g. `/data`). The server finds it automatically
   through `RAILWAY_VOLUME_MOUNT_PATH`, so `DATA_DIR` isn't needed.
3. Variables → add `ADMIN_PASSCODE`.
4. Settings → Networking → **Generate Domain** to get the public link.

`GET /health` returns `ok` plus the number of people connected, for uptime checks.

## How it fits together

- `server.js`: web server, WebSocket server, arenas, accounts, saving
- `public/core.js`: the game simulation (tanks, bullets, bots, levels, tank tree). The server
  runs it for the real match; the browser uses the same file for drawing, Sandbox and Test drive
- `public/index.html`: the game page (graphics, HUD, menus, shop, Tank Lab)

The server is in charge of the match. Your own tank moves instantly in your browser and the
server corrects it if needed. Everything else is drawn about 0.1 s in the past so it moves smoothly.

## Controls

WASD / arrows move · mouse aims · click or Space shoots · E auto fire · C auto spin ·
1–8 upgrade stats (Shift = max) · F show/hide evolutions · G show/hide stats · drone tanks: hold shoot = drones go to the mouse, right click or Shift = push them away · R saves and returns to the menu (only out of combat).
