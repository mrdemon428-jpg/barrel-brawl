// ======================================================================
//  BARREL BRAWL - shared game core
//  The same file runs in the browser (drawing, Sandbox, Test drive) and on the
//  server (the real online match). Nothing in here may touch the page / DOM.
//  Things that differ between the two (gems, death screens, kill messages,
//  player input) go through HOOKS, which the page or the server fills in.
// ======================================================================
const HOOKS = {};
const ADMIN_KEY = 'ur_fries';
const TAU = Math.PI * 2, STEP = 1 / 60;
const WORLD = 12000, CX = WORLD / 2, CY = WORLD / 2, NEST_R = 1300;
const COL = {
  out:'#b4b8bf', bg:'#d5d9df', grid:'#c5c9d0', nest:'#cbc8de', nestEdge:'#b3add4',
  player:'#2ea8e6', enemy:'#ee5b5f', barrel:'#a2a6ad', barrelS:'#72767d', ol:'#383c43'
};
const rnd = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const wrapA = a => { while (a > Math.PI) a -= TAU; while (a < -Math.PI) a += TAU; return a; };
// ======================================================================
//  STATS & LEVELS
// ======================================================================
const STATS = [
  {key:'regen', name:'Health Regen',       color:'#f7a072'},
  {key:'hp',    name:'Health',             color:'#ee6bd0'},
  {key:'body',  name:'Body Damage',        color:'#a072ff'},
  {key:'range', name:'Range',              color:'#5aa8ff'},
  {key:'pen',   name:'Bullet Penetration', color:'#ffd84d'},
  {key:'dmg',   name:'Damage',             color:'#ff5a5a'},
  {key:'rate',  name:'Fire Rate',          color:'#90e35a'},
  {key:'spd',   name:'Tank Speed',         color:'#47e3d2'},
];
const MAXSTAT = 7, MAXLVL = 60;
// base projectile: slow and short-ranged (~360px before Range upgrades)
const BULLET_SPD = 330, BULLET_LIFE = 1.1;
// levels never stop: score needed for level L (table grows as needed)
const LVL_SCORE = [0, 0];
function lvlScore(L){
  L = Math.max(1, Math.floor(L));
  while (LVL_SCORE.length <= L) { const l = LVL_SCORE.length - 1; LVL_SCORE.push(LVL_SCORE[l] + Math.round(4 + 0.85 * Math.pow(l, 1.7))); }
  return LVL_SCORE[L];
}
function levelFor(score){ if (!(score < 1e15)) score = score > 0 ? 1e15 : 0; let L = 1; while (score >= lvlScore(L + 1)) L++; return L; }
// past 60, size / health / sight / body damage keep growing but slower and slower (never past "level 100" size)
const effLvl = L => L <= MAXLVL ? L : MAXLVL + 40 * (1 - Math.exp(-(L - MAXLVL) / 100));
lvlScore(MAXLVL + 1);

// World rules (editable by the admin in Tank Lab; stored on the server)
const RULE_DEFS = [
  {key:'xpMul',       label:'XP gain multiplier (killing a tank never gives more than 90% of its EXP)',             min:0.25, max:5,   step:0.25, def:1},
  {key:'startLevel',  label:'Player starting level',          min:1,    max:45,  step:1,    def:1},
  {key:'keepLevels',  label:'Levels kept when you die (% · dying past level 150 always = level 60)',   min:0,    max:100, step:5,    def:40},
  {key:'bulletSpd',   label:'Bullet speed multiplier',        min:0.5,  max:2.5, step:0.05, def:1},
  {key:'bulletRange', label:'Bullet range multiplier',        min:0.5,  max:3,   step:0.05, def:1},
  {key:'bulletSlow',  label:'Bullets slow down as they fly (% of speed lost each second)', min:0, max:60, step:1, def:4},
  {key:'dmgMul',      label:'Weapon damage multiplier',       min:0.25, max:3,   step:0.05, def:1},
  {key:'regenMul',    label:'Health regen multiplier',        min:0,    max:4,   step:0.1,  def:1},
  {key:'moveMul',     label:'Tank movement speed',            min:0.5,  max:2,   step:0.05, def:1},
  {key:'shapeMul',    label:'Shape amount',                   min:0.25, max:2,   step:0.05, def:1},
  {key:'gemMul',      label:'Gems per kill multiplier',       min:0,    max:5,   step:0.25, def:1},
  {key:'alpha',       label:'Alpha Pentagon spawns',          type:'bool', def:true},
  {key:'chat',        label:'Server chat (players can talk to each other)', type:'bool', def:true},
  {key:'shop',        label:'Real money shop (EXP and coins) · only opens once Stripe is set up', type:'bool', def:true},
  {key:'holiday',     label:'Christmas & New Year maps (snow, trees, presents, lights) · off = the normal maps', type:'bool', def:true},
  {sec:'BOSSES (made in the Bosses tab)'},
  {key:'maxBosses',   label:'Max bosses alive at once (each arena)', min:0, max:5, step:1, def:1},
  {key:'bossGap',     label:'Seconds between boss spawns',    min:30,   max:1800, step:10, def:240},
  {sec:'TRADING PLAZA BOTS'},
  {key:'plazaBots',   label:'Trader bots in the Plaza at the same time (they come and go all the time)', min:0, max:26, step:1, def:14},
  {key:'botCoins',    label:'How rich the trader bots are (1 = normal, 500 to 14,000 coins each)', min:0.1, max:50, step:0.1, def:1},
  {sec:'BASE PRICES (coins) · where every price starts, sales move it from there · each skin gets its own price between "from" and "to" · tanks: Tanks tab'},
  ...[['Common', 1, 3], ['Rare', 8, 14], ['Epic', 17, 22], ['Legendary', 44, 65], ['Mythic', 82, 97], ['Special', 0, 0]].flatMap(([n, lo, hi]) => [
    {key:'p' + n + 'Lo', label:n + ' skins: from' + (lo ? '' : ' (0 = no price yet)'), min:0, max:100000, step:1, def:lo}, {key:'p' + n + 'Hi', label:n + ' skins: to', min:0, max:100000, step:1, def:hi}]),
  {key:'startCoins', label:'Coins a new player gets on the first visit to the Trading Plaza', min:0, max:100000, step:10, def:50},
  {key:'gemValue',   label:'What 1 gem is worth in coins to the trader bots', min:0.01, max:10, step:0.01, def:0.15},
  // stat scaling: what ONE upgrade point in each stat gives (bots use the same numbers)
  {sec:'STAT SCALING (what 1 upgrade point gives)'},
  {key:'sRegen', label:'Health Regen: +% of max health healed per second', min:0, max:3,   step:0.05, def:0.6},
  {key:'sHp',    label:'Health: + max health',                             min:0, max:60,  step:1,    def:13},
  {key:'sBody',  label:'Body Damage: + ramming damage',                    min:0, max:4,   step:0.05, def:0.65},
  {key:'sRange', label:'Range: bullet range scaling',                     min:0, max:40,  step:0.5,  def:8},
  {key:'sPen',   label:'Bullet Penetration: +% bullet toughness',          min:0, max:100, step:1,    def:25},
  {key:'sDmg',   label:'Damage: +% damage',                                min:0, max:60,  step:0.5,  def:15},
  {key:'sRate',  label:'Fire Rate: −% reload time',                        min:0, max:12,  step:0.25, def:4.5},
  {key:'sSpd',   label:'Tank Speed: +% movement speed',                    min:0, max:15,  step:0.25, def:4.5},
];
const RULES = {};
// clean a rules object (anything missing or out of range falls back to the default)
function cleanRules(saved){
  const out = {};
  if (!saved || typeof saved !== 'object') saved = {};
  for (const d of RULE_DEFS) {
    if (!d.key) continue;
    let v = saved[d.key] !== undefined ? saved[d.key] : d.def;
    if (d.type === 'bool') v = !!v;
    else { v = +v; v = isFinite(v) ? Math.min(d.max, Math.max(d.min, v)) : d.def; }
    out[d.key] = v;
  }
  return out;
}
function applyRules(saved){
  Object.assign(RULES, cleanRules(saved));
  for (const k in PROF) delete PROF[k];
}
Object.assign(RULES, cleanRules({}));
// a point every level to 28, then every 3rd level forever (until every stat is maxed)
// stat points: one every level up to 28, then one every 4 levels, reaching 45 at Lvl 100, and never more than 45
const MAX_POINTS = 45;
// bonus points past the normal 45: the 46th at Lvl 110, 47th at 125, 48th at 150, 49th at 200, 50th at 300, 51st at 400, 52nd (the last) at 500
const BONUS_POINT_LVLS = [110, 125, 150, 200, 300, 400, 500];
function pointsAt(l, cap){
  const p = Math.min(Math.min(l, 28) - 1 + Math.max(0, Math.floor((l - 28) / 4)), MAX_POINTS) + BONUS_POINT_LVLS.filter(b => l >= b).length;
  return Math.max(0, Math.min(p, cap === undefined ? 8 * MAXSTAT : cap));
}
// stat caps: 7 for everyone; each stat can be raised further with coins (7>8: 49, 8>9: 99, 9>10: 299, 10>11: 799 ...)
const STAT_CAP_MAX = 30;
const STAT_CAP_COST = [49, 99, 299, 799, 1999, 4999, 9999, 24999, 49999, 99999];
const capCost = cur => { const i = cur - MAXSTAT; if (i < 0) return 0; return i < STAT_CAP_COST.length ? STAT_CAP_COST[i] : STAT_CAP_COST[STAT_CAP_COST.length - 1] * Math.pow(2, i - STAT_CAP_COST.length + 1); };
// real money packs (US dollars, in cents). Stripe refuses card payments under $0.50
const PACKS = [
  {id:'x10k', exp:10000, cents:50, name:'10,000 EXP', tag:'10K'}, {id:'x100k', exp:100000, cents:299, name:'100,000 EXP', tag:'100K'},
  {id:'x1m', exp:1000000, cents:599, name:'1,000,000 EXP', tag:'1M'}, {id:'x5m', exp:5000000, cents:999, name:'5,000,000 EXP', tag:'5M'},
  {id:'c100', coins:100, cents:99, name:'100 coins'}, {id:'c500', coins:500, cents:449, name:'500 coins'},
  {id:'c1500', coins:1500, cents:999, name:'1,500 coins'}, {id:'c5000', coins:5000, cents:2799, name:'5,000 coins'},
];
// extra stat points the admin gave themselves (t.xtra): every stat's cap grows just enough to have room for them
const XTRA_MAX = 8 * STAT_CAP_MAX - MAX_POINTS - BONUS_POINT_LVLS.length;
const xtraCap = t => t.xtra > 0 ? Math.min(STAT_CAP_MAX, Math.ceil((MAX_POINTS + BONUS_POINT_LVLS.length + t.xtra) / 8)) : 0;
const capOf = (t, k) => t.fixed && t.fixed[k] !== undefined ? t.fixed[k] : Math.max(MAXSTAT, xtraCap(t), Math.min(STAT_CAP_MAX, Math.floor((t.caps && +t.caps[k]) || MAXSTAT)));
const capSum = t => { let n = 0; for (const s of STATS) n += capOf(t, s.key); return n; };
// zoom: scroll to zoom in / out; tanks with a wider view (snipers) can zoom out much further
const ZOOM_IN_MAX = 0.6;
const maxZoomOut = cls => 2.5 + Math.max(0, ((CLASSES[cls] && CLASSES[cls].fov) || 1) - 1) * 6;

// ======================================================================
//  TANK CLASSES
// ======================================================================
// anim = barrel kicks back when it fires; recoil = how hard it pushes the tank
const G = o => Object.assign({kind:'gun',a:0,y:0,len:1.9,w:0.84,delay:0,dmg:1,pen:1,spd:1,size:1,spread:0.035,life:1,count:1,recoil:1,spdVar:0,knock:1,anim:1}, o);
const F = o => Object.assign({kind:'flame',a:0,y:0,len:1.65,w:0.55,w2:0.95,delay:0,dmg:1,size:1,life:1,spread:0.2,spd:1,recoil:0,anim:0}, o);
const M = o => Object.assign({kind:'mine',a:0,y:0,len:1.5,w:0.8,delay:0,dmg:2.4,pen:2.6,spd:1,size:1,life:22,recoil:0.4,fric:0.95,anim:1}, o);
const BM = o => Object.assign({kind:'beam',a:0,y:0,len:2.1,w:0.9,delay:0,dmg:1,spd:1,size:1,charge:1,recoil:0,anim:0,color:'#5cff7a'}, o);
const DR = o => Object.assign({kind:'drone',a:0,y:0,len:1.5,w:0.7,w2:1.15,delay:0,dmg:0.8,pen:3,spd:1,size:1,recoil:0,anim:1}, DRONE_DEF, o);
const ring = (n, fn) => Array.from({length:n}, (_, k) => fn(k, k * TAU / n));
const BUCK = {spread:0.11,dmg:0.5,pen:0.65,size:0.55,spd:1.35,spdVar:0.12,life:1.15};
const SHOT = {spread:0.4,dmg:0.85,pen:0.9,size:0.72,spd:1.1,spdVar:0.22,life:0.6};

const CLASSES = {
  default:{name:'Default',tier:1,reload:0.6,barrels:[G()],upg:['twin','spammer','sniper','flamethrower','side','landmine']},

  // ---- Twin line
  twin:{name:'Twin',tier:15,reload:0.6,barrels:[G({y:-0.5,w:0.72,dmg:0.68}),G({y:0.5,w:0.72,dmg:0.68,delay:0.5})],upg:['triway','fourway']},
  triway:{name:'Triway',tier:30,reload:0.68,barrels:[G({a:-0.7,len:1.75,dmg:0.72,delay:0.5}),G({a:0.7,len:1.75,dmg:0.72,delay:0.5}),G({len:2.0,dmg:0.75})],upg:['pentashot']},
  pentashot:{name:'Penta-Shot',tier:45,reload:0.72,barrels:[
    G({a:-0.84,len:1.62,dmg:0.62,delay:0.66}),G({a:0.84,len:1.62,dmg:0.62,delay:0.66}),
    G({a:-0.42,len:1.85,dmg:0.62,delay:0.33}),G({a:0.42,len:1.85,dmg:0.62,delay:0.33}),
    G({len:2.05,dmg:0.62})],upg:['spreadshot']},
  spreadshot:{name:'Spread-Shot',tier:60,reload:0.85,barrels:[
    ...[5,4,3,2,1].flatMap(i => [G({a:-i*0.27,len:1.95-i*0.11,w:0.5,dmg:0.45,delay:i/6}),G({a:i*0.27,len:1.95-i*0.11,w:0.5,dmg:0.45,delay:i/6})]),
    G({len:2.12,w:0.95,dmg:0.85})]},
  fourway:{name:'Fourway',tier:30,reload:0.62,barrels:ring(4,(k,a)=>G({a,dmg:0.75,delay:(k%2)*0.5})),upg:['octoshot']},
  octoshot:{name:'Octo-Shot',tier:45,reload:0.68,barrels:ring(8,(k,a)=>G({a,len:k%2?1.7:1.9,w:0.74,dmg:0.68,delay:(k%2)*0.5})),upg:['duodeca']},
  duodeca:{name:'Duo-Deca',tier:60,reload:0.72,barrels:ring(12,(k,a)=>G({a,len:k%2?1.6:1.92,w:0.6,dmg:0.6,delay:(k%3)/3}))},

  // ---- Spammer line
  spammer:{name:'Spammer',tier:15,reload:0.3,barrels:[G({len:1.8,w:0.8,w2:1.35,dmg:0.62,pen:0.85,spread:0.3})],upg:['pellet','gulper']},
  pellet:{name:'Pellet Shooter',tier:30,reload:0.3,barrels:[
    G({y:-0.34,len:1.65,w:0.34,dmg:0.42,pen:0.7,size:1.15,spread:0.09,delay:0.33}),
    G({y:0.34,len:1.65,w:0.34,dmg:0.42,pen:0.7,size:1.15,spread:0.09,delay:0.66}),
    G({len:1.9,w:0.34,dmg:0.42,pen:0.7,size:1.15,spread:0.09})],upg:['hurricane']},
  hurricane:{name:'Hurricane',tier:45,reload:0.28,barrels:[-2,2,-1,1,0].map(i=>G({a:i*0.07,y:i*0.22,len:1.95-Math.abs(i)*0.14,w:0.32,dmg:0.4,pen:0.7,size:1.15,spread:0.1,delay:((i+2)*2%5)/5})),upg:['highgunner']},
  highgunner:{name:'High Gunner',tier:60,reload:0.24,barrels:[-3,3,-2,2,-1,1,0].map(i=>G({y:i*0.21,len:2.05-Math.abs(i)*0.13,w:0.3,dmg:0.37,pen:0.72,size:1.15,spread:0.13,delay:((i+3)*3%7)/7}))},
  gulper:{name:'Gulper',tier:30,reload:2.4,barrels:[G({len:1.65,w:1.45,dmg:4.2,pen:5,spd:0.62,life:1.3,spread:0,recoil:6,knock:2})],upg:['bigshot']},
  bigshot:{name:'Big Shot',tier:45,reload:3.2,barrels:[G({len:1.75,w:1.8,dmg:6.5,pen:8,spd:0.55,life:1.4,spread:0,recoil:10,knock:3.2})]},

  // ---- Sniper line
  sniper:{name:'Sniper',tier:15,reload:1.3,fov:1.18,spdPierce:1,barrels:[G({len:2.55,dmg:1.5,pen:1.25,spd:1.45,life:1.25,spread:0.008,recoil:1.6})],upg:['scout','buckshot','shotgun']},
  scout:{name:'Scout',tier:30,reload:1.45,fov:1.32,spdPierce:1,barrels:[G({len:2.85,dmg:1.8,pen:1.4,spd:1.7,life:1.4,spread:0.004,recoil:2})],upg:['hitman']},
  hitman:{name:'Hitman',tier:45,reload:1.6,fov:1.46,spdPierce:1,spd:0.95,barrels:[G({len:3.15,w:0.9,dmg:2.15,pen:1.65,spd:1.95,life:1.5,spread:0,recoil:2.6})],upg:['divider']},
  divider:{name:'Divider',tier:60,reload:1.85,fov:1.42,spdPierce:1,spd:0.95,barrels:[G({len:2.95,w:1.0,dmg:2.0,pen:1.5,spd:1.7,life:1.3,spread:0,recoil:2.6,split:{n:7,dmg:0.55,pen:0.7,spd:0.8,life:0.45,size:0.55}})]},
  buckshot:{name:'Buckshot',tier:30,reload:1.55,fov:1.12,barrels:[G(Object.assign({len:2.45,w:0.95,count:6,recoil:2},BUCK))],upg:['doublebuck']},
  doublebuck:{name:'Double Buck',tier:45,reload:1.65,fov:1.12,barrels:[
    G(Object.assign({y:-0.5,len:2.4,w:0.78,count:5,recoil:1.6},BUCK)),
    G(Object.assign({y:0.5,len:2.4,w:0.78,count:5,recoil:1.6},BUCK))],upg:['megabuck']},
  megabuck:{name:'Mega Buck',tier:60,reload:1.8,fov:1.15,barrels:[
    G(Object.assign({y:-0.62,a:-0.06,len:2.1,w:0.7,count:4,recoil:1.2},BUCK)),
    G(Object.assign({y:0.62,a:0.06,len:2.1,w:0.7,count:4,recoil:1.2},BUCK)),
    G(Object.assign({len:2.6,w:0.95,count:8,recoil:2},BUCK))]},
  shotgun:{name:'Shotgun',tier:30,reload:1.8,barrels:[G(Object.assign({len:2.0,w:0.85,w2:1.25,count:5,recoil:3},SHOT))],upg:['doubleshotty']},
  doubleshotty:{name:'Double-Shotty',tier:45,reload:1.9,barrels:[
    G(Object.assign({a:-0.2,y:-0.2,len:1.95,w:0.7,w2:1.05,count:5,recoil:2.4},SHOT)),
    G(Object.assign({a:0.2,y:0.2,len:1.95,w:0.7,w2:1.05,count:5,recoil:2.4},SHOT))],upg:['megashot']},
  megashot:{name:'Mega-Shot',tier:60,reload:2.3,barrels:[G(Object.assign({},SHOT,{len:2.1,w:1.2,w2:1.75,count:13,spread:0.55,dmg:0.8,pen:0.95,size:0.68,spdVar:0.28,life:0.65,recoil:6}))]},

  // ---- Flame line
  flamethrower:{name:'Flamethrower',tier:15,flameRate:0.045,barrels:[F()],upg:['doubleflame']},
  doubleflame:{name:'Double Flame',tier:30,flameRate:0.045,barrels:[F({y:-0.45,a:-0.07,w:0.45,w2:0.8,dmg:0.8}),F({y:0.45,a:0.07,w:0.45,w2:0.8,dmg:0.8})],upg:['megaflame']},
  megaflame:{name:'Mega Flame',tier:55,flameRate:0.04,barrels:[F({len:1.85,w:0.8,w2:1.5,dmg:2.0,size:1.5,life:1.3,spread:0.28})]},

  // ---- Side
  side:{name:'Side',tier:15,reload:0.6,barrels:[G({a:Math.PI/2,len:1.65,dmg:0.75,delay:0.5}),G({a:-Math.PI/2,len:1.65,dmg:0.75,delay:0.5}),G({dmg:0.9})]},

  // ---- Landmine line
  landmine:{name:'Landmine',tier:15,reload:1.25,maxMines:12,barrels:[M()],upg:['doublemine','megamine']},
  doublemine:{name:'Double-Mine',tier:30,reload:1.25,maxMines:20,barrels:[M({y:-0.48,w:0.68}),M({y:0.48,w:0.68,delay:0.5})]},
  megamine:{name:'Mega Mine',tier:30,reload:2.3,maxMines:8,barrels:[M({w:1.15,len:1.6,dmg:4.6,pen:5.5,size:1.15,life:26,recoil:1})],upg:['ranger']},
  ranger:{name:'Ranger',tier:45,reload:2.3,fov:1.25,maxMines:8,barrels:[M({w:1.15,len:2.25,dmg:4.6,pen:5.5,size:1.15,life:28,spd:1.75,fric:0.965,recoil:1.2})],upg:['striker','landlord']},
  striker:{name:'Striker',tier:60,reload:0.85,fov:1.3,maxMines:14,barrels:[
    M({y:-0.42,w:0.76,len:2.3,dmg:3.0,pen:3.4,spd:2.2,fric:0.972,life:20}),
    M({y:0.42,w:0.76,len:2.3,dmg:3.0,pen:3.4,spd:2.2,fric:0.972,life:20,delay:0.5})]},
  landlord:{name:'Landlord',tier:60,reload:1.5,maxMines:30,barrels:ring(6,(k,a)=>M({a,len:1.6,w:0.7,dmg:2.6,pen:2.8,life:20,delay:(k%2)*0.5}))},
};
const PARENT = {};
for (const k in CLASSES) for (const u of (CLASSES[k].upg || [])) PARENT[u] = k;
const LEAVES = Object.keys(CLASSES).filter(k => !(CLASSES[k].upg && CLASSES[k].upg.length));
function pathTo(leaf){ const p = [leaf]; while (PARENT[p[0]] && p.length < 30) p.unshift(PARENT[p[0]]); return p; }
function classExtent(cn){ const q = CLASSES[cn]; let e = Math.max(1, q.bodyL || 1, q.bodyW || 1); for (const b of CLASSES[cn].barrels) e = Math.max(e, (b.x || 0) + b.len + Math.abs(b.y) * 0.5); return e; }

