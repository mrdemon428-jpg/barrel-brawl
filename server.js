'use strict';
// ======================================================================
//  BARREL BRAWL - online game server
//  - serves the game page (public/)
//  - runs the arenas (8 seats each; bots fill empty seats) using public/core.js
//  - keeps accounts, gems, skins, saved runs, Lab tanks and World Rules in data/db.json
//  No npm packages needed: plain Node.js 18+ (includes a small WebSocket server).
//
//  Settings (environment variables):
//    PORT            port to listen on (default 3000)
//    ADMIN_PASSCODE  passcode for the @Ur_Fries admin account (required to use the Tank Lab)
//    DATA_DIR        folder for the save file (default ./data)
//    UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN
//                    optional free Upstash Redis database for saving (use this on hosts whose files get wiped)
// ======================================================================
const http = require('http');
const zlib = require('zlib');
const {execFile} = require('child_process');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// settings can also come from a private .env file next to this one (KEY=value per line; never uploaded to GitHub)
try {
  for (const line of fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && !line.trim().startsWith('#') && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^(["'])(.*)\1$/, '$2');
  }
} catch (e) { /* no .env file: fine */ }

const PORT = +process.env.PORT || 3000;
// save folder: DATA_DIR if set, else Railway's attached volume, else ./data
const DATA_DIR = process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || path.join(__dirname, 'data');
const ADMIN_PASSCODE = process.env.ADMIN_PASSCODE || '';
const PUB = path.join(__dirname, 'public');
const STEP = 1 / 60;
// updates sent to players per second (30 = smooth; 20 uses less internet/CPU)
const SNAP_EVERY = Math.max(1, Math.round(60 / Math.max(10, Math.min(60, +process.env.SNAP_HZ || 30))));
const MAX_MSG = 4 * 1024 * 1024;   // biggest message accepted (Lab uploads)

const CORE_SRC = fs.readFileSync(path.join(PUB, 'core.js'), 'utf8');
// which version of the game this server runs (the website checks it before playing here from another server's page)
// (line endings ignored: Windows PCs store the same files with CRLF)
const ASSET_V = crypto.createHash('sha1').update(CORE_SRC).update(fs.readFileSync(path.join(PUB, 'site.js'))).digest('hex').slice(0, 10);   // changes whenever core.js or site.js change
const BUILD = crypto.createHash('sha1').update(CORE_SRC.replace(/\r\n/g, '\n')).update(fs.readFileSync(path.join(PUB, 'index.html'), 'utf8').replace(/\r\n/g, '\n')).digest('hex').slice(0, 12);
const makeWorld = () => new Function(CORE_SRC + '\n;return coreApi();')();
const REF = makeWorld();           // used for data checks (skins, crates, rules)
const {Brain, Crew} = require('./traders.js');   // the trader bots in the Trading Plaza
const CHAT = require('./chat.js');   // cleans chat messages
const PAY = require('./pay.js');           // real money shop (Stripe)
const SITE = require('./public/site.js');   // website content: pages, news, banner (edited in Tank Developer -> Website)
const ADMIN_KEY = REF.ADMIN_KEY;

// ======================================================================
//  SAVING  (picked automatically)
//  - FILE: everything in data/db.json. Good for one server, e.g. on your own computer.
//  - UPSTASH (when UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN are set): a free online
//    database shared by every server (US, Singapore...). Each account is its own entry, so
//    servers never overwrite each other, and you keep the same account on every server.
//    Writes are batched (every 30s, ~2s for important things) to stay inside the free limit.
// ======================================================================
const DB_FILE = path.join(DATA_DIR, 'db.json');
const KV_URL = (process.env.UPSTASH_REDIS_REST_URL || '').trim().replace(/\/+$/, '');
const KV_TOKEN = (process.env.UPSTASH_REDIS_REST_TOKEN || '').trim();
const P = (process.env.SAVE_PREFIX || 'bb') + ':';
const OLD_KV_KEY = 'barrel-brawl:db';   // the single-blob format used before shared servers
const useKv = !!(KV_URL && KV_TOKEN);
const now = () => Date.now();
// who this server is (shown in the in-game server list)
const SERVER = {
  id:(process.env.SERVER_ID || 'main').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 24) || 'main',
  name:(process.env.SERVER_NAME || (process.env.SERVER_KIND === 'home' ? 'Home server' : 'Main server')).slice(0, 40),
  region:(process.env.SERVER_REGION || '').slice(0, 40),
  flag:(process.env.SERVER_FLAG || (process.env.SERVER_KIND === 'home' ? '🏠' : '')).slice(0, 8),
  url:(process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || '').trim().replace(/\/+$/, ''),
  // cloud = sleeps when idle and wakes up when someone joins; home = runs on someone's PC, offline when it's off
  kind:process.env.SERVER_KIND === 'home' ? 'home' : 'cloud',
};
// FILE mode: everything lives here. UPSTASH mode: accounts are a cache of the ones used on this server.
let db = {accounts:{}, sessions:{}, custom:{}, rules:{}, friends:{}, rap:{}, site:null};
async function kv(cmd){
  const r = await fetch(KV_URL, {method:'POST', headers:{Authorization:'Bearer ' + KV_TOKEN, 'Content-Type':'application/json'}, body:JSON.stringify(cmd)});
  const body = await r.json().catch(() => ({}));
  if (r.status === 401 || r.status === 403) throw new Error('Upstash refused the token (' + r.status + '): check UPSTASH_REDIS_REST_TOKEN is the REST token, copied in full');
  if (!r.ok || body.error) throw new Error('Upstash ' + r.status + ' ' + (body.error || ''));
  return body.result;
}
// catch the usual copy-paste mistakes before trying to connect
function checkKvSettings(){
  if (!process.env.UPSTASH_REDIS_REST_URL && !process.env.UPSTASH_REDIS_REST_TOKEN) return;
  const bad = msg => { console.error('SETTINGS PROBLEM: ' + msg); process.exit(1); };
  if (!KV_URL) bad('UPSTASH_REDIS_REST_TOKEN is set but UPSTASH_REDIS_REST_URL is empty.');
  if (!KV_TOKEN) bad('UPSTASH_REDIS_REST_URL is set but UPSTASH_REDIS_REST_TOKEN is empty.');
  if (/^rediss?:\/\//i.test(KV_URL)) bad('UPSTASH_REDIS_REST_URL starts with redis:// - use the REST URL instead (it starts with https:// and ends in .upstash.io).');
  if (!/^https:\/\//i.test(KV_URL) && !/^http:\/\/(localhost|127\.0\.0\.1)[:/]/i.test(KV_URL)) bad('UPSTASH_REDIS_REST_URL must start with https:// (copy it from the REST API section in Upstash). Got: ' + KV_URL.slice(0, 30));
  if (/^["']|["']$/.test(KV_TOKEN) || /^["']|["']$/.test(KV_URL)) bad('Remove the quote marks around the Upstash values.');
}
function readFileDb(){
  try {
    fs.mkdirSync(DATA_DIR, {recursive:true});
    if (fs.existsSync(DB_FILE)) return JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
  } catch (e) { console.error('Could not read save file:', e.message); }
  return null;
}
// never start with empty data when the database is just unreachable: it could overwrite everything
async function kvRetry(cmd){
  for (let i = 1; ; i++) {
    try { return await kv(cmd); }
    catch (e) {
      console.error(`Could not reach Upstash (try ${i}):`, e.message);
      if (i >= 5) { console.error('Giving up so the host restarts the server.'); process.exit(1); }
      await new Promise(r => setTimeout(r, 2000 * i));
    }
  }
}
let sharedVer = 0;
// new tanks that arrive with an update go into the Lab once (delete one there and it stays deleted)
async function addNewTanks(){
  const id = 'c_raygun1', key = P + 'seed:' + id;
  try {
    if (useKv ? await kv(['GET', key]) : (db.seeds || {})[id]) return;
    if (!db.custom[id]) db.custom[id] = REF.raygunEntry();
    db.custom = REF.cleanCustom(db.custom, true); REF.setCustom(db.custom, false);
    if (useKv) { await kv(['MSET', P + 'custom', JSON.stringify(db.custom), key, '1']); sharedVer = +(await kv(['INCR', P + 'ver'])) || sharedVer; }
    else { db.seeds = Object.assign({}, db.seeds, {[id]:1}); saveFile(); }
    console.log('Added the Raygun to the Tank Lab (private)');
  } catch (e) { console.error('Could not add the new tank (trying again next start):', e.message); }
}
async function loadDb(){
  checkKvSettings();
  if (!useKv) {
    const saved = readFileDb();
    if (saved && typeof saved === 'object') db = Object.assign(db, saved);
    for (const t in db.sessions) if (!db.sessions[t] || db.sessions[t].exp < now()) delete db.sessions[t];
    console.log('Saving to ' + DB_FILE);
  } else {
    let [cs, rs, ver, ss] = await kvRetry(['MGET', P + 'custom', P + 'rules', P + 'ver', P + 'site']);
    db.site = ss ? JSON.parse(ss) : null;
    if (cs === null && rs === null) {
      // first start with shared saving: move the old save (one big entry, or a local file) across
      const oldRaw = await kvRetry(['GET', OLD_KV_KEY]);
      const old = oldRaw ? JSON.parse(oldRaw) : readFileDb();
      if (old && typeof old === 'object') {
        const args = [];
        for (const k in old.accounts || {}) args.push(P + 'a:' + k, JSON.stringify(old.accounts[k]));
        args.push(P + 'custom', JSON.stringify(old.custom || {}), P + 'rules', JSON.stringify(old.rules || {}));
        await kvRetry(['MSET', ...args]);
        console.log(`Moved the old save into shared saving (${Object.keys(old.accounts || {}).length} accounts).`);
        cs = JSON.stringify(old.custom || {}); rs = JSON.stringify(old.rules || {});
      }
    }
    db.custom = cs ? JSON.parse(cs) : {};
    db.rules = rs ? JSON.parse(rs) : {};
    sharedVer = +ver || 0;
    console.log(`Saving to Upstash (shared by every server; this one is "${SERVER.id}")`);
  }
  db.custom = REF.cleanCustom(db.custom, true);
  db.rules = REF.cleanRules(db.rules);
  db.site = SITE.cleanSite(db.site || SITE.DEFAULT_SITE);
  REF.setCustom(db.custom, false); REF.applyRules(db.rules);
  if (!db.rap || typeof db.rap !== 'object') db.rap = {};
  if (useKv) { await loadRap(); const s = await kvRetry(['GET', P + 'traders:' + SERVER.id]); try { db.traders = s ? JSON.parse(s) : null; } catch (e) { db.traders = null; } }
  loadTraders(db.traders);
}
// ---- FILE mode: write the whole file shortly after any change
let saveTimer = null;
function saveFile(){
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      fs.mkdirSync(DATA_DIR, {recursive:true});
      const tmp = DB_FILE + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(db));
      fs.renameSync(tmp, DB_FILE);
    } catch (e) { console.error('Could not save:', e.message); }
  }, 800);
}
// ---- UPSTASH mode: remember what changed and send it in batches
const dirtyAccts = new Set();
let sharedDirty = false, kvBusy = false, kvDue = Infinity;
function markAcct(key, urgent){
  if (!key) return;
  if (isBotKey(key)) { tradersDirty = true; return; }
  if (!useKv) return saveFile();
  dirtyAccts.add(key);
  kvDue = Math.min(kvDue, now() + (urgent ? 2000 : 30000));
}
function markShared(){
  if (!useKv) return saveFile();
  sharedDirty = true;
  kvDue = Math.min(kvDue, now() + 800);
}
async function flushKv(){
  if (!useKv || kvBusy || (!dirtyAccts.size && !sharedDirty)) return;
  kvBusy = true; kvDue = Infinity;
  const keys = [...dirtyAccts]; dirtyAccts.clear();
  const shared = sharedDirty; sharedDirty = false;
  try {
    if (keys.length) {
      // if someone has since logged in to an account on another server, that server's copy wins
      const where = await kv(['MGET', ...keys.map(k => P + 'w:' + k)]);
      const args = [];
      keys.forEach((k, i) => {
        const a = db.accounts[k];
        if (!a) return;
        if (where[i] && where[i] !== SERVER.id) { movedAway(k); return; }
        args.push(P + 'a:' + k, JSON.stringify(a));
      });
      if (args.length) await kv(['MSET', ...args]);
    }
    if (shared) {
      await kv(['MSET', P + 'custom', JSON.stringify(db.custom), P + 'rules', JSON.stringify(db.rules), P + 'site', JSON.stringify(db.site)]);
      sharedVer = +(await kv(['INCR', P + 'ver'])) || sharedVer;
    }
  } catch (e) {
    console.error('Could not save to Upstash:', e.message);
    for (const k of keys) dirtyAccts.add(k);
    if (shared) sharedDirty = true;
    kvDue = now() + 10000;   // try again shortly
  } finally { kvBusy = false; }
}
if (useKv) setInterval(() => { if (now() >= kvDue) flushKv(); }, 500);
// this account is now being played on another server: let go of it here
function movedAway(key){
  for (const c of clients) if (c.acct === key) {
    c.send({t:'kicked', msg:'You logged in on another server.'});
    c.acct = null; c.admin = false;
    removeTank(c); c.inGame = false;
  }
  for (const r of rooms) if (r.plaza) { let n = 0; for (const [id, L] of r.listings) if (L.seller === key) { r.listings.delete(id); n++; } if (n) sendListings(r); dropBooth(r, key); }   // (they get their unsold items back over there)
  delete db.accounts[key];
}
// save everything now (shutdown / before hopping to another server)
async function flushAll(){
  await saveTraders(true);
  if (!useKv) {
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
    try { fs.mkdirSync(DATA_DIR, {recursive:true}); fs.writeFileSync(DB_FILE, JSON.stringify(db)); } catch (e) { console.error('Could not save:', e.message); }
    return;
  }
  for (let i = 0; i < 40 && kvBusy; i++) await new Promise(r => setTimeout(r, 100));
  await flushKv();
}
// ---- accounts & logins (same calls for both modes)
async function getAccount(key){
  if (!useKv) return db.accounts[key] || null;
  for (const c of clients) if (c.acct === key && db.accounts[key]) return db.accounts[key];   // already playing here
  const s = await kv(['GET', P + 'a:' + key]);
  if (!s) return null;
  return db.accounts[key] = fixAccount(JSON.parse(s));
}
async function createAccount(key, a){
  if (!useKv) { if (db.accounts[key]) return false; db.accounts[key] = a; saveFile(); return true; }
  const r = await kv(['SET', P + 'a:' + key, JSON.stringify(a), 'NX']);   // NX: only if nobody (on any server) has the name
  if (r !== 'OK') return false;
  db.accounts[key] = a;
  return true;
}
async function claimAccount(key){ if (useKv) await kv(['SET', P + 'w:' + key, SERVER.id, 'EX', 172800]); }
async function newSession(key){
  const token = crypto.randomBytes(24).toString('hex');
  if (!useKv) { db.sessions[token] = {key, exp:now() + 30 * 864e5}; saveFile(); }
  else await kv(['SET', P + 's:' + token, key, 'EX', 30 * 86400]);
  return token;
}
async function readSession(token){
  token = String(token || '');
  if (!/^[a-f0-9]{48}$/.test(token)) return null;
  if (!useKv) { const s = db.sessions[token]; return s && s.exp > now() ? s.key : null; }
  return await kv(['GET', P + 's:' + token]);
}
async function dropSession(token){
  token = String(token || '');
  if (!/^[a-f0-9]{48}$/.test(token)) return;
  if (!useKv) { delete db.sessions[token]; saveFile(); }
  else await kv(['DEL', P + 's:' + token]);
}
// ---- server list: every server writes its own line (name, link, players) once a minute
let serverCache = {at:0, list:null};
function serverInfo(){
  const arenas = rooms.map(r => ({id:r.id, players:r.seats(), bots:r.w.tanks.filter(t => t.isBot && t.alive).length, priv:r.priv ? 1 : 0, plaza:r.plaza ? 1 : 0, maze:r.maze ? 1 : 0, owner:r.ownerName || ''}));
  // logged-in players here, so friends on any server can see where you are (kept out of the public /servers page)
  const online = [];
  for (const c of clients) if (c.acct) online.push({k:c.acct, n:(db.accounts[c.acct] || {}).name || c.acct, room:c.room ? c.room.id : 0, playing:!!(c.tank && c.tank.alive)});
  return Object.assign({}, SERVER, {players:arenas.reduce((n, a) => n + a.players, 0), watching:clients.size, arenas, online, seen:now()});
}
// someone logged in / started playing: update the shared list soon (at most every 8s, to save database calls)
let hbTimer = null, hbLast = 0;
function heartbeatSoon(){ if (!useKv || hbTimer) return; hbTimer = setTimeout(() => { hbTimer = null; hbLast = now(); heartbeat(); }, Math.max(2000, 8000 - (now() - hbLast))); }
async function heartbeat(){
  if (!useKv) return;
  try { await kv(['HSET', P + 'servers', SERVER.id, JSON.stringify(serverInfo())]); } catch (e) { console.error('Server list update failed:', e.message); }
}
// waking a sleeping server for a player: they stay here until it really answers. A server that was switched off by its host
// says so straight away and is shown as offline for a while
const serversOff = new Map();   // server id -> until when
async function wakeServer(id){
  const s = (await serverList()).find(x => x.id === id && !x.here && /^https?:\/\//.test(x.url || ''));
  if (!s) return 'off';
  try {
    const r = await fetch(s.url + '/health', {signal:AbortSignal.timeout(6000), redirect:'manual'});
    if (r.ok && /^ok \d+ online/.test(await r.text())) { serversOff.delete(id); return 'up'; }
    if (/suspend/i.test(r.headers.get('x-render-routing') || '')) { serversOff.set(id, now() + 600000); return 'off'; }
  } catch (e) { }
  return 'waking';
}
async function serverList(fresh){
  const me = Object.assign(serverInfo(), {awake:true, here:true});
  if (!useKv) return [me];
  if (!serverCache.list || now() - serverCache.at > (fresh ? 4000 : 15000)) {
    try {
      const flat = await kv(['HGETALL', P + 'servers']) || [];
      const list = [];
      for (let i = 0; i + 1 < flat.length; i += 2) { try { list.push(JSON.parse(flat[i + 1])); } catch (e) {} }
      serverCache = {at:now(), list};
    } catch (e) { serverCache = {at:now(), list:serverCache.list || []}; }
  }
  const out = [me];
  for (const s of serverCache.list) {
    if (!s || s.id === SERVER.id) continue;
    // an old entry for this same server under a previous name: remove it
    if (SERVER.url && s.url === SERVER.url) { kv(['HDEL', P + 'servers', s.id]).catch(() => {}); continue; }
    // a free server sleeps when nobody plays; it stops checking in, so treat it as asleep
    out.push({off:(serversOff.get(s.id) || 0) > now() ? 1 : 0, id:s.id, name:s.name, region:s.region, flag:s.flag, url:s.url, kind:s.kind || 'cloud', players:s.players || 0, arenas:s.arenas || [], online:s.online || [], awake:now() - (s.seen || 0) < 300000});
  }
  return out;
}
// another server changed Lab tanks / World Rules: pick them up
async function pollShared(){
  if (!useKv) return;
  try {
    const [vr, gvr] = await kv(['MGET', P + 'ver', P + 'gv']);
    if ((+gvr || 0) > giftVer) pollGifts();
    const ver = +vr || 0;
    if (ver <= sharedVer || kvBusy || sharedDirty) return;
    const [cs, rs, ss] = await kv(['MGET', P + 'custom', P + 'rules', P + 'site']);
    sharedVer = ver;
    const siteJson = JSON.stringify(db.site);
    db.site = SITE.cleanSite(ss ? JSON.parse(ss) : SITE.DEFAULT_SITE);
    if (JSON.stringify(db.site) !== siteJson) { gameHtml = null; for (const c of clients) c.send({t:'site', data:db.site}); }
    db.custom = REF.cleanCustom(cs ? JSON.parse(cs) : {}, true);
    db.rules = REF.cleanRules(rs ? JSON.parse(rs) : {});
    for (const r of rooms) { r.w.applyRules(db.rules); r.w.setCustom(db.custom, false); }
    REF.setCustom(db.custom, false); REF.applyRules(db.rules);
    broadcastCustom(null);
    for (const c of clients) c.send({t:'rules', data:db.rules});
    console.log('Picked up Lab / rules changes from another server.');
  } catch (e) { console.error('Could not check for shared changes:', e.message); }
}

// ======================================================================
//  FRIENDS
//  Upstash: sets bb:fr:<key> (friends' names) and bb:fi:<key> (incoming requests) - shared by every server.
//  File mode: db.friends. Names are stored with their capitals; compared without.
// ======================================================================
const lc = x => String(x).toLowerCase();
async function setMembers(kind, key){
  if (!useKv) { const f = db.friends[key] || {}; return (f[kind] || []).slice(); }
  return (await kv(['SMEMBERS', P + kind + ':' + key])) || [];
}
async function setAdd(kind, key, name){
  if (!useKv) { const f = db.friends[key] || (db.friends[key] = {}); const l = f[kind] || (f[kind] = []); if (!l.some(x => lc(x) === lc(name))) l.push(name); saveFile(); return; }
  await kv(['SADD', P + kind + ':' + key, name]);
}
async function setDel(kind, key, name){
  if (!useKv) { const f = db.friends[key]; if (f && f[kind]) { f[kind] = f[kind].filter(x => lc(x) !== lc(name)); saveFile(); } return; }
  const all = await setMembers(kind, key);
  const hit = all.filter(x => lc(x) === lc(name));
  if (hit.length) await kv(['SREM', P + kind + ':' + key, ...hit]);
}
async function accountName(key){
  if (db.accounts[key]) return db.accounts[key].name;
  if (!useKv) return null;
  const s = await kv(['GET', P + 'a:' + key]);
  return s ? (JSON.parse(s).name || key) : null;
}
async function areFriends(a, b){ return (await setMembers('fr', a)).some(x => lc(x) === lc(b)); }
// where is everyone right now (this server live, others from their last check-in)
async function whereIs(){
  const map = {};
  for (const sv of await serverList(true)) {
    if (!sv.awake) continue;
    for (const o of sv.online || []) {
      const arena = (sv.arenas || []).find(a => a.id === o.room);
      if (!map[o.k] || sv.here) map[o.k] = {server:sv.id, serverName:sv.name, flag:sv.flag || '', url:sv.url || '', here:!!sv.here, room:o.room, playing:o.playing, priv:arena ? !!arena.priv : false};
    }
  }
  return map;
}
async function sendFriends(c){
  if (!c.acct) return;
  const [fr, inc] = await Promise.all([setMembers('fr', c.acct), setMembers('fi', c.acct)]);
  const where = await whereIs();
  const friends = fr.map(n => Object.assign({name:n, key:lc(n), online:!!where[lc(n)]}, where[lc(n)] || {})).sort((a, b) => (b.online - a.online) || a.name.localeCompare(b.name));
  c.send({t:'friends', friends, incoming:inc});
}
// tell someone on this server that their friends list changed
function pokeFriends(key){ for (const o of clients) if (o.acct === key) sendFriends(o).catch(() => {}); }
async function handleFriend(c, m){
  const me = c.acct, myName = (db.accounts[me] || {}).name || me;
  const say = (msg, ok) => c.send({t:'friendMsg', msg, ok:!!ok});
  const name = String(m.name || '').trim().replace(/^@+/, ''), key = lc(name);
  try {
    if (m.t === 'friends') return await sendFriends(c);
    if (!/^[a-z0-9_]{3,16}$/.test(key)) return say('That is not a valid username.');
    if (key === me) return say("You can't add yourself.");
    if (m.t === 'friendAdd') {
      const real = await accountName(key);
      if (!real) return say(`There is no player called "${name}".`);
      if (await areFriends(me, real)) return say(`You and ${real} are already friends.`);
      const theirReq = (await setMembers('fi', me)).some(x => lc(x) === key);
      if (theirReq) {   // they already asked you: that's a yes
        await setDel('fi', me, real); await setAdd('fr', me, real); await setAdd('fr', key, myName);
        say(`You and ${real} are now friends!`, true);
      } else {
        await setAdd('fi', key, myName);
        say(`Friend request sent to ${real}.`, true);
      }
      pokeFriends(key);
    } else if (m.t === 'friendAccept') {
      if (!(await setMembers('fi', me)).some(x => lc(x) === key)) return say('That request is gone.');
      const real = (await accountName(key)) || name;
      await setDel('fi', me, real); await setAdd('fr', me, real); await setAdd('fr', key, myName);
      say(`You and ${real} are now friends!`, true);
      pokeFriends(key);
    } else if (m.t === 'friendDecline') {
      await setDel('fi', me, name);
    } else if (m.t === 'friendRemove') {
      await setDel('fr', me, name); await setDel('fr', key, myName);
      pokeFriends(key);
    }
    await sendFriends(c);
  } catch (e) { console.error('friends problem:', e.message); say('The server could not reach the save database. Try again.'); }
}
// may this account join this arena? (private arenas: the owner and the owner's friends)
async function mayJoin(room, key){
  if (!room.priv || room.owner === key) return true;
  return areFriends(room.owner, key);
}

// ======================================================================
//  ACCOUNTS
// ======================================================================
const hashPass = (pass, salt) => crypto.scryptSync(String(pass), salt, 32).toString('hex');
function checkPass(a, pass){
  const h = Buffer.from(hashPass(pass, a.salt), 'hex'), s = Buffer.from(String(a.hash || ''), 'hex');
  return h.length === s.length && crypto.timingSafeEqual(h, s);
}
function fixAccount(a){
  a.gems = Math.max(0, Math.floor(+a.gems || 0));
  a.skins = Array.isArray(a.skins) ? a.skins.filter((id, i, l) => REF.SKIN_BY_ID[id] && (REF.canTradeSkin(id) || l.indexOf(id) === i)).slice(0, 3000) : [];   // you can own the same skin many times
  if (!a.skins.includes('sky')) a.skins.unshift('sky');
  a.booth = a.booth && typeof a.booth === 'object' ? Object.assign(REF.cleanBooth(a.booth), {on:!!a.booth.on, x:Math.round(+a.booth.x) || 0, y:Math.round(+a.booth.y) || 0}) : null;
  if (!REF.SKIN_BY_ID[a.skin] || !a.skins.includes(a.skin)) a.skin = 'sky';
  a.best = +a.best || 0; a.games = +a.games || 0; a.kills = +a.kills || 0;
  if (a.run && !(+a.run.score >= 0)) a.run = null;
  // tanks you own (bought in the Tank Shop, dropped by a boss / food, or traded to you)
  // coins (Trading Plaza money; you get some the first time you go in) and stat caps bought with coins
  if (a.coins !== undefined && a.coins !== null) a.coins = Math.max(0, Math.floor(+a.coins || 0));
  const caps = {};
  for (const st of REF.STATS) { const v = Math.floor(+(a.statCaps && a.statCaps[st.key]) || 0); if (v > REF.MAXSTAT) caps[st.key] = Math.min(REF.STAT_CAP_MAX, v); }
  a.statCaps = caps;
  a.orders = Array.isArray(a.orders) ? a.orders.filter(o => o && typeof o.id === 'string').slice(-10) : [];   // real money orders waiting for Stripe
  a.bought = Array.isArray(a.bought) ? a.bought.slice(-200) : [];                                             // and the paid ones
  a.xtra = Math.max(0, Math.min(REF.XTRA_MAX, Math.floor(+a.xtra) || 0));   // extra stat points (the admin's own, or a gift from the admin)
  // things lying on the ground in the Plaza right now, so a crash or restart can never eat them
  a.onSale = Array.isArray(a.onSale) ? a.onSale.filter(x => x && (x.k === 's' || x.k === 't') && typeof x.id === 'string').slice(0, 20) : [];
  a.tanks = Array.isArray(a.tanks) ? a.tanks.filter(k => typeof k === 'string' && /^[a-z0-9_]{1,44}$/i.test(k)).slice(0, 2000) : [];   // duplicates allowed (double ups)
  return a;
}
// the admin account is created from ADMIN_PASSCODE; nobody can sign up with that name
async function prepareAccounts(){
  if (!useKv) for (const k in db.accounts) fixAccount(db.accounts[k]);
  if (!ADMIN_PASSCODE) { console.warn('ADMIN_PASSCODE is not set: nobody can log in as @Ur_Fries (Tank Lab is unavailable).'); return; }
  let a = useKv ? await kvRetry(['GET', P + 'a:' + ADMIN_KEY]).then(s => s ? fixAccount(JSON.parse(s)) : null) : db.accounts[ADMIN_KEY];
  if (!a) a = fixAccount({name:'Ur_Fries', created:now()});
  db.accounts[ADMIN_KEY] = a;
  if (!a.hash || !checkPass(a, ADMIN_PASSCODE)) {
    const salt = crypto.randomBytes(16).toString('hex');
    a.salt = salt; a.hash = hashPass(ADMIN_PASSCODE, salt);
    markAcct(ADMIN_KEY, true);
  }
}
const publicAcct = a => ({name:a.name, gems:a.gems, coins:a.coins === undefined ? null : a.coins, statCaps:a.statCaps || {}, xtra:a.xtra || 0, skins:a.skins, skin:a.skin, booth:a.booth || null, tanks:a.tanks || [], best:a.best, games:a.games, kills:a.kills,
  run:a.run ? {score:a.run.score, kills:a.run.kills || 0} : null, qp:a.qp || {}, qdone:a.qdone || {}});
const fails = {};   // name -> {n, until}

// ======================================================================
//  WEBSOCKET (RFC 6455, text frames only)
// ======================================================================
const Z_TAIL = Buffer.from([0, 0, 0xff, 0xff]);
class Sock {
  constructor(socket, deflate){
    this.deflate = !!deflate; this.zOut = false; this.fragZ = false;
    this.s = socket; this.buf = Buffer.alloc(0); this.frags = []; this.open = true; this.last = now();
    this.onmessage = null; this.onclose = null;
    socket.setNoDelay(true);
    socket.on('data', d => this._data(d));
    socket.on('close', () => this._closed());
    socket.on('error', () => this._closed());
  }
  _data(d){
    this.last = now();
    this.buf = this.buf.length ? Buffer.concat([this.buf, d]) : d;
    while (this.open) {
      const b = this.buf;
      if (b.length < 2) return;
      const fin = b[0] & 0x80, op = b[0] & 0x0f, masked = b[1] & 0x80;
      let len = b[1] & 0x7f, off = 2;
      if (len === 126) { if (b.length < 4) return; len = b.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (b.length < 10) return; const hi = b.readUInt32BE(2); len = b.readUInt32BE(6); if (hi) return this.close(1009); off = 10; }
      if (len > MAX_MSG) return this.close(1009);
      if (!masked) return this.close(1002);
      if (b.length < off + 4 + len) return;
      const mask = b.slice(off, off + 4), data = Buffer.from(b.slice(off + 4, off + 4 + len));
      for (let i = 0; i < data.length; i++) data[i] ^= mask[i & 3];
      this.buf = b.slice(off + 4 + len);
      if (op === 8) return this.close(1000);
      if (op === 9) { this._frame(10, data); continue; }
      if (op === 10) continue;
      if (op === 1 || op === 0) {
        if (op === 1) this.fragZ = !!(b[0] & 0x40);
        if (this.fragZ && !this.deflate) return this.close(1002);
        this.frags.push(data);
        if (this.frags.reduce((n, f) => n + f.length, 0) > MAX_MSG) return this.close(1009);
        if (fin) {
          let all = Buffer.concat(this.frags); this.frags = [];
          if (this.fragZ) {
            try { all = zlib.inflateRawSync(Buffer.concat([all, Z_TAIL]), {finishFlush:zlib.constants.Z_SYNC_FLUSH, maxOutputLength:MAX_MSG}); }
            catch (e) { return this.close(1007); }
          }
          const msg = all.toString('utf8'); if (this.onmessage) this.onmessage(msg);
        }
      } else if (op === 2) { if (fin) this.frags = []; }
    }
  }
  _frame(op, data){
    if (!this.open) return;
    const n = data.length;
    const head = n < 126 ? Buffer.from([0x80 | op, n]) : n < 65536 ? Buffer.from([0x80 | op, 126, n >> 8, n & 255]) : (() => { const h = Buffer.alloc(10); h[0] = 0x80 | op; h[1] = 127; h.writeUInt32BE(0, 2); h.writeUInt32BE(n, 6); return h; })();
    try { this.s.write(Buffer.concat([head, data])); } catch (e) { this._closed(); }
  }
  send(str){
    const b = Buffer.from(str, 'utf8');
    if (!this.zOut || b.length < 200) return this._frame(1, b);
    const z = zlib.deflateRawSync(b, {level:3, finishFlush:zlib.constants.Z_SYNC_FLUSH});
    this._frame(0x41, z.subarray(0, z.length - 4));
  }
  get busy(){ return this.s.writableLength > 1.5 * 1024 * 1024; }   // slow connection: skip snapshots instead of piling up
  ping(){ this._frame(9, Buffer.alloc(0)); }
  close(code){ if (!this.open) return; this._frame(8, Buffer.from([code >> 8, code & 255])); this.s.end(); this._closed(); }
  _closed(){ if (!this.open) return; this.open = false; try { this.s.destroy(); } catch (e) {} if (this.onclose) this.onclose(); }
}

// ======================================================================
//  WEB SERVER (static files + WebSocket upgrade)
// ======================================================================
// ---- the website: game page (with the site's title / description), news, pages, sitemap
let gameHtml = null;   // index.html with the website's meta tags filled in (rebuilt when the content changes)
function siteBase(req){
  if (db.site.url) return db.site.url;
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost').split(',')[0].trim().replace(/[^a-z0-9.:-]/gi, '');
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https' || /onrender\.com$|trycloudflare\.com$/.test(host) ? 'https' : 'http';
  return proto + '://' + host;
}
const packed = new Map();   // content -> {tag, gz}: the last few pages / scripts, ready to send
function sendPage(req, res, code, type, body, cache){
  const key = typeof body === 'string' ? body : crypto.createHash('sha1').update(body).digest('hex');
  let p = packed.get(key);
  if (!p) {
    p = {tag:'W/"' + crypto.createHash('sha1').update(body).digest('hex').slice(0, 20) + '"', gz:/text|json|javascript|xml|svg/.test(type) && body.length > 1000 ? zlib.gzipSync(body, {level:9}) : null};
    packed.set(key, p); if (packed.size > 40) packed.delete(packed.keys().next().value);
  }
  const h = {'Content-Type':type, 'Cache-Control':cache || 'no-cache', 'X-Content-Type-Options':'nosniff', 'ETag':p.tag, 'Vary':'Accept-Encoding'};
  if (code === 200 && String(req.headers['if-none-match'] || '').includes(p.tag.slice(2))) { res.writeHead(304, h); res.end(); return; }
  if (p.gz && /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''))) { h['Content-Encoding'] = 'gzip'; body = p.gz; }
  res.writeHead(code, h);
  res.end(req.method === 'HEAD' ? undefined : body);
}
function siteRoute(req, res, url){
  const S = db.site, H = 'text/html; charset=utf-8';
  if (url === '/' || url === '/index.html' || url === '/play') {
    if (!gameHtml) {
      const raw = fs.readFileSync(path.join(PUB, 'index.html'), 'utf8');
      gameHtml = raw.replace('<script src="site.js"></script>', () => '<script src="site.js?v=' + ASSET_V + '"></script>').replace('<script src="core.js"></script>', () => '<script src="core.js?v=' + ASSET_V + '"></script>')   // a new version = a new address, so no browser or Cloudflare can serve an old copy
        .replace('<title>Barrel Brawl</title>', () => '<meta name="build" content="' + BUILD + '">\n' + SITE.gameHead(S)).replace('<canvas id="c"></canvas>', () => SITE.gameNoscript(S) + '\n<canvas id="c"></canvas>');
    }
    sendPage(req, res, 200, H, gameHtml); return true;
  }
  if (url === '/site.json') { sendPage(req, res, 200, 'application/json', JSON.stringify(S)); return true; }
  if (url === '/news' || url === '/news/') { sendPage(req, res, 200, H, SITE.pageNews(S)); return true; }
  let m = /^\/news\/([a-z0-9-]+)\/?$/.exec(url);
  if (m) { const n = S.news.find(x => x.id === m[1]); if (n) { sendPage(req, res, 200, H, SITE.pagePost(S, n)); return true; } }
  m = /^\/([a-z0-9-]+)\/?$/.exec(url);
  if (m) { const p = S.pages.find(x => x.slug === m[1]); if (p) { sendPage(req, res, 200, H, SITE.pagePage(S, p)); return true; } }
  if (url === '/sitemap.xml') { sendPage(req, res, 200, 'application/xml; charset=utf-8', SITE.sitemap(S, siteBase(req))); return true; }
  if (url === '/news.xml') { sendPage(req, res, 200, 'application/rss+xml; charset=utf-8', SITE.rss(S, siteBase(req))); return true; }
  if (url === '/robots.txt') { sendPage(req, res, 200, 'text/plain', 'User-agent: *\nAllow: /\nSitemap: ' + siteBase(req) + '/sitemap.xml\n'); return true; }
  return false;
}
function notFound(req, res){
  const S = db.site;
  sendPage(req, res, 404, 'text/html; charset=utf-8', SITE.pagePage(S, {slug:'404', title:'Page not found', body:"# Page not found\n\nThat page doesn't exist (any more).\n\n[Go to the news](/news) or jump straight into the game."}));
}
const TYPES = {'.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.css':'text/css', '.png':'image/png', '.ico':'image/x-icon', '.svg':'image/svg+xml', '.json':'application/json'};
const server = http.createServer((req, res) => {
  const url = decodeURIComponent((req.url || '/').split('?')[0]);
  if (url === '/health') { res.writeHead(200, {'Content-Type':'text/plain'}); res.end('ok ' + clients.size + ' online'); return; }
  if (url === '/wake') { const id = new URLSearchParams(String(req.url).split('?')[1] || '').get('id') || ''; wakeServer(id).catch(() => 'waking').then(st => { res.writeHead(200, {'Content-Type':'text/plain', 'Cache-Control':'no-store'}); res.end(st); }); return; }
  if (url === '/gift-poke') { res.writeHead(204, {'Access-Control-Allow-Origin':'*'}); res.end(); if (req.method === 'POST') onGiftPoke(); return; }
  if (url === '/build') { res.writeHead(200, {'Content-Type':'text/plain', 'Access-Control-Allow-Origin':'*', 'Cache-Control':'no-store'}); res.end(BUILD); return; }
  if (url === '/paid') { sendPage(req, res, 200, 'text/html; charset=utf-8', PAY.page(/[?&]no=1/.test(req.url), db.site.name)); return; }
  if (url === '/ping') { res.writeHead(200, {'Content-Type':'text/plain', 'Access-Control-Allow-Origin':'*', 'Cache-Control':'no-store'}); res.end('pong'); return; }
  if (url === '/servers') {
    serverList().then(list => { res.writeHead(200, {'Content-Type':'application/json', 'Access-Control-Allow-Origin':'*', 'Cache-Control':'no-store'}); res.end(JSON.stringify({here:SERVER.id, servers:list.map(x => Object.assign({}, x, {online:undefined, arenas:(x.arenas || []).map(a => Object.assign({}, a, {owner:undefined}))}))})); },
      () => { res.writeHead(500); res.end(); });
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); res.end(); return; }
  try { if (siteRoute(req, res, url)) return; } catch (e) { console.error('Website page failed:', e.message); res.writeHead(500); res.end('Something went wrong'); return; }
  const file = path.normalize(path.join(PUB, url === '/' ? 'index.html' : url));
  if (!file.startsWith(PUB + path.sep)) { res.writeHead(403); res.end(); return; }
  fs.readFile(file, (err, data) => {
    if (err) { notFound(req, res); return; }
    sendPage(req, res, 200, TYPES[path.extname(file)] || 'application/octet-stream', data, (req.url || '').endsWith('?v=' + ASSET_V) ? 'public, max-age=31536000, immutable' : 'no-cache');
  });
});
server.on('upgrade', (req, socket) => {
  const key = req.headers['sec-websocket-key'];
  if (!key || String(req.headers.upgrade).toLowerCase() !== 'websocket') { socket.destroy(); return; }
  const ext = String(req.headers['sec-websocket-extensions'] || ''), deflate = /permessage-deflate/.test(ext) && !/server_max_window_bits=/.test(ext);
  const accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n' + (deflate ? 'Sec-WebSocket-Extensions: permessage-deflate; server_no_context_takeover; client_no_context_takeover\r\n' : '') + '\r\n');
  const sock = new Sock(socket, deflate); sock.base = siteBase(req);
  onConnect(sock);
});

