// ======================================================================
//  WEBSITE CONTENT  (shared by the server and the game page)
//  Everything on the website (name, banner, news, pages, links) is one object edited in
//  Tank Developer -> Website, saved on the server, and shared by every server.
//  Text uses a simple format: # heading, **bold**, *italic*, - list, [link](https://...),
//  ![picture](https://...), > quote, --- line, a YouTube link on its own line = video.
// ======================================================================
(function (root) {
  'use strict';
  const LIM = {news:100, pages:20, links:8, body:20000, title:80, quests:60};
  const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };   // local date

  const DEFAULT_SITE = {
    name:'Barrel Brawl',
    tagline:'Arena Tank Battler',
    description:'Barrel Brawl is a free online multiplayer tank game. Shoot shapes, level up, upgrade your tank into dozens of classes, open crates, trade with other players and battle on servers around the world.',
    url:'',
    image:'',
    accent:'#2ea8e6',
    banner:{on:false, text:'', color:'#ffd166', link:''},
    // quests (Tank Developer -> Website -> Quests); these starters show until you edit them
    quests:[
      {id:'blocks100', title:'Block Breaker', text:'Destroy 100 blocks', on:true, goal:{type:'shapes', n:100, tank:''}, reward:{gems:50, coins:0, tank:'', skin:''}},
      {id:'kills10', title:'Tank Hunter', text:'Destroy 10 tanks', on:true, goal:{type:'kills', n:10, tank:''}, reward:{gems:100, coins:0, tank:'', skin:''}},
      {id:'lvl45', title:'Getting Strong', text:'Reach level 45', on:true, goal:{type:'level', n:45, tank:''}, reward:{gems:250, coins:0, tank:'', skin:''}},
      {id:'boss1', title:'Boss Slayer', text:'Defeat a boss', on:true, goal:{type:'bosses', n:1, tank:''}, reward:{gems:500, coins:0, tank:'', skin:''}},
    ],
    links:[],
    footer:'© ' + new Date().getFullYear() + ' Barrel Brawl. All rights reserved.',
    news:[{id:'welcome', title:'Welcome to Barrel Brawl!', date:'2026-12-05', image:'', body:
'Barrel Brawl is now a real website! Here is what you can do right now:\n\n' +
'- **Battle** in arenas on servers around the world\n' +
'- **Upgrade** your tank at Lvl 15, 30, 45, 55 and 60\n' +
'- **Break crates** for a chance at rare tanks, with a rolling animation\n' +
'- **Trade** gems, skins and tanks, or sell them in the **Trading Plaza** for coins\n' +
'- **Raise your stat caps** past 7 with coins\n\n' +
'[Play now](/) and see you in the arena!'}],
    pages:[
      {slug:'guide', title:'How to play', nav:true, body:
'# How to play\n\n' +
'## Controls\n\n' +
'- **WASD / Arrow keys**: move\n- **Mouse**: aim\n- **Click / Space**: shoot\n- **E**: auto fire\n- **C**: auto spin\n- **1-8**: upgrade stats (hold **Shift** to max one)\n- **F**: show or hide evolutions\n- **G**: show or hide the stat panel\n- **Scroll wheel**: zoom in and out\n- **R**: save and go back to the menu (only when out of combat)\n\n' +
'## Levelling up\n\n' +
'Shoot shapes, crates and other tanks to earn XP. Every level gives you a stat point, up to **45 points at Lvl 100**. ' +
'At **Lvl 15, 30, 45, 55 and 60** you can upgrade your tank by clicking one of the cards in the top-left corner.\n\n' +
'## Gems, skins and crates\n\n' +
'You earn gems by playing. Spend them in the **Skins Shop** on crates, or in the **Tank Shop** on special tanks. ' +
'Some tanks only drop from special crates or bosses, so keep an eye on the arena announcements.\n\n' +
'## Trading and the Plaza\n\n' +
'Use **Trade** to swap gems, skins and tanks with players on your server. ' +
'In the **Trading Plaza** there is no fighting: press **E** to put an item on the ground with a coin price, and walk up to items to buy them. ' +
'Every item has a **RAP** (recent average price) so you know what it is worth.\n\n' +
'## Servers\n\n' +
'Open **Servers** on the menu and pick the one closest to you for the least lag.'},
      {slug:'about', title:'About', nav:true, body:
'# About Barrel Brawl\n\n' +
'Barrel Brawl is a free, fast-paced multiplayer tank game that runs right in your browser, on computers and phones. ' +
'No downloads, no installs: make an account and jump into the arena.\n\n' +
'New tanks, bosses, crates and features are added all the time. Check the [news](/news) for the latest updates.'},
      {slug:'privacy', title:'Privacy', nav:false, body:
'# Privacy policy\n\n' +
'*Last updated: ' + today() + '*\n\n' +
'## What we store\n\n' +
'- Your **username** and your passcode, which is stored scrambled (hashed) so nobody can read it\n' +
'- Your **game progress**: level, gems, coins, skins, tanks, friends and trades\n' +
'- A login token in your browser so you stay logged in\n\n' +
'## What we do not do\n\n' +
'We do not ask for your real name, email or address, and we do not sell your information.\n\n' +
'## Deleting your account\n\n' +
'Contact us and we will delete your account and progress.'},
      {slug:'terms', title:'Terms', nav:false, body:
'# Terms of use\n\n' +
'*Last updated: ' + today() + '*\n\n' +
'- Be respectful: no cheating, hacking, bots, scamming or offensive names\n' +
'- In-game items (gems, coins, skins, tanks) have no real-money value and cannot be sold for real money\n' +
'- We can reset items gained through bugs or cheating, and ban players who break these rules\n' +
'- The game is provided as it is and can change at any time'},
    ],
  };

  const str = (v, n) => String(v === undefined || v === null ? '' : v).replace(/\r\n?/g, '\n').slice(0, n);
  const okUrl = u => { u = String(u || '').trim(); return /^https?:\/\/[^\s"'<>]+$/i.test(u) || /^\/[^\s"'<>]*$/.test(u) ? u : ''; };
  const col = (c, d) => /^#[0-9a-f]{6}$/i.test(c) ? c : d;
  const slugify = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  const RESERVED = ['news', 'ws', 'health', 'ping', 'servers', 'site', 'sitemap', 'robots', 'favicon', 'play', 'index', 'core', 'admin'];

  function cleanSite(s){
    s = s && typeof s === 'object' ? s : {};
    const D = DEFAULT_SITE, out = {};
    out.name = str(s.name, 40).trim() || D.name;
    out.tagline = str(s.tagline, 60).trim();
    out.description = str(s.description, 300).trim();
    out.url = okUrl(s.url).replace(/\/+$/, '');
    out.image = okUrl(s.image);
    out.accent = col(s.accent, D.accent);
    const b = s.banner && typeof s.banner === 'object' ? s.banner : {};
    out.banner = {on:!!b.on, text:str(b.text, 200).trim(), color:col(b.color, '#ffd166'), link:okUrl(b.link)};
    out.links = (Array.isArray(s.links) ? s.links : []).slice(0, LIM.links).map(l => ({label:str(l && l.label, 30).trim(), url:okUrl(l && l.url)})).filter(l => l.label && l.url);
    out.footer = str(s.footer, 200).trim();
    const ids = new Set();
    out.news = (Array.isArray(s.news) ? s.news : []).slice(0, LIM.news).map(n => {
      n = n && typeof n === 'object' ? n : {};
      const title = str(n.title, LIM.title).trim() || 'Untitled';
      let id = slugify(n.id) || slugify(title) || 'post';
      while (ids.has(id)) id += '-2';
      ids.add(id);
      return {id, title, date:/^\d{4}-\d{2}-\d{2}$/.test(n.date) ? n.date : today(), image:okUrl(n.image), body:str(n.body, LIM.body)};
    });
    const slugs = new Set();
    out.pages = (Array.isArray(s.pages) ? s.pages : []).slice(0, LIM.pages).map(p => {
      p = p && typeof p === 'object' ? p : {};
      const title = str(p.title, LIM.title).trim() || 'Page';
      let slug = slugify(p.slug) || slugify(title) || 'page';
      if (RESERVED.includes(slug)) slug += '-page';
      while (slugs.has(slug)) slug += '-2';
      slugs.add(slug);
      return {slug, title, nav:!!p.nav, body:str(p.body, LIM.body)};
    });
    const qids = new Set();
    out.quests = (Array.isArray(s.quests) ? s.quests : D.quests).slice(0, LIM.quests).map((q, i) => {
      q = q && typeof q === 'object' ? q : {};
      let id = String(q.id || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 16) || 'q' + i;
      while (qids.has(id)) id += 'x';
      qids.add(id);
      const r = q.reward && typeof q.reward === 'object' ? q.reward : {};
      const num = v => Math.max(0, Math.min(1e9, Math.floor(+v || 0)));
      const key = v => /^[a-z0-9_]{1,44}$/i.test(String(v || '')) ? String(v) : '';
      return {id, title:str(q.title, 40).trim(), text:str(q.text, 120).trim(), on:q.on !== false, goal:cleanGoal(q.goal),
        reward:{gems:num(r.gems), coins:num(r.coins), tank:key(r.tank), skin:key(r.skin)}};
    });
    return out;
  }

  // ---- QUEST GOALS: what you have to do. Also used for "unlock this tank by a quest" in the Tank Lab.
  // {type, n, tanks:[exact tanks], lines:[a tank AND everything that upgrades from it], kinds:['flame'|'mine'|'gun'|'drone'], life:true = all in one life}
  // No tanks, lines or kinds = any tank counts. Otherwise a tank counts if it matches ANY of them.
  const QUEST_TYPES = {kills:'Destroy tanks', shapes:'Destroy blocks', bosses:'Defeat bosses', exp:'Earn EXP', level:'Reach level', games:'Play games'};
  const KIND_WORD = {gun:'bullet', flame:'flame', mine:'mine', drone:'drone'};
  const idList = (a, max) => {
    const out = [];
    for (const s of Array.isArray(a) ? a : []) if (typeof s === 'string' && /^[a-z0-9_]{1,44}$/i.test(s) && !out.includes(s)) out.push(s);
    return out.slice(0, max || 40);
  };
  function cleanGoal(g){
    g = g && typeof g === 'object' ? g : {};
    const tanks = idList([].concat(g.tank ? [String(g.tank)] : [], g.tanks || []));
    return {type:QUEST_TYPES[g.type] ? g.type : 'kills', n:Math.max(1, Math.min(1e9, Math.floor(+g.n || 1))),
      tanks, lines:idList(g.lines), kinds:idList(g.kinds, 4).filter(k => KIND_WORD[k]), life:!!g.life && g.type !== 'games' && g.type !== 'level',
      text:String(g.text || '').slice(0, 160)};
  }
  const orList = a => a.length <= 1 ? (a[0] || '') : a.slice(0, -1).join(', ') + ' or ' + a[a.length - 1];
  // "with High Gunner, any Spammer-type tank or any flame tank"
  function withText(g, nameOf){
    nameOf = nameOf || (k => k);
    const parts = g.tanks.map(nameOf).concat(g.lines.map(k => 'any ' + nameOf(k) + '-type tank'), g.kinds.map(k => 'any ' + KIND_WORD[k] + ' tank'));
    return parts.length ? ' with ' + orList(parts) : '';
  }
  // what it says on screen, e.g. "Destroy 1,000 tanks with any Spammer-type tank in one life"
  function goalText(g, nameOf){
    g = cleanGoal(g);
    const n = g.n.toLocaleString(), w = withText(g, nameOf) + (g.life ? ' in one life' : '');
    if (g.type === 'kills') return `Destroy ${n} tank${g.n === 1 ? '' : 's'}${w}`;
    if (g.type === 'shapes') return `Destroy ${n} block${g.n === 1 ? '' : 's'}${w}`;
    if (g.type === 'bosses') return g.n === 1 ? `Defeat a boss${w}` : `Defeat ${n} bosses${w}`;
    if (g.type === 'exp') return `Earn ${n} EXP${w}`;
    if (g.type === 'level') return `Reach level ${n}${w}`;
    return `Play ${n} game${g.n === 1 ? '' : 's'}${w}`;
  }
  // does this tank count for the goal?  info = {parents(k) -> [tanks it upgrades from], kinds(k) -> [its barrel kinds]}
  function tankFits(g, cls, info){
    if (!g.tanks.length && !g.lines.length && !g.kinds.length) return true;
    if (g.tanks.includes(cls)) return true;
    if (g.kinds.length && info && info.kinds) { const ks = info.kinds(cls) || []; if (g.kinds.some(k => ks.includes(k))) return true; }
    if (g.lines.length) {
      // walk up through every tank it can upgrade from
      const seen = new Set(), todo = [cls];
      while (todo.length && seen.size < 300) {
        const k = todo.pop();
        if (seen.has(k)) continue;
        seen.add(k);
        if (g.lines.includes(k)) return true;
        if (info && info.parents) for (const p of info.parents(k) || []) if (p && !seen.has(p)) todo.push(p);
      }
    }
    return false;
  }
  // understand a typed quest. tanks = [{key, name}]
  //   "Get 1000 kills with Mini Tank"
  //   "Get 100 kills with any spammer type tank: high gunner, hurricane, spammer, pellet shooter"
  //   "Destroy 500 blocks with Twin or Sniper", "Reach level 60 with any flame tank", "Get 20 kills in one life"
  // info (optional, see tankFits): drops listed tanks that a listed type already covers
  function parseGoal(text, tanks, info){
    let t = ' ' + String(text || '').toLowerCase().replace(/[’']/g, '') + ' ';
    const life = /\b(in (one|a single|1|a) (life|go|run)|without dying|in a row|one life|single life)\b/.test(t);
    t = t.replace(/\b(in (one|a single|1|a) (life|go|run)|without dying|in a row|one life|single life)\b/g, ' ');
    const nm = /(\d[\d,]*(?:\.\d+)?)\s*(k|m|thousand|million)?\b/.exec(t);
    const n = nm ? parseFloat(nm[1].replace(/,/g, '')) * ({k:1e3, thousand:1e3, m:1e6, million:1e6}[nm[2]] || 1) : 1;
    let type = 'kills';
    if (/boss/.test(t)) type = 'bosses';
    else if (/\b(level|lvl|lv)\b/.test(t)) type = 'level';
    else if (/block|shape|square|triangle|pentagon|food|polygon|crate/.test(t)) type = 'shapes';
    else if (/\b(exp|xp|score|points?)\b/.test(t)) type = 'exp';
    else if (/\b(games?|matches|match|rounds?|runs?)\b/.test(t) && !/kill|destroy|defeat/.test(t)) type = 'games';
    const out = {type, n:Math.round(n), tanks:[], lines:[], kinds:[], life, text:String(text || '')};
    const m = /\b(?:with|using|as|playing|on)\s+(.+)$/.exec(t);
    if (m) {
      const norm = s => (' ' + String(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ') + ' ').replace(/\s+/g, ' ');
      const names = (tanks || []).map(k => ({key:k.key, n:norm(k.name).replace(/ tank /g, ' ')})).filter(k => k.n.trim()).sort((a, b) => b.n.length - a.n.length);
      // each piece between commas / "or" / "and" / ":" is one tank, one tank type, or one barrel kind
      for (let piece of m[1].split(/,|;|:|\/|&|\bor\b|\band\b|\be\.?g\.?\b|\blike\b|\bsuch as\b|\bincluding\b/)) {
        piece = norm(piece);
        if (!piece.trim()) continue;
        const asLine = /\b(any|type|types|class|classes|line|family|branch|tree|upgrades?|style|kind|variants?|versions?)\b/.test(piece);
        let rest = piece.replace(/ tanks? /g, ' ').replace(/ (\w+?)s /g, (w, a) => ' ' + a + 's ');
        let found = false;
        for (const k of names) {
          // whole words, singular or plural ("spammer" / "spammers")
          const bare = k.n.trim(), re = new RegExp('(^| )' + bare.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + 's?( |$)');
          if (re.test(rest)) {
            const list = asLine ? out.lines : out.tanks;
            if (!list.includes(k.key)) list.push(k.key);
            rest = rest.replace(re, ' ');
            found = true;
          }
        }
        if (!found) {
          if (/\b(flames?|fire|burn\w*|flamers?)\b/.test(piece)) out.kinds.push('flame');
          else if (/\b(mines?|traps?|landmines?)\b/.test(piece)) out.kinds.push('mine');
          else if (/\b(drones?|minions?)\b/.test(piece)) out.kinds.push('drone');
          else if (/\b(bullets?|guns?|shooters?)\b/.test(piece) && /\bany\b/.test(piece)) out.kinds.push('gun');
        }
      }
      // a tank that is also listed as a type is already covered by the type
      out.tanks = out.tanks.filter(k => !out.lines.includes(k) && !(info && out.lines.length && tankFits({tanks:[], lines:out.lines, kinds:[]}, k, info)));
    }
    return cleanGoal(out);
  }
  // ---- the simple text format -> safe HTML (everything is escaped first; links must be http(s) or /)
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const unesc = s => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
  function inline(t){
    return t
      .replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (m, alt, u) => { u = okUrl(unesc(u)); return u ? `<img src="${esc(u)}" alt="${alt}" loading="lazy">` : m; })
      .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, txt, u) => { u = okUrl(unesc(u)); return u ? `<a href="${esc(u)}"${/^https?:/i.test(u) ? ' target="_blank" rel="noopener"' : ''}>${txt}</a>` : m; })
      .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
      .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<i>$2</i>');
  }
  function ytId(line){
    const m = /^(?:https?:\/\/)?(?:www\.|m\.)?(?:youtube\.com\/(?:watch\?v=|shorts\/|embed\/)|youtu\.be\/)([\w-]{11})(?:[?&#][^\s]*)?$/i.exec(line.trim());
    return m ? m[1] : null;
  }
  function md(text){
    const lines = esc(str(text, LIM.body)).split('\n'), out = [];
    let para = [], list = null;
    const flushP = () => { if (para.length) { out.push('<p>' + inline(para.join('<br>')) + '</p>'); para = []; } };
    const flushL = () => { if (list) { out.push(`<${list.tag}>` + list.items.map(i => '<li>' + inline(i) + '</li>').join('') + `</${list.tag}>`); list = null; } };
    for (const raw of lines) {
      const line = raw.trim();
      let m;
      if (!line) { flushP(); flushL(); continue; }
      if ((m = /^(#{1,3})\s+(.*)$/.exec(line))) { flushP(); flushL(); const n = m[1].length + 1; out.push(`<h${n}>${inline(m[2])}</h${n}>`); continue; }
      if (/^-{3,}$/.test(line)) { flushP(); flushL(); out.push('<hr>'); continue; }
      const yt = ytId(unesc(line));
      if (yt) { flushP(); flushL(); out.push(`<div class="vid"><iframe src="https://www.youtube-nocookie.com/embed/${yt}" title="Video" allowfullscreen loading="lazy"></iframe></div>`); continue; }
      if ((m = /^&gt;\s?(.*)$/.exec(line))) { flushP(); flushL(); out.push('<blockquote>' + inline(m[1]) + '</blockquote>'); continue; }
      if ((m = /^[-*]\s+(.*)$/.exec(line))) { flushP(); if (!list || list.tag !== 'ul') { flushL(); list = {tag:'ul', items:[]}; } list.items.push(m[1]); continue; }
      if ((m = /^\d+[.)]\s+(.*)$/.exec(line))) { flushP(); if (!list || list.tag !== 'ol') { flushL(); list = {tag:'ol', items:[]}; } list.items.push(m[1]); continue; }
      flushL(); para.push(line);
    }
    flushP(); flushL();
    return out.join('\n');
  }
  // plain text summary (first paragraph, no formatting) for cards and search results
  function summary(text, n){
    const t = str(text, LIM.body).split('\n').map(l => l.trim()).filter(l => l && !/^(#|---|!\[)/.test(l) && !ytId(l))
      .map(l => l.replace(/^([-*]|\d+[.)])\s+/, '').replace(/^>\s?/, '')).join(' ')
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/\*/g, '').replace(/\s+/g, ' ').trim();
    n = n || 160;
    return t.length > n ? t.slice(0, n - 1).replace(/\s+\S*$/, '') + '…' : t;
  }
  function firstImage(text){ const m = /!\[[^\]]*\]\(([^)\s]+)\)/.exec(str(text, LIM.body)); return m ? okUrl(m[1]) : ''; }

  // ---- full website pages (made on the server so search engines can read them)
  const fmtDate = d => { try { return new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', {year:'numeric', month:'long', day:'numeric', timeZone:'UTC'}); } catch (e) { return d; } };
  function layout(S, o){
    const nav = [['/news', 'News']].concat(S.pages.filter(p => p.nav).map(p => ['/' + p.slug, p.title]));
    const url = S.url ? S.url + o.path : '';
    const img = o.image || S.image;
    const title = o.title ? `${o.title} · ${S.name}` : `${S.name}${S.tagline ? ' · ' + S.tagline : ''}`;
    const desc = o.description || S.description;
    const banner = S.banner.on && S.banner.text ? `<a class="banner" style="background:${S.banner.color}"${S.banner.link ? ` href="${esc(S.banner.link)}"` : ''}>${esc(S.banner.text)}</a>` : '';
    const small = S.pages.filter(p => !p.nav);
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<meta property="og:site_name" content="${esc(S.name)}">
<meta property="og:title" content="${esc(o.title || S.name)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:type" content="${o.article ? 'article' : 'website'}">
${url ? `<meta property="og:url" content="${esc(url)}">\n<link rel="canonical" href="${esc(url)}">` : ''}
${img ? `<meta property="og:image" content="${esc(img)}">\n<meta name="twitter:card" content="summary_large_image">` : '<meta name="twitter:card" content="summary">'}
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="alternate" type="application/rss+xml" title="${esc(S.name)} news" href="/news.xml">
<style>
:root{--ol:#383c43;--ac:${S.accent};--bg:#e6e8ec;--card:#fff;--tx:#2c3037;--mut:#666c75}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--tx);font-family:"Segoe UI",Arial,Helvetica,sans-serif;font-size:17px;line-height:1.6;
  background-image:linear-gradient(#0000000a 1px,transparent 1px),linear-gradient(90deg,#0000000a 1px,transparent 1px);background-size:26px 26px}
a{color:var(--ac);font-weight:700}
.banner{display:block;text-align:center;padding:9px 16px;color:#2c3037;font-weight:800;text-decoration:none;border-bottom:3px solid var(--ol)}
header{background:#4a4e55;border-bottom:4px solid var(--ol)}
.bar{max-width:1040px;margin:0 auto;padding:10px 16px;display:flex;align-items:center;gap:18px;flex-wrap:wrap}
.logo{font-size:28px;font-weight:900;color:#fff;text-decoration:none;letter-spacing:1px;white-space:nowrap;
  text-shadow:-2px -2px 0 var(--ol),2px -2px 0 var(--ol),-2px 2px 0 var(--ol),2px 2px 0 var(--ol),0 4px 0 var(--ol)}
nav{display:flex;gap:4px;flex-wrap:wrap;flex:1}
nav a{color:#fff;text-decoration:none;padding:6px 10px;border-radius:6px;font-size:16px}
nav a:hover,nav a.on{background:#ffffff22}
.play{background:#00b2e1;color:#fff;text-decoration:none;font-weight:900;font-size:18px;padding:8px 22px;border:4px solid var(--ol);border-radius:8px;
  box-shadow:inset 0 -4px 0 #0003;text-shadow:-1px -1px 0 var(--ol),1px -1px 0 var(--ol),-1px 1px 0 var(--ol),1px 1px 0 var(--ol);white-space:nowrap}
.play:hover{filter:brightness(1.08)}
main{max-width:1040px;margin:0 auto;padding:26px 16px 50px}
.card{background:var(--card);border:4px solid var(--ol);border-radius:14px;padding:22px 26px;box-shadow:0 6px 0 #0002;overflow-wrap:break-word}
.card+.card{margin-top:22px}
h1,h2,h3,h4{line-height:1.25;margin:1.1em 0 .45em}
.card>:first-child,.card>.body>:first-child{margin-top:0}
h1{font-size:34px}h2{font-size:26px}h3{font-size:21px}
img{max-width:100%;border-radius:10px;border:3px solid var(--ol)}
blockquote{margin:12px 0;padding:8px 16px;border-left:6px solid var(--ac);background:#f2f4f7;border-radius:0 8px 8px 0}
hr{border:0;border-top:3px solid #d5d9df;margin:22px 0}
.vid{position:relative;padding-top:56.25%;margin:14px 0}.vid iframe{position:absolute;inset:0;width:100%;height:100%;border:3px solid var(--ol);border-radius:10px}
.date{color:var(--mut);font-size:14px;font-weight:700}
.date+h1{margin-top:4px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(290px,1fr));gap:22px}
.post{display:flex;flex-direction:column;text-decoration:none;color:inherit;padding:0;overflow:hidden}
.post .pi{height:160px;background:var(--ac) url(/favicon.svg) center/72px no-repeat;background-size:72px;border-bottom:4px solid var(--ol)}
.post .pt{padding:14px 18px 18px}.post h2{font-size:21px;margin:2px 0 6px;color:var(--tx)}.post p{margin:0;color:var(--mut);font-size:15px;font-weight:400}
.post:hover{transform:translateY(-2px)}
.hero{text-align:center;padding:30px 20px}
.hero h1{margin:0;font-size:46px;color:#fff;text-shadow:-3px -3px 0 var(--ol),3px -3px 0 var(--ol),-3px 3px 0 var(--ol),3px 3px 0 var(--ol),0 6px 0 var(--ol)}
.hero p{font-size:19px;font-weight:700;color:var(--tx);max-width:640px;margin:10px auto 20px}
.hero .play{font-size:26px;padding:12px 40px;display:inline-block}
.back{display:inline-block;margin-bottom:14px}
footer{text-align:center;color:var(--mut);font-size:14px;padding:0 16px 30px}
footer a{color:var(--mut);margin:0 8px}
@media (max-width:640px){body{font-size:16px}.card{padding:16px}h1{font-size:28px}.hero h1{font-size:34px}.logo{font-size:21px}.bar{gap:8px 10px}.play{margin-left:auto;font-size:15px;padding:6px 12px;border-width:3px}nav{order:3;flex-basis:100%}}
</style>
</head>
<body>
${banner}
<header><div class="bar"><a class="logo" href="/">${esc(S.name.toUpperCase())}</a><nav>${nav.map(([h, t]) => `<a href="${h}"${h === o.path || (h === '/news' && o.path.startsWith('/news')) ? ' class="on"' : ''}>${esc(t)}</a>`).join('')}</nav><a class="play" href="/">PLAY NOW</a></div></header>
<main>
${o.body}
</main>
<footer>
<div>${S.links.map(l => `<a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.label)}</a>`).join('')}${small.map(p => `<a href="/${p.slug}">${esc(p.title)}</a>`).join('')}</div>
<div>${esc(S.footer)}</div>
</footer>
</body>
</html>`;
  }
  function newsCards(S, list){
    return '<div class="grid">' + list.map(n => {
      const img = n.image || firstImage(n.body);
      return `<a class="card post" href="/news/${n.id}"><div class="pi"${img ? ` style="background-image:url('${esc(img)}');background-size:cover"` : ''}></div><div class="pt"><div class="date">${esc(fmtDate(n.date))}</div><h2>${esc(n.title)}</h2><p>${esc(summary(n.body, 140))}</p></div></a>`;
    }).join('') + '</div>';
  }
  const sorted = S => S.news.slice().sort((a, b) => b.date.localeCompare(a.date));
  function pageNews(S){
    const list = sorted(S);
    return layout(S, {path:'/news', title:'News', description:`The latest updates and news for ${S.name}.`,
      body:`<div class="hero"><h1>NEWS</h1><p>Updates, new tanks and events.</p></div>` + (list.length ? newsCards(S, list) : '<div class="card">No news yet.</div>')});
  }
  function pagePost(S, n){
    const img = n.image || firstImage(n.body);
    return layout(S, {path:'/news/' + n.id, title:n.title, description:summary(n.body, 160), image:img, article:true,
      body:`<a class="back" href="/news">← All news</a><article class="card"><div class="date">${esc(fmtDate(n.date))}</div><h1>${esc(n.title)}</h1>${n.image ? `<p><img src="${esc(n.image)}" alt=""></p>` : ''}<div class="body">${md(n.body)}</div></article>` +
        `<div class="hero"><a class="play" href="/">PLAY NOW</a></div>`});
  }
  function pagePage(S, p){
    return layout(S, {path:'/' + p.slug, title:p.title, description:summary(p.body, 160), image:firstImage(p.body),
      body:`<article class="card"><div class="body">${md(p.body)}</div></article><div class="hero"><a class="play" href="/">PLAY NOW</a></div>`});
  }
  // meta tags + crawlable text for the game page itself
  function gameHead(S){
    const url = S.url ? S.url + '/' : '';
    const title = `${S.name}${S.tagline ? ' · ' + S.tagline : ''}`;
    return `<title>${esc(title)}</title>
<meta name="description" content="${esc(S.description)}">
<meta property="og:site_name" content="${esc(S.name)}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(S.description)}">
<meta property="og:type" content="website">
${url ? `<meta property="og:url" content="${esc(url)}">\n<link rel="canonical" href="${esc(url)}">` : ''}
${S.image ? `<meta property="og:image" content="${esc(S.image)}">\n<meta name="twitter:card" content="summary_large_image">` : '<meta name="twitter:card" content="summary">'}
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="alternate" type="application/rss+xml" title="${esc(S.name)} news" href="/news.xml">
<script type="application/ld+json">${JSON.stringify({'@context':'https://schema.org', '@type':'VideoGame', name:S.name, description:S.description, url:url || undefined, image:S.image || undefined,
  genre:['Action', 'Multiplayer', 'Shooter'], gamePlatform:'Web browser', playMode:'MultiPlayer', applicationCategory:'Game', offers:{'@type':'Offer', price:'0', priceCurrency:'USD'}}).replace(/</g, '\\u003c')}</script>`;
  }
  function gameNoscript(S){
    return `<noscript><div style="max-width:700px;margin:40px auto;padding:20px;background:#fff;border:4px solid #383c43;border-radius:12px;font-family:Arial"><h1>${esc(S.name)}</h1><p>${esc(S.description)}</p><p>Turn on JavaScript to play.</p><p><a href="/news">News</a> · ${S.pages.map(p => `<a href="/${p.slug}">${esc(p.title)}</a>`).join(' · ')}</p></div></noscript>`;
  }
  function sitemap(S, base){
    const u = p => `<url><loc>${esc(base + p)}</loc></url>`;
    return '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
      [u('/'), u('/news')].concat(S.news.map(n => u('/news/' + n.id)), S.pages.map(p => u('/' + p.slug))).join('') + '</urlset>';
  }
  function rss(S, base){
    return '<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0"><channel>' +
      `<title>${esc(S.name)} news</title><link>${esc(base + '/news')}</link><description>${esc(S.description)}</description>` +
      sorted(S).slice(0, 30).map(n => `<item><title>${esc(n.title)}</title><link>${esc(base + '/news/' + n.id)}</link><guid>${esc(base + '/news/' + n.id)}</guid><pubDate>${new Date(n.date + 'T12:00:00Z').toUTCString()}</pubDate><description>${esc(summary(n.body, 300))}</description></item>`).join('') +
      '</channel></rss>';
  }

  const api = {QUEST_TYPES, cleanGoal, goalText, parseGoal, tankFits, withText, DEFAULT_SITE, cleanSite, md, summary, firstImage, slugify, fmtDate, pageNews, pagePost, pagePage, gameHead, gameNoscript, sitemap, rss, LIM};
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.SITE_LIB = api;
})(typeof window !== 'undefined' ? window : this);