// ======================================================================
//  SHAPES
// ======================================================================
const SHAPE = {
  sq:   {name:'Square',         sides:4, R:22,  hp:14,   contact:2,   xp:15,   col:'#ffd85a', mass:1,   cr:0.86},
  tri:  {name:'Triangle',       sides:3, R:25,  hp:35,   contact:2.6, xp:35,   col:'#fb8a6a', mass:1.4, cr:0.7},
  pent: {name:'Pentagon',       sides:5, R:40,  hp:120,  contact:3,   xp:150,  col:'#8b93f7', mass:5,   cr:0.9},
  alpha:{name:'Alpha Pentagon', sides:5, R:118, hp:3000, contact:5,   xp:3000, col:'#7a83f2', mass:60,  cr:0.9},
};
const SHAPE_TARGET = { out:{sq:720, tri:250, pent:45}, nest:{pent:70, tri:20} };
// custom food (made in Tank Lab) is added to SHAPE with custom:true; bosses made in Tank Lab live in BOSSES
const BOSSES = {};
const bossTimers = {};   // boss id -> game time the next one may appear
const foodTimers = {};   // rare food id -> game time of its next 30-second roll
let ANY_UPG = [];        // tanks set to "upgrades from: any tank"
let lastBossAt = -1e9;   // when the last boss appeared (World Rules: gap between bosses)
function compileFood(d){
  const n = (v, lo, hi, def) => { v = +v; return isFinite(v) ? clamp(v, lo, hi) : def; };
  let sides = Math.round(n(d.sides, 0, 12, 4)); if (sides > 0 && sides < 3) sides = 3;
  const R = n(d.size, 8, 400, 30);
  return {name:String(d.name || 'Food').slice(0, 20) || 'Food', sides, R, hp:n(d.hp, 1, 1e6, 60), contact:n(d.contact, 0, 100, 2.5),
    xp:n(d.xp, 0, 1e6, 60), gems:Math.round(n(d.gems, 0, 10000, 0)), col:/^#[0-9a-f]{6}$/i.test(d.color) ? d.color : '#7ee08a',
    mass:Math.max(1, Math.pow(R / 22, 2) * 1.3), cr:sides ? clamp(Math.cos(Math.PI / sides) * 1.15, 0.65, 0.95) : 1,
    amount:Math.round(n(d.amount, 0, 400, 25)), area:['out', 'nest', 'any'].includes(d.area) ? d.area : 'out', custom:true,
    chance:n(d.chance, 0, 100, 100),   // 100 = always topped up; lower = that % chance every 30s to add one
    announce:d.announce === undefined || d.announce === null ? null : !!d.announce,   // null = announce only rare food
    item:!!d.item, itemChance:n(d.itemChance, 0, 100, 100), value:Math.round(n(d.value, 0, 1e7, 0)),   // goes into your inventory when you break it: keep, sell or open it (value 0 = worked out from what is inside)
    roll:!!d.roll,   // rolling animation of everything it can drop when you break it
    look:compileLook(d, sides)};
}
// how Lab food is drawn: body (polygon / star / circle) + outline + up to 12 decoration layers
const FOOD_LAYERS = ['poly', 'star', 'circle', 'ring'];
const MAX_FOOD_LAYERS = 12;
function compileLook(d, sides){
  const n = (v, lo, hi, def) => { v = +v; return isFinite(v) ? clamp(v, lo, hi) : def; };
  const col = c => /^#[0-9a-f]{6}$/i.test(c) ? c : null;
  const body = ['poly', 'star', 'circle'].includes(d.shape) ? d.shape : sides ? 'poly' : 'circle';
  return {body, inner:n(d.inner, 0.15, 0.95, 0.5), ol:col(d.outline), olw:n(d.olw, 0, 20, 4), spin:n(d.spin, -360, 360, 0) * Math.PI / 180,
    layers:(Array.isArray(d.layers) ? d.layers : []).slice(0, MAX_FOOD_LAYERS).filter(l => l && FOOD_LAYERS.includes(l.type)).map(l => ({
      type:l.type, sides:Math.round(n(l.sides, 3, 12, 5)), inner:n(l.inner, 0.15, 0.95, 0.5), size:n(l.size, 0.05, 2, 0.4),
      x:n(l.x, -2, 2, 0), y:n(l.y, -2, 2, 0), rot:n(l.rot, -360, 360, 0) * Math.PI / 180, count:Math.round(n(l.count, 1, 16, 1)),
      spin:n(l.spin, -720, 720, 0) * Math.PI / 180, color:col(l.color) || '#ffffff', outline:l.outline !== false}))};
}
function defFoodLayer(type){ return {type:FOOD_LAYERS.includes(type) ? type : 'circle', sides:5, inner:0.5, size:0.4, x:0, y:0, rot:0, count:1, spin:0, color:'#ffffff', outline:true}; }
// "looks like a sniper": its shooting barrels are guns, there are only a few, and they are long and fire one bullet at a time
function looksSniper(barrels){
  const guns = (barrels || []).filter(b => b.fire !== 0);
  return guns.length > 0 && guns.length <= 3 && guns.every(b => b.kind === 'gun' && (b.len || 0) >= 2.3 && (b.count || 1) === 1);
}
function compileBoss(d){
  const n = (v, lo, hi, def) => { v = +v; return isFinite(v) ? clamp(v, lo, hi) : def; };
  return {name:String(d.name || 'Boss').slice(0, 20) || 'Boss', cls:typeof d.tank === 'string' && d.tank ? d.tank : 'default',
    level:Math.round(n(d.level, 1, 300, 45)), hpMul:n(d.hpMul, 0.1, 100, 10), sizeMul:n(d.sizeMul, 0.3, 8, 2.2), dmgMul:n(d.dmgMul, 0.1, 20, 1.6),
    spdMul:n(d.spdMul, 0.1, 4, 0.75), bodyMul:n(d.bodyMul, 0, 50, 3), color:/^#[0-9a-f]{6}$/i.test(d.color) ? d.color : '#9b4dff',
    count:Math.round(n(d.count, 1, 5, 1)), respawn:n(d.respawn, 10, 3600, 180), area:['out', 'nest', 'any'].includes(d.area) ? d.area : 'any',
    xp:n(d.xp, 0, 1e7, 8000), gems:Math.round(n(d.gems, 0, 100000, 60)), stats:bossStats(d.stats)};
}
// a boss's fixed stat points (Tank Lab -> Bosses): {rate:10} = Fire Rate is always exactly 10. Missing = picked automatically.
function bossStats(src){
  const o = {};
  if (src && typeof src === 'object') for (const s of STATS) { const v = +src[s.key]; if (src[s.key] !== '' && src[s.key] !== null && isFinite(v)) o[s.key] = clamp(Math.round(v), 0, STAT_CAP_MAX); }
  return o;
}
function applyBossStats(t){
  const fx = t.boss && t.boss.stats; t.fixed = fx && Object.keys(fx).length ? fx : null;
  if (t.fixed) for (const k in t.fixed) t.stats[k] = t.fixed[k];
}

// ======================================================================
//  STATE
// ======================================================================
let UID = 0, gameTime = 0, FRAME = 0;
let tanks = [], shapes = [], projs = [], flames = [], fx = [];
// 8-player arenas: real players first, bots fill the empty seats (fixed, not adjustable)
// MAX_PLAYERS: most real players in one arena · BOT_FILL: bots top an arena up to this many tanks
const MAX_PLAYERS = 14, BOT_FILL = 14, botSkill = 1;
let humanSlots = 1;   // seats taken by real players (the server updates this)
let noBots = false;   // private arenas: players only
// Trading Plaza: a peaceful market (no shooting, no damage, no bots) in a square in the middle of the map
let PLAZA = false;
const PLAZA_HALF = 2100;
function setPlaza(on){ PLAZA = !!on; }
// where the trader bots have their stalls: a ring around the middle
const STALLS = Array.from({length:10}, (_, i) => { const a = -Math.PI / 2 + (i * 3 % 10 + 0.5) * Math.PI / 5; return {x:Math.round(CX + Math.cos(a) * 1480), y:Math.round(CY + Math.sin(a) * 1230)}; });
// a player's own booth: they put it anywhere there is room. Six places for things to sell, in two rows
const BOOTH = {w:215, up:205, down:300, stallDown:165, slots:6, colors:['#3f8fd8', '#e2434b', '#3fae4f', '#ff9f43', '#9b5cff', '#ff6fa8', '#2ab5a5', '#f2c230', '#2c3440', '#8a6a4a', '#7fd4ff', '#a8e05a'], roofs:['stripes', 'plain', 'checks', 'dots', 'zigzag', 'rainbow'], icons:['🏪', '⭐', '🔥', '💎', '👑', '🎯', '🍕', '🎁', '💀', '⚡', '🍀', '❄️']};
const boothSlot = (b, i) => ({x:b.x + (i % 3 - 1) * 125, y:b.y + 84 + Math.floor(i / 3) * 132});
const cleanBooth = b => { const n = (v, m) => { v = Math.floor(+v); return v >= 0 && v < m ? v : 0; }; b = b || {}; return {c:n(b.c, BOOTH.colors.length), p:n(b.p, BOOTH.roofs.length), e:n(b.e, BOOTH.icons.length)}; };
// why a booth can't stand here ('' = it can). taken = other booths and trader stalls: [{x, y, stall}]
function boothBlocked(x, y, taken){
  const lo = CX - PLAZA_HALF, hi = CX + PLAZA_HALF;
  if (!(x - BOOTH.w >= lo + 20 && x + BOOTH.w <= hi - 20 && y - BOOTH.up >= lo + 110 && y + BOOTH.down <= hi - 20)) return 'Too close to the edge';
  for (const o of taken) if (Math.abs(o.x - x) < BOOTH.w * 2 && y - BOOTH.up < o.y + (o.stall ? BOOTH.stallDown : BOOTH.down) && y + BOOTH.down > o.y - BOOTH.up) return 'Too close to another booth';
  return '';
}
const plazaBounds = () => PLAZA ? [CX - PLAZA_HALF, CX + PLAZA_HALF] : [0, WORLD];
// ======================================================================
//  MAZE MODE: a huge map full of walls. Blue team (left half) vs red team (right half), an open zone in the middle.
//  20 a side: real players first, bots fill the rest. The same seed always builds the same maze (server and page).
// ======================================================================
const MAZE_N = 32, MAZE_CELL = WORLD / MAZE_N, MAZE_WALL = 80, MAZE_TEAM = 20;
const TEAM_COL = {1:'#00b2e1', 2:'#f14e54'}, TEAM_NAME = {1:'Blue', 2:'Red'};
const MZ_MID0 = MAZE_N / 2 - 4, MZ_MID1 = MAZE_N / 2 + 3;   // middle zone: the 8x8 cells in the centre (open, no walls)
const MZ_BASE0 = MAZE_N / 2 - 2, MZ_BASE1 = MAZE_N / 2 + 1;   // team bases: 2 columns at each edge, these rows
let MAZE = null;                    // {seed, walls:[{x,y,w,h}], open:Uint8Array (1 right, 2 down, 4 left, 8 up), grid:[[wall indexes]]}
let mazeHumans = {1:0, 2:0};        // real players on each team (the server updates this)
const mazeRng = seed => () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
function buildMaze(seed){
  const N = MAZE_N, H = N / 2, R = mazeRng(seed), open = new Uint8Array(N * N);
  const id = (i, j) => j * N + i;
  const link = (i, j, d) => {   // d: 1 right, 2 down, 4 left, 8 up
    const di = d === 1 ? 1 : d === 4 ? -1 : 0, dj = d === 2 ? 1 : d === 8 ? -1 : 0, i2 = i + di, j2 = j + dj;
    if (i2 < 0 || j2 < 0 || i2 >= N || j2 >= N) return;
    open[id(i, j)] |= d; open[id(i2, j2)] |= d === 1 ? 4 : d === 4 ? 1 : d === 2 ? 8 : 2;
  };
  // 1) a perfect maze on the left half (recursive backtracker)
  const seen = new Uint8Array(N * N), stack = [[0, 0]]; seen[0] = 1;
  while (stack.length) {
    const [i, j] = stack[stack.length - 1], nb = [];
    for (const d of [1, 2, 4, 8]) {
      const i2 = i + (d === 1 ? 1 : d === 4 ? -1 : 0), j2 = j + (d === 2 ? 1 : d === 8 ? -1 : 0);
      if (i2 >= 0 && j2 >= 0 && i2 < H && j2 < N && !seen[id(i2, j2)]) nb.push([d, i2, j2]);
    }
    if (!nb.length) { stack.pop(); continue; }
    const [d, i2, j2] = nb[Math.floor(R() * nb.length)];
    link(i, j, d); seen[id(i2, j2)] = 1; stack.push([i2, j2]);
  }
  // 2) knock out extra walls so there are loops and flanking routes (not one long corridor)
  for (let j = 0; j < N; j++) for (let i = 0; i < H; i++) {
    if (i < H - 1 && !(open[id(i, j)] & 1) && R() < 0.3) link(i, j, 1);
    if (j < N - 1 && !(open[id(i, j)] & 2) && R() < 0.3) link(i, j, 2);
  }
  // 3) open areas: the middle zone and each team's base (left edge / right edge, middle rows)
  const clearBox = (i0, i1, j0, j1) => { for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { if (i < i1) link(i, j, 1); if (j < j1) link(i, j, 2); } };
  clearBox(MZ_MID0, H - 1, MZ_MID0, MZ_MID1);
  clearBox(0, 1, MZ_BASE0, MZ_BASE1);
  // 4) mirror the left half onto the right half (fair for both teams)
  for (let j = 0; j < N; j++) for (let i = 0; i < H; i++) {
    const o = open[id(i, j)], m = N - 1 - i;
    open[id(m, j)] = (o & 2) | (o & 8) | (o & 1 ? 4 : 0) | (o & 4 ? 1 : 0);
  }
  // 5) doors across the centre line: the whole middle zone, plus a few more for side routes
  clearBox(MZ_MID0, MZ_MID1, MZ_MID0, MZ_MID1);
  for (let j = 0; j < N; j++) if (j < MZ_MID0 || j > MZ_MID1) { if (R() < 0.35 || j === 2 || j === N - 3) link(H - 1, j, 1); }
  // walls as rectangles, merging straight runs
  const C = MAZE_CELL, T = MAZE_WALL, walls = [];
  for (let i = 0; i < N - 1; i++) {   // vertical walls between column i and i+1
    let run = -1;
    for (let j = 0; j <= N; j++) {
      const shut = j < N && !(open[id(i, j)] & 1);
      if (shut && run < 0) run = j;
      if (!shut && run >= 0) { walls.push({x:(i + 1) * C - T / 2, y:run * C - T / 2, w:T, h:(j - run) * C + T}); run = -1; }
    }
  }
  for (let j = 0; j < N - 1; j++) {   // horizontal walls between row j and j+1
    let run = -1;
    for (let i = 0; i <= N; i++) {
      const shut = i < N && !(open[id(i, j)] & 2);
      if (shut && run < 0) run = i;
      if (!shut && run >= 0) { walls.push({x:run * C - T / 2, y:(j + 1) * C - T / 2, w:(i - run) * C + T, h:T}); run = -1; }
    }
  }
  // which walls touch each cell (so collision checks only look at a handful)
  const grid = Array.from({length:N * N}, () => []);
  walls.forEach((w, k) => {
    const i0 = Math.max(0, Math.floor(w.x / C)), i1 = Math.min(N - 1, Math.floor((w.x + w.w) / C));
    const j0 = Math.max(0, Math.floor(w.y / C)), j1 = Math.min(N - 1, Math.floor((w.y + w.h) / C));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) grid[id(i, j)].push(k);
  });
  return {seed, walls, open, grid, flow:new Map()};
}
function setMaze(seed){ MAZE = seed ? buildMaze(seed) : null; }
// team bases are safe zones: the other team's tanks can't get in, and their bullets stop at the edge
function baseRect(team){
  const C = MAZE_CELL, y = MZ_BASE0 * C, h = (MZ_BASE1 - MZ_BASE0 + 1) * C, w = C * 2 - MAZE_WALL / 2;
  return team === 1 ? {x:-200, y, w:w + 200, h} : {x:WORLD - w, y, w:w + 200, h};
}
// which base (1 or 2) a circle touches, 0 if none
function baseAt(x, y, r){
  if (!MAZE) return 0;
  for (const tm of [1, 2]) { const b = baseRect(tm), cx = clamp(x, b.x, b.x + b.w), cy = clamp(y, b.y, b.y + b.h); if ((x - cx) ** 2 + (y - cy) ** 2 < r * r) return tm; }
  return 0;
}
// keep a tank (or mine) out of the enemy base
function basePush(e, bounce){
  if (!MAZE) return false;
  let hit = false;
  for (const tm of [1, 2]) if (e.mteam !== tm) { if (rectPush(e, baseRect(tm), bounce)) hit = true; }
  return hit;
}
function setMazeHumans(b, r){ mazeHumans = {1:b | 0, 2:r | 0}; }
const mzCell = v => clamp(Math.floor(v / MAZE_CELL), 0, MAZE_N - 1);
// walls near a circle at (x, y) with radius r
function wallsNear(x, y, r, fn){
  if (!MAZE) return;
  const i0 = mzCell(x - r), i1 = mzCell(x + r), j0 = mzCell(y - r), j1 = mzCell(y + r);
  if (i0 === i1 && j0 === j1) { for (const k of MAZE.grid[j0 * MAZE_N + i0]) fn(MAZE.walls[k]); return; }
  const seen = new Set();
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) for (const k of MAZE.grid[j * MAZE_N + i]) if (!seen.has(k)) { seen.add(k); fn(MAZE.walls[k]); }
}
function inWall(x, y, r){
  if (x < 0 || y < 0 || x > WORLD || y > WORLD) return true;   // past the map edge counts as wall (shots stop there)
  let hit = false;
  wallsNear(x, y, r, w => { if (!hit) { const cx = clamp(x, w.x, w.x + w.w), cy = clamp(y, w.y, w.y + w.h); if ((x - cx) ** 2 + (y - cy) ** 2 < r * r) hit = true; } });
  return hit;
}
// push a circle out of the walls (and stop it moving into them). Returns true if it touched one.
function wallPush(e, bounce){
  let hit = false;
  for (let pass = 0; pass < 2; pass++) wallsNear(e.x, e.y, e.r, w => { if (rectPush(e, w, bounce)) hit = true; });
  return hit;
}
function rectPush(e, w, bounce){
  let hit = false;
  {
    const cx = clamp(e.x, w.x, w.x + w.w), cy = clamp(e.y, w.y, w.y + w.h);
    let dx = e.x - cx, dy = e.y - cy, d2 = dx * dx + dy * dy;
    if (d2 >= e.r * e.r) return false;
    hit = true;
    let d = Math.sqrt(d2), nx, ny;
    if (d < 0.01) {   // centre inside the wall: leave by the nearest side
      const l = e.x - w.x, rr = w.x + w.w - e.x, t = e.y - w.y, b = w.y + w.h - e.y, m = Math.min(l, rr, t, b);
      nx = m === l ? -1 : m === rr ? 1 : 0; ny = m === t ? -1 : m === b ? 1 : 0; if (!nx && !ny) nx = 1;
      d = -(m === l ? l : m === rr ? rr : m === t ? t : b);
    } else { nx = dx / d; ny = dy / d; }
    const push = e.r - d; e.x += nx * push; e.y += ny * push;
    const vn = e.vx * nx + e.vy * ny;
    if (vn < 0) { const k = bounce ? 2 : 1; e.vx -= vn * nx * k; e.vy -= vn * ny * k; }
  }
  return hit;
}
// can you see (and shoot) from one point to another without a wall in the way?
function losClear(x0, y0, x1, y1, pad){
  if (!MAZE) return true;
  const d = Math.hypot(x1 - x0, y1 - y0), n = Math.max(1, Math.ceil(d / 60));
  for (let k = 1; k < n; k++) { const f = k / n; if (inWall(x0 + (x1 - x0) * f, y0 + (y1 - y0) * f, pad || 8)) return false; }
  return true;
}
// how many steps from every cell to a goal cell (cached per goal)
function mazeFlow(goal){
  let D = MAZE.flow.get(goal);
  if (D) return D;
  const N = MAZE_N; D = new Int16Array(N * N).fill(-1); D[goal] = 0;
  const q = [goal];
  for (let h = 0; h < q.length; h++) {
    const c = q[h], i = c % N, j = (c - i) / N, o = MAZE.open[c];
    const nb = [o & 1 ? c + 1 : -1, o & 2 ? c + N : -1, o & 4 ? c - 1 : -1, o & 8 ? c - N : -1];
    for (const n of nb) if (n >= 0 && D[n] < 0) { D[n] = D[c] + 1; q.push(n); }
    void j;
  }
  MAZE.flow.set(goal, D);
  return D;
}
// the next point to walk to on the way to (gx, gy) through the maze
function mazeStep(t, gx, gy){
  const N = MAZE_N, C = MAZE_CELL;
  if (losClear(t.x, t.y, gx, gy, t.r + 6)) return {x:gx, y:gy};
  const D = mazeFlow(mzCell(gy) * N + mzCell(gx));
  let c = mzCell(t.y) * N + mzCell(t.x), best = null;
  for (let s = 0; s < 3; s++) {   // look up to 3 cells ahead and take the furthest one in plain sight
    const o = MAZE.open[c]; let nx = -1;
    for (const [bit, n] of [[1, c + 1], [2, c + N], [4, c - 1], [8, c - N]]) if (o & bit && D[n] >= 0 && D[n] < D[c] && (nx < 0 || D[n] < D[nx])) nx = n;
    if (nx < 0) break;
    const px = (nx % N + 0.5) * C, py = (Math.floor(nx / N) + 0.5) * C;
    if (s > 0 && !losClear(t.x, t.y, px, py, t.r + 6)) break;
    best = {x:px, y:py}; c = nx;
  }
  return best || {x:gx, y:gy};
}
// a random open spot (not inside a wall). side: 1 blue half, 2 red half, 'mid' middle zone, 'base1' / 'base2'
function mazeSpot(side, r){
  const C = MAZE_CELL;
  for (let k = 0; k < 40; k++) {
    let x, y;
    if (side === 'base1' || side === 'base2') { x = rnd(C * 0.35, C * 1.65); y = rnd(C * (MZ_BASE0 + 0.3), C * (MZ_BASE1 + 0.7)); if (side === 'base2') x = WORLD - x; }
    else if (side === 'mid') { x = rnd(C * MZ_MID0, C * (MZ_MID1 + 1)); y = rnd(C * MZ_MID0, C * (MZ_MID1 + 1)); }
    else { x = rnd(150, WORLD / 2 - 150); y = rnd(150, WORLD - 150); if (side === 2) x = WORLD - x; else if (!side && Math.random() < 0.5) x = WORLD - x; }
    if (!inWall(x, y, (r || 30) + 20) && (String(side).startsWith('base') || !baseAt(x, y, (r || 30) + 40))) return {x, y};
  }
  return {x:CX, y:CY};
}
const sameTeam = (a, b) => !!(a.mteam && a.mteam === b.mteam);
// a shot that has flown into a base it doesn't belong to
const enemyBase = p => { const b = baseAt(p.x, p.y, (p.r || 5) * 0.5); return b !== 0 && b !== p.mteam; };
// a tank sitting in its own base can't be reached: bots don't bother with it
const safeInBase = e => MAZE && e.mteam && baseAt(e.x, e.y, 1) === e.mteam;
const botTarget = () => noBots ? 0 : Math.max(0, BOT_FILL - humanSlots);
// level you come back at after dying (e.g. 40% kept: Lvl 50 -> Lvl 20)
// dying past level 150 always puts you back at level 60, however high you were
const KEEP_PAST = 150, KEEP_TO = 60;
const keptLevel = L => L > KEEP_PAST ? KEEP_TO : Math.max(1, Math.round(L * RULES.keepLevels / 100));
let alphaTimer = 25;
let botQueue = [];
// start an empty arena (used when switching between the online match and Sandbox / Test drive)
function resetWorld(){
  tanks = []; shapes = []; projs = []; flames = []; fx = []; botQueue = []; mazeQueue[1] = mazeQueue[2] = null;
  for (const k in bossTimers) delete bossTimers[k];
  for (const k in foodTimers) delete foodTimers[k];
  lastBossAt = -1e9;
  for (const k in PROF) delete PROF[k];
}
function initWorld(){
  if (PLAZA) return;   // the market has nothing to shoot
  for (let i = 0; i < SHAPE_TARGET.out.sq * RULES.shapeMul; i++) spawnShape('sq', false);
  for (let i = 0; i < SHAPE_TARGET.out.tri * RULES.shapeMul; i++) spawnShape('tri', false);
  for (let i = 0; i < SHAPE_TARGET.out.pent * RULES.shapeMul; i++) spawnShape('pent', false);
  for (let i = 0; i < SHAPE_TARGET.nest.pent * RULES.shapeMul; i++) spawnShape('pent', true);
  for (let i = 0; i < SHAPE_TARGET.nest.tri * RULES.shapeMul; i++) spawnShape('tri', true);
  if (RULES.alpha) spawnShape('alpha', true);
  for (const k in SHAPE) { const d = SHAPE[k]; if (d.custom && d.chance >= 100) for (let i = 0; i < d.amount * RULES.shapeMul; i++) spawnShape(k, foodNest(d)); }
  alphaTimer = 60;
  if (MAZE) { for (const tm of [1, 2]) for (let i = 0; i < mazeBotTarget(tm); i++) makeBot(1 + Math.floor(Math.pow(Math.random(), 1.4) * 52), tm); }
  else for (let i = 0; i < botTarget(); i++) makeBot(1 + Math.floor(Math.pow(Math.random(), 1.4) * 52));
}
const mazeBotTarget = tm => Math.max(0, MAZE_TEAM - (mazeHumans[tm] || 0));
// ======================================================================
//  WINTER MAP (World Rules: "Christmas & New Year maps"): Christmas trees, snowmen and giant presents in the normal arena.
//  They are solid: tanks go around them and shots stop at them. Always in the same places, on the server and in the page.
// ======================================================================
const SOLIDS = [], SOLID_CELL = 400, SOLID_N = Math.ceil(WORLD / SOLID_CELL);
const SOLID_GRID = Array.from({length:SOLID_N * SOLID_N}, () => []);
const PATH_W = 420, GLADE = 3000, GLADE_R = 560;   // snow paths from the lake to each side; a round clearing in each quarter
(() => {
  const R = mazeRng(20261225), q = [GLADE, WORLD - GLADE];
  const add = (k, x, y, r) => SOLIDS.push({k, x:Math.round(x), y:Math.round(y), r, v:Math.floor(R() * 1000)});
  add('big', CX, CY, 170);                                   // the giant tree in the middle of the frozen lake
  for (let d = NEST_R + 380; d < CX - 350; d += 620) for (const side of [-1, 1]) {   // trees along the four paths
    const o = side * (PATH_W / 2 + 130), r = [66, 80][Math.floor(R() * 2)];
    add('tree', CX + d, CY + o, r); add('tree', CX - d, CY + o, r); add('tree', CX + o, CY + d, r); add('tree', CX + o, CY - d, r);
  }
  for (const gx of q) for (const gy of q) for (let i = 0; i < 8; i++) {   // snowmen and presents around each clearing
    const a = (i + 0.5) * TAU / 8; add(i % 2 ? 'gift' : 'snowman', gx + Math.cos(a) * (GLADE_R + 70), gy + Math.sin(a) * (GLADE_R + 70), i % 2 ? 58 : 54);
  }
  for (let n = 0, tries = 0; n < 46 && tries < 4000; tries++) {   // loose pines everywhere else
    const x = 450 + R() * (WORLD - 900), y = 450 + R() * (WORLD - 900), r = [66, 80, 94][Math.floor(R() * 3)];
    if (Math.hypot(x - CX, y - CY) < NEST_R + 260 || Math.abs(x - CX) < PATH_W || Math.abs(y - CY) < PATH_W) continue;
    if (q.some(gx => q.some(gy => Math.hypot(x - gx, y - gy) < GLADE_R + 330)) || SOLIDS.some(o => Math.hypot(o.x - x, o.y - y) < o.r + r + 260)) continue;
    add('tree', x, y, r); n++;
  }
  SOLIDS.forEach((o, k) => {
    for (let j = Math.floor((o.y - o.r) / SOLID_CELL); j <= Math.floor((o.y + o.r) / SOLID_CELL); j++)
      for (let i = Math.floor((o.x - o.r) / SOLID_CELL); i <= Math.floor((o.x + o.r) / SOLID_CELL); i++) SOLID_GRID[j * SOLID_N + i].push(o);
  });
})();
const solidsOn = () => RULES.holiday && !MAZE && !PLAZA;
const soCell = v => clamp(Math.floor(v / SOLID_CELL), 0, SOLID_N - 1);
// solid things near a circle (one may come up twice if it sits across two squares: harmless)
function solidsNear(x, y, r, fn){
  const i1 = soCell(x + r), j1 = soCell(y + r);
  for (let j = soCell(y - r); j <= j1; j++) for (let i = soCell(x - r); i <= i1; i++) { const L = SOLID_GRID[j * SOLID_N + i]; for (let k = 0; k < L.length; k++) fn(L[k]); }
}
function inSolid(x, y, r){
  if (!solidsOn()) return false;
  let hit = false;
  solidsNear(x, y, r, o => { if ((o.x - x) ** 2 + (o.y - y) ** 2 < (o.r + r) ** 2) hit = true; });
  return hit;
}
// push a circle out (tanks slide around, food and mines bounce off)
function solidPush(e, bounce){
  if (!solidsOn()) return false;
  let hit = false;
  solidsNear(e.x, e.y, e.r, o => {
    let dx = e.x - o.x, dy = e.y - o.y; const rr = e.r + o.r, d2 = dx * dx + dy * dy;
    if (d2 >= rr * rr) return;
    let d = Math.sqrt(d2); if (d < 0.01) { dx = 1; dy = 0; d = 1; }
    const nx = dx / d, ny = dy / d; hit = true;
    e.x = o.x + nx * rr; e.y = o.y + ny * rr;
    const vn = e.vx * nx + e.vy * ny;
    if (vn < 0) { const k = bounce ? 2 : 1; e.vx -= vn * nx * k; e.vy -= vn * ny * k; }
  });
  return hit;
}
// is something solid between two points?
function solidBetween(x0, y0, x1, y1){
  if (!solidsOn()) return false;
  const dx = x1 - x0, dy = y1 - y0, L2 = dx * dx + dy * dy || 1;
  for (const o of SOLIDS) {
    const f = clamp(((o.x - x0) * dx + (o.y - y0) * dy) / L2, 0, 1), px = x0 + dx * f - o.x, py = y0 + dy * f - o.y;
    if (px * px + py * py < o.r * o.r) return true;
  }
  return false;
}
// bots: walk around whatever solid thing is in the way
function steerSolids(t, mx, my, side){
  if (!solidsOn()) return [mx, my];
  solidsNear(t.x, t.y, t.r + 150, o => {
    const dx = o.x - t.x, dy = o.y - t.y, d = Math.hypot(dx, dy) || 1, gap = d - o.r - t.r;
    if (gap > 150) return;
    const ux = dx / d, uy = dy / d, into = mx * ux + my * uy;
    if (into <= 0) return;
    const turn = -mx * uy + my * ux, s = Math.abs(turn) < 0.15 ? side : Math.sign(turn), k = into * (1 - Math.max(0, gap) / 150);
    mx += -uy * s * k * 1.3 - ux * k; my += ux * s * k * 1.3 - uy * k;
  });
  return [mx, my];
}