// ======================================================================
//  ARENAS
// ======================================================================
const rooms = [];
const clients = new Set();
let roomSeq = 0;
const r1 = v => Math.round(v * 10) / 10;
class Room {
  constructor(opts){
    this.id = ++roomSeq;
    // private arena: only the owner and the owner's friends can join (normal levels / saving still apply)
    this.priv = !!(opts && opts.priv); this.owner = opts && opts.owner || null; this.ownerName = opts && opts.ownerName || '';
    this.plaza = !!(opts && opts.plaza); this.listings = new Map(); this.booths = new Map();   // Trading Plaza: items for sale, and the players' own booths
    this.maze = opts && opts.maze ? 1 + Math.floor(Math.random() * 2e9) : 0;   // Maze mode: the seed that builds this arena's walls
    const w = this.w = makeWorld();
    w.HOOKS.noFx = true;
    w.applyRules(db.rules);
    w.setCustom(db.custom, false);
    w.humanSlots = 0;
    w.noBots = this.priv || this.plaza;   // private arenas: just you and your friends; the Plaza: real people only
    w.setPlaza(this.plaza);
    if (this.maze) w.setMaze(this.maze);
    w.initWorld();
    this.tick = 0; this.acc = 0; this.empty = 0;
    w.HOOKS.beforeUpdate = () => this.applyInputs();
    w.HOOKS.tankDeath = (v, k, killer, gems) => this.onDeath(v, k, killer, gems);
    w.HOOKS.loot = (k, src, gems, name, e) => this.onLoot(k, src, gems, name, e);
    w.HOOKS.foodSpawn = (s, d) => { for (const c of this.members()) c.send({t:'feed', m:`📦 A ${d.name} has appeared${s.nest ? ' in the nest' : ''}!`, c:'#ffd166'}); };
    if (this.plaza) openCrew(this);
    w.HOOKS.bossSpawn = t => { for (const c of this.members()) c.send({t:'feed', m:`⚠ BOSS: ${t.name} has appeared!`, c:'#d58cff'}); };
  }
  // killed some food or a boss: gems from Lab food, and a roll for every tank that drops from it
  onLoot(k, src, gems, name, e){
    const c = k && k.client, a = c && c.acct && db.accounts[c.acct];
    if (!a) return;
    if (e && e.type === 'shape') questEvent(c, 'shapes', 1, k.cls);
    if (gems > 0) { a.gems += gems; markAcct(c.acct); c.questDirty = true; }
    // Lab toggle "goes into your inventory": you get the food itself, to sell or to open later
    const box = this.w.isBox(src) && this.w.SHAPE[src];
    if (box && box.item && a.tanks.length < 2000 && fairRandom() * 100 < box.itemChance) {
      a.tanks.push(src); markAcct(c.acct, true); c.sendAcct();
      const n = a.tanks.filter(x => x === src).length;
      console.log(`Item: ${a.name} picked up ${name}`);
      return c.send({t:'feed', m:`🎒 ${name} is in your inventory${n > 1 ? ` (×${n})` : ''}! Open it or sell it.`, c:'#ffd166'});
    }
    const lab = this.w.CUSTOM[src];   // Lab toggle: rolling animation
    this.rollDrops(c, a, src, name, !!(lab && lab.live && lab.live.roll));
  }
  // one roll of everything that drops from src
  rollDrops(c, a, src, name, roll, big){
    const C = this.w.CLASSES, got = [], won = [], items = this.w.boxItems(src);
    const table = items.map(it => `${it.name} ${it.chance}%`);
    const hit = items.length ? rollOne(items) : null;
    if (items.length) noteRoll(src, name, items, hit);
    for (const it of hit ? [hit] : []) {
      const key = it.cls, d = it;
      a.tanks.push(key); got.push(key);   // double ups are fine: you get another copy
      const n = a.tanks.filter(x => x === key).length;
      const msg = {t:'feed', m:`🎉 ${a.name} got the ${C[key].name} tank from ${name}!`, c:'#ffd166'};
      if (roll) { won.push({cls:key, name:C[key].name, chance:d.chance, count:n}); setTimeout(() => { for (const o of this.members()) o.send(msg); }, 6500); }
      else { c.send({t:'unlock', cls:key, name:C[key].name, from:name, chance:d.chance, count:n}); for (const o of this.members()) o.send(msg); }
      console.log(`Drop: ${a.name} got ${C[key].name} from ${name} (${d.chance}%)`);
    }
    if (roll && items.length) { won.sort((x, y) => x.chance - y.chance); c.send({t:'crateRoll', from:name, items, won, big:big ? 1 : 0}); }
    if (got.length) { markAcct(c.acct, true); c.sendAcct(); }
    else if (table.length && !roll) c.send({t:'feed', m:`📦 ${name}: no tank this time · ${table.join(' · ')}`, c:'#cfd8e3'});
  }
  // quests: EXP earned and level reached (once a second), and progress sent to the player when it changed
  questTick(){
    for (const c of clients) {
      if (c.room !== this) continue;
      const t = c.tank;
      if (t && t.alive) {
        const d = t.score - (c.qScore ?? t.score);
        c.qScore = t.score;
        if (d > 0) questEvent(c, 'exp', d, t.cls);
        if (t.level > (c.qLevel || 0)) { c.qLevel = t.level; questEvent(c, 'level', t.level, t.cls); }
      }
      if (c.questDirty) { c.questDirty = false; c.sendAcct(); }
    }
  }
  members(){ const out = []; for (const c of clients) if (c.room === this) out.push(c); return out; }
  seats(){ let n = 0; for (const c of clients) if (c.room === this && c.inGame) n++; return n; }
  teamSeats(){ const n = {1:0, 2:0}; for (const c of clients) if (c.room === this && c.inGame && c.team) n[c.team]++; return n; }
  applyInputs(){
    for (const c of clients) {
      if (c.room !== this || !c.tank || !c.tank.alive) continue;
      const q = c.inputQ;
      trimInputs(c);   // hopelessly behind (connection froze): skip ahead (upgrades still happen)
      // how many of this player's inputs to play this tick: normally 1, 0 if none arrived yet. Uneven connections make them
      // arrive in clumps: playing 2 at once whenever a few piled up made that player stop and dash on everyone's screen. So a
      // small pile is kept as a cushion, and only what was never needed for half a second is caught up (or a really big pile).
      let n = 0; for (const x of q) if (!x.act) n++;
      c.qLow = Math.min(c.qLow ?? n, n);
      if (this.tick % 30 === 0) { c.catchUp = Math.max(0, c.qLow - 1); c.qLow = n; }
      const two = n > 7 || (c.catchUp > 0 && n > 1);
      if (two && c.catchUp > 0) c.catchUp--;
      c.tank.inputSteps = two ? 2 : n ? 1 : 0;
    }
  }
  onDeath(v, k, killer, gems){
    const kc = k && k.client;
    if (kc) {
      if (v.boss) questEvent(kc, 'bosses', 1, k.cls); else questEvent(kc, 'kills', 1, k.cls);
      const R = this.w.RULES, xp = k.boss ? 0 : v.boss ? Math.floor(v.boss.xp * R.xpMul) : Math.floor((v.score + 20) * R.xpMul);
      kc.send({t:'killTag', name:v.name, xp, gems:gems > 0 ? gems : 0, boss:!!v.boss});
      kc.send({t:'feed', m:`You destroyed ${v.name}!`, c:'#2ea8e6'});
      const a = kc.acct && db.accounts[kc.acct];
      if (a && gems > 0) {
        a.gems += gems; markAcct(kc.acct, true);
        kc.questDirty = true;   // the kill tag already shows the gems
      }
    }
    if (v.client) {
      const c = v.client, a = c.acct && db.accounts[c.acct];
      const kept = this.w.keptLevel(v.level);
      if (a) {
        a.best = Math.max(a.best, v.score); a.kills += v.kills;
        a.run = kept > 1 ? {score:this.w.lvlScore(kept), kills:0, time:0, savedAt:now(), afterDeath:true} : null;
        markAcct(c.acct, true);
      }
      c.tank = null; c.deathScore = v.score; c.deathPos = {x:v.x, y:v.y, until:this.w.gameTime + 4};
      const info = {killer, score:Math.floor(v.score), level:v.level, cls:(this.w.CLASSES[v.cls] || {}).name || '?', kills:v.kills,
        time:Math.floor(this.w.gameTime - v.born), best:a ? Math.floor(a.best) : 0, kept, keptPct:this.w.RULES.keepLevels};
      setTimeout(() => { if (c.sock.open) { c.send({t:'dead', info}); c.sendAcct(); } }, 900);
    } else if (k && v.boss) {
      for (const c of this.members()) c.send({t:'feed', m:`${k.name} defeated the boss ${v.name}!`, c:'#d58cff'});
    } else if (k && v.isBot && v.level >= 30) {
      for (const c of this.members()) if (c.tank && c.tank !== k) c.send({t:'feed', m:`${k.name} destroyed ${v.name}`, c:'#9aa4bf'});
    }
  }
  step(dt){
    this.acc += dt;
    this.w.setPlaza(this.plaza);
    let n = 0;
    while (this.acc >= STEP && n < 5) {
      this.w.humanSlots = this.seats();
      if (this.maze) { const n = this.teamSeats(); this.w.setMazeHumans(n[1], n[2]); }
      if (this.crew) this.crew.step(STEP);
      this.w.update(STEP);
      this.acc -= STEP; n++; this.tick++;
      if (this.tick % SNAP_EVERY === 0) this.sendSnapshots();
      if (this.tick % 60 === 0 && !this.plaza) this.questTick();
    }
    if (n >= 5) this.acc = 0;
  }
  sendSnapshots(){
    const w = this.w, tanks = w.tanks;
    // scoreboard + minimap: every tank in this arena
    const board = tanks.filter(t => t.alive).map(t => [t.uid, t.name, t.level, Math.floor(t.score), t.cls, t.skinId || '', t.trader ? 2 : t.isBot ? 1 : 0, Math.round(t.x), Math.round(t.y), t.boss ? 1 : 0, t.boss ? t.color : '',
      this.plaza ? plazaWorth(t, this) : 0, t.mteam || 0, this.plaza ? purseOf(t) : 0]);   // the Plaza scoreboard ranks inventory value; coins show above everyone's tank
    const boardKey = this.id + ':' + board.map(b => b[0]).join();
    let leader = null;
    for (const t of tanks) if (t.alive && !t.boss && (!leader || t.level > leader.level || (t.level === leader.level && t.score > leader.score))) leader = t;
    for (const c of clients) {
      if (c.room !== this || c.local || c.sock.busy || backedUp(c)) continue;
      const me = c.tank && c.tank.alive ? c.tank : null;
      let cx, cy, fov;
      if (me) { cx = me.x; cy = me.y; fov = (w.CLASSES[me.cls].fov || 1) * Math.max(REF.ZOOM_IN_MAX, Math.min(w.maxZoomOut(me.cls), c.viewZ || 1)); }   // scroll zoom
      else if (c.deathPos && w.gameTime < c.deathPos.until) { cx = c.deathPos.x; cy = c.deathPos.y; fov = 1.15; }
      else {
        c.specT -= SNAP_EVERY * STEP;
        if (!c.spec || !c.spec.alive || c.specT <= 0) {
          const top = tanks.filter(t => t.alive && !t.boss).sort((a, b) => b.level - a.level || b.score - a.score).slice(0, 3);
          c.spec = top[Math.floor(Math.random() * top.length)] || leader; c.specT = 12;
        }
        cx = c.spec ? c.spec.x : w.WORLD / 2; cy = c.spec ? c.spec.y : w.WORLD / 2; fov = 1.3;
      }
      const hx = 960 * fov + 260, hy = 540 * fov + 260;
      const inV = (x, y, pad) => x > cx - hx - pad && x < cx + hx + pad && y > cy - hy - pad && y < cy + hy + pad;
      const T = [], S = [], P = [], F = [];
      for (const t of tanks) {
        if (!t.alive || !inV(t.x, t.y, t.r * 4 + (t.beams ? Math.max(...t.beams.map(b => b[1])) : 0))) continue;   // a beam can reach into view from outside it
        let kick = 0; for (let i = 0; i < t.kick.length && i < 30; i++) if (t.kick[i] > 0.8) kick |= 1 << i;
        const flags = (t.shield > 0 ? 1 : 0) | (t.afterburn && w.gameTime <= t.afterburn.until ? 2 : 0);
        T.push([t.uid, r1(t.x), r1(t.y), Math.round(t.angle * 1000) / 1000, Math.round(t.r * 10) / 10, Math.round(t.hp / t.maxHp * 1000), t.cls, flags, kick]);
        if (t.beams && t !== me) T[T.length - 1].push(t.beams.map(b => b.length > 5 ? [b[0], Math.round(b[1]), Math.round(b[2] * 10) / 10, b[3], Math.round(b[4] * 100) / 100, Math.round(b[5]), Math.round(b[6]), Math.round(b[7] * 1000) / 1000] : [b[0], 0, Math.round(b[2] * 10) / 10, 0, Math.round(b[4] * 100) / 100]));
      }
      for (const s of w.shapes) {
        if (!inV(s.x, s.y, s.R)) continue;
        S.push([s.uid, s.kind, Math.round(s.x), Math.round(s.y), Math.round(s.rot * 100) / 100, Math.round(s.hp / s.maxHp * 1000), s.afterburn && w.gameTime <= s.afterburn.until ? 1 : 0]);
      }
      for (const p of w.projs) {
        if (!inV(p.x, p.y, p.r)) continue;
        if (p.type === 'drone') { P.push([p.uid, 2, r1(p.x), r1(p.y), r1(p.r), p.team, Math.round(Math.min(99, p.life - p.age) * 100) / 100, Math.round(p.rot * 100) / 100, p.bi, Math.round(p.hp / p.maxHp * 1000)]); continue; }   // its looks come from its tank's barrel
        // your own shots also say which shot it is and how fast it flies, so your screen can match them up exactly
        const mine = !!me && p.team === me.uid, bul = p.type === 'bullet', row = [p.uid, bul ? 0 : 1, r1(p.x), r1(p.y), r1(p.r), p.team, Math.round((p.life - p.age) * 100) / 100, bul ? (mine ? p.shot || 0 : 0) : Math.round(p.rot * 100) / 100];
        if (mine) { if (bul) row.push(r1(p.vx), r1(p.vy)); else row.push(p.no || 0); }
        P.push(row);
      }
      for (const f of w.flames) {
        if (!inV(f.x, f.y, f.r)) continue;
        F.push([f.uid, Math.round(f.x), Math.round(f.y), Math.round(f.r * 10) / 10, Math.round(f.age / f.maxLife * 1000) / 1000]);
      }
      const msg = {t:'s', st:Math.round(w.gameTime * 1000) / 1000, T, S, P, F, L:board, cx:Math.round(cx), cy:Math.round(cy)};
      if (me) msg.me = {u:me.uid, sc:Math.floor(me.score), st:me.stats, sp:me.spent, cls:me.cls, k:me.kills, cb:Math.max(0, Math.round((me.combatUntil - w.gameTime) * 10) / 10),
        x:Math.round(me.x * 10) / 10, y:Math.round(me.y * 10) / 10, vx:Math.round(me.vx * 10) / 10, vy:Math.round(me.vy * 10) / 10, ack:c.ack, born:Math.round(me.born * 10) / 10, sh:me.shots || 0, mn:me.mineNo || 0, ai:c.actId || 0};
      if (me && me.eMax !== undefined) { msg.me.en = Math.round(me.energy * 10) / 10; msg.me.em = me.eMax; }   // flame energy
      if (c.v2) {
        if (c.boardKey === boardKey && ++c.boardN < 10) delete msg.L; else { c.boardKey = boardKey; c.boardN = 0; }
        if (!c.seenS || c.seenRoom !== this) { c.seenRoom = this; c.seenS = new Map(S.map(r => [r[0], r])); }   // first one here: all of it
        else {
          const was = c.seenS, now2 = new Map(), ch = [], gone = [];
          for (const r of S) {
            const p = was.get(r[0]);
            if (p && p[5] === r[5] && p[6] === r[6] && Math.abs(p[2] - r[2]) + Math.abs(p[3] - r[3]) < 3 && Math.abs(p[4] - r[4]) < 0.05) now2.set(r[0], p);
            else { now2.set(r[0], r); ch.push(r); }
          }
          for (const k of was.keys()) if (!now2.has(k)) gone.push(k);
          c.seenS = now2; delete msg.S;
          if (ch.length) msg.Sd = ch;
          if (gone.length) msg.Sx = gone;
        }
        msg.i = ++c.snapN; c.lastSnap = performance.now(); c.flight.push([msg.i, c.lastSnap]);
        if (c.flight.length > 200) c.flight.shift();
      }
      c.send(msg);
    }
  }
}
// Maze: 20 real players a side at most
const MAZE_SEATS = REF.MAZE_TEAM * 2;
function pickMaze(pref, team){
  const fits = r => r.maze && r.seats() < MAZE_SEATS && (!team || r.teamSeats()[team] < REF.MAZE_TEAM);
  if (pref && fits(pref)) return pref;
  for (const r of rooms) if (fits(r)) return r;
  for (const r of rooms) if (r.maze && r.seats() < MAZE_SEATS) return r;
  const r = new Room({maze:true}); rooms.push(r); console.log('Opened Maze arena', r.id); return r;
}
function pickRoom(pref){
  if (pref && !pref.plaza && !pref.maze && pref.seats() < REF.MAX_PLAYERS) return pref;
  for (const r of rooms) if (!r.priv && !r.plaza && !r.maze && r.seats() < REF.MAX_PLAYERS) return r;
  const r = new Room(); rooms.push(r); console.log('Opened arena', r.id); return r;
}