// ======================================================================
//  SPATIAL GRID
// ======================================================================
const CELL = 128, GN = Math.ceil(WORLD / CELL) + 3;
const cells = Array.from({length:GN * GN}, () => []);
const usedCells = [];
let QID = 0;
const cIdx = v => { const c = Math.floor(v / CELL) + 1; return c < 0 ? 0 : c >= GN ? GN - 1 : c; };
function gClear(){ for (const k of usedCells) cells[k].length = 0; usedCells.length = 0; }
// ---- BODY SHAPE (Tank Lab: "Body length ×" / "Body width ×"): a tank's body can be an oval that turns with it
const ovalOf = e => { const c = e.type === 'tank' && CLASSES[e.cls]; return c && c.oval ? c : null; };
// the furthest its body reaches from its middle
const bodyReach = e => { const c = ovalOf(e); return c ? e.r * Math.max(c.bodyL, c.bodyW) : e.r; };
// how far the edge of an oval is from its middle, a = angle from its front
const ovalEdge = (L, W, a) => L * W / Math.hypot(W * Math.cos(a), L * Math.sin(a));
// how far its body goes in the direction (dx, dy)
const bodyR = (e, dx, dy) => { const c = ovalOf(e); return c ? e.r * ovalEdge(c.bodyL, c.bodyW, Math.atan2(dy, dx) - e.angle) : e.r; };
// half of how thick it looks along the direction a
const bodyHalf = (e, a) => { const c = ovalOf(e); return c ? e.r * Math.hypot(c.bodyL * Math.cos(a - e.angle), c.bodyW * Math.sin(a - e.angle)) : e.r; };
function gInsert(e){
  const R = bodyReach(e), x0 = cIdx(e.x - R), x1 = cIdx(e.x + R), y0 = cIdx(e.y - R), y1 = cIdx(e.y + R);
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const k = y * GN + x, c = cells[k];
    if (c.length === 0) usedCells.push(k);
    c.push(e);
  }
}
function gQuery(x, y, r, fn){
  const q = ++QID;
  const x0 = cIdx(x - r), x1 = cIdx(x + r), y0 = cIdx(y - r), y1 = cIdx(y + r);
  for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) {
    const c = cells[cy * GN + cx];
    for (let i = 0; i < c.length; i++) { const e = c[i]; if (e._q === q) continue; e._q = q; fn(e); }
  }
}

// ======================================================================
//  ENTITY CREATION
// ======================================================================
const foodNest = d => d.area === 'nest' ? true : d.area === 'any' ? Math.random() < 0.2 : false;
function foodAppeared(s, d){ if (HOOKS.foodSpawn && (d.announce === null ? d.chance < 100 : d.announce)) HOOKS.foodSpawn(s, d); }
function spawnShape(kind, nest){
  const d = SHAPE[kind];
  let x = CX, y = CY;
  for (let i = 0; i < 14; i++) {
    if (nest) { const a = Math.random() * TAU, rr = Math.sqrt(Math.random()) * (NEST_R - d.R - 20); x = CX + Math.cos(a) * rr; y = CY + Math.sin(a) * rr; }
    else { x = rnd(60, WORLD - 60); y = rnd(60, WORLD - 60); if (Math.hypot(x - CX, y - CY) < NEST_R + 60) continue; }
    let ok = !(MAZE && inWall(x, y, d.R + 15)) && !inSolid(x, y, d.R + 15);
    for (const t of tanks) if ((t.x - x) ** 2 + (t.y - y) ** 2 < 320 * 320) { ok = false; break; }
    if (ok) break;
  }
  const s = {type:'shape', kind, uid:++UID, x, y, vx:0, vy:0, R:d.R, r:d.R * d.cr, hp:d.hp, maxHp:d.hp,
    rot:Math.random() * TAU, rs:rnd(-0.35, 0.35), drift:Math.random() * TAU, nest, lastHurt:-99, flash:0, born:gameTime};
  shapes.push(s);
  return s;
}

function newTank(name, isBot, color){
  const t = {type:'tank', uid:++UID, name, isBot, color, x:CX, y:CY, vx:0, vy:0, angle:Math.random() * TAU,
    cls:'default', score:0, level:1, stats:{regen:0,hp:0,body:0,range:0,pen:0,dmg:0,rate:0,spd:0}, spent:0,
    hp:50, maxHp:50, r:25, bt:[], kick:[], firing:false, wasFiring:false, alive:true, dead:false,
    lastHurt:-99, flash:0, input:{x:0, y:0}, mines:[], kills:0, born:gameTime, shield:2.5, ai:null, lastAttacker:null,
    combatUntil:-1, skin:null, afterburn:null, acctKey:null};
  setClass(t, 'default');
  return t;
}
function placeTank(t){
  if (PLAZA) { t.x = CX + rnd(-750, 750); t.y = CY + rnd(-600, 600); return; }   // in the middle, between the stalls
  if (MAZE) { const p = mazeSpot(t.mteam ? 'base' + t.mteam : 0, t.r); t.x = p.x; t.y = p.y; return; }
  let best = null, bestD = -1;
  for (let i = 0; i < 30; i++) {
    const x = rnd(250, WORLD - 250), y = rnd(250, WORLD - 250);
    if (Math.hypot(x - CX, y - CY) < NEST_R + 200 || inSolid(x, y, t.r + 40)) continue;
    let md = 1e9;
    for (const o of tanks) if (o !== t && o.alive) md = Math.min(md, Math.hypot(o.x - x, o.y - y));
    if (md > bestD) { bestD = md; best = {x, y}; }
    if (md > 1300) break;
  }
  if (!best) best = {x:300, y:300};
  t.x = best.x; t.y = best.y;
}
function setClass(t, c){
  if (t.cls !== c) t.dFull = null;   // a new tank gets its starting drones again
  t.cls = c;
  const n = CLASSES[c].barrels.length;
  t.bt = new Array(n).fill(0);
  t.kick = new Array(n).fill(0);
  t.wasFiring = false;
}
function refreshTank(t){
  const L = levelFor(t.score), E = effLvl(L);
  t.level = L;
  const c = CLASSES[t.cls] || CLASSES.default;
  const bm = t.bossMul;
  t.r = 25 * Math.pow(1.0085, E - 1) * (c.size || 1) * (bm ? bm.size : 1);
  const mh = (50 + 2 * (E - 1) + RULES.sHp * t.stats.hp * statMulOf(t).hp) * (c.hpMul || 1) * (bm ? bm.hp : 1);
  if (mh !== t.maxHp) { t.hp = t.hp / t.maxHp * mh; t.maxHp = mh; }
}
const freePoints = t => Math.min(pointsAt(t.level, capSum(t)) + (t.xtra || 0), capSum(t)) - t.spent;
// change the extra points mid-game; if what is already spent no longer fits, all points come back to be spent again
function setXtra(t, n){
  t.xtra = n;
  if (freePoints(t) < 0 || STATS.some(s => t.stats[s.key] > capOf(t, s.key))) { for (const s of STATS) if (!(t.fixed && t.fixed[s.key] !== undefined)) t.stats[s.key] = 0; t.spent = 0; refreshTank(t); }
}
// per-tank stat scaling (1 = normal); built-in tanks have none unless edited in Tank Lab
const NO_STATMUL = {regen:1, hp:1, body:1, range:1, pen:1, dmg:1, rate:1, spd:1};
const statMulOf = t => (CLASSES[t.cls] && CLASSES[t.cls].statMul) || NO_STATMUL;
function addStat(t, k){
  if (t.fixed && t.fixed[k] !== undefined) return false;
  if (freePoints(t) > 0 && t.stats[k] < capOf(t, k)) { t.stats[k]++; t.spent++; refreshTank(t); return true; }
  return false;
}
// private custom tanks: only listed accounts (and the admin) may pick them; bots never do
function canUseClass(t, u){
  const c = CLASSES[u];
  if (!c) return false;
  if (!c.allow && !c.locked) return true;
  if (t.isBot || !t.acctKey) return false;
  // shop / drop tanks: you have to own it (bought, dropped or traded to you) - nobody skips this, not even the admin
  if (c.locked) { const own = t.owned || (HOOKS.ownedOf && HOOKS.ownedOf(t)) || []; if (!own.includes(u)) return false; }
  if (c.allow && t.acctKey !== ADMIN_KEY && !c.allow.includes(t.acctKey)) return false;
  return true;
}
function availableUpgrades(t){
  const out = (CLASSES[t.cls].upg || []).concat(CLASSES[t.cls].also || []).filter((u, i, a) => a.indexOf(u) === i && CLASSES[u] && CLASSES[u].tier <= t.level && canUseClass(t, u));
  for (const u of ANY_UPG) if (u !== t.cls && !out.includes(u) && CLASSES[u] && CLASSES[u].tier <= t.level && canUseClass(t, u)) out.push(u);
  return out;
}
function getMods(t){
  const R = RULES, m = statMulOf(t), st = t.stats;
  // stat points, each scaled by this tank's own "stat scaling ×" (set in Tank Lab)
  const s = {range:st.range * m.range, pen:st.pen * m.pen, dmg:st.dmg * m.dmg, rate:st.rate * m.rate};
  return {
    dmg:(1 + R.sDmg / 100 * s.dmg) * (t.bossMul ? t.bossMul.dmg : 1), pen:1 + R.sPen * 1.1 / 100 * s.pen, reload:Math.max(0.15, 1 - R.sRate / 100 * s.rate),
    // Range: at 7 points with the default 8 rule -> bullets fly x2.1 as long and x1.6 as fast (the rule scales this up/down)
    life:1 + 1.1 * R.sRange / 56 * s.range, bspd:1 + 0.6 * R.sRange / 56 * s.range,
    // Fire Rate powers up flame afterburn (damage and how long it lasts)
    burn:1 + 0.06 * s.rate, burnTime:1 + 0.15 * s.rate, flameSize:1 + R.sPen / 800 * s.pen,
    mineSpd:1 + R.sRange / 240 * s.range, mineLife:1 + R.sRange / 150 * s.range,
  };
}
// how far a tank sees: set by its tank type only (your level never zooms the camera out)
function viewRange(t){ return 1050 * (CLASSES[t.cls].fov || 1); }
function contactDmg(e){
  if (e.type === 'tank') return (2 + RULES.sBody * e.stats.body * statMulOf(e).body) * (1 + 0.006 * (effLvl(e.level) - 1)) * ((CLASSES[e.cls] || {}).bodyMul || 1) * (e.bossMul ? e.bossMul.body : 1);
  if (e.type === 'shape') return SHAPE[e.kind].contact;
  return e.dmg;
}
function massOf(e){
  if (e.type === 'tank') return 2.5 * (e.r / 25) ** 2;
  if (e.type === 'shape') return SHAPE[e.kind].mass;
  if (e.type === 'mine') return 4 * (e.r / 14) ** 2;
  if (e.type === 'drone') return 0.8 * (e.r / 11) ** 2;
  return 0.5;
}
const teamOf = e => e.type === 'shape' ? 0 : e.mteam ? -e.mteam : e.type === 'tank' ? e.uid : e.team;
const ownerOf = s => !s ? null : s.type === 'tank' ? s : (s.owner || null);

// ======================================================================
//  SHOOTING
// ======================================================================
// seconds between shots of one barrel (flames puff at their own pace, a laser beam has to charge up first)
function barrelGap(c, b, R, m){ return b.kind === 'drone' ? b.every * (m ? m.reload : 1) / (b.rate || 1) : b.kind === 'beam' ? b.charge * (m ? m.reload : 1) : (b.kind === 'flame' ? c.flameRate : R) / (b.rate || 1); }
// how long a barrel waits when you start holding fire: a beam needs its whole charge every time
const firstWait = (b, rr) => b.kind === 'drone' ? 0 : b.kind === 'beam' ? rr : b.delay * rr;
function tankShoot(t, dt){
  const c = CLASSES[t.cls], m = getMods(t);
  const noFuel = !flameEnergy(t, dt);   // flame barrels can't fire: no Cylinders, or out of energy
  const R = (c.reload || 0.6) * m.reload;
  const firing = t.firing;
  if (firing && !t.wasFiring) {
    c.barrels.forEach((b, i) => { const rr = barrelGap(c, b, R, m); t.bt[i] = Math.max(t.bt[i], firstWait(b, rr)); });
  }
  t.wasFiring = firing;
  for (let i = 0; i < c.barrels.length; i++) {
    const b = c.barrels[i];
    if (b.fire === 0) continue;   // decoration-only barrel
    if (b.kind === 'drone') { droneBarrel(t, b, i, c, R, m, dt); continue; }
    const rr = barrelGap(c, b, R, m);   // each barrel can fire faster / slower
    t.bt[i] -= dt;
    if (firing && !(noFuel && b.kind === 'flame')) {
      if (t.bt[i] <= 0) { fireBarrel(t, b, i, m); t.bt[i] += rr; if (t.bt[i] < 0) t.bt[i] = 0; }
    } else if (t.bt[i] < 0) t.bt[i] = 0;
  }
  t.beams = beamRows(t, m);
}
// ---- LASER BEAM
// Hold fire and a beam barrel charges up, then lets go one instant blast that hits everything in its line, however
// many. Only maze walls and the enemy base stop it. Let go early and the charge is lost. Damage, Fire Rate (charges
// faster) and Range (longer beam) points work on it.
const BEAM_DMG = 40, BEAM_RANGE = 1000, BEAM_FADE = 0.4;
// one blast: {len (from the muzzle), half (half its thickness), hits, stopped (by a wall)}
function castBeam(t, b, m){
  const [mx, my, ang] = shotOrigin(t, b), ca = Math.cos(ang), sa = Math.sin(ang);
  const half = Math.max(1.5, t.r * b.w * 0.24 * b.size);
  // it starts inside the barrel, so nothing can hide by touching you
  const back = b.sa ? 0 : Math.max(0, b.len + (b.sx || 0)) * t.r;
  let end = BEAM_RANGE * b.spd * m.life, stopped = false;
  if (MAZE) for (let d = -back; d < end; d += 8) {
    const x = mx + ca * d, y = my + sa * d;
    if (inWall(x, y, Math.min(half, 6)) || enemyBase({x, y, r:half, mteam:t.mteam})) { end = d; stopped = true; break; }
  }
  const mine = teamOf(t), found = [];
  for (const list of [tanks, shapes, projs]) for (const e of list) {
    if (e === t || e.dead || e.alive === false || e.type === 'bullet') continue;
    const dx = e.x - mx, dy = e.y - my, along = dx * ca + dy * sa, rr = bodyHalf(e, ang + Math.PI / 2) + half, ra = bodyHalf(e, ang) + half;
    if (along + ra < -back || along - ra > end) continue;
    const off = dx * sa - dy * ca;
    if (Math.abs(off) >= rr || teamOf(e) === mine) continue;
    const h = ra * Math.sqrt(1 - (off / rr) ** 2);
    if (along + h < -back || along - h > end) continue;
    found.push(e);
  }
  return {x:mx, y:my, a:ang, len:Math.max(0, end), half, hits:found, stopped};
}
// fires one barrel's blast; the flash stays where it was shot while it fades
function beamBlast(t, b, i, m){ const ray = castBeam(t, b, m); (t.blast || (t.blast = {}))[i] = Object.assign(ray, {at:gameTime}); return ray; }
// what gets drawn (and sent to players): [barrel, 0, half, 0, -charge] while charging up,
// or [barrel, length, half, 1 = hit a wall, fade 1 > 0, x, y, angle] for a blast
function beamRows(t, m){
  const c = CLASSES[t.cls]; let out = null;
  for (let i = 0; i < c.barrels.length; i++) {
    const b = c.barrels[i]; if (b.kind !== 'beam' || b.fire === 0) continue;
    const s = t.blast && t.blast[i], k = s ? 1 - (gameTime - s.at) / BEAM_FADE : 0;
    if (s && k > 0 && k <= 1) (out || (out = [])).push([i, s.len, s.half, s.stopped ? 1 : 0, k, s.x, s.y, s.a]);
    if (t.wasFiring) (out || (out = [])).push([i, 0, Math.max(1.5, t.r * b.w * 0.24 * b.size), 0, -clamp(1 - t.bt[i] / barrelGap(c, b, 1, m), 0.001, 1)]);
  }
  return out;
}
let beamShots = [];   // damage due this tick; done after everything has moved
function updateBeams(){
  const list = beamShots; beamShots = [];
  for (const s of list) if (s.owner.alive) for (const e of s.hits) hurt(e, s.dmg, s);
}
// ---- FLAME ENERGY
// On flame tanks the yellow stat (Bullet Penetration) is called Cylinders. Each Cylinder holds some energy
// (Tank Lab: "Energy per cylinder"). Shooting flames is free, but every bit of damage they do, and every enemy
// bullet they burn away, uses energy up. No Cylinders = the flames can't fire. Energy refills after a short pause.
function hasFlame(c){
  if (!c) return false;
  if (c._fl === undefined) Object.defineProperty(c, '_fl', {value:c.barrels.some(b => b.kind === 'flame' && b.fire !== 0), writable:true});
  return c._fl;
}
const cylinders = t => Math.max(0, Math.round(t.stats.pen || 0));
function energyMax(t){
  const c = CLASSES[t.cls];
  return hasFlame(c) ? cylinders(t) * (c.cylEnergy ?? 100) : 0;
}
// keeps energy up to date; true = the flame barrels may fire
function flameEnergy(t, dt){
  const c = CLASSES[t.cls];
  if (!hasFlame(c) || t.boss) return true;   // bosses never run out
  const mx = energyMax(t);
  // a new Cylinder (or a new tank) comes full
  if (mx !== t.eMax) { t.energy = clamp((t.energy ?? 0) + mx - (t.eMax ?? 0), 0, mx); t.eMax = mx; }
  if (dt && gameTime - (t.eUsed ?? -99) >= (c.energyDelay ?? 1)) t.energy = Math.min(mx, t.energy + (c.energyRegen ?? 60) * dt);
  return mx > 0 && t.energy > 0;
}
function useEnergy(o, amt, k){
  if (!o || o.type !== 'tank' || o.boss || o.energy === undefined || !(amt > 0)) return;
  o.energy = Math.max(0, o.energy - amt * k);
  o.eUsed = gameTime;
}
function makeBullet(t, x, y, a, sp, r, dmg, hp, life, knock, split){
  const p = {type:'bullet', uid:++UID, owner:t, team:t.uid, mteam:t.mteam, color:t.color, x, y, vx:Math.cos(a) * sp, vy:Math.sin(a) * sp,
    r, dmg, hp, maxHp:hp, life, age:0, split, knock};
  projs.push(p);
  return p;
}
// per-tank numbered shots with a fixed random sequence (same on the server and in the shooter's browser)
function shotRng(t){
  t.shots = (t.shots || 0) + 1;
  let a = (Math.imul(t.uid | 0, 0x9E3779B1) ^ Math.imul(t.shots, 0x85EBCA77)) >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let x = Math.imul(a ^ (a >>> 15), a | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}
// shot offsets: sx = further out/in along the barrel, sy = sideways from the barrel, sa = extra angle the shot flies at
function shotOrigin(t, b){
  const ang = t.angle + b.a, ca = Math.cos(ang), sa = Math.sin(ang), px = -sa, py = ca, r = t.r, bx = (b.x || 0) * r;
  const f = (b.len + (b.sx || 0)) * r, s = (b.y + (b.sy || 0)) * r;
  return [t.x + Math.cos(t.angle) * bx + ca * f + px * s, t.y + Math.sin(t.angle) * bx + sa * f + py * s, ang + (b.sa || 0)];
}
const mineRot = (uid, no) => (uid * 0.7 + no * 2.4) % TAU;
// mine spread: worked out from the mine's number, so the shooter's own screen throws it the same way as the server
function mineTurn(b, uid, no){
  if (!b.spread) return 0;
  let x = Math.imul(uid | 0, 0x9E3779B1) ^ Math.imul(no, 0x85EBCA77);
  x = Math.imul(x ^ (x >>> 15), 0x2C1B3C6D); x = Math.imul(x ^ (x >>> 12), 0x297A2D39);
  return (((x ^ (x >>> 15)) >>> 0) / 2147483648 - 1) * b.spread;
}
function fireBarrel(t, b, i, m){
  if (HOOKS.shot) HOOKS.shot(t, b);
  const bang = t.angle + b.a, rca = Math.cos(bang), rsa = Math.sin(bang);   // recoil follows the barrel
  const [mx, my, ang] = shotOrigin(t, b), ca = Math.cos(ang), sa = Math.sin(ang);
  const px = -sa, py = ca, r = t.r;
  if (b.anim) t.kick[i] = 1;
  if (t.shield > 0) t.shield = 0;
  if (b.kind === 'beam') {
    beamShots.push({type:'beam', owner:t, hits:beamBlast(t, b, i, m).hits, dmg:BEAM_DMG * b.dmg * m.dmg * RULES.dmgMul});
    t.vx -= rca * b.recoil * 40; t.vy -= rsa * b.recoil * 40;
    return;
  }
  if (b.kind === 'flame') {
    const a = ang + (Math.random() * 2 - 1) * b.spread;
    const sp = 600 * b.spd * rnd(0.85, 1.15);
    const r0 = r * b.w2 * 0.32 * b.size * m.flameSize;
    flames.push({type:'flame', uid:++UID, owner:t, team:t.uid, mteam:t.mteam, key:t.uid * 16 + i, x:mx - ca * r0 * 0.5, y:my - sa * r0 * 0.5,
      vx:Math.cos(a) * sp + t.vx * 0.5, vy:Math.sin(a) * sp + t.vy * 0.5, r0, r:r0, age:0,
      maxLife:0.42 * b.life * m.life * rnd(0.85, 1.1), dmg:3.8 * b.dmg * m.dmg * RULES.dmgMul,
      burnDps:1.8 * b.dmg * m.dmg * m.burn * RULES.dmgMul, burnTime:m.burnTime, eUse:CLASSES[t.cls].energyUse ?? 1, dead:false});
    if (b.recoil) { t.vx -= rca * b.recoil * 6; t.vy -= rsa * b.recoil * 6; }
    return;
  }
  if (b.kind === 'mine') {
    const sp = 520 * b.spd * m.mineSpd, no = t.mineNo = (t.mineNo || 0) + 1, a = ang + mineTurn(b, t.uid, no);
    const mine = {type:'mine', uid:++UID, owner:t, team:t.uid, mteam:t.mteam, color:t.color, x:mx, y:my,
      vx:Math.cos(a) * sp + t.vx * 0.3, vy:Math.sin(a) * sp + t.vy * 0.3, r:r * b.w * 0.55 * b.size,
      dmg:3.5 * b.dmg * m.dmg * RULES.dmgMul, hp:6 * b.pen * m.pen, life:b.life * m.mineLife, age:0, fric:b.fric, push:b.push ?? 1, no, rot:mineRot(t.uid, no)};   // numbered, so the shooter's own screen can show it at once
    mine.maxHp = mine.hp;
    projs.push(mine);
    t.mines.push(mine);
    const mm = CLASSES[t.cls].maxMines, max = mm === 0 ? Infinity : (mm || 12);   // 0 = unlimited
    t.mines = t.mines.filter(q => !q.dead);
    while (t.mines.length > max) { const o = t.mines.shift(); if (!o.dead) { o.dead = true; pushFx(o, 0.2); } }
    t.vx -= rca * b.recoil * 40; t.vy -= rsa * b.recoil * 40;
    return;
  }
  const n = b.count || 1;
  const br = r * b.w * 0.5 * b.size;
  const R = shotRng(t);   // repeatable spread: the shooter's own screen predicts exactly the same bullets
  for (let k = 0; k < n; k++) {
    const a = ang + (R() * 2 - 1) * b.spread;
    const sp = BULLET_SPD * RULES.bulletSpd * b.spd * m.bspd * (1 + (R() * 2 - 1) * b.spdVar);
    const lat = n > 1 ? (R() * 2 - 1) * b.w * r * 0.3 : 0;
    const lifeK = n > 1 ? 0.85 + R() * 0.25 : 1;
    const dmg = 3.5 * b.dmg * m.dmg * RULES.dmgMul;
    const knock = (3 + dmg * 0.8 * Math.max(1, br / 12)) * b.knock;
    // snipers: faster bullets (more Range points) also pierce more (Tank Lab: "Bullet speed adds pierce ×")
    const spdPierce = 1 + ((CLASSES[t.cls] || {}).spdPierce || 0) * (m.bspd - 1);
    makeBullet(t, mx + px * lat, my + py * lat, a, sp, br, dmg, 6 * b.pen * m.pen * spdPierce, BULLET_LIFE * RULES.bulletRange * b.life * m.life * lifeK, knock, b.split).shot = t.shots;
  }
  t.vx -= rca * b.recoil * 40; t.vy -= rsa * b.recoil * 40;
}
function splitBullet(p){
  const s = p.split, sp = Math.max(200, Math.hypot(p.vx, p.vy)) * s.spd, base = Math.atan2(p.vy, p.vx);
  for (let i = 0; i < s.n; i++) {
    const a = base + i * TAU / s.n;
    makeBullet(p.owner, p.x, p.y, a, sp, Math.max(4, p.r * s.size), p.dmg * s.dmg, p.maxHp * s.pen, p.life * s.life, p.knock * 0.4, null);
  }
}

// ======================================================================
//  DRONES  (a barrel type: made and tuned in the Tank Lab, no built-in tank has one)
//  A drone barrel keeps building drones until it has "max" of them alive. They are flown here, on the server.
//  Damage, Penetration (drone health), Fire Rate (builds faster, drone guns shoot faster) and Range (faster drones) points work on them.
// ======================================================================
// every number setting: [lowest, highest, normal, 1 = whole numbers]
const DRONE_NUM = {
  max:[1, 100, 4, 1], every:[0.05, 60, 1.5], batch:[1, 20, 1, 1], dlife:[0, 600, 0], heal:[0, 100, 0],
  turn:[0.1, 5, 1], see:[0, 2500, 650], leash:[0, 5000, 1200], stand:[0, 1500, 0], dash:[1, 5, 1],
  orbit:[0.5, 12, 3], orbitSpd:[-360, 360, 70], spin:[-720, 720, 0],
  push:[0, 20, 1], steal:[0, 200, 0], burn:[0, 50, 0], infect:[0, 100, 0],
  boom:[0, 600, 0], boomDmg:[0, 500, 20], pieces:[0, 24, 0, 1], piecesDmg:[0.05, 10, 1],
  gDmg:[0.05, 20, 0.5], gRate:[0.05, 10, 1], gSpd:[0.1, 4, 1], gSize:[0.2, 5, 1], gPen:[0.1, 30, 1], gLife:[0.1, 5, 0.6], gCount:[1, 12, 1, 1], gSpread:[0, 360, 4],
};
const DRONE_BOOL = {auto:true, full:false, share:false, fly:false, gun:false, tint:false, eyes:false};
const DRONE_PICK = {
  brain:{smart:'Smart: hunts alone, and you can steer it', steer:'Steered: only goes where your mouse points', auto:'Automatic: hunts alone, ignores your mouse', guard:'Bodyguard: never leaves your side', stay:'Sentry: stays where it was built'},
  hunt:{near:'Whatever is closest', tanks:'Tanks first, then food', food:'Food first, then tanks', tankonly:'Only tanks', foodonly:'Only food', drones:'Enemy drones first (defence)'},
  form:{circle:'Circle around you', swarm:'Loose swarm', back:'V shape behind you', front:'Wall in front of you', line:'Line following you'},
  right:{repel:'Push drones away from the mouse', recall:'Call drones back to you', blow:'Blow all drones up', none:'Nothing'},
  look:{tri:'Triangle', square:'Square', pent:'Pentagon', hex:'Hexagon', circle:'Ball', diamond:'Diamond', star:'Star', arrow:'Arrow', saw:'Saw blade', plane:'Jet', bee:'Bee', ghost:'Ghost', tank:'Mini tank'},
};
const DRONE_DEF = {};
for (const k in DRONE_NUM) DRONE_DEF[k] = DRONE_NUM[k][2];
Object.assign(DRONE_DEF, DRONE_BOOL);
for (const k in DRONE_PICK) DRONE_DEF[k] = Object.keys(DRONE_PICK[k])[0];
const DRONE_HARD = 200;   // one tank never has more than this, so nobody can freeze a server by accident
const DRONE_SPD = 340;
const droneCap = c => Math.min(DRONE_HARD, c.maxDrones || DRONE_HARD);
const isDroneBarrel = b => !!b && b.kind === 'drone' && b.fire !== 0;
const hasDrones = k => !!CLASSES[k] && CLASSES[k].barrels.some(isDroneBarrel);
// can the player steer this barrel's drones with the mouse?
const droneSteered = b => b.brain === 'smart' || b.brain === 'steer';
const droneSize = (t, b) => Math.max(3, t.r * 0.45 * b.size);
function spawnDrone(t, bi, m, at){
  const b = CLASSES[t.cls].barrels[bi], [x, y, a] = at || shotOrigin(t, b), sp = at ? 60 : 320, hp = 6 * b.pen * m.pen;
  const p = {type:'drone', uid:++UID, owner:t, team:t.uid, mteam:t.mteam, color:t.color, x, y, vx:Math.cos(a) * sp + t.vx * 0.5, vy:Math.sin(a) * sp + t.vy * 0.5,
    r:droneSize(t, b), dmg:3.5 * b.dmg * m.dmg * RULES.dmgMul, hp, maxHp:hp, life:b.dlife || Infinity, age:0, rot:a, b, bi, cls:t.cls, slot:0, seed:Math.random() * TAU, gt:rnd(0.1, b.gRate), flash:0};
  projs.push(p); (t.drones || (t.drones = [])).push(p);
  return p;
}
// a drone barrel's turn (instead of shooting): build the next drone when there is room
function droneBarrel(t, b, i, c, R, m, dt){
  const L = t.drones = (t.drones || []).filter(d => !d.dead), cap = droneCap(c), gap = barrelGap(c, b, R, m);
  let n = 0; for (const d of L) if (d.bi === i) n++;
  if (b.full && !(t.dFull && t.dFull[i])) { (t.dFull || (t.dFull = {}))[i] = 1; while (n < b.max && L.length < cap) { const d = spawnDrone(t, i, m); d.slot = n++; } }
  if (n > b.max) { const d = L.find(q => q.bi === i); if (d) d.life = 0; }   // the limit was lowered in the Lab
  if (n >= b.max || L.length >= cap) { t.bt[i] = gap; return; }
  t.bt[i] -= dt;
  if (t.bt[i] > 0) return;
  if (!b.auto && !t.firing) { t.bt[i] = 0; return; }
  for (let k = 0; k < b.batch && n < b.max && t.drones.length < cap; k++) { const d = spawnDrone(t, i, m); d.slot = n++; if (k) { d.vx += rnd(-90, 90); d.vy += rnd(-90, 90); } }
  if (b.anim) t.kick[i] = 1;
  if (t.shield > 0 && t.firing) t.shield = 0;
  if (HOOKS.shot) HOOKS.shot(t, b);
  t.bt[i] = Math.max(0, t.bt[i] + gap);
}
// once per tick and tank: its stats and everyone's place in the formation
function droneCrew(t){
  if (t._df === FRAME) return t._dm;
  t._df = FRAME;
  const n = t._dn = {}, c = CLASSES[t.cls];
  t.drones = (t.drones || []).filter(d => !d.dead);
  for (const d of t.drones) { const b = c.barrels[d.bi] || d.b, k = b.form + b.orbit + '|' + b.orbitSpd; d.slot = n[k] || 0; n[k] = d.slot + 1; d.fk = k; }
  return t._dm = getMods(t);
}
// what the drones of one barrel could attack (looked up 4 times a second; h keeps the list)
function droneTargets(h, x, y, t, b, bi){
  const keep = h._dl || (h._dl = {}), e = keep[bi];
  if (e && gameTime < e.at && e.b === b) return e;
  const out = [], see = b.see, H = b.hunt, mine = teamOf(t);
  const add = (o, rank) => { const d = Math.hypot(o.x - x, o.y - y) - o.r; if (d < see && (b.fly || losClear(x, y, o.x, o.y, 6))) out.push({o, rank, d}); };
  if (see > 0) {
    if (H !== 'foodonly') for (const o of tanks) if (o !== t && o.alive && !o.dead && !(o.shield > 0) && teamOf(o) !== mine && !safeInBase(o)) add(o, H === 'food' || H === 'drones' ? 1 : 0);
    const food = H !== 'tankonly';
    if (food || H === 'drones') gQuery(x, y, see, o => {
      if (o.dead) return;
      if (o.type === 'shape') { if (food) add(o, H === 'tanks' || H === 'drones' ? 1 : 0); }
      else if (o.type === 'drone' && H === 'drones' && teamOf(o) !== mine) add(o, 0);
    });
    out.sort((p, q) => p.rank - q.rank || p.d - q.d);
    if (out.length > 30) out.length = 30;
  }
  return keep[bi] = {at:gameTime + 0.25, b, list:out};
}
function droneSpot(p, t, b){   // where it belongs when it has nothing to do
  const n = t._dn[p.fk] || 1, i = p.slot, R = b.orbit * t.r, gap = p.r * 2.6, A = t.angle;
  const at = (f, s) => [t.x + Math.cos(A) * f - Math.sin(A) * s, t.y + Math.sin(A) * f + Math.cos(A) * s];
  if (b.form === 'swarm') { const q = gameTime * b.orbitSpd * Math.PI / 180 * (0.6 + p.seed / TAU) + p.seed * 5, rr = R * (0.55 + 0.45 * Math.sin(gameTime * 0.9 + p.seed * 3)); return [t.x + Math.cos(q) * rr, t.y + Math.sin(q) * rr]; }
  if (b.form === 'back') { const row = Math.floor(i / 2) + 1, s = i % 2 ? 1 : -1; return at(-R * 0.6 - row * gap * 0.7, s * row * gap * 0.75); }
  if (b.form === 'front') { const per = Math.max(1, Math.min(n, 9)), row = Math.floor(i / per), inRow = Math.min(per, n - row * per); return at(R + row * gap, (i % per - (inRow - 1) / 2) * gap); }
  if (b.form === 'line') return at(-R * 0.6 - i * gap, Math.sin(gameTime * 3 + i * 0.7) * p.r);
  const q = gameTime * b.orbitSpd * Math.PI / 180 + i * TAU / n;
  return [t.x + Math.cos(q) * R, t.y + Math.sin(q) * R];
}
function droneStep(p, dt){
  const t = p.owner, c = CLASSES[t.cls], b = c && c.barrels[p.bi];
  // the tank is gone or turned into another one: its drones just vanish
  if (!t.alive || t.dead || t.cls !== p.cls || !isDroneBarrel(b)) { p.calm = true; return kill(p, null); }
  p.b = b; p.age += dt; p.flash = Math.max(0, p.flash - dt * 6);
  if (p.age >= p.life) return kill(p, null);
  const m = droneCrew(t), hp = 6 * b.pen * m.pen;
  if (hp !== p.maxHp) { p.hp *= hp / p.maxHp; p.maxHp = hp; }   // stat points help drones that are already flying too
  p.dmg = 3.5 * b.dmg * m.dmg * RULES.dmgMul; p.r = droneSize(t, b);
  if (b.heal) p.hp = Math.min(hp, p.hp + hp * b.heal / 100 * dt);
  const steer = droneSteered(b), stay = b.brain === 'stay', spd = DRONE_SPD * b.spd * m.bspd;
  let go = 'idle', tx = 0, ty = 0, tr = 0, tvx = 0, tvy = 0;
  // the mouse, no further out than the leash
  let ax = t.aimX, ay = t.aimY;
  if (ax === undefined) { ax = Math.cos(t.angle) * 400; ay = Math.sin(t.angle) * 400; }
  const al = Math.hypot(ax, ay), cut = b.leash && al > b.leash ? b.leash / al : 1, mx = t.x + ax * cut, my = t.y + ay * cut;
  const right = steer && t.alt ? b.right : 'none';
  if (right === 'blow') { if (p.age > 0.4) return kill(p, null); }
  else if (right === 'repel') { go = 'run'; tx = mx; ty = my; }
  else if (right !== 'recall' && steer && t.firing) { go = 'mouse'; tx = mx; ty = my; }
  // something to attack (bodyguards, sentries only use this to aim their guns)
  let foe = null;
  if (right === 'none' && go === 'idle' && b.brain !== 'steer' && (b.gun || (b.brain !== 'guard' && !stay))) {
    const T = droneTargets(stay ? p : t, stay ? p.x : t.x, stay ? p.y : t.y, t, b, p.bi);
    if (p.tl !== T || !p.foe || p.foe.dead || p.foe.alive === false) {
      const was = p.foe, L = T.list.filter(q => !q.o.dead && q.o.alive !== false);
      p.tl = T; p.foe = null;
      if (L.length) {
        if (b.share) {   // spread out: stay on your target unless too many others are on it, else take the one with the fewest
          const on = new Map(); let n = 0;
          for (const d of t.drones) if (d !== p && d.bi === p.bi && !d.dead) { n++; if (d.foe) on.set(d.foe, (on.get(d.foe) || 0) + 1); }
          const few = q => on.get(q.o) || 0, keep = L.find(q => q.o === was);
          if (keep && few(keep) < Math.ceil((n + 1) / L.length)) p.foe = was;
          else { let best = L[0]; for (const q of L) if (few(q) < few(best)) best = q; p.foe = best.o; }
        } else { let bd = 1e9; for (const q of L) { if (q.rank !== L[0].rank) break; const d = (q.o.x - p.x) ** 2 + (q.o.y - p.y) ** 2; if (d < bd || !p.foe) { bd = d; p.foe = q.o; } } }
      }
    }
    foe = p.foe;
    if (foe) { tx = foe.x; ty = foe.y; tr = foe.r; tvx = foe.vx || 0; tvy = foe.vy || 0; if (b.brain !== 'guard' && !stay && !(b.leash && Math.hypot(tx - t.x, ty - t.y) > b.leash + tr)) go = 'hunt'; }
  }
  // ---- where to fly
  let wx, wy, k;
  if (stay) { wx = wy = 0; k = 0.07; }
  else if (go === 'idle') {
    const [fx, fy] = droneSpot(p, t, b), dx = fx - p.x, dy = fy - p.y, d = Math.hypot(dx, dy) || 1, sp = Math.min(d * 6, Math.max(spd, moveSpeed(t) * 1.35));   // always fast enough to keep up with you
    wx = dx / d * sp + t.vx; wy = dy / d * sp + t.vy; k = Math.min(1, 0.14 * b.turn);
  } else {
    let dx = tx - p.x, dy = ty - p.y, d = Math.hypot(dx, dy) || 1, sp = spd;
    if (go === 'hunt' && !b.stand) { const q = Math.min(0.5, d / spd); dx += tvx * q; dy += tvy * q; d = Math.hypot(dx, dy) || 1; }
    const ux = dx / d, uy = dy / d; k = Math.min(1, 0.075 * b.turn);
    if (go === 'run') { wx = -ux * sp; wy = -uy * sp; if (b.leash) { const ex = p.x - t.x, ey = p.y - t.y, e = Math.hypot(ex, ey) || 1; if (e > b.leash) { wx = -ex / e * sp; wy = -ey / e * sp; } } }
    else if (b.stand) {   // keeps its distance and circles
      const f = clamp((d - b.stand - tr) / 70, -1, 1), s = (p.seed > Math.PI ? 1 : -1) * 0.5;
      wx = (ux * f - uy * s) * sp; wy = (uy * f + ux * s) * sp;
    } else {
      if (d < 260 + tr) sp *= b.dash;
      if (go === 'mouse') sp *= Math.min(1, d / 45);
      wx = ux * sp; wy = uy * sp;
    }
  }
  p.vx += (wx - p.vx) * k; p.vy += (wy - p.vy) * k;
  p.x = clamp(p.x + p.vx * dt, p.r, WORLD - p.r); p.y = clamp(p.y + p.vy * dt, p.r, WORLD - p.r);
  if (MAZE) {
    // on its way back but a wall is between you two: after a moment it flies over, so it never gets lost in the maze
    if (!b.fly && !stay && FRAME % 15 === p.uid % 15) { const lost = Math.hypot(p.x - t.x, p.y - t.y) > 250 && go === 'idle' && !losClear(p.x, p.y, t.x, t.y, 6); p.lost = lost ? (p.lost || 0) + 0.25 : 0; if (!lost && !inWall(p.x, p.y, p.r)) p.over = false; else if (p.lost > 1.2) p.over = true; }
    if (!b.fly && !p.over) wallPush(p, true);
    basePush(p, true);
  } else if (!b.fly) solidPush(p, true);
  // ---- which way it looks
  if (b.spin) p.rot += b.spin * Math.PI / 180 * dt;
  else {
    const look = go === 'mouse' || go === 'hunt' || (foe && b.gun) ? Math.atan2(ty - p.y, tx - p.x) : go === 'idle' && b.gun ? Math.atan2(p.y - t.y, p.x - t.x) : p.vx * p.vx + p.vy * p.vy > 100 ? Math.atan2(p.vy, p.vx) : p.rot;
    p.rot = wrapA(p.rot + wrapA(look - p.rot) * 0.25);
  }
  // ---- its own little gun
  if (b.gun) {
    p.gt -= dt;
    const gs = BULLET_SPD * RULES.bulletSpd * b.gSpd * m.bspd, gl = BULLET_LIFE * RULES.bulletRange * b.gLife * m.life;
    const aim = go === 'mouse' || (foe && Math.hypot(tx - p.x, ty - p.y) < gs * gl + tr + 20);
    if (p.gt <= 0 && aim) {
      p.gt = b.gRate * m.reload;
      const a0 = lead(p.x, p.y, tx, ty, tvx, tvy, gs), n = b.gCount, sp = b.gSpread * Math.PI / 180, dmg = 3.5 * b.gDmg * m.dmg * RULES.dmgMul, br = Math.max(2, p.r * 0.42 * b.gSize);
      for (let i = 0; i < n; i++) {
        const a = a0 + (n === 1 ? (Math.random() - 0.5) * sp : b.gSpread >= 360 ? i * TAU / n : (i / (n - 1) - 0.5) * sp);
        makeBullet(t, p.x + Math.cos(a) * p.r, p.y + Math.sin(a) * p.r, a, gs, br, dmg, 6 * b.gPen * m.pen, gl, 3 + dmg * 0.8, null).shot = -1;   // -1 = a drone fired it (the page doesn't look for it among your own shots)
      }
    } else if (p.gt < 0) p.gt = 0;
  }
}
// a drone touched an enemy and took `done` health off it
function droneTouch(p, e, done){
  if (!(done > 0)) return;
  const b = p.b, t = p.owner;
  if (b.steal && t.alive) t.hp = Math.min(t.maxHp, t.hp + done * b.steal / 100);
  if (b.burn && !e.dead && (e.type === 'tank' || e.type === 'shape')) {
    const dps = b.burn * droneCrew(t).dmg * RULES.dmgMul, ab = e.afterburn;
    if (!ab || gameTime > ab.until || dps >= ab.dps) e.afterburn = {dps, until:gameTime + 2, src:{type:'burn', owner:t}, tick:ab ? ab.tick : gameTime};
    else ab.until = Math.max(ab.until, gameTime + 2);
  }
}
let booms = [];   // explosions due this tick; done after everything has moved
function droneGone(p){
  const b = p.b, t = p.owner; if (p.calm || !t.alive) return;
  const m = droneCrew(t);
  if (b.boom) booms.push({type:'boom', owner:t, team:t.uid, mteam:t.mteam, x:p.x, y:p.y, r:b.boom, dmg:b.boomDmg * m.dmg * RULES.dmgMul});
  for (let i = 0; i < b.pieces; i++) { const a = p.rot + i * TAU / b.pieces; makeBullet(t, p.x, p.y, a, 420, Math.max(3, p.r * 0.4), 3.5 * b.piecesDmg * m.dmg * RULES.dmgMul, 6 * m.pen, 0.55, 4, null).shot = -1; }
}
function updateBooms(){
  for (let g = 0; booms.length && g < 20; g++) {   // one explosion can set off the next
    const list = booms; booms = [];
    for (const q of list) {
      const hit = [];
      gQuery(q.x, q.y, q.r, e => { if (!e.dead && teamOf(e) !== teamOf(q) && (e.x - q.x) ** 2 + (e.y - q.y) ** 2 < (q.r + bodyR(e, e.x - q.x, e.y - q.y)) ** 2) hit.push(e); });
      for (const e of hit) hurt(e, q.dmg, q);
    }
  }
  booms = [];
}
// food killed by an infecting drone comes back as one of yours
function droneInfect(e, p){
  const b = p.b, t = p.owner; if (!b.infect || !t.alive || t.cls !== p.cls || Math.random() * 100 >= b.infect) return;
  const L = t.drones.filter(d => !d.dead); if (L.length >= droneCap(CLASSES[t.cls]) || L.filter(d => d.bi === p.bi).length >= b.max) return;
  spawnDrone(t, p.bi, droneCrew(t), [e.x, e.y, Math.random() * TAU]);
}

// ======================================================================
//  DAMAGE / DEATH
// ======================================================================
function pushFx(e, dur){
  if (HOOKS.noFx) return;   // the server has nothing to draw
  // a bullet at the end of its flight has already faded out: popping it again at full strength looked like a flash
  let a0 = 1;
  if (e.type === 'bullet' && e.life !== undefined) { a0 = clamp((e.life - (e.age || 0)) / 0.15, 0, 1); if (a0 < 0.35) return; }
  fx.push({kind:e.type, x:e.x, y:e.y, r:e.r, R:e.R, rot:e.rot || 0, angle:e.angle || 0, cls:e.cls, color:e.color, skin:e.skin,
    shapeKind:e.kind, b:e.b, t:0, dur:dur || 0.25, a0});
  if (e.type === 'tank' && RULES.holiday) fx.push({kind:'fw', x:e.x, y:e.y, r:e.r, color:e.color, n:e.uid || 0, t:0, dur:0.9});
}
function hurt(e, amt, src){
  if (e.dead || amt <= 0 || PLAZA) return;
  if (e.type === 'tank') {
    if (!e.alive || e.shield > 0) return;
    e.lastHurt = gameTime;
    const o = ownerOf(src);
    if (o && o !== e) {
      e.lastAttacker = o;
      if (o.type === 'tank') e.tankHitAt = gameTime;
      if (o.type === 'tank') o.combatUntil = e.combatUntil = gameTime + 30;   // a tank hit a tank: both get a fresh 30s combat timer
    }
  } else if (e.type === 'shape') e.lastHurt = gameTime;
  e.hp -= amt;
  e.flash = 1;
  if (e.hp <= 0) kill(e, src);
}
function kill(e, src){
  if (e.dead) return;
  e.dead = true;
  const k = ownerOf(src);
  if (e.type === 'shape') {
    pushFx(e, 0.25);
    const d = SHAPE[e.kind];
    if (k && k.alive && d) { if (!k.boss) k.score += d.xp * RULES.xpMul;   // bosses stay at the level set in the Lab
      if (HOOKS.loot) HOOKS.loot(k, e.kind, Math.round((d.gems || 0) * RULES.gemMul), d.name, e); }
    if (e.kind === 'alpha') alphaTimer = 60;
    if (src && src.type === 'drone') droneInfect(e, src);
  } else if (e.type === 'tank') {
    e.alive = false;
    pushFx(e, 0.35);
    onTankDeath(e, k, src);
  } else if (e.type === 'bullet') {
    pushFx(e, 0.15);
    if (e.split) splitBullet(e);
  } else if (e.type === 'drone') {
    pushFx(e, 0.2);
    if (!HOOKS.noFx && e.b.boom && !e.calm) fx.push({kind:'boom', x:e.x, y:e.y, r:e.b.boom, color:e.b.tint ? e.b.color : e.color, t:0, dur:0.4});
    if (HOOKS.boom && e.b.boom && !e.calm) HOOKS.boom(e);
    droneGone(e);
  } else if (e.type === 'mine') {
    pushFx(e, 0.2);
    if (!HOOKS.noFx) fx.push({kind:'ring', x:e.x, y:e.y, r:e.r, color:e.color, t:0, dur:0.35});
  }
}
// EXP for destroying a tank: 90% of what it had (+20). The multiplier can't lift the 90%, or two friends could grow forever by killing each other
const KILL_SHARE = 0.9;
const killExp = v => v.boss ? Math.floor(v.boss.xp * RULES.xpMul) : Math.floor(v.score * KILL_SHARE * Math.min(1, RULES.xpMul) + 20 * RULES.xpMul);
function onTankDeath(v, k, src){
  // died to a block (or anything that isn't a tank): the last tank that hit them in the last 15s gets the kill and the levels
  const la = v.lastAttacker;
  if (!(k && k.type === 'tank' && k !== v) && la && la.type === 'tank' && la !== v && la.alive && !la.dead && gameTime - (v.tankHitAt ?? -99) < 15) k = la;
  for (const m of v.mines) if (!m.dead) { m.dead = true; pushFx(m, 0.25); }
  v.mines = [];
  // the instant a tank dies, every bullet, mine and flame it fired is gone too
  for (const p of projs) if (p.owner === v && !p.dead) { p.dead = true; pushFx(p, 0.15); }
  for (const f of flames) if (f.owner === v) f.dead = true;
  const scored = !!(k && k.alive && k !== v);
  if (scored) {
    if (!k.boss) k.score += killExp(v);
    k.kills++;
  }
  let killer = 'the arena';
  if (k && k !== v) killer = k.name;
  else if (src && src.type === 'shape') killer = 'a ' + SHAPE[src.kind].name;
  // gems: more for higher-level victims
  const gems = scored && !k.isBot ? Math.round((v.boss ? v.boss.gems : 2 + Math.floor(v.level / 3)) * RULES.gemMul) : 0;
  if (HOOKS.tankDeath) HOOKS.tankDeath(v, scored ? k : null, killer, gems);
  if (v.boss) {
    bossTimers[v.bossId] = gameTime + v.boss.respawn;
    if (scored && HOOKS.loot) HOOKS.loot(k, v.bossId, 0, v.boss.name, v);
  } else if (v.isBot && !v.duel) botQueue.push({at:gameTime + rnd(2, 5)});
}

// ======================================================================
//  COLLISIONS
// ======================================================================
function separate(a, b, nx, ny, ov, ma, mb){
  const tot = ma + mb, fa = mb / tot, fb = ma / tot;
  a.x -= nx * ov * fa * 0.7; a.y -= ny * ov * fa * 0.7;
  b.x += nx * ov * fb * 0.7; b.y += ny * ov * fb * 0.7;
  const vn = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
  if (vn < 0) {
    const j = -1.3 * vn / (1 / ma + 1 / mb);
    a.vx -= j / ma * nx; a.vy -= j / ma * ny;
    b.vx += j / mb * nx; b.vy += j / mb * ny;
  }
  const push = ov * 3;
  a.vx -= nx * push * fa; a.vy -= ny * push * fa;
  b.vx += nx * push * fb; b.vy += ny * push * fb;
}
function knock(t, p){
  const sp = Math.hypot(p.vx, p.vy) || 1, k = p.knock / massOf(t);
  t.vx += p.vx / sp * k; t.vy += p.vy / sp * k;
}
// a mine that has landed: nothing pushes it any more, it lies there until its time runs out or it is destroyed
const landed = e => e.type === 'mine' && e.vx * e.vx + e.vy * e.vy < 900;
function collide(a, b){
  if (a.type === 'mine' && b.type === 'mine') {
    if (teamOf(a) === teamOf(b)) return;   // your own (and your team's) mines stack on the same spot
    if (landed(a) && landed(b)) {   // two enemy mines lying on each other: they wear each other down without moving
      const da = contactDmg(a), db = contactDmg(b);
      if ((b.x - a.x) ** 2 + (b.y - a.y) ** 2 < (a.r + b.r) ** 2) { hurt(b, da, a); hurt(a, db, b); }
      return;
    }
  }
  const still = landed(a) ? a : landed(b) ? b : null;
  if (!still) return touch2(a, b);
  const {x, y, vx, vy} = still;
  touch2(a, b);
  still.x = x; still.y = y; still.vx = vx; still.vy = vy;
}
function touch2(a, b){
  const dx = b.x - a.x, dy = b.y - a.y, rr = bodyR(a, dx, dy) + bodyR(b, dx, dy), d2 = dx * dx + dy * dy;
  if (d2 >= rr * rr) return;
  const d = Math.sqrt(d2) || 0.01, nx = dx / d, ny = dy / d, ov = rr - d;
  const A = teamOf(a), B = teamOf(b);
  if (A !== 0 && A === B) {
    if (a.type === 'tank' && b.type === 'tank') separate(a, b, nx, ny, ov, massOf(a), massOf(b));   // teammates bump, no damage
    else if (a.type === 'drone' && b.type === 'drone') { const q = ov * 0.25; a.x -= nx * q; a.y -= ny * q; b.x += nx * q; b.y += ny * q; }   // a swarm spreads out instead of piling up
    return;
  }
  if (a.type === 'shape' && b.type === 'shape') { separate(a, b, nx, ny, ov, SHAPE[a.kind].mass, SHAPE[b.kind].mass); return; }
  const da = contactDmg(a), db = contactDmg(b), ha = a.hp, hb = b.hp;
  hurt(b, da, a);
  hurt(a, db, b);
  if (a.type === 'drone') droneTouch(a, b, hb - Math.max(0, b.hp));
  if (b.type === 'drone') droneTouch(b, a, ha - Math.max(0, a.hp));
  if (a.type === 'bullet' && b.type === 'bullet') return;
  if (a.type === 'bullet') { if (!b.dead) knock(b, a); return; }
  if (b.type === 'bullet') { if (!a.dead) knock(a, b); return; }
  // landmine / drone pushback × (Tank Lab, per barrel): how hard it shoves the tank it hits
  const shove = e => e.type === 'mine' ? e.push ?? 1 : e.type === 'drone' ? e.b.push : 1;
  const ka = b.type === 'tank' ? shove(a) : 1, kb = a.type === 'tank' ? shove(b) : 1;
  if (ka === 1 && kb === 1) { separate(a, b, nx, ny, ov, massOf(a), massOf(b)); return; }
  const avx = a.vx, avy = a.vy, bvx = b.vx, bvy = b.vy;
  separate(a, b, nx, ny, ov, massOf(a), massOf(b));
  b.vx = bvx + (b.vx - bvx) * ka; b.vy = bvy + (b.vy - bvy) * ka;
  a.vx = avx + (a.vx - avx) * kb; a.vy = avy + (a.vy - avy) * kb;
}

// ======================================================================
//  BOT AI
// ======================================================================
const BOT_NAMES = ['Nova','Brick','Pixel','Turbo','Zigzag','Comet','Mango','Rook','Vortex','Blitz','Echo','Gizmo','Hex','Jinx','Kiwi','Lumen','Nimbus','Orbit','Pico','Quasar','Rusty','Sprocket','Tango','Umbra','Volt','Waffle','Yeti','Zephyr','Clank','Dynamo','Fizz','Gale','Ozzy','Patch','Riff','Scrap','Tinker','Bolt','Cobalt','Ember','Ramen','Noodle','Ziggy','Boomer','Glitch','Krill','Pebble','Saber'];
const ARCH = {
  gun:    {dmg:7,pen:7,rate:7,spd:6,range:3,hp:5,regen:3,body:0},
  sniper: {dmg:7,pen:6,rate:6,spd:5,range:7,hp:4,regen:3,body:0},
  flame:  {dmg:7,rate:6,hp:7,regen:5,spd:7,pen:7,range:2,body:0},
  mine:   {dmg:7,pen:7,rate:6,hp:6,regen:5,range:4,spd:3,body:0},
  heavy:  {dmg:7,pen:7,rate:7,hp:5,regen:3,spd:5,range:4,body:0},
  shotgun:{dmg:7,pen:6,rate:7,spd:7,range:2,hp:6,regen:3,body:0},
  drone:  {dmg:7,pen:7,rate:7,range:6,hp:5,regen:3,spd:4,body:0},
  rammer: {body:7,hp:7,regen:7,spd:7,dmg:0,pen:0,rate:0,range:0},
};
function archetype(leaf){
  const p = pathTo(leaf);
  const kinds = CLASSES[leaf].barrels.filter(b => b.fire !== 0).map(b => b.kind);
  if (!kinds.length) return 'rammer';
  if (kinds.includes('flame')) return 'flame';
  if (kinds.every(k => k === 'mine')) return 'mine';
  if (kinds.every(k => k === 'drone')) return 'drone';
  if (p.includes('flamethrower')) return 'flame';
  if (p.includes('landmine')) return 'mine';
  if (p.includes('scout')) return 'sniper';
  if (p.includes('gulper')) return 'heavy';
  if (p.includes('shotgun')) return 'shotgun';
  return 'gun';
}
const PROF = {};
function prof(cn){
  if (PROF[cn]) return PROF[cn];
  const bs = CLASSES[cn].barrels.filter(b => b.fire !== 0);
  if (!bs.length) return PROF[cn] = {kind:'none', main:{spread:0, a:0, len:1}, spd:300, range:0, omni:false};
  let main = bs[0];
  for (const b of bs) {
    const ab = Math.abs(wrapA(b.a)), am = Math.abs(wrapA(main.a));
    if (ab < am - 1e-6 || (Math.abs(ab - am) < 1e-6 && b.len > main.len)) main = b;
  }
  const omni = bs.some(b => Math.abs(wrapA(b.a)) > 2.0);
  let spd, range;
  if (main.kind === 'drone') return PROF[cn] = {kind:'drone', main:Object.assign({spread:0}, main), spd:1e5, range:Math.min(main.leash || 900, 900), omni:true};
  if (main.kind === 'flame') { spd = 600 * main.spd; range = spd * 0.42 * main.life * 0.8; }
  else if (main.kind === 'mine') { spd = 520 * main.spd; range = spd / (60 * (1 - main.fric)); }
  else { spd = BULLET_SPD * RULES.bulletSpd * main.spd; range = spd * BULLET_LIFE * RULES.bulletRange * main.life; }
  if (main.kind === 'beam') return PROF[cn] = {kind:'gun', main:Object.assign({spread:0}, main), spd:1e5, range:BEAM_RANGE * main.spd * 0.75, omni};
  return PROF[cn] = {kind:main.kind, main, spd, range, omni};
}
function power(t){ return (10 + t.level) * (0.4 + 0.6 * t.hp / t.maxHp) * (1 + t.spent * 0.012); }
function pickName(){
  const used = new Set(tanks.map(t => t.name));
  const free = BOT_NAMES.filter(n => !used.has(n));
  return (free.length ? free : BOT_NAMES)[Math.floor(Math.random() * (free.length || BOT_NAMES.length))];
}
function makeBot(level, team){
  const t = newTank(pickName(), true, team ? TEAM_COL[team] : COL.enemy);
  if (team) t.mteam = team;
  let leaf = LEAVES[Math.floor(Math.random() * LEAVES.length)];
  if (leaf === 'side' && Math.random() < 0.6) leaf = LEAVES[Math.floor(Math.random() * LEAVES.length)];
  t.ai = {path:pathTo(leaf), arch:archetype(leaf), skill:clamp(botSkill * rnd(0.93, 1.05), 0.3, 1), mode:'farm', think:0,
    target:null, threat:null, shape:null, strafe:Math.random() < 0.5 ? 1 : -1, strafeT:rnd(0.5, 2), err:0, errT:0,
    wx:rnd(400, WORLD - 400), wy:rnd(400, WORLD - 400), wanderT:0,
    hunger:rnd(0, 12), prey:null, aggro:rnd(0.85, 1.2)};
  t.score = lvlScore(level);
  placeTank(t);
  refreshTank(t);
  t.hp = t.maxHp;
  botLevelUp(t);
  t.hp = t.maxHp;
  tanks.push(t);
  return t;
}
function makeBoss(id){
  const B = BOSSES[id];
  if (!B || !CLASSES[B.cls]) return null;
  const t = newTank(B.name, true, B.color);
  t.boss = B; t.bossId = id; t.bossMul = {hp:B.hpMul, size:B.sizeMul, dmg:B.dmgMul, spd:B.spdMul, body:B.bodyMul};
  setClass(t, B.cls);
  t.ai = {path:[B.cls], arch:archetype(B.cls), skill:1, mode:'farm', think:0, target:null, threat:null, shape:null, strafe:Math.random() < 0.5 ? 1 : -1, strafeT:1,
    err:0, errT:0, wx:rnd(400, WORLD - 400), wy:rnd(400, WORLD - 400), wanderT:0, hunger:0, prey:null, aggro:1.4};
  t.score = lvlScore(B.level);
  applyBossStats(t);
  const nest = B.area === 'nest' || (B.area === 'any' && Math.random() < 0.35);
  if (MAZE) { const p = mazeSpot('mid', 60); t.x = p.x; t.y = p.y; }
  else if (nest) { const a = Math.random() * TAU, rr = Math.random() * NEST_R * 0.6; t.x = CX + Math.cos(a) * rr; t.y = CY + Math.sin(a) * rr; }
  else placeTank(t);
  refreshTank(t);
  botLevelUp(t);
  refreshTank(t);
  t.hp = t.maxHp;
  tanks.push(t);
  if (HOOKS.bossSpawn) HOOKS.bossSpawn(t);
  return t;
}
function botLevelUp(t){
  for (let g = 0; g < 6; g++) {
    const idx = t.ai.path.indexOf(t.cls), next = t.ai.path[idx + 1];
    if (next && CLASSES[next].tier <= t.level) setClass(t, next); else break;
  }
  const tgt = ARCH[t.ai.arch];
  for (let g = 0; g < 60 && freePoints(t) > 0; g++) {
    let best = null, bv = -1;
    for (const k in tgt) {
      if (!tgt[k] || t.stats[k] >= tgt[k] || (t.fixed && t.fixed[k] !== undefined)) continue;
      const v = (tgt[k] - t.stats[k]) / tgt[k] + Math.random() * 0.15;
      if (v > bv) { bv = v; best = k; }
    }
    if (!best) best = Object.keys(t.stats).find(k => t.stats[k] < Math.min(MAXSTAT, capOf(t, k)) && !(t.fixed && t.fixed[k] !== undefined));
    if (hasFlame(CLASSES[t.cls]) && !t.stats.pen) best = 'pen';   // no Cylinders = no flames
    if (!best) break;
    addStat(t, best);
  }
}
function lead(sx, sy, tx, ty, tvx, tvy, s){
  const px = tx - sx, py = ty - sy;
  const a = tvx * tvx + tvy * tvy - s * s, b = 2 * (px * tvx + py * tvy), c = px * px + py * py;
  let t;
  if (Math.abs(a) < 1e-6) t = b !== 0 ? -c / b : 0;
  else {
    const disc = b * b - 4 * a * c;
    if (disc < 0) return Math.atan2(py, px);
    const sq = Math.sqrt(disc), t1 = (-b - sq) / (2 * a), t2 = (-b + sq) / (2 * a);
    t = Math.min(t1, t2); if (t < 0) t = Math.max(t1, t2);
  }
  if (!(t > 0)) return Math.atan2(py, px);
  t = Math.min(t, 3);
  return Math.atan2(py + tvy * t, px + tvx * t);
}
function effRange(t, P, m){
  if (P.kind === 'gun') return P.range * m.life * m.bspd;
  if (P.kind === 'flame') return P.range * m.life;
  return P.range * m.mineSpd;
}
function prefDist(t, P, range, tgt){
  if (P.kind === 'none') return 0;   // no barrels: ram them
  let D;
  if (P.kind === 'flame') D = range * 0.55;
  else if (P.kind === 'mine') D = Math.min(320, range * 1.3);
  else {
    const a = t.ai.arch;
    D = a === 'sniper' ? range * 0.7 : a === 'shotgun' ? range * 0.55 : range * 0.5;
    D = clamp(D, 180, 900);
  }
  const tp = prof(tgt.cls);
  // range game: if I outrange them, sit just outside their reach; if they outrange me, close the gap
  if (P.kind === 'gun' && tp.kind === 'gun') {
    const tr = effRange(tgt, tp, getMods(tgt));
    if (range > tr + 60) D = Math.max(D, Math.min(range * 0.92, tr + 80));
    else if (tr > range + 60) D = Math.min(D, range * 0.5);
  }
  if (P.kind !== 'flame' && tp.kind === 'flame') D = Math.max(D, 340);
  if (P.kind === 'gun' && tp.kind === 'mine') D = Math.max(D, 420);
  if (t.hp / t.maxHp < 0.5) D *= 1.2;
  if (power(t) > power(tgt) * 1.8) D *= 0.8;
  return D;
}
function botDecide(t){
  const ai = t.ai, view = viewRange(t), hpF = t.hp / t.maxHp, myP = power(t);
  const prevTarget = ai.target;
  let best = null, bestS = -1e9, danger = null, dangerS = 0, nd = 1e9, gang = 0;
  for (const e of tanks) {
    if (e === t || !e.alive || (t.boss && e.boss) || sameTeam(t, e) || safeInBase(e)) continue;
    const d = Math.hypot(e.x - t.x, e.y - t.y);
    if (d > view) continue;
    const eP = power(e);
    if (d < nd) nd = d;
    const threat = eP / myP * (1 - d / view);
    if (threat > dangerS) { dangerS = threat; danger = e; }
    // how much firepower is actually coming at me (bots aiming at me, or anyone close)
    if ((e.ai ? e.ai.target === t : d < view * 0.6) && d < view * 0.8) gang += eP * (1.1 - d / view);
    const eHurt = 1 - e.hp / e.maxHp;
    const s = (myP / eP) * 1.2 - d / view + eHurt * 0.9
      + (e === t.lastAttacker && gameTime - t.lastHurt < 5 ? 0.7 : 0)              // revenge
      + (e === prevTarget ? 0.35 : 0)                                                // stay committed
      + (e.lastAttacker && e.lastAttacker !== t && gameTime - e.lastHurt < 2.5 ? 0.25 + eHurt * 0.6 : 0)  // third-party a tank already in a fight
      + (e.ai && e.ai.mode === 'flee' ? 0.3 : 0)                                    // chase down a fleeing tank
      - (e.shield > 0 ? 1 : 0);
    if (s > bestS) { bestS = s; best = e; }
  }
  const recentlyHit = gameTime - t.lastHurt < 3;
  ai.target = null; ai.threat = null;
  const outnumbered = gang > myP * 1.55 && hpF < 0.85;
  if (danger && (hpF < 0.3 || outnumbered || (dangerS > 1.15 && nd < view * 0.6))) { ai.mode = 'flee'; ai.threat = danger; ai.target = danger; ai.prey = null; }
  else if (best && (bestS > -0.3 * ai.aggro || recentlyHit)) { ai.mode = 'fight'; ai.target = best; ai.prey = null; }
  else {
    ai.mode = 'farm';
    // hunt: bots track every tank on the map (like a radar) and go looking for fights
    const canHunt = !t.boss && hpF > 0.7 && t.level >= 6 && (ai.hunger * ai.aggro > 14 - t.level * 0.25 || ai.prey);
    if (canHunt) {
      let prey = null, ps = -1e9;
      for (const e of tanks) {
        if (e === t || !e.alive || e.shield > 0 || sameTeam(t, e) || safeInBase(e)) continue;
        const ratio = myP / power(e);
        if (ratio < 0.8 && e !== prevTarget) continue;
        // don't cross the map to bully fresh spawns (still fights them if they meet)
        if (e.level < t.level - 20 && e !== prevTarget && e !== t.lastAttacker) continue;
        const d = Math.hypot(e.x - t.x, e.y - t.y);
        const s = Math.min(ratio, 1.8) * 1.2 + (1 - e.hp / e.maxHp) + Math.log10(e.score + 10) * 0.35 - d / 2500
          + (e === ai.prey ? 0.6 : 0) + (e === prevTarget ? 0.8 : 0)
          + (gameTime - e.lastHurt < 3 ? 0.35 : 0);                   // fights attract hunters
        if (s > ps) { ps = s; prey = e; }
      }
      if (prey) { ai.mode = 'hunt'; ai.prey = prey; }
    } else ai.prey = null;
  }

  if (t.boss && ai.mode === 'flee') { ai.mode = 'fight'; ai.threat = null; }
  if (ai.mode !== 'fight') {
    let bs = null, bv = -1;
    const v2 = view * view;
    for (const s of shapes) {
      if (s.dead) continue;
      const dx = s.x - t.x, dy = s.y - t.y, d2 = dx * dx + dy * dy;
      if (d2 > v2) continue;
      const sd = SHAPE[s.kind];
      if (!sd || ((s.kind === 'alpha' || sd.hp >= 2000) && (t.level < 35 || hpF < 0.6))) continue;
      const d = Math.sqrt(d2);
      let v = Math.pow(sd.xp, 0.75) / (d + 180) * (s === ai.shape ? 1.4 : 1) * (1 + 0.5 * (1 - s.hp / s.maxHp));
      if (ai.threat && Math.hypot(s.x - ai.threat.x, s.y - ai.threat.y) < 650) v *= 0.15;
      if (v > bv) { bv = v; bs = s; }
    }
    ai.shape = bs;
  }
}
function botAct(t, dt){
  const ai = t.ai, P = prof(t.cls), m = getMods(t);
  ai.think -= dt;
  if (ai.think <= 0) { ai.think = rnd(0.08, 0.18) + (1 - ai.skill) * 0.25; botDecide(t); }
  if (freePoints(t) > 0 || availableUpgrades(t).length) botLevelUp(t);
  ai.strafeT -= dt;
  // calmer, more predictable strafing so players can actually lead their shots
  if (ai.strafeT <= 0) { ai.strafeT = rnd(1.6, 3.6); if (Math.random() < 0.4) ai.strafe *= -1; }
  ai.errT -= dt;
  if (ai.errT <= 0) { ai.errT = rnd(0.25, 0.6); ai.err = (Math.random() - 0.5) * (1.04 - ai.skill) * 0.45; }

  const bspd = P.kind === 'gun' ? P.spd * m.bspd : P.kind === 'flame' ? P.spd * 0.8 : P.spd * m.mineSpd;
  const range = effRange(t, P, m);
  let mx = 0, my = 0, aimX = null, aimY = null, avx = 0, avy = 0, aimR = 0, wantFire = false;
  const tgt = ai.target && ai.target.alive ? ai.target : null;
  let goal = null;   // maze: where it is trying to get to

  if (tgt && (ai.mode === 'fight' || ai.mode === 'flee')) {
    const dx = tgt.x - t.x, dy = tgt.y - t.y, d = Math.hypot(dx, dy) || 1, ux = dx / d, uy = dy / d;
    aimX = tgt.x; aimY = tgt.y; avx = tgt.vx; avy = tgt.vy; aimR = tgt.r;
    wantFire = d < range * 1.12 + tgt.r;
    if (ai.mode === 'fight') {
      goal = tgt;
      const D = prefDist(t, P, range, tgt);
      const radial = clamp((d - D) / (D * 0.5 + 60), -1, 1);
      mx += ux * radial; my += uy * radial;
      const sw = P.kind === 'mine' ? 0.6 : P.kind === 'flame' ? 0.3 : 0.35;
      mx += -uy * ai.strafe * sw; my += ux * ai.strafe * sw;
    } else {
      mx -= ux * 1.25; my -= uy * 1.25;
      mx += -uy * ai.strafe * 0.35; my += ux * ai.strafe * 0.35;
    }
  }
  // hunger builds while farming, so bots eventually go looking for each other
  if (ai.mode === 'farm') ai.hunger += dt; else if (ai.mode === 'fight') ai.hunger = 0;
  if (ai.mode === 'hunt' && ai.prey && ai.prey.alive) {
    const p = ai.prey, d0 = Math.hypot(p.x - t.x, p.y - t.y);
    // head for where the prey is going, not where it is
    const lt = Math.min(2.5, d0 / 400), tx = p.x + p.vx * lt, ty = p.y + p.vy * lt;
    goal = {x:tx, y:ty};
    const dx = tx - t.x, dy = ty - t.y, d = Math.hypot(dx, dy) || 1;
    mx += dx / d; my += dy / d;
    // pick off shapes that are in the way
    const s = ai.shape && !ai.shape.dead ? ai.shape : null;
    if (s) { const sd = Math.hypot(s.x - t.x, s.y - t.y); if (sd < range + s.r) { aimX = s.x; aimY = s.y; avx = s.vx; avy = s.vy; aimR = s.r; wantFire = true; } }
    if (aimX === null) { aimX = p.x; aimY = p.y; avx = p.vx; avy = p.vy; aimR = p.r; wantFire = d0 < range * 1.1; }   // guns ready, pointed at the prey
  }
  if (ai.mode === 'farm' || (ai.mode === 'flee' && !tgt) || (ai.mode === 'hunt' && !(ai.prey && ai.prey.alive))) {
    const s = ai.shape && !ai.shape.dead ? ai.shape : null;
    if (s) {
      const dx = s.x - t.x, dy = s.y - t.y, d = Math.hypot(dx, dy) || 1, ux = dx / d, uy = dy / d;
      let D = P.kind === 'none' ? -s.r * 0.5 : P.kind === 'flame' ? range * 0.5 : P.kind === 'mine' ? range * 0.85 : ai.arch === 'heavy' ? 300 : clamp(range * 0.4, 150, 420);
      D += s.r;
      goal = s;
      const radial = clamp((d - D) / (D * 0.5 + 40), -1, 1);
      mx += ux * radial; my += uy * radial;
      mx += -uy * ai.strafe * 0.25; my += ux * ai.strafe * 0.25;
      aimX = s.x; aimY = s.y; avx = s.vx; avy = s.vy; aimR = s.r;
      wantFire = d < range + s.r;
    } else {
      ai.wanderT -= dt;
      if (ai.wanderT <= 0 || Math.hypot(ai.wx - t.x, ai.wy - t.y) < 200) {
        ai.wanderT = rnd(4, 9);
        if (MAZE) { const p = mazeSpot(Math.random() < 0.45 ? 'mid' : Math.random() < 0.7 ? 3 - (t.mteam || 1) : t.mteam, t.r); ai.wx = p.x; ai.wy = p.y; }   // push to the middle and into enemy land
        else if (t.level >= 25 && Math.random() < 0.6) { const a = Math.random() * TAU, rr = Math.random() * NEST_R * 0.8; ai.wx = CX + Math.cos(a) * rr; ai.wy = CY + Math.sin(a) * rr; }
        else { ai.wx = rnd(400, WORLD - 400); ai.wy = rnd(400, WORLD - 400); }
      }
      goal = {x:ai.wx, y:ai.wy};
      const dx = ai.wx - t.x, dy = ai.wy - t.y, d = Math.hypot(dx, dy) || 1;
      mx += dx / d * 0.8; my += dy / d * 0.8;
    }
  }

  // ---- dodging & avoidance
  let ex = 0, ey = 0;
  gQuery(t.x, t.y, 440, e => {
    if (e.dead) return;
    if (e.type === 'bullet' && teamOf(e) !== teamOf(t)) {
      // bots only notice about half the bullets aimed at them, and react late
      if ((e.uid * 7 + t.uid * 13) % 10 >= 5) return;
      const px = e.x - t.x, py = e.y - t.y, rvx = e.vx - t.vx * 0.3, rvy = e.vy - t.vy * 0.3;
      const vv = rvx * rvx + rvy * rvy; if (vv < 1) return;
      const tt = -(px * rvx + py * rvy) / vv; if (tt < 0 || tt > 0.55) return;
      const cx = px + rvx * tt, cy = py + rvy * tt, miss = Math.hypot(cx, cy), safe = t.r + e.r + 18;
      if (miss > safe) return;
      const urg = (1 - tt / 0.55) * (1 - miss / safe * 0.6) * Math.min(1.5, 0.5 + e.dmg * 0.1);
      if (miss > 1) { ex -= cx / miss * urg; ey -= cy / miss * urg; }
      else { const vl = Math.sqrt(vv); ex -= rvy / vl * urg; ey += rvx / vl * urg; }
    } else if ((e.type === 'mine' || e.type === 'drone') && teamOf(e) !== teamOf(t)) {
      const px = t.x - e.x, py = t.y - e.y, d = Math.hypot(px, py) || 1, safe = t.r + e.r + (e.type === 'mine' ? 70 : 50);
      if (d < safe) { const k = (1 - d / safe) * 2.4; ex += px / d * k; ey += py / d * k; }
    } else if (e.type === 'shape' && P.kind !== 'none') {
      const px = t.x - e.x, py = t.y - e.y, d = Math.hypot(px, py) || 1, safe = t.r + e.r + 25;
      if (d < safe) { const k = (1 - d / safe) * (e.kind === 'alpha' ? 2.2 : 0.9); ex += px / d * k; ey += py / d * k; }
    }
  });
  // keep away from enemy flames
  for (const e of tanks) {
    if (e === t || !e.alive || sameTeam(t, e) || prof(e.cls).kind !== 'flame' || P.kind === 'flame') continue;
    const px = t.x - e.x, py = t.y - e.y, d = Math.hypot(px, py) || 1, safe = 300 + e.r;
    if (d < safe) { const k = (1 - d / safe) * 1.5; ex += px / d * k; ey += py / d * k; }
  }
  if (MAZE && goal && !losClear(t.x, t.y, goal.x, goal.y, t.r + 6)) {
    // can't see it: follow the corridors instead of pushing into a wall
    const st = mazeStep(t, goal.x, goal.y), dx = st.x - t.x, dy = st.y - t.y, d = Math.hypot(dx, dy) || 1;
    mx = dx / d; my = dy / d;
    if (aimX !== null && !losClear(t.x, t.y, aimX, aimY, 6)) { wantFire = false; aimX = null; }
  }
  if (MAZE && aimX !== null && wantFire && !losClear(t.x, t.y, aimX, aimY, 6)) wantFire = false;
  if (wantFire && aimX !== null && solidBetween(t.x, t.y, aimX, aimY)) wantFire = false;   // don't waste shots on a tree
  const dodgeW = 1.1 * ai.skill;
  mx += ex * dodgeW; my += ey * dodgeW;
  [mx, my] = steerSolids(t, mx, my, ai.strafe);
  const wm = 240;
  if (t.x < wm) mx += (1 - t.x / wm) * 2.2;
  if (t.x > WORLD - wm) mx -= (1 - (WORLD - t.x) / wm) * 2.2;
  if (t.y < wm) my += (1 - t.y / wm) * 2.2;
  if (t.y > WORLD - wm) my -= (1 - (WORLD - t.y) / wm) * 2.2;
  const ml = Math.hypot(mx, my);
  if (ml > 1) { mx /= ml; my /= ml; }
  t.input.x = mx; t.input.y = my;

  // ---- aiming
  if (aimX !== null) {
    let desired = P.kind === 'mine'
      ? Math.atan2(aimY + avy * 0.4 - t.y, aimX + avx * 0.4 - t.x)
      : lead(t.x, t.y, aimX, aimY, avx, avy, bspd);
    desired += ai.err;
    const c = CLASSES[t.cls];
    let bestA = desired, bc = 1e9;
    for (const b of c.barrels) {
      if (b.fire === 0) continue;
      const cand = desired - b.a;
      const cost = Math.abs(wrapA(cand - t.angle)) + Math.abs(wrapA(b.a)) * 0.35 + (b.len < 1.7 ? 0.1 : 0);
      if (cost < bc) { bc = cost; bestA = cand; }
    }
    const diff = wrapA(bestA - t.angle), turn = (6 + 8 * ai.skill) * dt;
    t.angle += clamp(diff, -turn, turn);
    const dist = Math.hypot(aimX - t.x, aimY - t.y);
    const tol = Math.atan2(aimR + 12, dist) + (P.main.spread || 0) + 0.05;
    t.firing = wantFire && (Math.abs(diff) < tol + 0.12 || P.omni);
    t.aimX = aimX - t.x; t.aimY = aimY - t.y;   // where its drones are sent
  } else {
    t.firing = false;
    if (MAZE && (t.input.x || t.input.y)) t.angle += clamp(wrapA(Math.atan2(t.input.y, t.input.x) - t.angle), -dt * 4, dt * 4);   // look where it's going
    else t.angle += dt * 0.6;
  }
}

// ======================================================================
//  HUNTER BOTS  (Tank Lab -> Test drive -> Spawn a bot)
//  A copy of your level, stats and stat caps in any tank. Unlike arena bots they:
//  - always know where you are and hunt you down
//  - back off to heal when their health is low, and come back once healed
//  - react like a person: they see you ~0.2-0.35s late, re-think a few times a second,
//    turn their aim at a limited speed, notice bullets late and miss some of them
// ======================================================================
function makeHunter(cls, src, opts){
  if (!CLASSES[cls] || !src) return null;
  opts = opts || {};
  const t = newTank(String(CLASSES[cls].name || 'Bot').slice(0, 14) + ' bot', true, COL.enemy);
  setClass(t, cls);
  t.score = src.score; t.caps = src.caps || null; t.xtra = src.xtra || 0;
  t.stats = Object.assign({}, src.stats); t.spent = src.spent;
  refreshTank(t); t.hp = t.maxHp;
  const a = Math.random() * TAU, d = opts.dist || rnd(1000, 1300);
  t.x = clamp(src.x + Math.cos(a) * d, 250, WORLD - 250); t.y = clamp(src.y + Math.sin(a) * d, 250, WORLD - 250);
  const react = opts.react || rnd(0.2, 0.34);
  t.duel = {target:src, react, score:t.score, hist:[], mode:'hunt', think:0, strafe:Math.random() < 0.5 ? 1 : -1, strafeT:rnd(1, 2.5),
    err:0, errT:0, dodge:{x:0, y:0}, retreatAt:rnd(0.25, 0.35), backAt:rnd(0.72, 0.88), turn:rnd(5.5, 7.5)};
  // other code reads t.ai (e.g. "which bot is aiming at me"): keep a small compatible copy
  t.ai = {mode:'fight', target:src, threat:null, prey:null, shape:null, arch:archetype(cls), path:[cls], skill:1, aggro:1, hunger:0,
    think:0, strafe:1, strafeT:1, err:0, errT:0, wx:t.x, wy:t.y, wanderT:0};
  t.shield = 1;
  tanks.push(t);
  return t;
}
// bullets it has noticed by now: not ones fired in the last moment, and it misses about a third
function hunterDodge(t){
  const D = t.duel;
  let ex = 0, ey = 0;
  gQuery(t.x, t.y, 480, e => {
    if (e.dead || e.type !== 'bullet' || e.team === t.uid || e.age < D.react) return;
    if ((e.uid * 7 + t.uid * 13) % 20 >= 13) return;
    const px = e.x - t.x, py = e.y - t.y, rvx = e.vx - t.vx * 0.3, rvy = e.vy - t.vy * 0.3;
    const vv = rvx * rvx + rvy * rvy; if (vv < 1) return;
    const tt = -(px * rvx + py * rvy) / vv; if (tt < 0 || tt > 0.7) return;
    const cx = px + rvx * tt, cy = py + rvy * tt, miss = Math.hypot(cx, cy), safe = t.r + e.r + 20;
    if (miss > safe) return;
    const urg = (1 - tt / 0.7) * (1 - miss / safe * 0.6) * Math.min(1.5, 0.5 + e.dmg * 0.1);
    if (miss > 1) { ex -= cx / miss * urg; ey -= cy / miss * urg; }
    else { const vl = Math.sqrt(vv); ex -= rvy / vl * urg; ey += rvx / vl * urg; }
  });
  return {x:ex, y:ey};
}
function hunterAct(t, dt){
  const D = t.duel, ai = t.ai, P = prof(t.cls), m = getMods(t);
  if (t.score !== D.score) { t.score = D.score; refreshTank(t); }   // stays a copy of you: kills don't level it up
  const tgt = D.target && D.target.alive ? D.target : null;
  // what it "sees": where you were a moment ago (reaction time)
  if (tgt) {
    D.hist.push({t:gameTime, x:tgt.x, y:tgt.y, vx:tgt.vx, vy:tgt.vy});
    while (D.hist.length > 1 && D.hist[1].t <= gameTime - D.react) D.hist.shift();
  } else D.hist.length = 0;
  const seen = D.hist[0] || null;
  const hpF = t.hp / t.maxHp;
  // decisions only a few times a second, not every frame
  D.think -= dt;
  if (D.think <= 0) {
    D.think = D.react * rnd(0.8, 1.3);
    if (D.mode === 'hunt' && hpF < D.retreatAt) D.mode = 'retreat';
    else if (D.mode === 'hunt' && tgt && hpF < 0.5 && hpF < tgt.hp / tgt.maxHp - 0.35 && gameTime - t.lastHurt < 1.5) D.mode = 'retreat';   // losing badly
    else if (D.mode === 'retreat' && hpF > D.backAt) D.mode = 'hunt';
    D.dodge = hunterDodge(t);
  }
  ai.mode = D.mode === 'retreat' ? 'flee' : 'fight'; ai.target = tgt; ai.threat = D.mode === 'retreat' ? tgt : null;

  const range = effRange(t, P, m);
  const bspd = P.kind === 'gun' ? P.spd * m.bspd : P.kind === 'flame' ? P.spd * 0.8 : P.spd * m.mineSpd;
  let mx = 0, my = 0, wantFire = false, ax = 0, ay = 0, avx = 0, avy = 0, aimR = 25, aiming = false;
  if (seen && tgt) {
    // partly guesses where you have gone since (like a person would), not perfectly
    ax = seen.x + seen.vx * D.react * 0.6; ay = seen.y + seen.vy * D.react * 0.6; avx = seen.vx; avy = seen.vy; aimR = tgt.r; aiming = true;
    const dx = ax - t.x, dy = ay - t.y, d = Math.hypot(dx, dy) || 1, ux = dx / d, uy = dy / d;
    D.strafeT -= dt;
    if (D.strafeT <= 0) { D.strafeT = rnd(0.9, 2.6); if (Math.random() < 0.55) D.strafe *= -1; }
    if (D.mode === 'hunt') {
      const pd = prefDist(t, P, range, tgt);
      const radial = d > range * 1.6 ? 1 : clamp((d - pd) / (pd * 0.5 + 60), -1, 1);
      mx += ux * radial; my += uy * radial;
      const sw = d < range * 1.3 ? (P.kind === 'flame' ? 0.3 : 0.5) : 0.15;
      mx += -uy * D.strafe * sw; my += ux * D.strafe * sw;
    } else {
      // back off zig-zagging, still shooting at you if you follow
      mx -= ux; my -= uy;
      mx += -uy * D.strafe * 0.45; my += ux * D.strafe * 0.45;
    }
    wantFire = d < range * 1.08 + tgt.r;
  }
  mx += D.dodge.x * 1.2; my += D.dodge.y * 1.2;
  [mx, my] = steerSolids(t, mx, my, D.strafe);
  const wm = 260;
  if (t.x < wm) mx += (1 - t.x / wm) * 2.4;
  if (t.x > WORLD - wm) mx -= (1 - (WORLD - t.x) / wm) * 2.4;
  if (t.y < wm) my += (1 - t.y / wm) * 2.4;
  if (t.y > WORLD - wm) my -= (1 - (WORLD - t.y) / wm) * 2.4;
  const ml = Math.hypot(mx, my);
  if (ml > 1) { mx /= ml; my /= ml; }
  t.input.x = mx; t.input.y = my;

  // aiming: limited turn speed plus a small wobble, so it is beatable
  D.errT -= dt;
  if (D.errT <= 0) { D.errT = rnd(0.35, 0.8); D.err = (Math.random() - 0.5) * 0.12; }
  if (aiming) {
    let desired = P.kind === 'mine' ? Math.atan2(ay + avy * 0.4 - t.y, ax + avx * 0.4 - t.x) : lead(t.x, t.y, ax, ay, avx, avy, bspd);
    desired += D.err;
    let bestA = desired, bc = 1e9;
    for (const b of CLASSES[t.cls].barrels) {
      if (b.fire === 0) continue;
      const cand = desired - b.a;
      const cost = Math.abs(wrapA(cand - t.angle)) + Math.abs(wrapA(b.a)) * 0.35 + (b.len < 1.7 ? 0.1 : 0);
      if (cost < bc) { bc = cost; bestA = cand; }
    }
    const diff = wrapA(bestA - t.angle), turn = D.turn * dt;
    t.angle += clamp(diff, -turn, turn);
    t.firing = true;   // always shooting at you, near or far
    t.aimX = ax - t.x; t.aimY = ay - t.y;
  } else { t.firing = false; t.angle += dt * 0.5; }
}

// ======================================================================
//  UPDATE
// ======================================================================
// movement for one tick. The page runs this too, to move your own tank instantly
// (prediction) instead of waiting for the server's reply.
function moveSpeed(t){
  const c = CLASSES[t.cls] || CLASSES.default;
  return 255 * (1 + RULES.sSpd / 100 * t.stats.spd * statMulOf(t).spd) * (c.spd || 1) * RULES.moveMul * (t.bossMul ? t.bossMul.spd : 1);
}
function moveStep(t, ix, iy, dt){
  const ms = moveSpeed(t);
  const ml = Math.hypot(ix, iy);
  if (ml > 1) { ix /= ml; iy /= ml; }
  t.vx = t.vx * 0.9 + ix * ms * 0.1;
  t.vy = t.vy * 0.9 + iy * ms * 0.1;
  t.x += t.vx * dt; t.y += t.vy * dt;
  const [lo, hi] = plazaBounds();
  if (t.x < lo + t.r) { t.x = lo + t.r; if (t.vx < 0) t.vx = 0; }
  if (t.y < lo + t.r) { t.y = lo + t.r; if (t.vy < 0) t.vy = 0; }
  if (t.x > hi - t.r) { t.x = hi - t.r; if (t.vx > 0) t.vx = 0; }
  if (t.y > hi - t.r) { t.y = hi - t.r; if (t.vy > 0) t.vy = 0; }
  if (MAZE) { wallPush(t); basePush(t); } else solidPush(t);
}
function updateTank(t, dt){
  refreshTank(t);
  const c = CLASSES[t.cls];
  if (t.shield > 0) t.shield -= dt;
  // online players move and shoot exactly once per input they send (t.nextInput loads it), so their
  // own screen can predict it perfectly: a late input means a short wait, a burst means catching up.
  // Bots and offline play: once per tick.
  const steps = t.nextInput ? t.inputSteps || 0 : 1;
  t.still = steps ? 0 : (t.still || 0) + 1; if (t.still > 12) t.beams = null;   // connection froze: don't leave a beam hanging
  for (let i = 0; i < steps; i++) {
    if (t.nextInput) t.nextInput();
    moveStep(t, t.input.x, t.input.y, dt);
    if (!PLAZA) tankShoot(t, dt);
  }
  const regen = t.maxHp * (0.003 + RULES.sRegen / 100 * t.stats.regen * statMulOf(t).regen) * (gameTime - t.lastHurt > 10 ? 2.5 : 1) * RULES.regenMul;
  t.hp = Math.min(t.maxHp, t.hp + regen * dt);
  for (let i = 0; i < t.kick.length; i++) t.kick[i] = Math.max(0, t.kick[i] - dt * 7);
  t.flash = Math.max(0, t.flash - dt * 6);
}
function updateShapes(dt){
  for (const s of shapes) {
    s.drift += rnd(-0.4, 0.4) * dt;
    const acc = s.nest ? 0.45 : 0.25;
    s.vx = (s.vx + Math.cos(s.drift) * acc) * 0.95;
    s.vy = (s.vy + Math.sin(s.drift) * acc) * 0.95;
    s.x += s.vx * dt; s.y += s.vy * dt;
    s.rot += s.rs * dt;
    if (s.x < s.R) { s.x = s.R; s.vx = Math.abs(s.vx); s.drift = Math.PI - s.drift; }
    if (s.y < s.R) { s.y = s.R; s.vy = Math.abs(s.vy); s.drift = -s.drift; }
    if (s.x > WORLD - s.R) { s.x = WORLD - s.R; s.vx = -Math.abs(s.vx); s.drift = Math.PI - s.drift; }
    if (s.y > WORLD - s.R) { s.y = WORLD - s.R; s.vy = -Math.abs(s.vy); s.drift = -s.drift; }
    if (MAZE ? wallPush(s, true) : solidPush(s, true)) s.drift = Math.atan2(s.vy, s.vx);
    if (s.nest) {
      const dx = s.x - CX, dy = s.y - CY, d = Math.hypot(dx, dy);
      if (d > NEST_R - s.R * 0.5) { s.vx -= dx / d * 2; s.vy -= dy / d * 2; s.drift = Math.atan2(-dy, -dx); }
    }
    if (gameTime - s.lastHurt > 5 && s.hp < s.maxHp) s.hp = Math.min(s.maxHp, s.hp + s.maxHp * 0.02 * dt);
    s.flash = Math.max(0, s.flash - dt * 6);
  }
}
// every bullet loses a tiny bit of speed the longer it flies (World Rules: bulletSlow). The page uses this for its own shots too
const bulletDrag = dt => Math.exp(-RULES.bulletSlow / 100 * dt);
function updateProjs(dt){
  const drag = bulletDrag(dt);
  for (let i = 0; i < projs.length; i++) {
    const p = projs[i];
    if (p.dead) continue;
    if (p.type === 'bullet') {
      p.vx *= drag; p.vy *= drag;
      p.x += p.vx * dt; p.y += p.vy * dt;
      p.age += dt;
      if (p.age >= p.life || (MAZE ? inWall(p.x, p.y, p.r * 0.6) || enemyBase(p) : inSolid(p.x, p.y, p.r * 0.6))) kill(p, null);
    } else if (p.type === 'drone') droneStep(p, dt);
    else {
      p.vx *= p.fric; p.vy *= p.fric;
      p.x = clamp(p.x + p.vx * dt, p.r, WORLD - p.r);
      p.y = clamp(p.y + p.vy * dt, p.r, WORLD - p.r);
      if (MAZE) { wallPush(p, true); basePush(p, true); } else solidPush(p, true);
      p.age += dt;
      p.rot += dt * (0.4 + Math.hypot(p.vx, p.vy) * 0.01);
      if (p.age >= p.life) kill(p, null);
    }
  }
}
function updateFlames(dt){
  for (const f of flames) {
    if (f.dead) continue;
    f.vx *= 0.985; f.vy *= 0.985;
    f.x += f.vx * dt; f.y += f.vy * dt;
    f.age += dt;
    f.r = f.r0 * (1 + 1.7 * f.age / f.maxLife);
    if (f.age >= f.maxLife || (MAZE ? inWall(f.x, f.y, f.r * 0.4) || enemyBase(f) : inSolid(f.x, f.y, f.r * 0.4))) { f.dead = true; continue; }
    const hr = f.r * 0.85;
    gQuery(f.x, f.y, hr, e => {
      if (e.dead || teamOf(e) === teamOf(f)) return;
      const dx = e.x - f.x, dy = e.y - f.y, rr = bodyR(e, dx, dy) + hr;
      if (dx * dx + dy * dy > rr * rr) return;
      // flames burn enemy bullets away
      if (e.type === 'bullet') { const h0 = e.hp; hurt(e, f.dmg * 3, f); useEnergy(f.owner, h0 - Math.max(0, e.hp), f.eUse); return; }
      // damage ticks every 0.1s per flame nozzle per target
      const burn = e.burn || (e.burn = {});
      const last = burn[f.key];
      if (last === undefined || gameTime - last >= 0.1 - 1e-6) {
        burn[f.key] = gameTime;
        const h0 = e.hp;
        hurt(e, f.dmg, f);
        useEnergy(f.owner, h0 - Math.max(0, e.hp), f.eUse);
        // set on fire: afterburn keeps hurting after you leave the flames
        if (!e.dead && (e.type === 'tank' || e.type === 'shape')) {
          const ab = e.afterburn;
          if (!ab || gameTime > ab.until || f.burnDps >= ab.dps) e.afterburn = {dps:f.burnDps, until:gameTime + f.burnTime, src:{type:'burn', owner:f.owner}, tick:ab ? ab.tick : gameTime};
          else ab.until = Math.max(ab.until, gameTime + f.burnTime);
        }
      }
    });
  }
}
function spawnLoop(dt){
  if (PLAZA) return;
  let cnt = {sq:0, tri:0, pent:0, ntri:0, npent:0, alpha:0};
  const cc = {};
  for (const s of shapes) {
    if (SHAPE[s.kind] && SHAPE[s.kind].custom) { cc[s.kind] = (cc[s.kind] || 0) + 1; continue; }
    if (s.kind === 'alpha') cnt.alpha++;
    else if (s.nest) cnt[s.kind === 'pent' ? 'npent' : 'ntri']++;
    else cnt[s.kind]++;
  }
  const sm = RULES.shapeMul;
  for (let i = 0; i < 3; i++) {
    if (cnt.sq < SHAPE_TARGET.out.sq * sm) { spawnShape('sq', false); cnt.sq++; }
    if (cnt.tri < SHAPE_TARGET.out.tri * sm && Math.random() < 0.5) { spawnShape('tri', false); cnt.tri++; }
    if (cnt.pent < SHAPE_TARGET.out.pent * sm && Math.random() < 0.15) { spawnShape('pent', false); cnt.pent++; }
    if (cnt.npent < SHAPE_TARGET.nest.pent * sm && Math.random() < 0.3) { spawnShape('pent', true); cnt.npent++; }
    if (cnt.ntri < SHAPE_TARGET.nest.tri * sm && Math.random() < 0.3) { spawnShape('tri', true); cnt.ntri++; }
  }
  if (cnt.alpha === 0 && RULES.alpha) { alphaTimer -= dt; if (alphaTimer <= 0) { spawnShape('alpha', true); alphaTimer = 60; } }
  for (const k in SHAPE) {
    const d = SHAPE[k]; if (!d.custom) continue;
    const want = Math.round(d.amount * sm);
    if (d.chance < 100) {   // rare food: a roll every 30 seconds
      if (foodTimers[k] === undefined) foodTimers[k] = gameTime + 30;
      if (gameTime >= foodTimers[k]) { foodTimers[k] = gameTime + 30; if ((cc[k] || 0) < want && Math.random() * 100 < d.chance) foodAppeared(spawnShape(k, foodNest(d)), d); }
      continue;
    }
    for (let i = 0, n = cc[k] || 0; i < 3 && n < want; i++, n++) foodAppeared(spawnShape(k, foodNest(d)), d);
  }
  // bosses: at most RULES.maxBosses alive at once, and at least RULES.bossGap seconds between any two appearing
  let alive = 0; for (const t of tanks) if (t.boss && t.alive) alive++;
  const ready = [];
  for (const id in BOSSES) {
    const B = BOSSES[id];
    let n = 0; for (const t of tanks) if (t.bossId === id && t.alive) n++;
    if (bossTimers[id] === undefined) bossTimers[id] = gameTime + Math.min(B.respawn, 90);   // the first one shows up after a while
    if (n < B.count && gameTime >= bossTimers[id]) ready.push(id);
  }
  if (ready.length && alive < RULES.maxBosses && gameTime - lastBossAt >= RULES.bossGap) {
    const id = ready[Math.floor(Math.random() * ready.length)];   // several boss types take turns
    makeBoss(id); bossTimers[id] = gameTime + BOSSES[id].respawn; lastBossAt = gameTime;
  }
}
let botTrimT = 0;
function botLoop(){
  if (MAZE) return mazeBotLoop();
  const bots = tanks.filter(t => t.isBot && !t.boss && !t.duel).length;
  // a real player took a seat: one extra bot quietly leaves every couple of seconds (one that isn't mid-fight)
  if (bots > botTarget() && gameTime >= botTrimT) {
    botTrimT = gameTime + 2;
    const calm = tanks.filter(t => t.isBot && !t.boss && !t.duel && t.alive && gameTime - t.lastHurt > 4).sort((a, b) => a.score - b.score)[0];
    if (calm) { calm.alive = false; calm.dead = true; for (const m of calm.mines) m.dead = true; pushFx(calm, 0.35); }
  }
  const pending = botQueue.length;
  if (bots + pending < botTarget()) botQueue.push({at:gameTime + rnd(0.5, 3)});
  for (let i = botQueue.length - 1; i >= 0; i--) {
    if (gameTime >= botQueue[i].at) {
      botQueue.splice(i, 1);
      if (tanks.filter(t => t.isBot && !t.boss && !t.duel).length < botTarget()) makeBot(1 + Math.floor(Math.pow(Math.random(), 2) * 30));
    }
  }
}
// maze: each team topped up to 20 (bots leave one at a time when a real player joins that team)
const mazeQueue = {1:null, 2:null};
function mazeBotLoop(){
  for (const tm of [1, 2]) {
    const mine = tanks.filter(t => t.isBot && !t.boss && t.mteam === tm && t.alive), want = mazeBotTarget(tm);
    if (mine.length > want && gameTime >= botTrimT) {
      botTrimT = gameTime + 1;
      const calm = mine.filter(t => gameTime - t.lastHurt > 4).sort((a, b) => a.score - b.score)[0];
      if (calm) { calm.alive = false; calm.dead = true; for (const m of calm.mines) m.dead = true; pushFx(calm, 0.35); }
    }
    // each missing bot comes back 1-3 seconds after it left
    const Q = mazeQueue[tm] || (mazeQueue[tm] = []);
    while (mine.length + Q.length < want) Q.push(gameTime + rnd(1, 3));
    for (let i = Q.length - 1; i >= 0; i--) if (gameTime >= Q[i]) { Q.splice(i, 1); if (tanks.filter(t => t.isBot && !t.boss && t.mteam === tm && t.alive).length < want) makeBot(1 + Math.floor(Math.pow(Math.random(), 2) * 30), tm); }
  }
}
const colliders = [];
function update(dt){
  gameTime += dt; FRAME++;
  // real players' input (keyboard + mouse in the page, network messages on the server)
  if (HOOKS.beforeUpdate) HOOKS.beforeUpdate(dt);
  for (const t of tanks) if (t.isBot && t.alive) { if (t.duel) hunterAct(t, dt); else botAct(t, dt); }
  for (const t of tanks) if (t.alive) updateTank(t, dt);
  updateShapes(dt);
  updateProjs(dt);

  gClear();
  colliders.length = 0;
  for (const t of tanks) if (t.alive) { gInsert(t); colliders.push(t); }
  for (const s of shapes) if (!s.dead) { gInsert(s); colliders.push(s); }
  for (const p of projs) if (!p.dead) { gInsert(p); colliders.push(p); }
  for (const a of colliders) {
    if (a.dead) continue;
    const q = ++QID;
    const R = bodyReach(a), x0 = cIdx(a.x - R), x1 = cIdx(a.x + R), y0 = cIdx(a.y - R), y1 = cIdx(a.y + R);
    outer:
    for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) {
      const c = cells[cy * GN + cx];
      for (let i = 0; i < c.length; i++) {
        const b = c[i];
        if (b._q === q) continue;
        b._q = q;
        if (b.uid <= a.uid || b.dead) continue;
        collide(a, b);
        if (a.dead) break outer;
      }
    }
  }
  updateFlames(dt);
  updateBeams();
  updateBooms();
  // afterburn damage, 4 ticks per second
  for (const list of [tanks, shapes]) for (const e of list) {
    const ab = e.afterburn;
    if (!ab || e.dead || e.alive === false) continue;
    if (gameTime > ab.until) { e.afterburn = null; continue; }
    if (gameTime - ab.tick >= 0.25) { ab.tick = gameTime; hurt(e, ab.dps * 0.25, ab.src); }
  }

  tanks = tanks.filter(t => t.alive);
  shapes = shapes.filter(s => !s.dead);
  projs = projs.filter(p => !p.dead);
  flames = flames.filter(f => !f.dead);
  for (const f of fx) f.t += dt;
  fx = fx.filter(f => f.t < f.dur);
  if (FRAME % 6 === 0) spawnLoop(dt * 6);
  botLoop();
  if (HOOKS.afterUpdate) HOOKS.afterUpdate(dt);
}