// main loop: every arena, 60 ticks a second
let lastTick = process.hrtime.bigint();
setInterval(() => {
  const t = process.hrtime.bigint();
  const dt = Math.min(0.25, Number(t - lastTick) / 1e9);
  lastTick = t;
  for (const r of rooms) r.step(dt);
}, 1000 / 60);
// close arenas nobody is in (always keep the first one running)
setInterval(() => {
  for (let i = rooms.length - 1; i >= 1; i--) {
    const r = rooms[i];
    if (r.members().length) { r.empty = 0; continue; }
    if (++r.empty >= 6) { if (r.crew) closeCrew(r); rooms.splice(i, 1); console.log('Closed arena', r.id); }
  }
}, 20000);
// keep saved runs up to date for players who are out of combat (in case the server restarts)
setInterval(() => {
  for (const c of clients) if (c.tank && c.tank.alive && c.acct && !inCombat(c)) saveRun(c);
}, 5000);
// heartbeat: drop dead connections
setInterval(() => {
  for (const c of clients) { if (now() - c.sock.last > 60000) c.sock.close(1001); else c.sock.ping(); }
  // a page from before an update that is still open somewhere (newer pages reload by themselves)
  for (const c of clients) if (c.v2 && c.build !== BUILD && c.tank) c.send({t:'feed', m:'🔄 This is an old version of the game! Refresh the page to fix it', c:'#ffd166'});
}, 20000);