// ======================================================================
//  ACCESSORIES (data only; drawing is in the page)
// ======================================================================
const MAX_ACC = 16;
// barrels per tank: effectively unlimited (a high safety cap so a typo can't freeze everyone's game)
const MAX_BARRELS = 1000;
const ACC_TYPES = {
  spikes: {name:'Spikes',        a:0,    dist:0.95, size:0.55, layer:'under', color:'#9aa0a8', count:8},
  horn:   {name:'Horn',          a:-40,  dist:0.75, size:0.8,  layer:'under', color:'#f2e6c9'},
  wing:   {name:'Wing',          a:100,  dist:0.75, size:1.1,  layer:'under', color:'#b58cf5'},
  fin:    {name:'Tail fin',      a:180,  dist:0.85, size:0.9,  layer:'under', color:'#ee6b6e'},
  plate:  {name:'Armour plate',  a:90,   dist:1.0,  size:0.8,  layer:'under', color:'#7d8189'},
  exhaust:{name:'Exhaust',       a:180,  dist:0.95, size:0.7,  layer:'under', color:'#55595f'},
  ring:   {name:'Orbit ring',    a:0,    dist:1.3,  size:0.5,  layer:'under', color:'#ffd24a'},
  orb:    {name:'Orbiting orbs', a:0,    dist:1.45, size:0.45, layer:'top',   color:'#5fe3ff', count:3},
  antenna:{name:'Antenna',       a:200,  dist:0.55, size:0.9,  layer:'top',   color:'#4a4e55'},
  eye:    {name:'Eye',           a:28,   dist:0.5,  size:0.6,  layer:'top',   color:'#ffffff'},
  visor:  {name:'Visor',         a:0,    dist:0.85, size:0.9,  layer:'top',   color:'#2b2f36'},
  dome:   {name:'Dome',          a:0,    dist:0,    size:0.8,  layer:'top',   color:'#e8f4ff'},
  star:   {name:'Star',          a:0,    dist:0,    size:0.9,  layer:'top',   color:'#ffd24a'},
  crown:  {name:'Crown',         a:180,  dist:0.55, size:0.75, layer:'top',   color:'#ffcf4a'},
};
function defAcc(type){
  const t = ACC_TYPES[type] || ACC_TYPES.spikes;
  return {type:ACC_TYPES[type] ? type : 'spikes', a:t.a, dist:t.dist, size:t.size, layer:t.layer, color:t.color, count:t.count || 1, spin:0};
}
function compileAcc(list){
  if (!Array.isArray(list)) return [];
  const n = (v, lo, hi, def) => { v = +v; return isFinite(v) ? clamp(v, lo, hi) : def; };
  return list.slice(0, MAX_ACC).filter(a => a && ACC_TYPES[a.type]).map(a => {
    const d = ACC_TYPES[a.type];
    return {type:a.type, a:n(a.a, -360, 360, d.a) * Math.PI / 180, dist:n(a.dist, 0, 2, d.dist), size:n(a.size, 0.1, 2.5, d.size),
      layer:a.layer === 'top' ? 'top' : 'under', color:/^#[0-9a-f]{6}$/i.test(a.color) ? a.color : d.color,
      count:Math.round(n(a.count, 1, 24, d.count || 1)), spin:n(a.spin, -360, 360, 0) * Math.PI / 180};
  });
}
// ======================================================================
//  SKINS & CRATES (data only; painting is in the page)
// ======================================================================
const RARITY = {
  common:   {name:'COMMON',    color:'#b0b8c4', refund:5,   rank:0},
  rare:     {name:'RARE',      color:'#4a9cff', refund:15,  rank:1},
  epic:     {name:'EPIC',      color:'#b05cff', refund:40,  rank:2},
  legendary:{name:'LEGENDARY', color:'#ffb42e', refund:100, rank:3},
  mythic:   {name:'MYTHIC',    color:'#ff4f7a', refund:250, rank:4},
  special:  {name:'SPECIAL',   color:'#3ddc6f', refund:250, rank:5},   // never in crates: admin gifts, quests and trades only
  admin:    {name:'ADMIN',     color:'#ff3b3b', refund:0,   rank:6},   // only the admin can hand it out, and it can't be traded or sold
};
const SKINS = [
  {id:'sky',       name:'Sky',           rarity:'common',    base:'#2ea8e6'},
  {id:'mint',      name:'Mint',          rarity:'common',    base:'#3fd6a0'},
  {id:'tangerine', name:'Tangerine',     rarity:'common',    base:'#ff9f43'},
  {id:'lilac',     name:'Lilac',         rarity:'common',    base:'#b58cf5'},
  {id:'bubblegum', name:'Bubblegum',     rarity:'common',    base:'#ff7eb6'},
  {id:'slate',     name:'Slate',         rarity:'common',    base:'#7d8a99'},
  {id:'coral',     name:'Coral',         rarity:'common',    base:'#ff6f61'},
  {id:'lime',      name:'Lime',          rarity:'common',    base:'#a6e22e'},
  {id:'midnight',  name:'Midnight',      rarity:'common',    base:'#2b3a67'},
  {id:'stripes',   name:'Ocean Stripes', rarity:'rare',      base:'#2a8fd6', art:['stripes', '#2a8fd6', '#8fd3fa']},
  {id:'dots',      name:'Lemon Dots',    rarity:'rare',      base:'#f5c518', art:['dots', '#f5c518', '#fff6c2']},
  {id:'camo',      name:'Jungle Camo',   rarity:'rare',      base:'#6c8f4a', art:['camo']},
  {id:'cherry',    name:'Cherry Swirl',  rarity:'rare',      base:'#e8455d', art:['swirl', '#e8455d', '#ffc1cc']},
  {id:'checker',   name:'Racer',         rarity:'rare',      base:'#55595f', art:['checker'], outline:'#2b2f36'},
  {id:'tiger',     name:'Tiger',         rarity:'rare',      base:'#ff9a2e', art:['tiger'], outline:'#7a3d08'},
  {id:'zebra',     name:'Zebra',         rarity:'rare',      base:'#f4f4f4', art:['zebra'], outline:'#26282c'},
  {id:'watermelon',name:'Watermelon',    rarity:'rare',      base:'#ff5a6e', art:['watermelon'], outline:'#1f7a35'},
  {id:'honeycomb', name:'Honeycomb',     rarity:'rare',      base:'#ffc02e', art:['honeycomb'], outline:'#8a5a05'},
  {id:'basketball',name:'Basketball',    rarity:'rare',      base:'#f08030', art:['basketball'], outline:'#3a1c08'},
  {id:'ladybug',   name:'Ladybug',       rarity:'rare',      base:'#e8303a', art:['ladybug'], outline:'#33090c'},
  {id:'galaxy',    name:'Galaxy',        rarity:'epic',      base:'#5b3fc4', art:['galaxy'], outline:'#1d1240'},
  {id:'lava',      name:'Lava',          rarity:'epic',      base:'#ff6a2a', art:['lava'], outline:'#6e1410'},
  {id:'frost',     name:'Frost',         rarity:'epic',      base:'#6cc8f5', art:['frost'], outline:'#3a86b5'},
  {id:'toxic',     name:'Toxic',         rarity:'epic',      base:'#6ad13a', art:['toxic'], outline:'#2f7015'},
  {id:'donut',     name:'Donut',         rarity:'epic',      base:'#ff8ac6', art:['donut'], outline:'#8a5228'},
  {id:'pizza',     name:'Pizza',         rarity:'epic',      base:'#ffcf5a', art:['pizza'], outline:'#9a5418'},
  {id:'cookie',    name:'Gingerbread',   rarity:'epic',      base:'#c98a4b', art:['cookie'], outline:'#6b401b', upright:true},
  {id:'slime',     name:'Slime',         rarity:'epic',      base:'#62e06a', art:['slime'], outline:'#1f7a2c', upright:true},
  {id:'circuit',   name:'Circuit',       rarity:'epic',      base:'#0f5b46', art:['circuit'], outline:'#062b21'},
  {id:'ocean',     name:'Deep Sea',      rarity:'epic',      base:'#1c7fc4', art:['ocean'], outline:'#0a3a63', upright:true},
  {id:'storm',     name:'Thunderstorm',  rarity:'epic',      base:'#4a5573', art:['storm'], outline:'#1c2233', upright:true},
  {id:'casino',    name:'Casino Chip',   rarity:'epic',      base:'#d02b3f', art:['casino'], outline:'#5e0c18'},
  {id:'rainbow',   name:'Rainbow',       rarity:'legendary', base:'#ff6a8a', art:['rainbow'], outline:'#4a4e55'},
  {id:'gold',      name:'Golden',        rarity:'legendary', base:'#e8b830', art:['gold'], outline:'#8a5f08'},
  {id:'neon',      name:'Neon',          rarity:'legendary', base:'#22e0ff', art:['neon'], outline:'#22e0ff'},
  {id:'matrix',    name:'Hacker',        rarity:'legendary', base:'#0b2b14', art:['matrix'], outline:'#22ff66', upright:true},
  {id:'diamond',   name:'Diamond',       rarity:'legendary', base:'#9fe8ff', art:['diamond'], outline:'#2f86ad'},
  {id:'dragoneye', name:'Dragon Eye',    rarity:'legendary', base:'#ff9a1f', art:['dragoneye'], outline:'#4a0f05'},
  {id:'aurora',    name:'Aurora',        rarity:'legendary', base:'#1a9c8a', art:['aurora'], outline:'#0b2147', upright:true},
  {id:'plasma',    name:'Plasma Ball',   rarity:'legendary', base:'#7a2cff', art:['plasma'], outline:'#2b0a66'},
  {id:'phoenix',   name:'Phoenix',       rarity:'legendary', base:'#ff5a1f', art:['phoenix'], outline:'#7a1405', aura:'fire'},
  {id:'void',      name:'Void',          rarity:'mythic',    base:'#9b4dff', art:['void'], outline:'#6a1fd6'},
  {id:'prism',     name:'Prism',         rarity:'mythic',    base:'#ff4fd8', art:['prism'], outline:'#4a4e55'},
  {id:'blackhole', name:'Black Hole',    rarity:'mythic',    base:'#1a0f2e', art:['blackhole'], outline:'#ff9a3d', aura:'disk'},
  {id:'supernova', name:'Supernova',     rarity:'mythic',    base:'#ffb347', art:['supernova'], outline:'#ff3d7f', aura:'rays'},
  {id:'glitch',    name:'Glitch',        rarity:'mythic',    base:'#20e3d2', art:['glitch'], outline:'#ff2e63', upright:true},
  {id:'hologram',  name:'Hologram',      rarity:'mythic',    base:'#6fe7ff', art:['hologram'], outline:'#b9f6ff', upright:true, aura:'ring'},
  {id:'newyear',   name:'New Year 2027', rarity:'special',   base:'#14204a', art:['newyear'], outline:'#ffd85a', upright:true},
  {id:'admin',     name:'Admin',         rarity:'admin',     base:'#b3131f', art:['admin'], outline:'#ffcf3a', upright:true, aura:'admin', noTrade:true},
  {id:'reindeer',  name:'Reindeer',      rarity:'special',   base:'#d8432f', art:['reindeer'], outline:'#7d1d12', upright:true},
];
const SKIN_BY_ID = {};
// what things are worth in coins before anyone sold one: skins by rarity (World Rules), tanks = their Lab value or the list below
const canTradeSkin = id => { const s = SKIN_BY_ID[id]; return !!s && id !== 'sky' && !s.noTrade; };
// base price of a skin: the skins of one rarity are spread out over its price range, always in the same order. 0 = no price yet
const SKIN_SPOT = {};
function skinValue(id){
  if (!canTradeSkin(id)) return 0;
  const s = SKIN_BY_ID[id], n = s.rarity[0].toUpperCase() + s.rarity.slice(1), a = RULES['p' + n + 'Lo'] || 0, b = Math.max(a, RULES['p' + n + 'Hi'] || 0);
  if (SKIN_SPOT[id] === undefined) {
    const mix = t => { let h = 7; for (const c of t) h = (h * 31 + c.charCodeAt(0)) % 9973; return h * 137 % 997; };
    const all = SKINS.filter(x => x.rarity === s.rarity && canTradeSkin(x.id)).map(x => x.id).sort((x, y) => mix(x) - mix(y) || (x < y ? -1 : 1));
    all.forEach((x, i) => { SKIN_SPOT[x] = all.length > 1 ? i / (all.length - 1) : 0.5; });
  }
  return Math.round(a + (b - a) * SKIN_SPOT[id]);
}
// base prices of the tradeable tanks (coins, the middle of each price range). A value typed in the Lab goes before these
const TANK_BASE = {c_mwybv742bqpp:95 /* Ares 90-100 */, c_mwyif8tnzg5f:7650 /* supremo 7200-8100 */, c_mwzlfuk9l23g:136 /* hybrid 124-148 */, c_mwzolfxtyzdx:39 /* blaster 33-45 */, c_mwzqfkx5dmfr:6720 /* Emperor 6345-7100 */,
  c_mxaarh3b4j6w:2420 /* super-stream 2140-2700 */, c_mxb9t2qunqbp:1125 /* Astra 950-1300 */, c_mxbeqdcc8icl:10000 /* Ultra-mine 9300-10700 */, c_mxcssio0isz8:3550 /* Mini 3200-3900 */, c_mxzzgm9ul7lt:150 /* snow-shot 100-200 */};