// ======================================================================
//  PLAYERS
// ======================================================================
// the next move from this player's queue. Stat points and upgrades sit in the queue between moves, in the
// exact order the player did them, so the server fires with the new tank from the same shot as their screen does
function nextIn(c){
  const q = c.inputQ;
  while (q.length && q[0].act) { const a = q.shift(); a.act(); c.actId = a.id; }
  return q.shift();
}
function trimInputs(c){
  const q = c.inputQ;
  if (q.length > 40) for (const x of q.splice(0, q.length - 12)) if (x.act) { x.act(); c.actId = x.id; }
}
// Anti pile-up. Every update has a number and the player's screen reports the newest one it got. If the connection
// freezes, stop sending: otherwise seconds of old updates queue up and ping snowballs into the thousands.
function gotSnap(c, n){
  const f = c.flight; let t0 = 0;
  while (f.length && f[0][0] <= n) t0 = f.shift()[1];
  if (t0) { const r = performance.now() - t0; c.snapRtt = c.snapRtt ? c.snapRtt + (Math.min(r, 1500) - c.snapRtt) * 0.1 : r; }
}
function backedUp(c){
  if (!c.v2 || !c.flight.length) return false;
  const t = performance.now(), limit = Math.max(300, Math.min(1000, (c.snapRtt || 250) * 2 + 100));
  if (t - c.flight[0][1] < limit) return false;
  return t - c.lastSnap < 2000;   // one probe every 2 seconds, in case the receipt itself got lost
}
function queueAct(c, id, fn){
  id = Math.max(0, Math.floor(+id || 0));
  if (c.inputQ.some(x => !x.act)) c.inputQ.push({act:fn, id});   // moves sent before it still waiting: do it after them
  else { fn(); if (id) c.actId = id; }
}
// fair dice: the operating system's secure random numbers (uniform 0..1)
const fairRandom = () => crypto.randomBytes(6).readUIntBE(0, 6) / 2 ** 48;   // 0 <= x < 1
// ONE roll per break: each tank gets exactly its % of the 0-100 line, the rest is "nothing" (chances: boxItems in core.js)
function rollOne(list){
  let x = fairRandom() * 100;
  for (const it of list) { if (x < it.chance) return it; x -= it.chance; }
  return null;
}
// real results of every drop roll, kept in the data folder: breaks and wins per tank
const STATS_FILE = path.join(DATA_DIR, 'drop-stats.json');
let dropStats = {}; try { dropStats = JSON.parse(fs.readFileSync(STATS_FILE, 'utf8')) || {}; } catch {}
let statsTimer = null;
function noteRoll(src, name, list, won){
  const st = dropStats[src] = dropStats[src] || {name, rolls:0, wins:{}, odds:{}};
  st.name = name; st.rolls++;
  for (const it of list) st.odds[it.cls] = it.chance;
  if (won) st.wins[won.cls] = (st.wins[won.cls] || 0) + 1;
  if (!statsTimer) statsTimer = setTimeout(() => { statsTimer = null; try { fs.mkdirSync(DATA_DIR, {recursive:true}); fs.writeFileSync(STATS_FILE, JSON.stringify(dropStats)); } catch (e) { console.error('Could not save drop stats:', e.message); } }, 5000);
}
const inCombat = c => !!(c.tank && c.tank.alive && c.room.w.gameTime < c.tank.combatUntil);
function saveRun(c, urgent){
  if (c.room && c.room.plaza) return;   // walking around the Plaza never touches your battle run
  const a = db.accounts[c.acct], t = c.tank;
  if (!a || !t || !t.alive) return;
  a.run = {score:t.score, kills:t.kills, time:c.room.w.gameTime - t.born, savedAt:now()};
  markAcct(c.acct, urgent);
}
function removeTank(c){
  const t = c.tank;
  if (t && t.alive) { t.alive = false; t.dead = true; for (const m of t.mines) m.dead = true; }
  c.tank = null;
}
function spawn(c, fresh, roomId, maze, pickTeam){
  const a = db.accounts[c.acct]; if (!a) return;
  const want = rooms.find(r => r.id === roomId), prevRoom = c.room;
  const room = c.room = maze || (want && want.maze) ? pickMaze(want, pickTeam) : pickRoom(want || c.room), w = room.w;
  if (fresh) a.run = null;
  const run = !fresh && a.run ? a.run : null;
  const skin = REF.SKIN_BY_ID[a.skin] || REF.SKIN_BY_ID.sky;
  const t = w.newTank(a.name, false, skin.base);
  t.skinId = skin.id; t.acctKey = c.acct; t.client = c; t.owned = a.tanks; t.caps = a.statCaps; t.xtra = a.xtra || 0;
  // load this player's next input (called by the game once per input step)
  t.nextInput = () => { const inp = nextIn(c); if (!inp) return; t.input.x = inp[1]; t.input.y = inp[2]; t.angle = inp[3]; t.firing = !!(inp[4] & 1); t.alt = !!(inp[4] & 2); if (inp[5] || inp[6]) { t.aimX = inp[5]; t.aimY = inp[6]; } c.ack = inp[0]; };   // alt + aim: where drones are sent
  t.score = w.lvlScore(Math.max(1, Math.min(60, Math.round(w.RULES.startLevel))));
  if (run) { t.score = Math.max(t.score, +run.score || 0); t.kills = +run.kills || 0; t.born = w.gameTime - (+run.time || 0); }
  else a.games++;
  if (+a.giftExp > 0) { t.score += +a.giftExp; a.giftExp = 0; }   // admin-gifted EXP
  w.refreshTank(t); t.hp = t.maxHp;
  if (room.maze) {
    const n = room.teamSeats();
    if (pickTeam) c.team = n[pickTeam] < REF.MAZE_TEAM ? pickTeam : 3 - pickTeam;   // the team you picked (the other one if yours is full of real players)
    else if (!(c.team && c.inGame && prevRoom === room)) c.team = n[1] <= n[2] ? 1 : 2;   // a respawn keeps your team
    t.mteam = c.team; t.color = REF.TEAM_COL[c.team];
  } else c.team = 0;
  w.placeTank(t);
  w.tanks.push(t);
  c.tank = t; c.inGame = true; c.inputQ = []; c.deathPos = null; c.deathScore = 0;
  c.qScore = t.score; c.qLevel = 0;   // quests count EXP from here on
  if (!run || run.afterDeath) c.qLife = {};   // a new life: "in one life" quests start again
  if (!run) questEvent(c, 'games', 1, t.cls);
  markAcct(c.acct);
  heartbeatSoon();
  c.send({t:'joined', uid:t.uid, room:room.id, maze:room.maze, team:c.team, priv:room.priv ? room.ownerName : '', welcome:room.maze ? `🧱 MAZE · you are on the ${REF.TEAM_NAME[c.team].toUpperCase()} team · Lvl ${t.level}` : run ? (run.afterDeath ? `Back at Lvl ${t.level} · pick a tank & build` : `Welcome back! Lvl ${t.level} · pick a tank & build`) : ''});
  sendChatLog(c);
  c.sendAcct();
}
function leaveGame(c, why){
  if (c.trade && c.trade.bot) endTrade(c.trade, 'You left the Plaza, so the trade was cancelled.');
  if (c.room && c.room.plaza) { returnListings(c); dropBids(c.acct); dropBooth(c.room, c.acct); }   // your unsold items come back to you
  if (c.tank && c.tank.alive) {
    if (why === 'leave' && inCombat(c)) return false;
    if (inCombat(c)) {   // left mid-fight: counts like dying (you keep the usual share of your levels)
      const a = db.accounts[c.acct], kept = c.room.w.keptLevel(c.tank.level);
      if (a) { a.run = kept > 1 ? {score:c.room.w.lvlScore(kept), kills:0, time:0, savedAt:now(), afterDeath:true} : null; markAcct(c.acct, true); }
    }
    else saveRun(c, true);
    removeTank(c);
  }
  c.inGame = false; c.deathScore = 0;
  if (c.room && c.room.plaza && why !== 'disconnect') c.room = rooms[0];   // back in the menu you watch a normal arena again
  if (c.room && c.room.maze && why !== 'disconnect') { c.room = rooms[0]; c.send({t:'watching', room:c.room.id, maze:0}); }
  c.team = 0;
  return true;
}
function broadcastCustom(except){
  const full = {t:'custom', full:true, data:db.custom};
  const pub = {t:'custom', data:REF.publicCustom(db.custom)};
  for (const c of clients) if (c !== except) c.send(c.admin ? full : pub);
}
function applyCustom(data, from){
  const oldLive = JSON.stringify(REF.publicCustom(db.custom));
  db.custom = REF.cleanCustom(data, true);
  markShared();
  const live = JSON.stringify(REF.publicCustom(db.custom));
  if (live !== oldLive) {
    for (const r of rooms) r.w.setCustom(db.custom, false);
    REF.setCustom(db.custom, false);
    broadcastCustom(from);
  } else for (const c of clients) if (c !== from && c.admin) c.send({t:'custom', full:true, data:db.custom});
}
function applyRulesAll(data){
  db.rules = REF.cleanRules(data);
  markShared();
  REF.applyRules(db.rules);
  for (const r of rooms) { r.w.applyRules(db.rules); if (r.crew) r.crew.fit(); }
  for (const c of clients) c.send({t:'rules', data:db.rules});
}

function onConnect(sock){
  const c = {sock, acct:null, admin:false, room:rooms[0], tank:null, inGame:false, inputQ:[], ack:0, spec:null, specT:0,
    deathPos:null, deathScore:0, v2:false, flight:[], snapN:0, snapRtt:0, lastSnap:0, seenS:null, seenRoom:null, boardKey:'', boardN:0, msgN:0, msgT:now(), authFails:0, local:false};
  c.send = m => { if (sock.open) sock.send(JSON.stringify(m)); };
  c.sendAcct = () => {
    const a = c.acct && db.accounts[c.acct]; if (!a) return;
    const full = publicAcct(a), was = c.acctWas && c.acctWas.key === c.acct ? c.acctWas.v : null, v = {}, d = {};
    let n = 0;
    for (const k in full) { v[k] = JSON.stringify(full[k]); if (!was || was[k] !== v[k]) { d[k] = full[k]; n++; } }
    c.acctWas = {key:c.acct, v};
    if (!c.v2 || !was) c.send({t:'acct', a:full}); else if (n) c.send({t:'acct', d});
  };
  clients.add(c);
  c.send({t:'hello', rules:db.rules, custom:REF.publicCustom(db.custom), build:BUILD, srv:SERVER.id, net:2});
  sock.onclose = () => { leaveGame(c, 'disconnect'); if (c.trade) endTrade(c.trade, 'The other player left, so the trade was cancelled.'); clients.delete(c); };
  sock.onmessage = raw => {
    // flood protection
    const t = now();
    if (t - c.msgT > 1000) { c.msgT = t; c.msgN = 0; }
    if (++c.msgN > 1200) { sock.close(1008); return; }
    let m; try { m = JSON.parse(raw); } catch (e) { return; }
    try { handle(c, m); } catch (e) { console.error('message error:', e); }
  };
}
async function loginAs(c, key, token){
  // one connection per account on this server: an older one gets logged out
  for (const o of clients) if (o !== c && o.acct === key) { o.send({t:'kicked', msg:'You logged in somewhere else.'}); leaveGame(o, 'disconnect'); if (o.trade) endTrade(o.trade, 'Trade cancelled.'); o.acct = null; o.admin = false; }
  await claimAccount(key);   // and on other servers it will be logged out at their next save
  if (!token) token = await newSession(key);
  const a = db.accounts[key];
  if (!a || !c.sock.open) return;
  c.acct = key; c.admin = key === ADMIN_KEY;
  if (c.admin && !a.skins.includes('admin')) { a.skins.push('admin'); markAcct(key, true); }   // the Admin skin is yours, always
  recoverOnSale(key);
  heartbeatSoon();
  c.send({t:'auth', ok:true, token, key, name:a.name, admin:c.admin, shop:PAY.MODE, acct:publicAcct(a), server:SERVER.id});
  c.send({t:'rap', data:rapTable()});
  if (c.admin) c.send({t:'custom', full:true, data:db.custom});
  c.onlineAt = now();   // @everyone gifts sent before this are not for them
  checkGifts(c);
  checkOrders(c, true);
}
async function handleAuth(c, m){
  if (c.authBusy) return;
  c.authBusy = true;
  try {
    if (m.t === 'resume') {
      const key = await readSession(m.token);
      const a = key && await getAccount(key);
      if (!a) return c.send({t:'auth', ok:false, msg:'', silent:true});
      return await loginAs(c, key, String(m.token));
    }
    const name = String(m.name || '').trim().replace(/^@+/, ''), pass = String(m.pass || ''), key = name.toLowerCase();
    const f = fails[key];
    if (f && f.until > now()) return c.send({t:'auth', ok:false, msg:'Too many wrong tries. Wait a few minutes.'});
    if (c.authFails > 12) return c.send({t:'auth', ok:false, msg:'Too many tries. Reload the page.'});
    if (m.t === 'signup') {
      if (!/^[A-Za-z0-9_]{3,16}$/.test(name)) return c.send({t:'auth', ok:false, msg:'Username must be 3-16 letters, numbers or _'});
      if (pass.length < 4 || pass.length > 64) return c.send({t:'auth', ok:false, msg:'Passcode must be 4-64 characters'});
      const salt = crypto.randomBytes(16).toString('hex');
      const acc = fixAccount({name, salt, hash:hashPass(pass, salt), created:now(), giftSeen:now()});
      if (key === ADMIN_KEY || !(await createAccount(key, acc))) return c.send({t:'auth', ok:false, msg:'That username is already taken'});
      return await loginAs(c, key);
    }
    const acc = await getAccount(key);
    if (!acc || !acc.hash || !checkPass(acc, pass)) {
      c.authFails++;
      const ff = fails[key] || (fails[key] = {n:0, until:0}); ff.n++;
      if (ff.n >= 8) { ff.n = 0; ff.until = now() + 5 * 60000; }
      return c.send({t:'auth', ok:false, msg:'Wrong username or passcode'});
    }
    delete fails[key];
    return await loginAs(c, key);
  } catch (e) {
    console.error('login problem:', e.message);
    c.send({t:'auth', ok:false, msg:'The server could not reach the save database. Try again in a moment.'});
  } finally { c.authBusy = false; }
}
const num = (v, lo, hi) => { v = +v; return isFinite(v) ? Math.max(lo, Math.min(hi, v)) : 0; };

// ======================================================================
//  TRADING  (players on the same server, and trader bots: coins, gems, skins and tradeable tanks)
//  Both players lock their offer, wait 3 seconds, then both confirm. Any change unlocks both.
//  Everything is checked again at the moment of the swap.
// ======================================================================
const trades = new Map();
let tradeSeq = 0;
const TRADE_WAIT = 3000, TRADE_MAX_ITEMS = 30;
const emptyOffer = () => ({coins:0, gems:0, skins:[], tanks:[]});
// a player's account, or a trader bot's purse and stock (same shape)
const isBotKey = key => typeof key === 'string' && key.startsWith('bot:');
function botOf(key){ for (const r of rooms) if (r.crew) { const b = r.crew.byKey(key); if (b) return b; } return null; }
function partyOf(key){ if (!isBotKey(key)) return db.accounts[key] || null; const b = botOf(key); return b ? b.st : null; }
const sideOf = (tr, c) => tr.a === c ? 'a' : tr.b === c ? 'b' : null;
const otherSide = s => s === 'a' ? 'b' : 'a';
const tradeableTank = k => REF.isBox(k) || !!(REF.CLASSES[k] && REF.CLASSES[k].trade && k[0] !== '_');
function tradeView(tr, side){
  const o = otherSide(side), me = tr[side], them = tr[o];
  const both = tr.lock.a && tr.lock.b;
  return {t:'trade', id:tr.id, rev:tr.rev || 0, bot:tr.bot ? botTradeInfo(tr) : null, them:{name:(partyOf(them.acct) || {}).name || '?', offer:tr.offer[o], lock:tr.lock[o], ok:tr.ok[o]},
    me:{offer:tr.offer[side], lock:tr.lock[side], ok:tr.ok[side]}, confirmIn:both ? Math.max(0, TRADE_WAIT - (now() - tr.lockedAt)) : -1};
}
// what the page shows about the bot you are trading with: its stock with prices, what it pays for your things, and what it says
function botTradeInfo(tr){
  const b = tr.bot, a = db.accounts[tr.a.acct], m = b.mem(tr.a.acct), pays = {};
  if (!a) return null;
  for (const k of b.crew.tradeables(a)) pays[k] = b.buyPrice(k, m.h, tr.a.acct);
  const look = {}; for (const k of new Set(Object.keys(pays).concat(b.items()))) { const l = brain.look(k); if (Math.abs(l[0]) >= 5) look[k] = l; }
  const n = {};
  for (const k of b.items()) n[k] = (n[k] || 0) + 1;
  return {key:b.key, name:b.def.name, style:b.def.style, say:tr.say || '', need:tr.need || 0, thinking:!!tr.answerAt, good:!!tr.good, coins:b.st.coins, gems:b.st.gems, skin:b.def.skin, wants:b.st.wants, hint:tr.hint || '', look,
    gemBuy:Math.round(b.gemBuy(m.h) * 1000) / 1000, gemSell:Math.round(b.gemSell(m.h) * 1000) / 1000, final:m.r >= b.def.rounds, want:tr.want, auto:tr.auto || [], pays,
    stock:Object.keys(n).map(k => ({key:k, n:n[k], p:b.sellPrice(k, m.h, tr.a.acct)}))};
}
function tradePush(tr){ for (const sd of ['a', 'b']) tr[sd].send(tradeView(tr, sd)); }
function endTrade(tr, msg, done){
  if (!trades.has(tr.id)) return;
  trades.delete(tr.id);
  for (const sd of ['a', 'b']) { const c = tr[sd]; if (c.trade === tr) c.trade = null; c.send({t:'tradeEnd', msg, done:!!done}); }
}
// what this account can really give right now (anything else is dropped)
function checkOffer(a, to, o){
  const out = emptyOffer(), why = [];
  out.coins = Math.floor(num(o && o.coins, 0, 1e12));
  if (out.coins > (a.coins || 0)) { why.push(`you only have ${(a.coins || 0).toLocaleString()} coins`); out.coins = a.coins || 0; }
  out.gems = Math.floor(num(o && o.gems, 0, 1e12));
  if (out.gems > a.gems) { why.push(`you only have ${a.gems} gems`); out.gems = a.gems; }
  for (const id of (o && Array.isArray(o.skins) ? o.skins : []).slice(0, TRADE_MAX_ITEMS)) {
    if (typeof id !== 'string' || !REF.SKIN_BY_ID[id] || out.skins.filter(x => x === id).length >= a.skins.filter(x => x === id).length) continue;   // as many copies as you own
    if (!REF.canTradeSkin(id)) { why.push(`the ${REF.SKIN_BY_ID[id].name} skin can't be traded`); continue; }
    out.skins.push(id);
  }
  for (const k of (o && Array.isArray(o.tanks) ? o.tanks : []).slice(0, TRADE_MAX_ITEMS)) {
    if (typeof k !== 'string') continue;
    const have = (a.tanks || []).filter(x => x === k).length, offered = out.tanks.filter(x => x === k).length;
    if (offered >= have) continue;   // can offer as many copies as you own
    if (!tradeableTank(k)) { why.push(`${(REF.CLASSES[k] || {}).name || 'that tank'} can't be traded`); continue; }
    out.tanks.push(k);
  }
  return {offer:out, why};
}
function sameOffer(x, y){ return (x.coins || 0) === (y.coins || 0) && x.gems === y.gems && x.skins.join() === y.skins.join() && x.tanks.join() === y.tanks.join(); }
function doTrade(tr){
  const A = partyOf(tr.a.acct), B = partyOf(tr.b.acct);
  if (!A || !B) return endTrade(tr, 'Trade cancelled.');
  const ca = checkOffer(A, B, tr.offer.a), cb = checkOffer(B, A, tr.offer.b);
  if (!sameOffer(ca.offer, tr.offer.a) || !sameOffer(cb.offer, tr.offer.b)) {
    // something changed (spent gems, opened a crate...): show the real offers and make both lock again
    tr.offer.a = ca.offer; tr.offer.b = cb.offer; tr.lock = {a:false, b:false}; tr.ok = {a:false, b:false};
    for (const sd of ['a', 'b']) tr[sd].send({t:'tradeMsg', ok:false, msg:'An item changed before the swap. Check the offers and lock again.'});
    if (tr.bot) tr.bot.answerSoon(tr);
    return tradePush(tr);
  }
  const give = (from, to, o) => {
    from.gems -= o.gems; to.gems += o.gems;
    if (o.coins) { from.coins -= o.coins; addCoins(to, o.coins); }
    for (const id of o.skins) { from.skins.splice(from.skins.indexOf(id), 1); to.skins.push(id); if (from.skin === id && !from.skins.includes(id)) from.skin = 'sky'; }
    for (const k of o.tanks) { from.tanks.splice(from.tanks.indexOf(k), 1); to.tanks.push(k); }
  };
  give(A, B, tr.offer.a); give(B, A, tr.offer.b);
  markAcct(tr.a.acct, true); markAcct(tr.b.acct, true);
  const desc = o => [o.coins ? o.coins + ' coins' : '', o.gems ? o.gems + ' gems' : '', ...o.skins, ...o.tanks].filter(Boolean).join(', ') || 'nothing';
  console.log(`Trade: ${A.name} gave [${desc(tr.offer.a)}] for ${B.name}'s [${desc(tr.offer.b)}]`);
  tr.a.sendAcct(); tr.b.sendAcct();
  const {bot, offer} = tr, acct = tr.a.acct;
  endTrade(tr, 'Trade complete! The items are in your account now.', true);
  if (bot) bot.dealDone(acct, offer.b, offer.a);
}
// (an account that never visited the Plaza still gets its starter coins)
function addCoins(a, n){ a.coins = (a.coins === undefined || a.coins === null ? db.rules.startCoins : a.coins) + n; }
function startTrade(a, b, bot){
  const tr = {id:++tradeSeq, a, b, bot:bot || null, offer:{a:emptyOffer(), b:emptyOffer()}, lock:{a:false, b:false}, ok:{a:false, b:false}, lockedAt:0};
  trades.set(tr.id, tr); a.trade = b.trade = tr;
  return tr;
}
function tradeLocked(tr){ if (tr.lock.a && tr.lock.b) { tr.lockedAt = now(); setTimeout(() => { if (trades.get(tr.id) === tr) tradePush(tr); }, TRADE_WAIT + 50); } }
// a trader bot puts down its side of the table (and locks it if it likes the deal)
function botAnswer(tr, next, ok){
  if (!trades.has(tr.id)) return;
  tr.rev = (tr.rev || 0) + 1;
  const was = tr.lock.a && tr.lock.b;
  if (!sameOffer(tr.offer.b, next)) { tr.offer.b = next; tr.lock.a = false; tr.ok = {a:false, b:false}; }
  tr.lock.b = !!ok;
  if (!was) tradeLocked(tr);
  tradePush(tr);
}
function handleTrade(c, a, m){
  const msg = (text, ok) => c.send({t:'tradeMsg', msg:text, ok:!!ok});
  const tr = c.trade, side = tr && sideOf(tr, c);
  switch (m.t) {
    case 'tradePlayers': {   // who you can trade with (logged in on this server)
      const seen = new Set(), list = [];
      for (const o of clients) {
        if (!o.acct || o === c || o.acct === c.acct || seen.has(o.acct) || !db.accounts[o.acct]) continue;
        seen.add(o.acct);
        list.push({name:db.accounts[o.acct].name, key:o.acct, playing:!!(o.tank && o.tank.alive), busy:!!o.trade});
      }
      list.sort((x, y) => x.name.localeCompare(y.name));
      return c.send({t:'tradePlayers', list:list.slice(0, 200)});
    }
    case 'tradeBot': {   // open a trade with one of the trader bots in this Plaza
      if (tr) return msg('Finish (or cancel) your current trade first.');
      const crew = c.room && c.room.crew, b = crew && c.tank && c.tank.alive && crew.byKey(String(m.key || ''));
      if (!b) return msg('Trader bots are only in the Trading Plaza.');
      if (!b.t) return msg(`${b.def.name} is out finding new stock. Back in a moment!`);
      if (b.client.trade) return msg(`${b.def.name} is busy with ${(db.accounts[b.client.trade.a.acct] || {name:'someone'}).name}. Try again soon.`);
      if ((b.sulk[c.acct] || 0) > crew.time) return msg(`${b.def.name} needs a little break from you. Try again soon.`);
      const t2 = startTrade(c, b.client, b);
      b.hello(t2, (Array.isArray(m.want) ? m.want : []).filter(k => typeof k === 'string' && /^[st]:/.test(k)).slice(0, 10));
      return tradePush(t2);
    }
    case 'tradeAccept':   // trader bots never change their side on their own, so one click is enough (m.rev = the offer you are looking at)
      if (!tr || !tr.bot) return;
      if (!tr.good || tr.answerAt || m.rev !== tr.rev) return tradePush(tr);
      return doTrade(tr);
    case 'tradeHaggle':
      if (!tr || !tr.bot || tr.answerAt || now() - (tr.haggledAt || 0) < 700) return;
      tr.haggledAt = now();
      return tr.bot.haggle(tr);
    case 'tradeAsk': {
      if (tr) return msg('Finish (or cancel) your current trade first.');
      const key = lc(String(m.name || '').trim().replace(/^@+/, ''));
      if (key === c.acct) return msg("You can't trade with yourself.");
      const o = [...clients].find(x => x.acct === key && x.sock.open);
      if (!o) return msg(`${m.name || 'That player'} is not on this server right now. You can only trade with players on the same server.`);
      if (o.trade) return msg(`${db.accounts[key].name} is already trading with someone.`);
      if (c.tradeAsked && c.tradeAsked.key === key && now() - c.tradeAsked.at < 5000) return msg('Request already sent. Wait for them to answer.');
      c.tradeAsked = {key, at:now()};
      o.send({t:'tradeInvite', from:a.name, key:c.acct});
      return msg(`Trade request sent to ${db.accounts[key].name}. Waiting for them to accept…`, true);
    }
    case 'tradeAnswer': {
      const key = lc(m.key || '');
      const o = [...clients].find(x => x.acct === key && x.tradeAsked && x.tradeAsked.key === c.acct && now() - x.tradeAsked.at < 120000);
      if (!o) return msg('That trade request ran out. Ask them to send it again.');
      o.tradeAsked = null;
      if (!m.ok) { o.send({t:'tradeMsg', ok:false, msg:`${a.name} declined your trade.`}); return; }
      if (tr || o.trade) return msg('One of you is already trading.');
      return tradePush(startTrade(o, c));
    }
    case 'tradeOffer': {
      if (!tr) return;
      const to = tr.bot ? {name:tr.bot.def.name, isBot:true, skins:[]} : db.accounts[tr[otherSide(side)].acct]; if (!to) return;
      const r = checkOffer(a, to, m);
      tr.offer[side] = r.offer; tr.lock = {a:false, b:false}; tr.ok = {a:false, b:false};
      if (tr.bot) { r.why.push(...tr.bot.setWant(tr, a, m.want || tr.want)); tr.bot.answerSoon(tr); }
      if (r.why.length) msg('Not added: ' + r.why.join(' · '));
      return tradePush(tr);
    }
    case 'tradeLock':
      if (!tr) return;
      tr.lock[side] = !!m.on; tr.ok = {a:false, b:false};
      if (tr.bot) tr.touched = tr.bot.crew.time;
      tradeLocked(tr);
      return tradePush(tr);
    case 'tradeConfirm':
      if (!tr) return;
      if (!(tr.lock.a && tr.lock.b)) return msg('Both players have to lock their offer first.');
      if (now() - tr.lockedAt < TRADE_WAIT) return msg('Take a moment to check the offer…');
      tr.ok[side] = true;
      if (tr.bot && tr.good && !tr.answerAt) tr.ok[otherSide(side)] = true;
      if (tr.ok.a && tr.ok.b) return doTrade(tr);
      return tradePush(tr);
    case 'tradeCancel':
      if (tr) endTrade(tr, `${a.name} cancelled the trade.`);
      return;
  }
}
// ======================================================================
//  TRADING PLAZA  (no fighting: walk around, press E to put an item on the ground with a price, others buy it with coins)
//  RAP = recent average price in coins, per item, shared by every server. Before anything sells it starts at the item's base price.
// ======================================================================
const PLAZA_SEATS = 100, MAX_LISTINGS = REF.BOOTH.slots;
const itemKey = (k, id) => (k === 's' ? 's:' : 't:') + id;
function rapOf(key){
  const r = db.rap[key], e = brain ? brain.est(key) : 0;   // never sold yet: what the traders think it is worth
  if (r && r.rap > 0) return Math.round(r.rap);
  if (e > 0) return Math.round(e);
  return key[0] === 's' ? REF.skinValue(key.slice(2)) : REF.tankValue(key.slice(2));
}
async function loadRap(){
  if (!useKv) return;
  const all = await kv(['HGETALL', P + 'rap']);
  if (Array.isArray(all)) for (let i = 0; i + 1 < all.length; i += 2) { try { db.rap[all[i]] = JSON.parse(all[i + 1]); } catch (e) {} }
}
const rapTable = () => { const out = {}; if (brain) for (const k of brain.keys()) { const v = Math.round(brain.est(k)); if (v !== brain.base(k)) out[k] = v; } for (const k in db.rap) if (db.rap[k] && db.rap[k].rap > 0) out[k] = Math.round(db.rap[k].rap); return out; };
// once a minute the normal prices move a little towards what things are really worth, so one silly sale is soon forgotten
setInterval(() => {
  if (!rooms.some(r => r.crew)) return;
  for (const k in db.rap) { const r = db.rap[k], e = brain.est(k); if (r && r.rap > 0 && e > 0) r.rap += (e - r.rap) * 0.02; }
  sendRapAll();
}, 60000).unref();
function sendRapAll(){ const m = {t:'rap', data:rapTable()}; for (const c of clients) if (c.acct) c.send(m); }
function recordSale(key, price){
  if (!brain.base(key)) return;   // no price yet: stays that way until the admin gives it one
  const r = db.rap[key] || {rap:0, n:0};
  const was = rapOf(key) || price;   // one sale moves the normal price a bit, never all the way
  r.rap = was * 0.8 + Math.min(was * 2, Math.max(was * 0.5, price)) * 0.2;
  r.n++; r.last = price; r.at = now();
  db.rap[key] = r;
  if (useKv) kv(['HSET', P + 'rap', key, JSON.stringify(r)]).catch(() => {}); else saveFile();
  sendRapAll();
}
// coins + what everything you own (and have on sale) is worth
// (only things that can be traded count: that is what the Inventory shows)
function invValue(key){
  const a = db.accounts[key]; if (!a) return 0;
  let v = a.coins || 0;
  for (const id of a.skins) if (REF.canTradeSkin(id)) v += rapOf('s:' + id);
  for (const k of a.tanks) if (tradeableTank(k)) v += rapOf('t:' + k);
  for (const r of rooms) if (r.plaza) for (const L of r.listings.values()) if (L.seller === key) v += rapOf(itemKey(L.k, L.item));
  return v;
}
const purseOf = t => t.trader ? t.trader.st.coins : t.client && db.accounts[t.client.acct] ? db.accounts[t.client.acct].coins || 0 : 0;
// what someone in the Plaza is worth (worked out once a second)
function plazaWorth(t, r){
  if (t.worthAt === undefined || r.tick - t.worthAt >= 60) { t.worthAt = r.tick; t.worthV = t.trader ? t.trader.worth() : t.client ? invValue(t.client.acct) : 0; }
  return t.worthV;
}
// ---- the trader bots: one crew per Plaza, saved so their coins and stock survive a restart
let supplyIs = null, supplyAt = 0;
function supply(){
  if (supplyIs && now() - supplyAt < 20000) return supplyIs;
  const n = {}, add = (k, id) => { const key = itemKey(k, id); n[key] = (n[key] || 0) + 1; }; let players = 0;
  for (const key in db.accounts) { const a = db.accounts[key]; if (a.skins.length > 1 || a.tanks.length) players++; a.skins.forEach(id => add('s', id)); a.tanks.forEach(id => add('t', id)); }
  for (const r of rooms) if (r.plaza) for (const L of r.listings.values()) add(L.k, L.item);
  for (const r of rooms) if (r.crew) for (const b of r.crew.bots) { b.st.skins.forEach(id => add('s', id)); b.st.tanks.forEach(id => add('t', id)); }
  supplyAt = now(); return supplyIs = {n, players};
}
let tradersDirty = false, tradersSaved = 0, brain = null, crewSaves = {}, sales = [];
const botCtx = {
  REF, rapOf, now, supply:() => supply(), rules:() => db.rules, account:key => db.accounts[key] || null, wealth:key => invValue(key), changed:() => { tradersDirty = true; },
  listItem:(r, key, k, id, price, x, y) => { const p = partyOf(key), L = p && listItem(r, key, p, k, id, price, x, y); if (L) sendListings(r); return L; },
  takeBack:(r, L) => { takeBack(r, L); sendListings(r); }, buyItem:(r, key, L) => buyItem(r, key, L), makeBid:(r, L, key, price) => makeBid(r, L, key, price),
  bidOpen:key => [...bids.values()].some(b => b.seller === key), busy:c => [...bids.values()].some(b => b.seller === c.acct),
  sendListings:r => sendListings(r), endTrade:(tr, msg) => endTrade(tr, msg), tradePush:tr => tradePush(tr), botAnswer,
  say:(r, uid, text, to) => { const m = {t:'say', u:uid, m:text}; for (const c of r.members()) c.send(to && c.acct === to ? {t:'say', u:uid, m:text, me:1} : m); },
  sendRoster:crew => { const m = {t:'traders', list:crew.roster()}; for (const c of crew.room.members()) c.send(m); },
  look:key => brain.look(key),
};
const PRICE_LIST = 2;   // a new list of base prices = everything starts again at those prices
function loadTraders(s){
  s = s && typeof s === 'object' ? s : {};
  if (s.priceList !== PRICE_LIST) {
    console.log('New base prices: old sale prices are forgotten');
    db.rap = {}; if (useKv) kv(['DEL', P + 'rap']).catch(() => {});
    s = {priceList:PRICE_LIST, slots:s.slots}; for (const k in s.slots || {}) for (const b of Object.values((s.slots[k] || {}).bots || {})) if (b) b.cost = {};
    tradersDirty = true;
  }
  brain = new Brain(botCtx, s); crewSaves = s.slots && typeof s.slots === 'object' ? s.slots : {}; sales = Array.isArray(s.sales) ? s.sales.slice(-30) : [];
}
function openCrew(r){
  let slot = 0; while (rooms.some(o => o.crew && o.crew.slot === slot)) slot++;
  r.crew = new Crew(botCtx, r, slot, brain, crewSaves[slot]);
}
function closeCrew(r){ crewSaves[r.crew.slot] = r.crew.save(); tradersDirty = true; r.crew = null; }
async function saveTraders(force){
  if (!brain || (!tradersDirty && !force) || (!force && now() - tradersSaved < 120000)) return;
  if (!tradersDirty) return;
  tradersDirty = false; tradersSaved = now();
  for (const r of rooms) if (r.crew) crewSaves[r.crew.slot] = r.crew.save();
  db.traders = {priceList:PRICE_LIST, know:brain.save(), ...brain.saveMore(), slots:crewSaves, sales};
  if (!useKv) return saveFile();
  await kv(['SET', P + 'traders:' + SERVER.id, JSON.stringify(db.traders)]).catch(e => { tradersDirty = true; console.error('Could not save the trader bots:', e.message); });
}
setInterval(() => saveTraders(false), 15000);
const listingView = r => [...r.listings.values()].map(L => ({id:L.id, x:L.x, y:L.y, k:L.k, item:L.item, price:L.price, seller:L.sellerName, sk:L.seller, bot:isBotKey(L.seller) ? 1 : 0}));
// your own booth: one each, anywhere there is room. The things you sell stand on it
const boothView = r => [...r.booths.values()].map(b => ({k:b.key, name:b.name, x:b.x, y:b.y, c:b.c, p:b.p, e:b.e}));
function sendBooths(r, only){ const m = {t:'booths', list:boothView(r)}; if (only) only.send(m); else for (const c of r.members()) c.send(m); }
const boothsTaken = (r, but) => [...r.booths.values()].filter(b => b.key !== but).concat(r.crew ? r.crew.bots.filter(b => b.t && b.stall >= 0).map(b => Object.assign({stall:1}, REF.STALLS[b.stall])) : []);
function putBooth(r, key, a, x, y, style){
  const why = REF.boothBlocked(x, y, boothsTaken(r, key)); if (why) return why;
  const b = Object.assign({key, name:a.name, x:Math.round(x), y:Math.round(y)}, REF.cleanBooth(style || a.booth));
  r.booths.set(key, b); a.booth = {c:b.c, p:b.p, e:b.e, x:b.x, y:b.y, on:true}; markAcct(key, true);
  let moved = false; for (const L of r.listings.values()) if (L.seller === key) { const s = REF.boothSlot(b, L.slot || 0); L.x = s.x; L.y = s.y; moved = true; }
  sendBooths(r); if (moved) sendListings(r);
  return '';
}
// selling without a booth: it goes up by itself, as close to you as possible
function autoBooth(r, key, a, t){
  for (let i = 0; i < 260; i++) { const an = i * 2.4, d = i ? 60 + Math.sqrt(i) * 95 : 0; if (!putBooth(r, key, a, t.x + Math.cos(an) * d, t.y + Math.sin(an) * d)) return r.booths.get(key); }
  return null;
}
function dropBooth(r, key){ if (r.booths.delete(key)) sendBooths(r); }
function sendListings(r, only){ const m = {t:'listings', list:listingView(r)}; if (only) only.send(m); else for (const c of r.members()) c.send(m); }
let listingSeq = 0;
function pickPlaza(){
  for (const r of rooms) if (r.plaza && r.seats() < PLAZA_SEATS) return r;
  const r = new Room({plaza:true}); rooms.push(r); console.log('Opened Trading Plaza', r.id); return r;
}
function spawnPlaza(c){
  const a = db.accounts[c.acct]; if (!a) return;
  if (c.tank && c.tank.alive) leaveGame(c, 'disconnect');
  const room = c.room = pickPlaza(), w = room.w;
  const first = a.coins === undefined || a.coins === null;
  if (first) a.coins = db.rules.startCoins;
  const skin = REF.SKIN_BY_ID[a.skin] || REF.SKIN_BY_ID.sky;
  const t = w.newTank(a.name, false, skin.base);
  t.skinId = skin.id; t.acctKey = c.acct; t.client = c; t.owned = a.tanks; t.caps = a.statCaps; t.xtra = a.xtra || 0; t.shield = 0;
  t.nextInput = () => { const inp = nextIn(c); if (!inp) return; t.input.x = inp[1]; t.input.y = inp[2]; t.angle = inp[3]; t.firing = false; c.ack = inp[0]; };
  w.setPlaza(true); w.placeTank(t); w.refreshTank(t); t.hp = t.maxHp;
  if (a.booth && a.booth.on) { const ho = {x:t.x, y:t.y}; if (!putBooth(room, c.acct, a, a.booth.x, a.booth.y) || autoBooth(room, c.acct, a, {x:a.booth.x, y:a.booth.y})) { const b = room.booths.get(c.acct); t.x = b.x; t.y = b.y; } else { t.x = ho.x; t.y = ho.y; } }   // your booth is back where you left it
  w.tanks.push(t);
  c.tank = t; c.inGame = true; c.inputQ = []; c.deathPos = null; c.local = false;
  markAcct(c.acct, first);
  heartbeatSoon();
  c.send({t:'joined', uid:t.uid, room:room.id, plaza:true, welcome:first ? `Welcome to the Trading Plaza! Here are ${db.rules.startCoins} coins to start.` : 'Welcome back to the Trading Plaza!'});
  sendChatLog(c);
  c.send({t:'rap', data:rapTable()});
  sendListings(room, c); sendBooths(room, c);
  if (room.crew) c.send({t:'traders', list:room.crew.roster()});
  c.sendAcct();
}
function giveItem(a, k, id){ if (k === 's') a.skins.push(id); else a.tanks.push(id); }
function takeItem(a, k, id){
  const L = k === 's' ? a.skins : a.tanks, i = L.indexOf(id);
  if (i < 0) return false;
  L.splice(i, 1);
  if (k === 's' && a.skin === id && !a.skins.includes(id)) a.skin = 'sky';
  return true;
}
function returnListings(c){
  const r = c.room; if (!r || !r.plaza) return;
  const a = db.accounts[c.acct]; let n = 0;
  for (const L of [...r.listings.values()]) if (L.seller === c.acct) { if (a) takeBack(r, L); else r.listings.delete(L.id); n++; }
  if (n) { if (a) markAcct(c.acct, true); sendListings(r); }
}
// put something on the ground with a price (moved a little so items don't sit on top of each other)
function listItem(r, key, a, k, id, price, x0, y0, slot){
  let x = x0, y = y0;
  for (let tries = 0; slot === undefined && tries < 12 && [...r.listings.values()].some(L => Math.hypot(L.x - x, L.y - y) < 80); tries++) { const an = tries * 2.4; x = x0 + Math.cos(an) * 80 * (1 + tries / 4); y = y0 + Math.sin(an) * 80 * (1 + tries / 4); }
  const lo = REF.CX - REF.PLAZA_HALF + 40, hi = REF.CX + REF.PLAZA_HALF - 40;
  x = Math.max(lo, Math.min(hi, x)); y = Math.max(lo, Math.min(hi, y));
  if (!takeItem(a, k, id)) return null;
  const L = {id:++listingSeq, seller:key, sellerName:a.name, k, item:id, price, x:Math.round(x), y:Math.round(y), slot};
  if (!isBotKey(key)) (a.onSale = a.onSale || []).push({k, id, sv:SERVER.id, at:now()});
  r.listings.set(L.id, L);
  markAcct(key, true);
  return L;
}
function offSale(a, L){ if (!a || !a.onSale) return; const i = a.onSale.findIndex(x => x.k === L.k && x.id === L.item); if (i >= 0) a.onSale.splice(i, 1); }
function takeBack(r, L){
  if (!r.listings.delete(L.id)) return;
  const a = partyOf(L.seller); if (!a) return;
  giveItem(a, L.k, L.item, isBotKey(L.seller)); offSale(a, L); markAcct(L.seller, true);
}
// after a crash the ground is empty but the account still remembers what was on it: hand it back at the next login
function recoverOnSale(key){
  const a = db.accounts[key]; if (!a || !a.onSale || !a.onSale.length) return;
  const back = a.onSale.filter(x => x.sv === SERVER.id || now() - (+x.at || 0) > 30 * 60000); if (!back.length) return;
  for (const x of back) giveItem(a, x.k, x.id);
  a.onSale = a.onSale.filter(x => !back.includes(x)); markAcct(key, true);
}
const itemLabel = (k, id) => k === 's' ? (REF.SKIN_BY_ID[id] || {name:'?'}).name : (REF.CLASSES[id] || (REF.isBox(id) && REF.SHAPE[id]) || {name:'?'}).name;
// buy something off the ground (players and trader bots). price = an agreed lower price
function buyItem(r, key, L, price){
  const no = msg => ({ok:false, msg}), a = partyOf(key), seller = partyOf(L.seller), bot = isBotKey(key), sBot = isBotKey(L.seller);
  if (r.listings.get(L.id) !== L) return no('That item is gone (someone bought it, or it was taken back).');
  if (!a || !seller) return no('The seller left.');
  if (L.seller === key) return no("That's your own item.");
  if (price === undefined || price > L.price) price = L.price;
  if ((a.coins || 0) < price) return no(`You need ${(price - (a.coins || 0)).toLocaleString()} more coins.`);
  a.coins -= price; addCoins(seller, price);
  r.listings.delete(L.id); offSale(seller, L); giveItem(a, L.k, L.item, bot);
  markAcct(key, true); markAcct(L.seller, true);
  const name = itemLabel(L.k, L.item), ik = itemKey(L.k, L.item), n = price.toLocaleString();
  if (!bot || !sBot) recordSale(ik, price);   // two bots trading with each other never moves the real prices
  if (!bot && !sBot) brain.sale(ik, price, L.seller, key, now());
  sales.push({b:a.name, s:seller.name, k:L.k, item:L.item, p:price, at:now()}); if (sales.length > 30) sales.shift();
  console.log(`Plaza: ${a.name} bought ${name} from ${seller.name} for ${price} coins`);
  if (sBot) { const b = botOf(L.seller); if (b) b.sold(ik, price, key, !bot); }
  else if (bot) brain.demand(ik, -0.02);
  for (const o of clients) {
    if (o.acct === L.seller) { o.sendAcct(); o.send({t:'feed', m:`🪙 ${a.name} bought your ${name} for ${n} coins!`, c:'#ffd166'}); }
    else if (o.acct === key) o.sendAcct();
    else if (o.room === r && !(bot && sBot)) o.send({t:'feed', m:`🪙 ${a.name} bought ${name} for ${n} coins`, c:'#cfd8e3'});
  }
  sendListings(r);
  return {ok:true, msg:`You bought ${name} for ${n} coins!`};
}
// ---- offers under the asking price: the seller gets a pop-up and can say yes or no
const bids = new Map();
let bidSeq = 0;
function makeBid(r, L, key, price){
  const s = [...clients].find(o => o.acct === L.seller && o.room === r), a = partyOf(key);
  if (!s || s.trade || !a || [...bids.values()].some(b => b.seller === L.seller)) return false;
  const b = {id:++bidSeq, r, L, key, price, seller:L.seller, ask:L.price};
  bids.set(b.id, b);
  setTimeout(() => { if (bids.delete(b.id)) { s.send({t:'bidEnd', id:b.id}); tellBidder(b, false, `${L.sellerName} didn't answer your offer.`); } }, 25000);
  s.send({t:'bid', id:b.id, from:a.name, bot:isBotKey(key) ? 1 : 0, k:L.k, item:L.item, price, ask:L.price});
  return true;
}
function tellBidder(b, ok, msg){
  if (isBotKey(b.key)) { const t = botOf(b.key); if (t) t.say(ok ? 'Yes! Thank you! 🤝' : 'No? Fair enough.'); return; }
  for (const o of clients) if (o.acct === b.key) o.send({t:'plazaMsg', ok, msg});
}
function dropBids(key){ for (const b of [...bids.values()]) if (b.seller === key || b.key === key) { bids.delete(b.id); for (const o of clients) if (o.acct === b.seller) o.send({t:'bidEnd', id:b.id}); if (b.seller === key) tellBidder(b, false, 'The seller left.'); } }
function answerBid(c, m){
  const b = bids.get(+m.id); if (!b || b.seller !== c.acct) return c.send({t:'plazaMsg', ok:false, msg:'That offer ran out.'});
  bids.delete(b.id);
  if (!m.ok) return tellBidder(b, false, `${b.L.sellerName} said no to your offer.`);
  const r = b.r.listings.get(b.L.id) === b.L ? buyItem(b.r, b.key, b.L, b.price) : {ok:false, msg:'That item is gone.'};
  if (!r.ok) { c.send({t:'plazaMsg', ok:false, msg:'The deal fell through: they can\'t buy it any more.'}); return tellBidder(b, false, r.msg); }
  tellBidder(b, true, r.msg);
}
function handlePlaza(c, a, m){
  const r = c.room, t = c.tank, reply = (ok, text) => c.send({t:'plazaMsg', ok, msg:text});
  if (!r || !r.plaza || !t || !t.alive) return reply(false, 'You have to be in the Trading Plaza.');
  if (m.t === 'sell') {
    const k = m.k === 't' ? 't' : 's', id = String(m.item || ''), price = Math.floor(+m.price);
    if (!(price >= 1 && price <= 1e9)) return reply(false, 'Pick a price between 1 and 1,000,000,000 coins.');
    if (k === 's' ? (!REF.canTradeSkin(id) || !a.skins.includes(id)) : (!a.tanks.includes(id) || !tradeableTank(id))) return reply(false, "You can't sell that.");
    const mine = [...r.listings.values()].filter(L => L.seller === c.acct), had = r.booths.get(c.acct);
    if (mine.length >= MAX_LISTINGS) return reply(false, `Your booth is full (${MAX_LISTINGS} items). Take something back first.`);
    const booth = had || autoBooth(r, c.acct, a, t); if (!booth) return reply(false, 'There is no room for your booth here. Walk to an empty spot and try again.');
    let slot = 0; while (mine.some(L => L.slot === slot)) slot++;
    const s = REF.boothSlot(booth, slot);
    if (!listItem(r, c.acct, a, k, id, price, s.x, s.y, slot)) return reply(false, "You can't sell that.");
    c.sendAcct(); sendListings(r);
    return reply(true, (had ? '' : 'Your booth is up! ') + 'Your item is on it for ' + price.toLocaleString() + ' coins. You get the coins as soon as someone buys it.');
  }
  if (m.t === 'booth') {
    if (m.act === 'remove') {
      const n = [...r.listings.values()].filter(L => L.seller === c.acct).length; returnListings(c); if (a.booth) a.booth.on = false; markAcct(c.acct, true); dropBooth(r, c.acct); c.sendAcct();
      return reply(true, n ? 'Booth packed up. Your items are back in your inventory.' : 'Booth packed up.');
    }
    if (m.act === 'style') {   // new colours, same place
      const b = r.booths.get(c.acct), st = REF.cleanBooth(m); a.booth = Object.assign({on:false, x:0, y:0}, a.booth, st); markAcct(c.acct, true);
      if (b) { Object.assign(b, st); sendBooths(r); }
      return c.sendAcct();
    }
    const had = r.booths.has(c.acct), why = putBooth(r, c.acct, a, t.x, t.y, m); c.sendAcct();
    return reply(!why, why ? why + '. Drive to a spot with more room.' : had ? 'Booth moved here!' : 'Your booth is up! Press E to put something on it.');
  }
  // "what is this worth right now?" and "sell it to a trader right now"
  if (m.t === 'quote' || m.t === 'sellNow') {
    const k = m.k === 't' ? 't' : 's', id = String(m.item || ''), key = itemKey(k, id);
    if (!r.crew || (k === 's' ? (!REF.canTradeSkin(id) || !a.skins.includes(id)) : (!a.tanks.includes(id) || !tradeableTank(id)))) return reply(false, "You can't sell that.");
    if (m.t === 'sellNow') {
      if (c.trade) return reply(false, 'Finish your trade first.');
      const b = r.crew.byKey(String(m.bot || '')), p = b ? b.quote(key, c.acct) : 0;
      if (p >= Math.floor(+m.price) && p > 0 && takeItem(a, k, id)) {
        addCoins(a, p); b.bought(key, p, c.acct); markAcct(c.acct, true);
        sales.push({b:b.def.name, s:a.name, k, item:id, p, at:now()}); if (sales.length > 30) sales.shift();
        console.log(`Plaza: ${b.def.name} bought ${itemLabel(k, id)} straight from ${a.name} for ${p} coins`);
        c.sendAcct(); return reply(true, `Sold! ${b.def.name} paid you ${p.toLocaleString()} coins for your ${itemLabel(k, id)}.`);
      }
      reply(false, 'That trader changed their mind. Here is the newest price.');
    }
    const best = r.crew.bestBuyer(key, c.acct), low = [...r.listings.values()].filter(L => itemKey(L.k, L.item) === key && L.seller !== c.acct).sort((x, y) => x.price - y.price)[0];
    return c.send({t:'quote', key, best:best ? {key:best.bot.key, name:best.bot.def.name, skin:best.bot.def.skin, price:best.price} : null, look:brain.look(key), low:low ? low.price : 0});
  }
  const L = r.listings.get(+m.id);
  if (!L) return reply(false, 'That item is gone (someone bought it, or it was taken back).');
  if (m.t === 'unlist') {
    if (L.seller !== c.acct) return;
    takeBack(r, L); c.sendAcct(); sendListings(r);
    return reply(true, 'Item taken back.');
  }
  if (m.t === 'buy') {
    const res = buyItem(r, c.acct, L);
    return reply(res.ok, res.msg);
  }
  if (m.t === 'bidMake') {   // offer less than the asking price
    const price = Math.floor(+m.price);
    if (L.seller === c.acct || !(price >= 1)) return;
    if (price >= L.price) return reply(false, `They only ask ${L.price.toLocaleString()}. Just buy it!`);
    if ((a.coins || 0) < price) return reply(false, "You don't have that many coins.");
    if (now() - (c.bidAt || 0) < 1500) return reply(false, 'Give them a second to think.');
    c.bidAt = now();
    if (isBotKey(L.seller)) {
      const b = botOf(L.seller); if (!b) return reply(false, 'The seller left.');
      const ans = b.bid(c.acct, L, price);
      if (!ans.ok) return c.send({t:'plazaMsg', ok:false, msg:ans.msg, counter:ans.counter || 0, id:L.id});
      const res = buyItem(r, c.acct, L, price);
      return reply(res.ok, res.msg);
    }
    return makeBid(r, L, c.acct, price) ? c.send({t:'plazaMsg', ok:true, wait:1, msg:`Offer sent to ${L.sellerName}. Waiting for an answer…`}) : reply(false, `${L.sellerName} is busy right now. Try again in a moment.`);
  }
}
// stat caps past 7, bought with coins
function buyCap(c, a, k){
  const reply = (ok, text) => c.send({t:'buyCap', ok, msg:text});
  if (!REF.STATS.some(st => st.key === k)) return;
  if (a.coins === undefined || a.coins === null) return reply(false, `Visit the Trading Plaza once to get your first ${db.rules.startCoins} coins.`);
  const cur = Math.max(REF.MAXSTAT, a.statCaps[k] || REF.MAXSTAT);
  if (cur >= REF.STAT_CAP_MAX) return reply(false, 'That stat is already at the highest cap.');
  const cost = REF.capCost(cur);
  if (a.coins < cost) return reply(false, `You need ${(cost - a.coins).toLocaleString()} more coins.`);
  a.coins -= cost; a.statCaps[k] = cur + 1;
  markAcct(c.acct, true);
  const st = REF.STATS.find(x => x.key === k);
  console.log(`Caps: ${a.name} raised ${st.name} to ${cur + 1} for ${cost} coins`);
  reply(true, `${st.name} can now go up to ${cur + 1}!`);
  c.sendAcct();
}
// Tank Shop: tanks the admin put in the shop (Tank Lab), paid with gems
function buyTank(c, a, k){
  const C = REF.CLASSES[k], reply = (ok, text) => c.send({t:'buyTank', ok, msg:text, cls:k});
  if (!C || k[0] === '_' || !C.shop) return reply(false, 'That tank is not in the shop.');
  if (C.allow && !C.allow.includes(c.acct) && c.acct !== ADMIN_KEY) return reply(false, 'That tank is private.');
  if (a.gems < C.shop.price) return reply(false, `You need ${C.shop.price - a.gems} more gems.`);
  a.gems -= C.shop.price; a.tanks.push(k);
  markAcct(c.acct, true);
  console.log(`Shop: ${a.name} bought ${C.name} for ${C.shop.price} gems`);
  reply(true, `You bought ${C.name}! It shows up in your upgrade choices from Lvl ${C.tier}${C.anyParent ? ' (from any tank)' : PARENT_NAME(k)}.`);
  c.sendAcct();
}
// ======================================================================
//  SERVER CHAT  (everyone on this server; a private arena has its own chat)
// ======================================================================
let chatLog = [];   // the last messages, for people who just joined
const chatTell = (c, m) => c.send({t:'chatMsg', m});
const muteText = ms => ms >= 86400000 ? Math.round(ms / 86400000) + ' day(s)' : ms >= 3600000 ? Math.round(ms / 3600000) + ' hour(s)' : Math.max(1, Math.ceil(ms / 60000)) + ' minute(s)';
const chatRoom = c => c.room && c.room.priv ? c.room.id : 0;   // 0 = the whole server
function chatSay(c, a, m){
  if (!db.rules.chat) return chatTell(c, 'Chat is turned off right now.');
  if (!c.inGame || !c.room) return;
  if ((a.muteUntil || 0) > now()) return chatTell(c, `You can't chat for another ${muteText(a.muteUntil - now())}.`);
  const T = now(), log = c.chatAt = (c.chatAt || []).filter(t => T - t < 10000);
  if (log.length >= 5 || (log.length && T - log[log.length - 1] < 700)) return chatTell(c, 'Slow down a little!');
  const {text, hidden} = CHAT.clean(m.m); if (!text) return;
  if (text === c.chatLast && T - c.chatLastAt < 15000) return chatTell(c, 'You already said that.');
  log.push(T); c.chatLast = text; c.chatLastAt = T;
  const r = c.room, pr = chatRoom(c), msg = {t:'chat', n:a.name, k:c.acct, m:text, r:r.id, u:c.tank && c.tank.alive ? c.tank.uid : 0, w:r.plaza ? 'plaza' : r.maze ? 'maze' : '', tm:r.maze && c.team || 0, ad:c.admin ? 1 : 0};
  chatLog.push(Object.assign({pr, at:T}, msg)); if (chatLog.length > 60) chatLog.shift();
  console.log(`Chat: ${a.name}: ${text}`);
  for (const o of clients) if (o.acct && chatRoom(o) === pr) o.send(msg);
  if (hidden) chatTell(c, 'Links, emails and phone numbers are hidden in chat to keep everyone safe.');
}
function sendChatLog(c){
  if (!c.acct) return;
  const pr = chatRoom(c), T = now();
  c.send({t:'chatLog', list:chatLog.filter(x => x.pr === pr && T - x.at < 15 * 60000).slice(-20).map(x => ({n:x.n, k:x.k, m:x.m, w:x.w, tm:x.tm, ad:x.ad}))});
}
const PARENT_NAME = k => { for (const p in REF.CLASSES) if ((REF.CLASSES[p].upg || []).includes(k)) return ' (upgrade from ' + REF.CLASSES[p].name + ')'; return ''; };
function handle(c, m){
  // movement / aim input: [seq, x, y, angle, 1 = fire + 2 = right click, mouse x, mouse y (from your tank, only for drone tanks)]
  if (Array.isArray(m)) {
    if (m[0] === 'i') {
      gotSnap(c, +m[1] || 0);
      if (!c.tank) return;
      for (let i = 2; i < m.length && i < 12; i++) { const x = m[i]; if (Array.isArray(x)) c.inputQ.push([num(x[0], 0, 1e12), num(x[1], -1, 1), num(x[2], -1, 1), num(x[3], -100, 100), num(x[4], 0, 3) | 0, num(x[5], -9000, 9000), num(x[6], -9000, 9000)]); }
      trimInputs(c);
      return;
    }
    if (!c.tank || c.inputQ.length > 30) return;
    c.inputQ.push([num(m[0], 0, 1e12), num(m[1], -1, 1), num(m[2], -1, 1), num(m[3], -100, 100), num(m[4], 0, 3) | 0, num(m[5], -9000, 9000), num(m[6], -9000, 9000)]);
    return;
  }
  if (!m || typeof m.t !== 'string') return;
  const a = c.acct ? db.accounts[c.acct] : null;
  switch (m.t) {
    case 'net':   // this page understands the small updates; z = its browser has compression switched on
      c.build = String(m.b || ''); c.v2 = m.v === 2; c.sock.zOut = c.sock.deflate && !!m.z; c.seenS = null;
      return;
    case 'signup': case 'login': case 'resume':
      handleAuth(c, m);
      return;
    case 'logout':
      leaveGame(c, 'disconnect');
      if (c.trade) endTrade(c.trade, 'Trade cancelled.');
      if (m.token) dropSession(m.token).catch(() => {});
      c.acct = null; c.admin = false;
      return;
    case 'watch': {   // look at a different arena from the menu (private ones: owner + friends only)
      const r = rooms.find(x => x.id === +m.room);
      if (!r || (c.tank && c.tank.alive)) return;
      (r.priv ? mayJoin(r, c.acct) : Promise.resolve(true)).then(ok => { if (ok) { c.room = r; c.spec = null; c.deathPos = null; c.send({t:'watching', room:r.id, maze:r.maze}); } }, () => {});
      return;
    }
  }
  if (!a) return;   // everything below needs an account
  switch (m.t) {
    case 'play': {
      if (c.tank && c.tank.alive) return;
      c.local = false;
      if (m.plaza) return spawnPlaza(c);
      if (m.maze) return spawn(c, false, 0, true, m.team === 1 || m.team === 2 ? m.team : 0);
      const r = rooms.find(x => x.id === +m.room);
      if (r && r.priv) {
        mayJoin(r, c.acct).then(ok => {
          if (!c.sock.open || (c.tank && c.tank.alive)) return;
          if (!ok) { c.send({t:'feed', m:'That private arena is for its owner\'s friends only.', c:'#ff8f8f'}); return spawn(c, !!m.fresh, 0); }
          spawn(c, !!m.fresh, r.id);
        }, () => spawn(c, !!m.fresh, 0));
        return;
      }
      if (c.room && c.room.priv) c.room = rooms[0];   // a normal PLAY goes to a public arena
      return spawn(c, !!m.fresh, r ? r.id : 0);
    }
    case 'friends': case 'friendAdd': case 'friendAccept': case 'friendDecline': case 'friendRemove':
      handleFriend(c, m);
      return;
    case 'createPrivate': {   // your own arena; your friends can join it from their Friends list
      if (c.tank && c.tank.alive) return;
      c.local = false;
      const r = new Room({priv:true, owner:c.acct, ownerName:a.name});
      rooms.push(r); console.log('Opened private arena', r.id, 'for', a.name);
      c.room = r;
      spawn(c, !!m.fresh, r.id);
      c.send({t:'feed', m:'Your private arena is open. Friends can join you from their FRIENDS list.', c:'#8ff08a'});
      return;
    }
    case 'joinFriend': {   // jump into the arena a friend is in (on this server)
      if (c.tank && c.tank.alive) return;
      const key = lc(m.key || '');
      areFriends(c.acct, key).then(async ok => {
        if (!ok) return c.send({t:'feed', m:'You can only join your friends.', c:'#ff8f8f'});
        const f = [...clients].find(o => o.acct === key);
        if (!f || !f.room) return c.send({t:'feed', m:'Your friend is not on this server right now.', c:'#ff8f8f'});
        const r = f.room;
        if (r.seats() >= REF.MAX_PLAYERS) return c.send({t:'feed', m:"Your friend's arena is full.", c:'#ff8f8f'});
        if (!(await mayJoin(r, c.acct))) return c.send({t:'feed', m:'That private arena is for its owner\'s friends only.', c:'#ff8f8f'});
        if (!c.sock.open || (c.tank && c.tank.alive)) return;
        c.local = false;
        spawn(c, !!m.fresh, r.id);
      }, () => c.send({t:'feed', m:'Could not check your friends list. Try again.', c:'#ff8f8f'}));
      return;
    }
    case 'leave':
      if (!c.tank) { c.inGame = false; return c.send({t:'left', ok:true}); }
      if (!leaveGame(c, 'leave')) return c.send({t:'left', ok:false, msg:`You can't leave while in combat (${Math.ceil(c.tank.combatUntil - c.room.w.gameTime)}s)`});
      c.send({t:'left', ok:true}); c.sendAcct();
      return;
    case 'hop':    // about to switch servers: save this account right now first
      leaveGame(c, 'disconnect');
      markAcct(c.acct, true);
      flushAll().then(() => c.send({t:'hopok'}), () => c.send({t:'hopok'}));
      return;
    case 'menu':   // from the death screen
      c.inGame = false; c.deathScore = 0; c.deathPos = null;
      return;
    case 'local':  // playing Sandbox / Test drive in the browser: no snapshots needed
      if (c.tank && c.tank.alive) leaveGame(c, 'disconnect');
      c.inGame = false; c.local = !!m.on;
      return;
    case 'stat': {
      const t = c.tank; if (!t || !t.alive || !REF.STATS.some(s => s.key === m.k)) return;
      queueAct(c, m.id, () => { if (!t.alive) return; if (m.max) { while (c.room.w.addStat(t, m.k)); } else c.room.w.addStat(t, m.k); });
      return;
    }
    case 'upg': {
      const t = c.tank; if (!t || !t.alive) return;
      const w = c.room.w;
      queueAct(c, m.id, () => { if (t.alive && w.availableUpgrades(t).includes(m.c)) { w.setClass(t, m.c); c.send({t:'feed', m:`You upgraded to ${w.CLASSES[m.c].name}!`, c:'#ffd166'}); } });
      return;
    }
    case 'crate': {
      const cr = REF.CRATES.find(x => x.id === m.id); if (!cr) return;
      if (a.gems < cr.cost) return c.send({t:'crate', ok:false, msg:`You need ${cr.cost - a.gems} more gems. Destroy tanks to earn gems (higher level = more gems)!`});
      const prize = REF.rollCrate(cr, fairRandom), isNew = !a.skins.includes(prize.id);
      a.gems -= cr.cost;
      a.skins.push(prize.id);   // doubles are yours to keep, sell, trade, or swap for gems in the Inventory
      markAcct(c.acct, true);
      c.send({t:'crate', ok:true, id:cr.id, prize:prize.id, isNew});
      return c.sendAcct();
    }
    case 'openBox': {   // food from your inventory: one roll of what can be inside, and the food is gone
      const id = String(m.id || ''), no = msg => c.send({t:'boxMsg', ok:false, msg});
      if (!REF.isBox(id) || !a.tanks.includes(id)) return no("You don't have that any more.");
      if (c.trade) return no('Finish your trade first.');
      if (!REF.boxItems(id).length) return no('There is nothing inside this one. You can still sell it.');
      takeItem(a, 't', id); markAcct(c.acct, true);
      c.room.rollDrops(c, a, id, REF.SHAPE[id].name, true, true);
      return c.sendAcct();
    }
    case 'chat':
      return chatSay(c, a, m);
    case 'buyPack':
      buyPack(c, a, m); return;
    case 'payCheck':
      if (now() - (c.payAt || 0) > 2500) { c.payAt = now(); checkOrders(c, true); }
      return;
    case 'xtra': {   // admin: extra stat points for yourself, kept until you change them
      if (!c.admin || !db.accounts[c.acct]) return;
      const a = db.accounts[c.acct], n = Math.max(0, Math.min(REF.XTRA_MAX, Math.floor(+m.n) || 0));
      a.xtra = n; markAcct(c.acct, true);
      if (c.tank && c.tank.alive) c.room.w.setXtra(c.tank, n);
      c.sendAcct();
      c.send({t:'giftRes', ok:true, keep:true, msg:n ? `You now have +${n} extra stat points, in every life until you change it.` : 'Extra stat points are off.'});
      break;
    }
    case 'chatMute': {   // admin: this player can't chat for a while (0 = they can again)
      if (!c.admin) return;
      const key = lc(String(m.key || '')), o = db.accounts[key], min = Math.floor(num(m.min, 0, 525600));
      if (!o || key === ADMIN_KEY) return chatTell(c, 'That player is not on this server right now.');
      o.muteUntil = min ? now() + min * 60000 : 0; markAcct(key, true);
      if (min) { chatLog = chatLog.filter(x => x.k !== key); for (const x of clients) if (x.acct) x.send({t:'chatDel', key}); }
      console.log(`Chat: ${o.name} ${min ? 'muted for ' + min + ' minutes' : 'can chat again'}`);
      for (const x of clients) if (x.acct === key) chatTell(x, min ? `The admin turned chat off for you for ${muteText(min * 60000)}.` : 'You can chat again.');
      return chatTell(c, min ? `${o.name} can't chat for ${muteText(min * 60000)}.` : `${o.name} can chat again.`);
    }
    case 'equip':
      if (a.skins.includes(m.id)) { a.skin = m.id; markAcct(c.acct, true); }
      return c.sendAcct();
    case 'recycle': {   // a double back into gems (never your last one)
      const id = String(m.id || ''), s = REF.SKIN_BY_ID[id], n = a.skins.filter(x => x === id).length, g = s && REF.canTradeSkin(id) ? REF.RARITY[s.rarity].refund : 0;
      if (!g || n < 2) return;
      a.skins.splice(a.skins.lastIndexOf(id), 1); a.gems += g; markAcct(c.acct, true);
      return c.sendAcct();
    }
    case 'buyTank':
      return buyTank(c, a, String(m.cls || ''));
    case 'buyCap':
      return buyCap(c, a, String(m.k || ''));
    case 'view':   // scroll zoom: how much you see (checked against your tank when sending updates)
      c.viewZ = num(m.z, 0.3, 12) || 1;
      return;
    case 'sell': case 'buy': case 'unlist': case 'bidMake': case 'booth': case 'quote': case 'sellNow':
      return handlePlaza(c, a, m);
    case 'bidAnswer':
      return answerBid(c, m);
    case 'market': {   // the price list: what sold lately and how every item is doing
      const st = {};
      for (const k in db.rap) { const r = db.rap[k]; if (r && r.rap > 0) st[k] = [Math.round(r.rap), r.last || 0, r.n || 0]; }
      const trend = {}; for (const k in brain.know) { const v = Math.round(brain.trend(k) * 100); if (v) trend[k] = v; }
      const look = {}; for (const k of brain.keys()) look[k] = brain.look(k);
      return c.send({t:'market', st, trend, look, hist:brain.hist, left:supply().n, sales:sales.slice().reverse()});
    }
    case 'tradeBot': case 'tradeHaggle': case 'tradeAccept': case 'tradePlayers': case 'tradeAsk': case 'tradeAnswer': case 'tradeOffer': case 'tradeLock': case 'tradeConfirm': case 'tradeCancel':
      return handleTrade(c, a, m);
    // ---- admin
    case 'dropStats': {
      if (!c.admin) return;
      const id = String(m.id || '').slice(0, 44), st = dropStats[id];
      return c.send({t:'dropStats', id, rolls:st ? st.rolls : 0, wins:st ? st.wins : {}, odds:st ? st.odds : {}});
    }
    case 'mazeTeams': {
      const r = rooms.find(x => x.maze && x.seats() < MAZE_SEATS);
      return c.send({t:'mazeTeams', n:r ? r.teamSeats() : {1:0, 2:0}, max:REF.MAZE_TEAM});
    }
    case 'gift':
      if (!c.admin) return;
      return adminGift(c, m);
    case 'custom':
      if (!c.admin) return;
      return applyCustom(m.data, c);
    case 'rules':
      if (!c.admin) return;
      return applyRulesAll(m.data);
    case 'site':
      if (!c.admin) return;
      db.site = SITE.cleanSite(m.data); gameHtml = null; markShared();
      for (const o of clients) o.send({t:'site', data:db.site});
      console.log('Website content updated');
      return;
    case 'updates':
      if (!c.admin) return;
      sendUpdates(c); return;
    case 'publish':
      if (!c.admin) return;
      publishUpdate(c, String(m.next || '')); return;
    case 'backup':
      if (!c.admin) return;
      return c.send({t:'backup', data:{game:'barrel-brawl', v:3, saved:new Date().toISOString(), custom:db.custom, rules:db.rules, site:db.site}});
    case 'restore':
      if (!c.admin || !m.data || typeof m.data !== 'object') return;
      applyRulesAll(m.data.rules || {});
      applyCustom(m.data.custom || {}, null);
      if (m.data.site) { db.site = SITE.cleanSite(m.data.site); gameHtml = null; markShared(); for (const o of clients) o.send({t:'site', data:db.site}); }
      return c.send({t:'restored'});
  }
}