// Lab food as a thing you own (its id sits in your list of tanks): sell it, trade it, or open it for one roll of what it drops
const isBox = k => typeof k === 'string' && !!(SHAPE[k] && SHAPE[k].custom);
// what can be inside, with the real chances (if they add up past 100% they are shrunk to fit)
function boxItems(id){
  const L = []; let total = 0;
  for (const k in CLASSES) { const d = CLASSES[k].drop; if (d && d.from === id && k[0] !== '_') { L.push({cls:k, name:CLASSES[k].name, chance:d.chance}); total += d.chance; } }
  const f = total > 100 ? 100 / total : 1;
  for (const it of L) it.chance = Math.round(it.chance * f * 1000) / 1000;
  return L;
}
const boxValue = id => SHAPE[id].value || Math.max(1, Math.round(boxItems(id).reduce((n, it) => n + it.chance / 100 * tankValue(it.cls), 0)));
// tank value: the Lab value if set, else the shop price, else worked out from how rare its drop is (1% drop = 5,000 gems)
const tankValue = k => { const c = CLASSES[k]; if (!c) return isBox(k) ? boxValue(k) : 0; if (c.value) return c.value; if (TANK_BASE[k]) return TANK_BASE[k]; if (c.shop) return c.shop.price; if (c.drop) return Math.min(1e6, Math.round(5000 / c.drop.chance / 5) * 5); return c.locked ? 0 : 100 + (c.tier || 1) * 10; };
for (const s of SKINS) SKIN_BY_ID[s.id] = s;
const CRATES = [
  {id:'basic',   name:'Basic Crate',     cost:60,  color:'#6fc3ff', odds:{common:70, rare:25, epic:5}},
  {id:'premium', name:'Premium Crate',   cost:180, color:'#b05cff', odds:{rare:55, epic:33, legendary:11, mythic:1}},
  {id:'legend',  name:'Legendary Crate', cost:450, color:'#ffb42e', odds:{epic:50, legendary:42, mythic:8}},
];
function rollCrate(cr, rnd){
  rnd = rnd || Math.random;
  let x = rnd() * 100, rar = Object.keys(cr.odds)[0];
  for (const k in cr.odds) { if (x < cr.odds[k]) { rar = k; break; } x -= cr.odds[k]; }
  const pool = SKINS.filter(s => s.rarity === rar);
  return pool[Math.floor(rnd() * pool.length)];
}
// ======================================================================
//  CUSTOM TANKS  (made in Tank Lab; "live" copy is what the game uses)
// ======================================================================
const BASE_KEYS = Object.keys(CLASSES);
const BASE_UPG = {};
for (const k of BASE_KEYS) BASE_UPG[k] = (CLASSES[k].upg || []).slice();
// the original built-in tanks; a Lab entry with `base` set replaces one of them while it is published
const BASE_CLASS = {};
for (const k of BASE_KEYS) BASE_CLASS[k] = CLASSES[k];
// all Lab tanks by id: {def (the admin's working copy), live (published copy), vis, allow, base, author, updated}
// Players other than the admin only ever receive the published parts (no def).
let CUSTOM = {};
// clean Lab data that came from storage or the network; needDef = keep only entries with a working copy
function cleanCustom(src, needDef){
  const out = {};
  if (!src || typeof src !== 'object' || Array.isArray(src)) return out;
  for (const id of Object.keys(src)) {
    const c = src[id];
    if (!c || typeof c !== 'object' || !/^c_[a-z0-9]{4,40}$/.test(id)) continue;
    const e = {};
    if (c.def && typeof c.def === 'object' && !Array.isArray(c.def)) e.def = c.def;
    else if (needDef) continue;
    e.live = c.live && typeof c.live === 'object' && !Array.isArray(c.live) ? c.live : null;
    if (!e.def && !e.live) continue;
    if (c.base !== undefined && c.base !== null) { if (typeof c.base !== 'string' || !BASE_CLASS[c.base]) continue; e.base = c.base; }
    if (c.fresh) continue;   // a game tank that was opened in the Lab but never changed
    e.updated = +c.updated || 0;
    e.vis = c.vis === 'private' ? 'private' : 'public';
    e.allow = Array.isArray(c.allow) ? c.allow.filter(k => typeof k === 'string' && /^[a-z0-9_]{3,16}$/i.test(k)).map(k => k.toLowerCase()).slice(0, 200) : [];
    e.author = typeof c.author === 'string' ? c.author.slice(0, 20) : '';
    if (c.kind === 'food' || c.kind === 'boss') { if (e.base) continue; e.kind = c.kind; }
    out[id] = e;
  }
  // only one edit per built-in tank: keep the newest
  const seen = {};
  for (const id of Object.keys(out).sort((a, b) => out[b].updated - out[a].updated)) {
    const b = out[id].base; if (!b) continue;
    if (seen[b]) delete out[id]; else seen[b] = true;
  }
  return out;
}
// what everyone except the admin gets to see: published tanks only
function publicCustom(src){
  const out = {};
  for (const id in src) { const c = src[id]; if (c.live) out[id] = {live:c.live, vis:c.vis, allow:c.allow, base:c.base, kind:c.kind, updated:c.updated}; }
  return out;
}
const isBuiltinEdit = c => !!(c && c.base);
const overrideOf = k => Object.keys(CUSTOM).find(id => CUSTOM[id].base === k) || null;
const entryDef = c => (c && (c.def || c.live)) || {};