// ======================================================================
//  ADMIN GIFTS  (admin panel: coins, gems, EXP, extra stat points, tanks and skins to a player, to yourself, or to @everyone)
//  One player: a mailbox per account (bb:gb:<key>) that whichever server they play on opens.
//  @everyone: only players who are logged in when it is sent (on any server). It goes through a shared list (bb:gifts);
//  every account remembers the newest one it has dealt with (a.giftSeen), and ones sent before you logged in are skipped.
//  bb:gv goes up with every gift: other servers notice at their 2-minute check, or at once when poked.
// ======================================================================
const GIFT_KEEP = 200;
let giftList = [], giftVer = 0, giftBusy = false, giftAgain = false;
function cleanGift(m){
  const n = v => Math.floor(num(v, 0, 1e12));
  const g = {coins:n(m.coins), gems:n(m.gems), exp:n(m.exp), pts:Math.trunc(num(m.pts, -REF.XTRA_MAX, REF.XTRA_MAX)) || 0, skins:[], tanks:[]};   // pts: extra stat points, minus = take back
  for (const id of Array.isArray(m.skins) ? m.skins.slice(0, 100) : []) if (typeof id === 'string' && id !== 'sky' && REF.SKIN_BY_ID[id] && (REF.canTradeSkin(id) || !g.skins.includes(id))) g.skins.push(id);
  for (const k of Array.isArray(m.tanks) ? m.tanks.slice(0, 100) : []) if (typeof k === 'string' && k[0] !== '_' && /^[a-z0-9_]{1,44}$/i.test(k) && (REF.isBox(k) || (REF.CLASSES[k] && REF.CLASSES[k].barrels))) g.tanks.push(k);
  return g;
}
const giftEmpty = g => !g.coins && !g.gems && !g.exp && !g.pts && !g.skins.length && !g.tanks.length;
function giftText(g){
  const L = [];
  if (g.coins) L.push(g.coins.toLocaleString() + ' coins');
  if (g.gems) L.push(g.gems.toLocaleString() + ' gems');
  if (g.exp) L.push(g.exp.toLocaleString() + ' EXP');
  if (g.pts) L.push(`${g.pts} extra stat point${Math.abs(g.pts) === 1 ? '' : 's'}`);
  const cnt = {};
  for (const k of g.tanks) cnt[k] = (cnt[k] || 0) + 1;
  for (const k in cnt) L.push((cnt[k] > 1 ? cnt[k] + '× ' : '') + (REF.isBox(k) ? REF.SHAPE[k].name : (REF.CLASSES[k] ? REF.CLASSES[k].name : k) + ' tank'));
  for (const id of g.skins) L.push((REF.SKIN_BY_ID[id] || {name:id}).name + ' skin');
  return L.join(', ');
}
// put a gift into an account that is being played on this server
function applyGift(key, g, note){
  const a = db.accounts[key]; if (!a) return;
  if (g.coins) a.coins = (a.coins === undefined || a.coins === null ? db.rules.startCoins : a.coins) + g.coins;   // never visited the Plaza: still get the starter coins
  if (g.gems) a.gems += g.gems;
  for (const id of g.skins) if ((REF.canTradeSkin(id) || !a.skins.includes(id)) && a.skins.length < 3000) a.skins.push(id);
  for (const k of g.tanks) if (a.tanks.length < 2000) a.tanks.push(k);
  let c = null;
  for (const o of clients) if (o.acct === key) c = o;
  if (g.pts) {   // kept in every life, like the admin's own
    a.xtra = Math.max(0, Math.min(REF.XTRA_MAX, (a.xtra || 0) + g.pts));
    if (c && c.tank && c.tank.alive) c.room.w.setXtra(c.tank, a.xtra);
  }
  let later = false;
  if (g.exp) {
    const t = c && c.tank;
    if (t && t.alive && c.room && !c.room.plaza) { t.score += g.exp; c.room.w.refreshTank(t); saveRun(c, true); }
    else { a.giftExp = (+a.giftExp || 0) + g.exp; later = true; }   // added when they next start a battle
  }
  markAcct(key, true);
  if (c) { c.sendAcct(); c.send({t:'gift', note, text:giftText(g), later}); }
}
async function gboxPush(key, g){
  if (!useKv) { const b = db.gbox || (db.gbox = {}); (b[key] || (b[key] = [])).push(g); saveFile(); return; }
  await kv(['RPUSH', P + 'gb:' + key, JSON.stringify(g)]);
}
async function gboxTake(key){
  if (!useKv) { const L = (db.gbox && db.gbox[key]) || []; if (L.length) { delete db.gbox[key]; saveFile(); } return L; }
  const out = [];
  for (let i = 0; i < 50; i++) {
    const s = await kv(['LPOP', P + 'gb:' + key]);
    if (!s) break;
    try { out.push(JSON.parse(s)); } catch (e) {}
  }
  return out;
}
async function loadGifts(){
  if (!useKv) { giftList = db.gifts || []; return; }
  const [s, v] = await kv(['MGET', P + 'gifts', P + 'gv']);
  try { giftList = s ? JSON.parse(s) : []; } catch (e) { giftList = []; }
  if (!Array.isArray(giftList)) giftList = [];
  giftVer = Math.max(giftVer, +v || 0);
}
// hand over any gifts waiting for this player (@everyone ones they haven't had yet + their own mailbox)
async function checkGifts(c){
  const key = c.acct;
  if (!key || c.giftBusy) return;
  c.giftBusy = true;
  try {
    const a = db.accounts[key]; if (!a) return;
    for (const g of giftList) {
      if (!(g && g.id > (+a.giftSeen || 0))) continue;
      a.giftSeen = g.id;
      if (g.id < (c.onlineAt || 0)) { markAcct(key); continue; }   // they were offline when it was sent
      applyGift(key, cleanGift(g), '🎁 Gift for @everyone from @' + (g.from || 'admin'));
    }
    for (const g of await gboxTake(key)) {
      if (db.accounts[key] && c.acct === key) applyGift(key, cleanGift(g), '🎁 Gift from @' + (g.from || 'admin'));
      else await gboxPush(key, g);   // they left while it was being opened: keep it for next time
    }
  } catch (e) { console.error('Gift check failed:', e.message); }
  finally { c.giftBusy = false; }
}
async function pollGifts(){
  if (giftBusy) { giftAgain = true; return; }
  giftBusy = true;
  try {
    await loadGifts();
    for (const c of clients) if (c.acct) await checkGifts(c);
  } catch (e) { console.error('Could not check gifts:', e.message); }
  finally { giftBusy = false; if (giftAgain) { giftAgain = false; pollGifts(); } }
}
let pokeAt = 0, pokeTimer = null;
function onGiftPoke(){
  if (!useKv || pokeTimer) return;
  pokeTimer = setTimeout(() => { pokeTimer = null; pokeAt = now(); pollGifts(); }, Math.max(0, pokeAt + 3000 - now()));
}
// tell the other awake servers to check for gifts now (asleep ones check when they wake up)
function pokeServers(){
  if (!useKv) return;
  serverList(true).then(list => {
    for (const s of list) if (!s.here && s.awake && s.url) fetch(s.url + '/gift-poke', {method:'POST', signal:AbortSignal.timeout(8000)}).catch(() => {});
  }).catch(() => {});
}
// ---- real money shop (see pay.js)
async function buyPack(c, a, m){
  const key = c.acct, pack = REF.PACKS.find(p => p.id === m.id), no = msg => c.send({t:'pay', id:m.id, msg});
  if (!pack) return;
  if (PAY.MODE === 'off') return no('The shop is not open yet.');
  if (PAY.MODE === 'test' && !c.admin) return no('The shop is not open yet.');
  if (!db.rules.shop) return no('The shop is closed right now.');
  const old = a.orders.find(o => o.pack === pack.id && o.cents === pack.cents && o.url && now() - o.at < 20 * 60000);
  if (old) return c.send({t:'pay', id:pack.id, url:old.url});   // the page they already opened for this pack
  if (c.payBusy || now() - (c.payNew || 0) < 1500) return no('One moment, then try again.');
  if (a.orders.length >= 8) return no('You have a lot of unfinished payments. Try again in half an hour.');
  c.payBusy = true; c.payNew = now();
  try {
    const s = await PAY.checkout(pack, key, a.name, c.sock.base, crypto.randomUUID(), db.site.name);
    if (c.acct !== key || db.accounts[key] !== a) return;   // they left: nobody ever sees this payment page
    if (!s.id || !/^https?:\/\//.test(s.url)) throw new Error('no payment page');
    a.orders.push({id:s.id, pack:pack.id, cents:pack.cents, at:now(), url:s.url});
    markAcct(key, true); await flushKv();                   // remember the order before they can pay
    c.send({t:'pay', id:pack.id, url:s.url});
  } catch (e) { console.error('Shop: could not open a payment page:', e.message); no('The payment page could not be opened. You were not charged. Try again in a minute.' + (c.admin ? ' (Only you see this. Reason: ' + String(e.message).replace(/\b(sk|rk|pk)_\S+/g, '[key]').slice(0, 220) + ')' : '')); }
  finally { c.payBusy = false; }
}
// ask Stripe about this player's open orders and hand over the paid ones (each exactly once)
async function checkOrders(c, all){
  const key = c.acct, a = db.accounts[key];
  if (!a || !a.orders.length || c.ordBusy || PAY.MODE === 'off') return;
  c.ordBusy = true;
  try {
    for (const o of a.orders.slice()) {
      const t = now();
      if (!all && t < (o.next || 0)) continue;
      const wait = t - o.at < 12 * 60000 ? 4000 : 60000;
      let st = 'wait';
      try { st = await PAY.status(o, key); } catch (e) { if (t - (c.payErr || 0) > 60000) { c.payErr = t; console.error('Shop: could not check an order:', e.message); } }
      if (c.acct !== key || db.accounts[key] !== a) return;   // moved to another server: that one hands it over
      const i = a.orders.indexOf(o); if (i < 0) continue;
      if (st === 'wait') { Object.defineProperty(o, 'next', {value:now() + wait, writable:true, configurable:true, enumerable:false}); continue; }
      a.orders.splice(i, 1);
      const pack = REF.PACKS.find(p => p.id === o.pack);
      if (st === 'paid' && pack && !a.bought.some(b => b.id === o.id)) {
        a.bought.push({id:o.id, pack:o.pack, cents:o.cents, at:now()}); if (a.bought.length > 200) a.bought.shift();
        applyGift(key, {coins:pack.coins || 0, gems:0, exp:pack.exp || 0, skins:[], tanks:[]}, '✅ Thank you for your purchase!');
        c.send({t:'paid', id:o.pack});
        console.log(`Shop: @${a.name} bought ${pack.name} for $${(o.cents / 100).toFixed(2)}${PAY.MODE === 'test' ? ' (TEST, no real money)' : ''} · ${o.id}`);
      }
      markAcct(key, true);
    }
  } finally { c.ordBusy = false; }
}
setInterval(() => { for (const c of clients) if (c.acct) checkOrders(c); }, 1000);
async function adminGift(c, m){
  const reply = (ok, msg) => c.send({t:'giftRes', ok, msg});
  const g = cleanGift(m);
  if (giftEmpty(g)) return reply(false, 'Pick something to gift first.');
  const from = (db.accounts[c.acct] || {}).name || 'admin';
  const to = String(m.to || '').trim().replace(/^@+/, '');
  try {
    if (to.toLowerCase() === 'everyone') {
      g.from = from;
      if (useKv) {
        const s = await kv(['GET', P + 'gifts']);
        let L = [];
        try { L = s ? JSON.parse(s) : []; } catch (e) {}
        if (!Array.isArray(L)) L = [];
        g.id = Math.max(now(), ((L[L.length - 1] || {}).id || 0) + 1);
        L.push(g); L = L.slice(-GIFT_KEEP);
        await kv(['SET', P + 'gifts', JSON.stringify(L)]);
        giftVer = +(await kv(['INCR', P + 'gv'])) || giftVer;
        giftList = L;
      } else {
        const L = db.gifts || [];
        g.id = Math.max(now(), ((L[L.length - 1] || {}).id || 0) + 1);
        db.gifts = L.concat([g]).slice(-GIFT_KEEP); giftList = db.gifts; saveFile();
      }
      for (const o of clients) if (o.acct) checkGifts(o);
      pokeServers();
      const n = new Set([...clients].filter(o => o.acct).map(o => o.acct)).size;
      console.log(`Admin gift to @everyone online (${n} here): ${giftText(g)}`);
      return reply(true, `Sent to everyone online right now (${n} on this server, you included): ${giftText(g)}. Offline players don't get it.`);
    }
    if (!/^[A-Za-z0-9_]{3,16}$/.test(to)) return reply(false, 'Type a username, or press Me or @everyone.');
    const key = to.toLowerCase();
    let here = false;
    for (const o of clients) if (o.acct === key && db.accounts[key]) here = true;
    if (here) applyGift(key, g, key === c.acct ? '🎁 You gifted yourself' : '🎁 Gift from @' + from);
    else {
      const exists = useKv ? await kv(['EXISTS', P + 'a:' + key]) : !!db.accounts[key];
      if (!exists) return reply(false, `There is no player called @${to}.`);
      g.from = from; g.id = now();
      await gboxPush(key, g);
      if (useKv) { await kv(['INCR', P + 'gv']); pokeServers(); }
    }
    const name = (db.accounts[key] || {}).name || to;
    console.log(`Admin gift to @${name}: ${giftText(g)}`);
    return reply(true, here ? `Gifted @${name}: ${giftText(g)}` : `Gifted @${name}: ${giftText(g)}. They get it as soon as they are online (any server).`);
  } catch (e) {
    console.error('Gift failed:', e.message);
    return reply(false, 'Could not send the gift: ' + e.message);
  }
}

// ======================================================================
//  QUESTS  (made in Tank Developer -> Website -> Quests, plus "unlock by quest" tanks from the Tank Lab)
//  Progress is kept on each account: a.qp[key] = how far, a.qdone[key] = when it was finished.
// ======================================================================
let questCache = null, questCacheAt = 0;
function questList(){
  if (questCache && now() - questCacheAt < 3000) return questCache;
  const out = [];
  for (const q of (db.site && db.site.quests) || []) if (q.on && q.goal) out.push({key:'q:' + q.id, goal:SITE.cleanGoal(q.goal), reward:q.reward || {}, name:q.title || q.text || SITE.goalText(q.goal)});
  for (const k in REF.CLASSES) {
    const c = REF.CLASSES[k];
    if (c.quest && k[0] !== '_') out.push({key:'t:' + k, goal:SITE.cleanGoal(c.quest), reward:{tank:k}, name:'Unlock ' + c.name});
  }
  questCache = out; questCacheAt = now();
  return out;
}
// which tanks a tank upgrades from, and its barrel kinds (for quests like "with any Spammer-type tank" / "with any flame tank")
const questInfo = {
  parents: k => [REF.PARENT[k]].concat((REF.CLASSES[k] && REF.CLASSES[k].alsoFrom) || []).filter(Boolean),
  kinds: k => REF.CLASSES[k] ? [...new Set(REF.CLASSES[k].barrels.map(b => b.kind))] : [],
};
function questEvent(c, type, amt, cls){
  const a = c && c.acct && db.accounts[c.acct];
  if (!a || !(amt > 0) || (c.room && c.room.plaza)) return;
  const qp = a.qp || (a.qp = {}), done = a.qdone || (a.qdone = {});
  let changed = false;
  for (const q of questList()) {
    const g = q.goal;
    if (g.type !== type || done[q.key] || !SITE.tankFits(g, cls, questInfo)) continue;
    let v;
    if (type === 'level') v = Math.max(qp[q.key] || 0, amt);
    else if (g.life) {   // all in one life: progress is this life's count, the bar shows your best life
      const L = c.qLife || (c.qLife = {});
      L[q.key] = (L[q.key] || 0) + amt;
      v = Math.max(qp[q.key] || 0, L[q.key]);
      if (L[q.key] >= g.n) v = Math.max(v, g.n);
    }
    else v = (qp[q.key] || 0) + amt;
    if (v === qp[q.key]) continue;
    qp[q.key] = Math.min(v, 1e12); changed = true;
    if (v >= g.n) finishQuest(c, a, q);
  }
  if (changed) { markAcct(c.acct); c.questDirty = true; }
}
function finishQuest(c, a, q){
  a.qdone[q.key] = now();
  const r = q.reward, got = [];
  if (r.gems) { a.gems += r.gems; got.push(r.gems.toLocaleString() + ' gems'); }
  if (r.coins) { a.coins = (a.coins === undefined || a.coins === null ? db.rules.startCoins : a.coins) + r.coins; got.push(r.coins.toLocaleString() + ' coins'); }
  if (r.tank && REF.CLASSES[r.tank]) { a.tanks.push(r.tank); got.push('the ' + REF.CLASSES[r.tank].name + ' tank'); }
  if (r.skin && REF.SKIN_BY_ID[r.skin] && (REF.canTradeSkin(r.skin) || !a.skins.includes(r.skin))) { a.skins.push(r.skin); got.push(REF.SKIN_BY_ID[r.skin].name + ' skin'); }
  markAcct(c.acct, true);
  c.send({t:'questDone', name:q.name, reward:got.join(', ')});
  if (c.room) for (const o of c.room.members()) if (o !== c) o.send({t:'feed', m:'🏆 ' + a.name + ' finished the quest "' + q.name + '"!', c:'#ffd166'});
  console.log('Quest: ' + a.name + ' finished ' + q.key + ' (' + (got.join(', ') || 'no reward') + ')');
  c.sendAcct();
}

// shutting down (Render does this when the free server goes to sleep): save first
let stopping = false;
// ---- game updates waiting to be published (Tank Developer -> Website -> Game updates)
// New versions are saved on the "next" branch, which no server uses. Publishing moves "main" (what every server runs)
// up to it, then restarts this server into the new version. Only the main server can do it (your PC or the always-on server): it runs from a git folder.
const canPublish = () => !!process.env.STOP_FILE && fs.existsSync(path.join(__dirname, '.git'));
const git = (...args) => new Promise((ok, no) => execFile('git', args, {cwd:__dirname, timeout:30000, windowsHide:true, env:Object.assign({}, process.env, {GIT_TERMINAL_PROMPT:'0', GCM_INTERACTIVE:'never'})},
  (e, out, err) => e ? no(new Error(String(err || e.message).trim().split('\n')[0].slice(0, 200))) : ok(String(out).trim())));
let publishing = false;
async function waitingUpdates(){
  await git('fetch', '--quiet', '--prune', 'origin');
  const next = await git('rev-parse', '--verify', '--quiet', 'refs/remotes/origin/next').catch(() => '');
  if (!next) return {next:'', list:[]};
  const log = await git('log', '--no-merges', '-n', '50', '--format=%ct%x1f%s', 'refs/remotes/origin/main..' + next);
  const ahead = await git('merge-base', '--is-ancestor', 'refs/remotes/origin/main', next).then(() => true, () => false);
  if (log && !ahead) throw new Error('The waiting update is out of step with the live game. Ask Claude to fix it.');
  return {next, list:log ? log.split('\n').map(l => { const [t, m] = l.split('\x1f'); return {t:+t * 1000, m}; }) : []};
}
async function sendUpdates(c, extra){
  if (!canPublish()) return c.send({t:'updates', can:false});
  try { c.send(Object.assign({t:'updates', can:true, publishing}, await waitingUpdates(), extra)); }
  catch (e) { c.send({t:'updates', can:true, publishing, next:'', list:[], err:'Could not check for updates: ' + e.message}); }
}
async function publishUpdate(c, want){
  if (!canPublish() || publishing) return sendUpdates(c);
  publishing = true;
  try {
    const u = await waitingUpdates();
    if (!u.list.length) throw new Error('There is nothing to publish.');
    if (u.next !== want) { publishing = false; return sendUpdates(c, {err:'A newer update just came in. Check the list again, then publish.'}); }
    await git('push', '--quiet', 'origin', u.next + ':refs/heads/main');   // never forced: it can only move forward
    console.log('Published by the admin:', u.next.slice(0, 7), u.list.map(x => x.m).join(' | '));
    warnRestart();
    c.send({t:'updates', can:true, publishing:true, next:u.next, list:[], done:true});
    setTimeout(shutdown, 60000);   // the start script then starts the new version
  } catch (e) { publishing = false; c.send({t:'updates', can:true, publishing:false, next:'', list:[], err:'Could not publish: ' + e.message}); }
}
function warnRestart(){
  for (const c of clients) {
    c.send({t:'feed', m:'⚠ Game update! The server restarts in 60 seconds · your level is saved, just rejoin', c:'#ffd166'});
    if (c.tank && c.tank.alive && c.acct) saveRun(c, true);
  }
}
async function shutdown(){
  if (stopping) return; stopping = true;
  for (const c of clients) if (c.tank && c.tank.alive && c.acct) saveRun(c, true);   // a restart is never your fault: everyone keeps their full level
  for (const c of clients) if (c.room && c.room.plaza && c.acct) returnListings(c);   // and everything still for sale goes back to its owner
  const t = setTimeout(() => process.exit(0), 8000);
  if (useKv) { const me = serverInfo(); me.seen = 0; me.players = 0; me.arenas = []; await kv(['HSET', P + 'servers', SERVER.id, JSON.stringify(me)]).catch(() => {}); }
  await flushAll();
  clearTimeout(t);
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
// home server script asks for a clean stop by creating this file (Windows has no SIGTERM)
// ...and warns everyone a minute before an update restart (WARN_FILE)
if (process.env.WARN_FILE) setInterval(() => {
  if (!fs.existsSync(process.env.WARN_FILE)) return;
  try { fs.unlinkSync(process.env.WARN_FILE); } catch (e) {}
  if (!publishing) warnRestart();
}, 1000);
if (process.env.STOP_FILE) setInterval(() => { if (fs.existsSync(process.env.STOP_FILE)) { try { fs.unlinkSync(process.env.STOP_FILE); } catch (e) {} shutdown(); } }, 1000);

// start: load the save data first, then open the arena and the website
(async () => {
  await loadDb();
  await addNewTanks();
  await prepareAccounts();
  await loadGifts().catch(e => console.error('Could not load gifts:', e.message));
  rooms.push(new Room());
  if (useKv) { heartbeat(); setInterval(heartbeat, 120000); setInterval(pollShared, 120000); setInterval(() => loadRap().then(sendRapAll, () => {}), 90000); }
  // HOST=127.0.0.1 keeps a home server private to this PC (the Cloudflare link is how others reach it)
  server.listen(PORT, process.env.HOST || undefined, () => console.log(`Barrel Brawl server running on http://localhost:${PORT}`));
})();