function defBarrel(kind){
  const b = {kind, fire:true, a:0, y:0, x:0, len:1.9, w:0.84, w2:0, delay:0, dmg:1, pen:1, spd:1, size:1, life:1, mlife:22, spread:2, mspread:0,
    count:1, spdVar:0, recoil:1, knock:1, fric:0.95, push:1, splitN:0, splitDmg:0.5, anim:true, sa:0, sy:0, sx:0, rate:1};
  if (kind === 'flame') Object.assign(b, {len:1.65, w:0.55, w2:0.95, spread:11.5, recoil:0, anim:false});
  if (kind === 'beam') Object.assign(b, {len:2.1, w:0.9, recoil:2, anim:true, charge:1, color:'#5cff7a'});
  if (kind === 'mine') Object.assign(b, {len:1.5, w:0.8, dmg:2.4, pen:2.6, recoil:0.4});
  if (kind === 'drone') Object.assign(b, {len:1.5, w:0.7, w2:1.15, dmg:0.8, pen:3, recoil:0, color:'#ffd24a'}, DRONE_DEF);
  return b;
}
function blankDef(){
  return {name:'New Tank', parent:'default', tier:15, reload:0.6, flameRate:0.045, cylEnergy:100, energyUse:1, energyRegen:60, energyDelay:1, maxMines:12, maxDrones:0, fov:1, spd:1, size:1, bodyL:1, bodyW:1, hpMul:1, bodyMul:1,
    statMul:Object.assign({}, NO_STATMUL), barrels:[defBarrel('gun')], acc:[]};
}
// the Raygun: put in the Lab once, as a private tank only the admin can use (then it is edited there like any other)
function raygunEntry(){
  const def = Object.assign(blankDef(), {name:'Raygun', parent:'*', parents:[], tier:15,
    barrels:[Object.assign(defBarrel('beam'), {len:2.45, w:0.95})],
    acc:[Object.assign(defAcc('fin'), {a:180, dist:0.9, size:1.05, color:'#e8455d'}), Object.assign(defAcc('fin'), {a:128, dist:0.9, size:0.85, color:'#e8455d'}),
      Object.assign(defAcc('fin'), {a:-128, dist:0.9, size:0.85, color:'#e8455d'}), Object.assign(defAcc('ring'), {dist:0, size:1, layer:'top', color:'#5cff7a'})]});
  return {def, live:JSON.parse(JSON.stringify(def)), vis:'private', allow:[], author:'Ur_Fries', updated:Date.now()};
}
const r1 = v => Math.round(v * 1000) / 1000;
// turn a game tank back into editable Lab data (asCopy: add " Copy" to the name)
function classToRaw(key, src, asCopy = true){
  const c = src || CLASSES[key];
  return {name:asCopy ? (c.name + ' Copy').slice(0, 20) : c.name.slice(0, 20), parent:PARENT[key] || 'default', parents:(c.alsoFrom || []).slice(), tier:c.tier || 1, reload:c.reload || 0.6, flameRate:c.flameRate || 0.045, cylEnergy:c.cylEnergy ?? 100, energyUse:c.energyUse ?? 1, energyRegen:c.energyRegen ?? 60, energyDelay:c.energyDelay ?? 1,
    maxMines:c.maxMines ?? 12, maxDrones:c.maxDrones || 0, fov:c.fov || 1, spd:c.spd || 1, size:c.size || 1, bodyL:c.bodyL || 1, bodyW:c.bodyW || 1, hpMul:c.hpMul || 1, bodyMul:c.bodyMul ?? 1, spdPierce:c.spdPierce || 0,
    statMul:Object.assign({}, NO_STATMUL, c.statMul || {}),
    acc:(c.acc || []).map(a => ({type:a.type, a:r1(a.a * 180 / Math.PI), dist:a.dist, size:a.size, layer:a.layer, color:a.color, count:a.count, spin:r1(a.spin * 180 / Math.PI)})),
    barrels:c.barrels.map(b => Object.assign(defBarrel(b.kind), {
      fire:b.fire !== 0, a:r1(wrapA(b.a) * 180 / Math.PI), y:r1(b.y), x:r1(b.x || 0), len:r1(b.len - (b.grow || 0)), w:r1(b.w), w2:r1(b.w2 || 0), delay:r1(b.delay), dmg:r1(b.dmg), pen:r1(b.pen || 1),
      spd:r1(b.spd), size:r1(b.size), life:b.kind === 'mine' || b.kind === 'beam' ? 1 : r1(b.life), mlife:b.kind === 'mine' ? b.life : 22,
      ...(b.kind === 'beam' ? {color:b.color, charge:b.charge} : {}),
      ...(b.kind === 'drone' ? Object.fromEntries(['color'].concat(Object.keys(DRONE_DEF)).map(k => [k, b[k]])) : {}),
      ...(b.kind === 'mine' ? {mspread:r1((b.spread || 0) * 180 / Math.PI)} : {spread:r1((b.spread || 0) * 180 / Math.PI)}), count:b.count || 1, spdVar:r1(b.spdVar || 0), recoil:r1(b.recoil !== undefined ? b.recoil : 1),
      knock:r1(b.knock || 1), fric:b.fric || 0.95, push:r1(b.push ?? 1), splitN:b.split ? b.split.n : 0, splitDmg:b.split ? b.split.dmg : 0.5, anim:!!b.anim,
      sa:r1((b.sa || 0) * 180 / Math.PI), sy:r1(b.sy || 0), sx:r1(b.sx || 0), rate:r1(b.rate || 1)}))};
}
function compileDef(d){
  const n = (v, lo, hi, def) => { v = +v; return isFinite(v) ? clamp(v, lo, hi) : def; };
  const barrels = (Array.isArray(d.barrels) ? d.barrels : []).slice(0, MAX_BARRELS).map(b => {
    b = b || {};
    const common = {a:n(b.a, -360, 360, 0) * Math.PI / 180, y:n(b.y, -2, 2, 0), len:n(b.len, 0.5, 4, 1.9), w:n(b.w, 0.15, 2.5, 0.84),
      delay:n(b.delay, 0, 1, 0), dmg:n(b.dmg, 0.05, 20, 1), spd:n(b.spd, 0.1, 4, 1), size:n(b.size, 0.2, 4, 1)};
    // recoil switch: off = no kick-back animation and no push
    const recoilOn = b.anim === undefined ? b.kind !== 'flame' && b.kind !== 'beam' : !!b.anim;
    common.anim = recoilOn ? 1 : 0;
    common.x = n(b.x, 0, 4, 0);
    const so = n(b.sa, -180, 180, 0), sy = n(b.sy, -4, 4, 0), sx = n(b.sx, -4, 4, 0);
    if (so) common.sa = so * Math.PI / 180;
    if (sy) common.sy = sy;
    if (sx) common.sx = sx;
    const rate = n(b.rate, 0.1, 10, 1);
    if (rate !== 1) common.rate = rate;
    common.fire = b.fire === false || b.fire === 0 ? 0 : 1;
    if (b.kind === 'beam') return BM(Object.assign(common, {charge:n(b.charge, 0.1, 10, 1), recoil:recoilOn ? n(b.recoil, 0, 15, 0) : 0, color:/^#[0-9a-f]{6}$/i.test(b.color) ? b.color : '#5cff7a'}));
    if (b.kind === 'drone') {
      const o = {size:n(b.size, 0.2, 6, 1), pen:n(b.pen, 0.1, 100, 3), dmg:n(b.dmg, 0, 20, 0.8), w2:n(b.w2, 0.15, 3, 1.15), recoil:0, color:/^#[0-9a-f]{6}$/i.test(b.color) ? b.color : '#ffd24a'};
      for (const k in DRONE_NUM) { const [lo, hi, def, whole] = DRONE_NUM[k], v = b[k] === undefined || b[k] === null || b[k] === '' ? def : n(b[k], lo, hi, def); o[k] = whole ? Math.round(v) : v; }
      for (const k in DRONE_BOOL) o[k] = b[k] === undefined ? DRONE_BOOL[k] : !!b[k];
      for (const k in DRONE_PICK) o[k] = typeof b[k] === 'string' && Object.hasOwn(DRONE_PICK[k], b[k]) ? b[k] : DRONE_DEF[k];
      return DR(Object.assign(common, o));
    }
    if (b.kind === 'flame') return F(Object.assign(common, {w2:n(b.w2, 0.2, 3, 0.95), life:n(b.life, 0.2, 4, 1), spread:n(b.spread, 0, 90, 11.5) * Math.PI / 180, recoil:recoilOn ? n(b.recoil, 0, 15, 0) : 0}));
    if (b.kind === 'mine') return M(Object.assign(common, {pen:n(b.pen, 0.1, 30, 2.6), life:n(b.mlife, 2, 60, 22), recoil:recoilOn ? n(b.recoil, 0, 15, 0.4) : 0, fric:n(b.fric, 0.85, 0.99, 0.95), push:n(b.push, 0, 20, 1), spread:n(b.mspread, 0, 180, 0) * Math.PI / 180}));
    const g = G(Object.assign(common, {pen:n(b.pen, 0.1, 30, 1), life:n(b.life, 0.1, 5, 1), spread:n(b.spread, 0, 180, 2) * Math.PI / 180,
      count:Math.round(n(b.count, 1, 30, 1)), spdVar:n(b.spdVar, 0, 0.6, 0), recoil:recoilOn ? n(b.recoil, 0, 15, 1) : 0, knock:n(b.knock, 0, 8, 1)}));
    if (+b.w2 > 0) g.w2 = n(b.w2, 0.15, 3, 1);
    if (+b.splitN >= 2) g.split = {n:Math.round(n(b.splitN, 2, 16, 6)), dmg:n(b.splitDmg, 0.05, 5, 0.5), pen:0.7, spd:0.8, life:0.45, size:0.55};
    return g;
  });
  // zero barrels is allowed: a pure rammer
  const sniper = looksSniper(barrels), bodyL = n(d.bodyL, 0.3, 4, 1), bodyW = n(d.bodyW, 0.3, 4, 1), oval = bodyL !== 1 || bodyW !== 1;
  // barrels move with the edge of a longer / wider body, so they always stick out as far as before
  if (oval) for (const b of barrels) { const len = Math.max(0.3, b.len + ovalEdge(bodyL, bodyW, b.a) - 1); b.grow = len - b.len; b.len = len; }
  const sm = {}, rawSm = d.statMul && typeof d.statMul === 'object' ? d.statMul : {};
  for (const k in NO_STATMUL) sm[k] = n(rawSm[k], 0, 5, 1);
  return {statMul:sm, acc:compileAcc(d.acc),name:String(d.name || 'Custom').slice(0, 20) || 'Custom', tier:Math.round(n(d.tier, 1, 300, 15)), reload:n(d.reload, 0.05, 8, 0.6),
    flameRate:n(d.flameRate, 0.02, 0.3, 0.045), cylEnergy:n(d.cylEnergy, 1, 1e6, 100), energyUse:n(d.energyUse, 0, 100, 1), energyRegen:n(d.energyRegen, 0, 1e6, 60), energyDelay:n(d.energyDelay, 0, 30, 1), maxMines:Math.round(n(d.maxMines, 0, 1000000, 12)), maxDrones:Math.round(n(d.maxDrones, 0, DRONE_HARD, 0)), fov:n(d.fov, 0.6, 2, 1), spd:n(d.spd, 0.3, 2.5, 1),
    size:n(d.size, 0.5, 2.5, 1), bodyL, bodyW, oval, hpMul:n(d.hpMul, 0.25, 5, 1), bodyMul:n(d.bodyMul, 0, 10, 1), spdPierce:d.spdPierce === undefined || d.spdPierce === null || d.spdPierce === '' ? (sniper ? 1 : 0) : n(d.spdPierce, 0, 10, 0), barrels, custom:true, ...tankExtras(d)};
}
// how a tank is obtained: shop price, a drop from killing something, tradeable or not
function tankExtras(d){
  const n = (v, lo, hi, def) => { v = +v; return isFinite(v) ? clamp(v, lo, hi) : def; };
  const dr = d.drop && typeof d.drop === 'object' && typeof d.drop.from === 'string' && d.drop.from ? {from:d.drop.from.slice(0, 44), chance:n(d.drop.chance, 0.001, 100, 1)} : null;
  const shop = d.shop && typeof d.shop === 'object' && d.shop.on ? {price:Math.round(n(d.shop.price, 0, 1e7, 500))} : null;
  // unlock by a QUEST (typed in the Tank Lab, e.g. 'Get 1000 kills with Mini Tank'): finishing it gives you the tank
  const q = d.quest && typeof d.quest === 'object' && d.quest.on ? d.quest : null;
  const ids = (a, max) => (Array.isArray(a) ? a : []).filter(s => typeof s === 'string' && /^[a-z0-9_]{1,44}$/i.test(s)).slice(0, max || 40);
  const quest = q ? {type:['kills','shapes','bosses','exp','level','games'].includes(q.type) ? q.type : 'kills', n:Math.round(n(q.n, 1, 1e9, 100)),
    tank:/^[a-z0-9_]{1,44}$/i.test(String(q.tank || '')) ? String(q.tank) : '', tanks:ids(q.tanks), lines:ids(q.lines), kinds:ids(q.kinds, 4).filter(k => ['gun', 'flame', 'mine', 'drone'].includes(k)),
    life:!!q.life, text:String(q.text || '').slice(0, 160)} : null;
  // "also upgrades from": more tanks (besides the main "upgrades from") that can upgrade into this one
  return {drop:dr, shop, quest, trade:!!d.trade, locked:!!(dr || shop || quest), anyParent:d.parent === '*', alsoFrom:ids(d.parents, 30), value:Math.round(n(d.value, 0, 1e7, 0))};
}
const tankName = k => k === '*' ? 'any tank' : CLASSES[k] && k[0] !== '_' ? CLASSES[k].name : CUSTOM[k] ? entryDef(CUSTOM[k]).name || '?' : '?';
// name of something you can kill for a drop: a shape, a Lab food or a Lab boss
const sourceName = k => SHAPE[k] ? SHAPE[k].name : BOSSES[k] ? BOSSES[k].name : CUSTOM[k] ? entryDef(CUSTOM[k]).name || '?' : '?';
function chainHas(start, id){
  let p = start, n = 0;
  while (p && n++ < 40) { if (p === id) return true; p = CUSTOM[p] ? entryDef(CUSTOM[p]).parent : PARENT[p]; }
  return false;
}
// rebuild the upgrade tree from built-ins + published custom tanks
function rebuildTree(){
  for (const k of Object.keys(CLASSES)) if (!BASE_UPG[k] && k[0] !== '_') delete CLASSES[k];
  // built-ins: the original, or the published Lab edit of it (keeps its place in the tree)
  for (const k of BASE_KEYS) CLASSES[k] = BASE_CLASS[k];
  for (const id in CUSTOM) {
    const c = CUSTOM[id];
    if (c && c.base && c.live) { const o = compileDef(c.live); o.edited = true; o.allow = null; CLASSES[c.base] = o; }
  }
  for (const k of BASE_KEYS) CLASSES[k].upg = BASE_UPG[k].slice();
  for (const id in CUSTOM) if (CUSTOM[id] && CUSTOM[id].live && !CUSTOM[id].base && !CUSTOM[id].kind) {
    CLASSES[id] = compileDef(CUSTOM[id].live);
    CLASSES[id].allow = CUSTOM[id].vis === 'private' ? (CUSTOM[id].allow || []).slice() : null;
  }
  for (const id in CUSTOM) {
    if (!CLASSES[id] || CUSTOM[id].base) continue;
    const p = CUSTOM[id].live.parent;
    if (CLASSES[p] && p[0] !== '_' && p !== id) (CLASSES[p].upg = CLASSES[p].upg || []).push(id);
  }
  // edited game tanks with a new "upgrades from" (never into its own branch, and the starting tank stays put)
  const parentOf = k => { for (const q in CLASSES) if ((CLASSES[q].upg || []).includes(k)) return q; return null; };
  for (const id in CUSTOM) {
    const c = CUSTOM[id], k = c && c.live && c.base;
    if (!k || k === 'default') continue;
    const np = c.live.parent, op = parentOf(k);
    if (np === '*') { if (op) CLASSES[op].upg = CLASSES[op].upg.filter(u => u !== k); continue; }
    if (!np || np === op || !CLASSES[np] || np[0] === '_' || np === k) continue;
    let q = np, loop = false, guard = 0;
    while (q && guard++ < 80) { if (q === k) { loop = true; break; } q = parentOf(q); }
    if (loop) continue;
    if (op) CLASSES[op].upg = CLASSES[op].upg.filter(u => u !== k);
    (CLASSES[np].upg = CLASSES[np].upg || []).push(k);
  }
  for (const k in PARENT) delete PARENT[k];
  for (const k in CLASSES) for (const u of (CLASSES[k].upg || [])) PARENT[u] = k;
  // extra "also upgrades from" links (never from itself, its main parent, or one of its own upgrades)
  for (const k in CLASSES) delete CLASSES[k].also;
  for (const k in CLASSES) {
    if (k[0] === '_' || k === 'default') continue;
    for (const p of CLASSES[k].alsoFrom || []) {
      if (!CLASSES[p] || p[0] === '_' || p === k || PARENT[k] === p || pathTo(p).includes(k)) continue;
      const a = CLASSES[p].also || (CLASSES[p].also = []);
      if (!a.includes(k)) a.push(k);
    }
  }
  ANY_UPG = Object.keys(CLASSES).filter(k => k[0] !== '_' && CLASSES[k].anyParent && !PARENT[k] && k !== 'default');
  // custom food + bosses
  for (const k of Object.keys(SHAPE)) if (SHAPE[k].custom) delete SHAPE[k];
  for (const k in BOSSES) delete BOSSES[k];
  for (const id in CUSTOM) {
    const c = CUSTOM[id]; if (!c || !c.live) continue;
    if (c.kind === 'food') SHAPE[id] = compileFood(c.live);
    else if (c.kind === 'boss') { const B = BOSSES[id] = compileBoss(c.live); if (!CLASSES[B.cls] || B.cls[0] === '_') B.cls = 'default'; }
  }
  shapes = shapes.filter(s => SHAPE[s.kind]);
  for (const s of shapes) { const d = SHAPE[s.kind]; if (d.custom && s.R !== d.R) { s.R = d.R; s.r = d.R * d.cr; } if (d.custom) { s.maxHp = d.hp; s.hp = Math.min(s.hp, d.hp); } }
  LEAVES.length = 0;
  for (const k of Object.keys(CLASSES)) {
    if (k[0] === '_' || (CLASSES[k].upg && CLASSES[k].upg.length)) continue;
    const p = pathTo(k);
    if (p[0] === 'default' && !p.some(c => CLASSES[c].allow || CLASSES[c].locked)) LEAVES.push(k);
  }
  for (const k in PROF) delete PROF[k];
  for (const t of tanks) {
    if (!t.bt) { if (!CLASSES[t.cls]) t.cls = 'default'; continue; }   // a drawing-only copy of an online tank
    if (t.boss) {   // a boss whose Lab entry was removed or changed
      const B = BOSSES[t.bossId];
      if (!B) { t.alive = false; t.dead = true; for (const m of t.mines) m.dead = true; continue; }
      t.boss = B; t.name = B.name; t.color = B.color; t.bossMul = {hp:B.hpMul, size:B.sizeMul, dmg:B.dmgMul, spd:B.spdMul, body:B.bodyMul};
      if (t.cls !== B.cls) { setClass(t, B.cls); t.ai.path = [B.cls]; t.ai.arch = archetype(B.cls); }
      applyBossStats(t); refreshTank(t);
      continue;
    }
    if (!CLASSES[t.cls] || (t.isBot && !t.duel && (CLASSES[t.cls].allow || CLASSES[t.cls].locked))) setClass(t, 'default');
    else if (CLASSES[t.cls].custom || CLASSES[t.cls].barrels.length !== t.bt.length) setClass(t, t.cls);
    if (t.ai) { t.ai.path = t.ai.path.filter(c => CLASSES[c] && !CLASSES[c].allow && !CLASSES[c].locked); if (!t.ai.path.length) t.ai.path = ['default']; }
  }
}
function setCustom(src, needDef){ CUSTOM = cleanCustom(src, needDef); rebuildTree(); }

// what the server uses to drive one arena (each arena is its own copy of this file)
function coreApi(){
  return {
    HOOKS, RULES, CLASSES, STATS, SKINS, SKIN_BY_ID, CRATES, RARITY, MAXSTAT, MAX_PLAYERS, ADMIN_KEY, WORLD, SHAPE,
    get tanks(){ return tanks; }, get shapes(){ return shapes; }, get projs(){ return projs; }, get flames(){ return flames; },
    get gameTime(){ return gameTime; }, get humanSlots(){ return humanSlots; }, set humanSlots(v){ humanSlots = v; }, get noBots(){ return noBots; }, set noBots(v){ noBots = !!v; }, keptLevel, killExp,
    update, moveStep, initWorld, resetWorld, newTank, placeTank, setClass, refreshTank, addStat, freePoints, setXtra, XTRA_MAX, PACKS, availableUpgrades, canUseClass,
    lvlScore, levelFor, viewRange, applyRules, cleanRules, setCustom, cleanCustom, publicCustom, rollCrate, pointsAt, effLvl,
    BOSSES, makeBoss, makeHunter, sourceName, compileFood, capCost, capOf, maxZoomOut, STAT_CAP_MAX, ZOOM_IN_MAX, setPlaza, get plaza(){ return PLAZA; }, botQueueLen:() => botQueue.length, PLAZA_HALF, CX, CY, setMaze, setMazeHumans, get maze(){ return MAZE; }, baseAt, baseRect, MAZE_TEAM, TEAM_COL, TEAM_NAME, looksSniper, inWall,
    skinValue, tankValue, isBox, boxItems, canTradeSkin, STALLS, BOOTH, boothSlot, cleanBooth, boothBlocked, get CUSTOM(){ return CUSTOM; }, hasFlame, energyMax, flameEnergy, PARENT, raygunEntry, castBeam, hasDrones, SOLIDS, inSolid,
  };
}

