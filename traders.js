// ======================================================================
//  TRADER BOTS  (Trading Plaza)
//  Each bot has its own purse, stock, taste, wish list and memory of every player it deals with.
//  How a bot thinks:
//   - PRICES: every item starts at its normal value. Real sales move the bots' opinion of it a little at a time.
//     Sales that make no sense (1 coin to a friend, a billion coins to a second account) are ignored, and an opinion
//     can never go below half or above double the normal value, so nobody can trick them into overpaying.
//   - DEMAND: items players keep buying get dearer, items players keep dumping get cheaper, then it slowly settles.
//   - MONEY: a bot only spends coins it really has. It always buys a bit under and sells a bit over what it thinks
//     something is worth, so buying from a bot and selling straight back never makes free coins.
//   - HAGGLING: every bot has a first price, a secret last price, and patience that runs out.
//   - THE FUTURE: for every item the bots work out where its price is heading: how hard it is to get, if it can still be
//     pulled at all, how many exist, what is in fashion, and if today's price is already too high or still too low.
//     Bots that believe in an item pay MORE than today's price for it and hold on to it. What they think will fall they
//     only buy cheap, and sell off under the normal price. Prices really do drift there over the hours.
//     Every bot's asking price includes the same forecast, so no bot ever pays more than another one asks.
//   - COMING AND GOING: there are more traders than places. They visit for a few minutes, leave, and others come in.
//  The bots hold the same shape of data as an account ({name, coins, gems, skins, tanks}), so the normal
//  trade / buy / sell code moves their items too.
// ======================================================================
'use strict';

// buy / sell = [first price, last price] as a share of what the bot thinks an item is worth
const DEFS = [
  {id:'penny', risk:0.2, name:'Penny Pincher', style:'Bargain hunter', blurb:'Loves cheap skins. Haggles over every coin.', cls:'default', skin:'watermelon', coins:1200, gems:0,
    buy:[0.66, 0.86], sell:[1.18, 1.02], rounds:4, temper:0.8, likes:{common:1.04, rare:1.04}, stock:5, rar:['common', 'rare', 'rare', 'epic'], react:7,
    hi:['Looking for a bargain? Me too.', 'Cheap skins here! Well, cheap-ish.'], final:"That's my last price. I'm called Pincher for a reason."},
  {id:'baron', risk:0.7, special:true, name:'Baron Von Barrel', style:'Big spender', blurb:'Very rich. Only cares about legendary and mythic things.', cls:'landmine', skin:'gold', coins:14000, gems:0,
    buy:[0.76, 0.93], sell:[1.24, 1.05], rounds:2, temper:0.5, likes:{common:0.7, rare:0.85, legendary:1.05, mythic:1.07, special:1.08}, stock:4, rar:['epic', 'legendary', 'legendary', 'mythic'], react:12,
    hi:['Ah, a visitor. Show me something rare.', 'I only deal in the finest things.'], final:'A Baron does not repeat himself. Final price.'},
  {id:'collie', risk:0.8, special:true, name:'Collector Cole', style:'Collector', blurb:'Pays extra for anything on the wish list.', cls:'default', skin:'galaxy', coins:3200, gems:0,
    buy:[0.74, 0.92], sell:[1.22, 1.05], rounds:3, temper:0.7, likes:{epic:1.03}, stock:4, wants:4, rar:['rare', 'epic', 'epic', 'legendary'], react:9,
    hi:['Got anything on my wish list? I pay extra!', 'My collection is nearly done…'], final:"I'd love to, but that's as far as I go."},
  {id:'flip', risk:0.5, name:'Flip Flopson', style:'Flipper', blurb:'Buys low, sells fast. Always has something new.', cls:'twin', skin:'tangerine', coins:2200, gems:0,
    buy:[0.70, 0.89], sell:[1.13, 1.01], rounds:3, temper:0.6, likes:{}, stock:6, rar:['common', 'rare', 'epic', 'epic', 'legendary'], react:4,
    hi:['Quick deals, no fuss!', 'Buying, selling, swapping. What have you got?'], final:"Any lower and I'm losing money. Final price!"},
  {id:'gemma', risk:0.3, name:'Gemma Gems', style:'Gem dealer', blurb:'The best place to turn gems into coins, or coins into gems.', cls:'default', skin:'diamond', coins:4000, gems:2500, gemDealer:true,
    buy:[0.70, 0.88], sell:[1.2, 1.04], rounds:3, temper:0.7, likes:{}, stock:3, rar:['rare', 'epic', 'epic'], react:11,
    hi:['Gems for coins, coins for gems!', 'Need gems? I have a whole bag of them.'], final:"That's my best rate, promise."},
  {id:'nana', risk:0.2, name:'Nana Noodle', style:'Kind trader', blurb:'Goes easy on new players and warns you about bad deals.', cls:'default', skin:'cookie', coins:1500, gems:0, kind:true,
    buy:[0.80, 0.91], sell:[1.10, 1.02], rounds:3, temper:0.95, likes:{common:1.05}, stock:5, rar:['common', 'common', 'rare', 'rare', 'epic'], react:14,
    hi:['Hello dear! Come and have a look.', "Don't let anyone rush you into a trade, dear."], final:"Oh, I really can't go further than that, dear."},
  {id:'tina', risk:0.5, name:'Tank Tina', style:'Tank dealer', blurb:'Buys tradeable tanks and gives good prices for them.', cls:'octoshot', skin:'camo', coins:12000, gems:0, tankFan:true,
    buy:[0.72, 0.92], sell:[1.2, 1.04], rounds:3, temper:0.6, likes:{}, stock:4, rar:['rare', 'epic', 'legendary'], react:8,
    hi:['Got a tank to sell? I want to see it.', 'Tanks! Real tanks! Not just the paint!'], final:'Final price. The engine is running, decide!'},
  {id:'prof', risk:0.9, name:'Professor Price', style:'Market expert', blurb:'Knows what everything is worth. Fair prices, little haggling.', cls:'sniper', skin:'matrix', coins:3000, gems:200,
    buy:[0.84, 0.90], sell:[1.09, 1.03], rounds:1, temper:0.5, likes:{}, stock:5, rar:['rare', 'epic', 'epic', 'legendary'], react:10,
    hi:['Ask me what anything is worth.', 'My prices come from the real sales data.'], final:'The numbers are the numbers. That is final.'},
  {id:'lou', risk:0.6, name:'Lucky Lou', style:'Gambler', blurb:'Prices change with the mood. Sometimes great, sometimes silly.', cls:'default', skin:'casino', coins:2600, gems:0, moody:true,
    buy:[0.62, 0.92], sell:[1.32, 1.01], rounds:4, temper:0.9, likes:{legendary:1.03}, stock:4, rar:['common', 'epic', 'legendary', 'epic'], react:5,
    hi:['Feeling lucky? I am!', 'Make me an offer. I might just say yes.'], final:"My luck says stop. That's the last one."},
  {id:'rusty', risk:0.1, name:'Rusty Rookie', style:'New trader', blurb:'Small purse, still learning. Loves simple skins.', cls:'default', skin:'basketball', coins:500, gems:0,
    buy:[0.78, 0.92], sell:[1.12, 1.01], rounds:3, temper:0.9, likes:{common:1.06, rare:1.03}, stock:3, rar:['common', 'common', 'rare'], react:9,
    hi:["Hi! I'm new here. Want to trade?", 'Is this a good price? I think it is a good price.'], final:"I'd be broke after that! Can't go further."},
  {id:'vera', risk:1, special:true, name:'Visionary Vera', style:'Investor', blurb:'Buys what will be rare tomorrow, even above today\'s price.', cls:'sniper', skin:'dragoneye', coins:7500, gems:0, buy:[0.80, 0.93], sell:[1.22, 1.06], rounds:2, temper:0.6, likes:{mythic:1.04, special:1.06}, stock:5, wants:3, rar:['epic', 'legendary', 'mythic'], react:8, hi:['I buy the future.', 'What will this be worth next week? That is the question.'], final:'I know what it will be worth. Final price.'},
  {id:'hank', risk:0.95, special:true, name:'Hoarder Hank', style:'Hoarder', blurb:'Keeps limited things for a long time. Selling hurts.', cls:'landmine', skin:'slime', coins:3800, gems:0, bulk:true, buy:[0.74, 0.92], sell:[1.34, 1.12], rounds:3, temper:0.5, likes:{special:1.08, epic:1.02}, stock:7, wants:3, rar:['rare', 'epic', 'epic', 'legendary'], react:10, hi:['I never throw anything away.', 'You want one of mine? Oh, that will cost you.'], final:'No no no. I would rather keep it.'},
  {id:'quinn', risk:0.35, name:'Quick Quinn', style:'Speed trader', blurb:'First to every deal. Decides in a second.', cls:'twin', skin:'lime', coins:2400, gems:0, buy:[0.72, 0.88], sell:[1.12, 1.01], rounds:2, temper:0.7, likes:{}, stock:5, rar:['common', 'rare', 'epic', 'legendary'], react:3, hi:['Fast deals only. Go!', 'Yes? No? Next!'], final:'Tick tock. Last price.'},
  {id:'dot', risk:0.6, special:true, name:'Duchess Dot', style:'Rich collector', blurb:'Has taste and a very big purse.', cls:'landmine', skin:'dots', coins:8200, gems:0, buy:[0.78, 0.93], sell:[1.25, 1.06], rounds:2, temper:0.6, likes:{common:0.75, epic:1.04, legendary:1.05}, stock:4, wants:3, rar:['epic', 'epic', 'legendary', 'mythic'], react:12, hi:['Do show me something pretty.', 'Money is not the problem, darling. Taste is.'], final:'A duchess does not beg. Final price.'},
  {id:'barry', risk:0.3, bulk:true, name:'Barry Bulk', style:'Bulk buyer', blurb:'Buys many of the same thing. Bring your doubles!', cls:'octoshot', skin:'tangerine', coins:3000, gems:0, buy:[0.72, 0.89], sell:[1.12, 1.01], rounds:3, temper:0.7, likes:{common:1.05, rare:1.05}, stock:8, rar:['common', 'common', 'rare', 'rare', 'epic'], react:7, hi:['Got doubles? I take them all!', 'One is good. Five is better.'], final:'I buy a lot, so I pay a little. Final.'},
  {id:'sally', risk:0.5, name:'Swap Sally', style:'Swapper', blurb:'Would rather swap than pay. Has a bit of everything.', cls:'default', skin:'cherry', coins:1400, gems:0, buy:[0.80, 0.93], sell:[1.12, 1.02], rounds:3, temper:0.8, likes:{}, stock:7, wants:4, rar:['common', 'rare', 'rare', 'epic', 'epic', 'legendary'], react:9, hi:['Swap, swap, swap! What have you got?', 'Coins are boring. Let us trade things!'], final:'Swap it or leave it!'},
  {id:'crate', risk:0.4, name:'Captain Crate', style:'Crate opener', blurb:'Opens crates all day and sells what falls out.', cls:'default', skin:'ocean', coins:2700, gems:300, buy:[0.68, 0.87], sell:[1.14, 1.01], rounds:3, temper:0.7, likes:{}, stock:7, rar:['common', 'rare', 'epic', 'legendary'], react:9, hi:['Fresh from the crate!', 'I opened forty crates this morning.'], final:'Any lower and I open crates for nothing!'},
  {id:'mo', risk:0.9, moody:true, name:'Mystic Mo', style:'Fortune teller', blurb:'Sees the future of prices. Usually.', cls:'default', skin:'aurora', coins:3400, gems:0, buy:[0.74, 0.93], sell:[1.24, 1.03], rounds:3, temper:0.8, likes:{}, stock:5, wants:3, rar:['rare', 'epic', 'legendary'], react:8, hi:['I saw you coming.', 'The stars say: buy.'], final:'The stars have spoken. Final price.'},
  {id:'finn', risk:0.85, special:true, name:'Frosty Finn', style:'Limited hunter', blurb:'Only truly happy with things you can\'t get any more.', cls:'default', skin:'frost', coins:4600, gems:0, buy:[0.76, 0.93], sell:[1.24, 1.06], rounds:3, temper:0.6, likes:{special:1.1, common:0.85}, stock:4, wants:3, rar:['epic', 'epic', 'legendary'], react:10, hi:['Got anything limited?', 'If everyone has it, I do not want it.'], final:'That is my limit. Get it? Limit?'},
  {id:'ike', risk:0.45, tankFan:true, name:'Iron Ike', style:'Tank mechanic', blurb:'Fixes, buys and sells tanks. Skins are just paint.', cls:'octoshot', skin:'circuit', coins:11500, gems:0, buy:[0.74, 0.91], sell:[1.18, 1.03], rounds:3, temper:0.7, likes:{common:0.9}, stock:4, rar:['rare', 'epic'], react:8, hi:['What does it drive like?', 'Bring me tanks!'], final:'Bolts are not free, you know. Final.'},
  {id:'daisy', risk:0.5, moody:true, name:'Dizzy Daisy', style:'Dreamer', blurb:'Changes prices whenever a cloud goes by.', cls:'default', skin:'bubblegum', coins:1700, gems:0, buy:[0.66, 0.92], sell:[1.28, 1.01], rounds:4, temper:0.95, likes:{common:1.05}, stock:5, rar:['common', 'rare', 'epic'], react:11, hi:['Oh! Hello! Where was I?', 'Is it Tuesday? I give discounts on Tuesday.'], final:'Hmm? No. I think that was my last price.'},
  {id:'oats', risk:0.55, name:'Old Man Oats', style:'Old trader', blurb:'Seen it all. One fair price, no games.', cls:'default', skin:'slate', coins:3600, gems:0, buy:[0.86, 0.90], sell:[1.08, 1.04], rounds:1, temper:0.4, likes:{}, stock:5, rar:['rare', 'epic', 'legendary'], react:13, hi:['In my day a mythic was 50 coins.', 'Fair price. No games.'], final:'I said what I said.'},
  {id:'pixel', risk:0.7, name:'Pixel Pat', style:'Style hunter', blurb:'Loves skins that move and glow.', cls:'default', skin:'glitch', coins:3900, gems:0, buy:[0.74, 0.92], sell:[1.22, 1.04], rounds:3, temper:0.7, likes:{common:0.8, legendary:1.05, mythic:1.05}, stock:4, wants:3, rar:['epic', 'legendary', 'legendary', 'mythic'], react:7, hi:['Does it glow? Please say it glows.', 'So shiny!'], final:'404: lower price not found.'},
  {id:'ledger', risk:1, name:'Lady Ledger', style:'Number cruncher', blurb:'Counts how many of everything exist. Buys the rarest.', cls:'sniper', skin:'checker', coins:6400, gems:0, buy:[0.82, 0.92], sell:[1.14, 1.04], rounds:2, temper:0.5, likes:{}, stock:5, wants:3, rar:['epic', 'legendary', 'mythic'], react:9, hi:['I have counted them all.', 'Few copies, high price. It is that simple.'], final:'The sum is correct. Final price.'},
  {id:'bo', risk:0.15, name:'Bargain Bo', style:'Discount shop', blurb:'Everything a little cheaper. Buys cheap too.', cls:'default', skin:'coral', coins:1300, gems:0, buy:[0.64, 0.84], sell:[1.06, 1.01], rounds:2, temper:0.8, likes:{common:1.03}, stock:7, rar:['common', 'common', 'rare', 'rare', 'epic'], react:8, hi:['Cheap, cheaper, Bo!', 'You will not find it for less.'], final:'It is already cheap! Final.'},
  {id:'sells', risk:0.4, name:'Sir Sells-a-Lot', style:'Salesman', blurb:'Could sell snow to a snowman.', cls:'twin', skin:'casino', coins:3100, gems:0, buy:[0.70, 0.88], sell:[1.26, 1.02], rounds:4, temper:0.8, likes:{}, stock:7, rar:['rare', 'rare', 'epic', 'epic', 'legendary'], react:6, hi:['My friend! Today is your lucky day!', 'This one? Practically made for you.'], final:'You are robbing me! Fine. That is the last price.'},
];
const TAU = Math.PI * 2, HIST = 36, R_MAX = 2.1;
const RAR_W = {common:6, rare:5, epic:3, legendary:1.2, mythic:0.25};
const clamp = (v, lo, hi) => v < lo ? lo : v > hi ? hi : v;
const rnd = (a, b) => a + Math.random() * (b - a);
const pick = a => a[Math.floor(Math.random() * a.length)];
const lerp = (a, b, k) => a + (b - a) * k;
const C = n => '🪙' + Math.round(n).toLocaleString('en-US');
const hash01 = s => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); h ^= h >>> 13; h = Math.imul(h, 0x5bd1e995); return ((h ^ h >>> 15) >>> 0) / 4294967296; };
// friendly numbers for price tags
const nice = n => n >= 2000 ? Math.round(n / 25) * 25 : n >= 300 ? Math.round(n / 5) * 5 : Math.max(1, Math.round(n));

// ----------------------------------------------------------------------
//  What the bots know about prices (shared by all of them, saved)
// ----------------------------------------------------------------------
class Brain {
  constructor(ctx, saved){
    this.ctx = ctx;
    this.know = {};    // item -> {r: opinion (1 = normal value), h: demand (1 = normal)}
    this.pairs = new Map();   // who sold what to whom lately (the same two people trading in circles only counts once)
    for (const k in (saved && saved.know) || {}) { const s = saved.know[k]; if (s && s.r > 0) this.know[k] = {r:clamp(+s.r, 0.5, R_MAX), h:clamp(+s.h || 1, 0.75, 1.35)}; }
    this.hist = {}; for (const k in (saved && saved.hist) || {}) if (Array.isArray(saved.hist[k])) this.hist[k] = saved.hist[k].slice(-HIST).map(v => +v || 0);
    this.at = saved && +saved.at || ctx.now(); this.histAt = saved && +saved.histAt || 0; this.facts = new Map(); this.factsAt = -1e15;
  }
  // everything a trader wants to know about an item, looked up again every half minute
  fact(key){
    const now = this.ctx.now(); if (Math.abs(now - this.factsAt) > 30000) { this.factsAt = now; this.facts.clear(); this.sup = this.ctx.supply ? this.ctx.supply() : {n:{}, players:0}; }
    let f = this.facts.get(key); if (f) return f;
    const R = this.ctx.REF, id = key.slice(2), log = (v, a, b) => clamp(Math.log(v / a) / Math.log(b / a), 0, 1);
    f = {limited:false, hard:0, odds:'', copies:this.sup.n[key] || 0, players:this.sup.players};
    if (key[0] === 's') {
      const s = R.SKIN_BY_ID[id], same = R.SKINS.filter(x => x.rarity === s.rarity && !x.noTrade && x.id !== 'sky').length; let best = null;
      for (const c of R.CRATES) if (c.odds[s.rarity] > 0) { const pulls = same * 100 / c.odds[s.rarity], gems = pulls * c.cost; if (!best || gems < best.gems) best = {gems, pulls, name:c.name}; }
      if (best) { f.hard = log(best.gems, 500, 40000); f.odds = `about 1 in ${Math.round(best.pulls)} ${best.name}s`; } else { f.limited = true; f.hard = 1; }
    } else if (R.isBox(id)) {
      const b = R.SHAPE[id]; f.limited = !b.item; f.hard = b.item ? log(10000 / Math.max(1, b.itemChance * b.chance) * 40 / Math.max(1, b.amount), 1, 10000) : 0.9;
    } else {
      const c = R.CLASSES[id] || {};
      if (c.shop) f.hard = log(Math.max(50, c.shop.price), 50, 20000) * 0.7; else if (c.drop) { f.hard = log(100 / Math.max(0.01, c.drop.chance), 1, 10000); f.odds = `only a ${c.drop.chance}% drop`; } else { f.limited = true; f.hard = 0.9; }
    }
    f.scarce = clamp((0.25 - f.copies / (f.players + 10)) / 0.25, -1, 1);   // +1 = hardly anyone has one, -1 = every second player does
    f.fashion = Math.sin(TAU * (now / 3600000 / (4 + hash01('p' + key) * 5) + hash01('f' + key)));
    // where the price should end up, compared to its normal value
    f.target = clamp(0.95 + 0.3 * f.hard * f.hard + (f.limited ? 0.3 : 0) + (f.scarce > 0 ? 0.16 * f.scarce * (0.3 + 0.7 * f.hard) : 0.2 * f.scarce) + 0.1 * f.fashion, 0.65, 1.9);
    this.facts.set(key, f); return f;
  }
  // how much it still has to go up (0.2 = 20%) or down
  grow(key){ if (!this.base(key)) return 0; const k = this.know[key]; return clamp(this.fact(key).target / (k ? k.r : 1) - 1, -0.3, 0.5); }
  future(key){ return this.grow(key) * 0.6; }       // the part of it that already counts today
  fair(key){ return this.est(key) * (1 + this.future(key)); }
  why(key){
    const f = this.fact(key), g = this.grow(key), k = this.know[key] || {r:1, h:1}, L = [];
    if (g >= 0) {
      if (f.limited) L.push("you can't get it from crates or the shop");
      if (f.copies && f.scarce > 0.6 && f.copies <= 12) L.push(f.copies === 1 ? 'only 1 exists' : `only ${f.copies} exist`);
      if (f.odds && f.hard > 0.55) L.push(`it's hard to get, ${f.odds}`);
      if (f.fashion > 0.45) L.push("it's in fashion right now");
      if (k.h > 1.08) L.push('people keep buying it');
      if (!L.length) L.push('it is still cheap for what it is');
    } else {
      if (f.scarce < -0.3) L.push('lots of players already have one');
      if (f.fashion < -0.45) L.push("it's going out of fashion");
      if (k.h < 0.93) L.push('people keep selling it');
      if (k.r > f.target * 1.05) L.push('the price already went up too far');
      if (!L.length) L.push('it is easy to get');
    }
    return L.slice(0, 2).join(' and ');
  }
  look(key){ return [Math.round(this.grow(key) * 100), this.why(key)]; }
  keys(){ const R = this.ctx.REF; return R.SKINS.map(s => 's:' + s.id).concat(Object.keys(R.CLASSES).map(k => 't:' + k), Object.keys(R.SHAPE).filter(k => R.isBox(k) && R.SHAPE[k].item).map(k => 't:' + k)).filter(k => this.base(k)); }
  base(key){
    const R = this.ctx.REF, id = key.slice(2);
    if (key[0] === 's') return R.canTradeSkin(id) ? R.skinValue(id) : 0;
    if (R.isBox(id)) return R.tankValue(id);
    const c = R.CLASSES[id];
    return c && c.trade && !c.allow && id[0] !== '_' ? R.tankValue(id) : 0;
  }
  est(key){ const k = this.know[key], b = this.base(key); return k ? b * k.r * k.h : b; }
  // what bots pay follows a rise in demand only half way, so buying things up to push the price never pays off
  estBuy(key){ const k = this.know[key], b = this.base(key); return k ? b * k.r * (k.h > 1 ? 1 + (k.h - 1) * 0.5 : k.h) : b; }
  trend(key){ const k = this.know[key]; return k ? k.r * k.h - 1 : 0; }
  note(key){ return this.know[key] || (this.know[key] = {r:1, h:1}); }
  // a sale happened somewhere: learn from it, unless it looks like a gift or a trick
  sale(key, price, seller, buyer, now){
    const b = this.base(key); if (!b) return false;
    const ratio = price / b;
    if (ratio < 0.25 || ratio > 3) return false;
    const pk = [seller, buyer].sort().join('|') + key, last = this.pairs.get(pk);
    if (last && now - last < 30 * 60000) return false;
    this.pairs.set(pk, now); if (this.pairs.size > 500) this.pairs.delete(this.pairs.keys().next().value);
    const n = this.note(key); n.r = clamp(n.r + (clamp(ratio, 0.5, 2) - n.r) * 0.08, 0.5, R_MAX);
    return true;
  }
  demand(key, by){ const n = this.note(key); n.h = clamp(n.h + by, 0.75, 1.35); }
  // once a minute: prices drift towards where they belong (also for the time nobody was in the Plaza), demand cools down
  settle(){
    const now = this.ctx.now(), min = clamp((now - this.at) / 60000, 0, 720); if (min < 0.5) return; this.at = now;
    const a = 1 - Math.exp(-min * 0.0015), b = 1 - Math.exp(-min * 0.012);
    for (const k of this.keys()) { const n = this.note(k); n.r = clamp(n.r + (this.fact(k).target - n.r) * a, 0.5, R_MAX); n.h += (1 - n.h) * b; }
    if (now - this.histAt >= 5 * 60000) { this.histAt = now; for (const k of this.keys()) { const h = this.hist[k] || (this.hist[k] = []); h.push(Math.round(this.est(k))); if (h.length > HIST) h.shift(); } }
  }
  save(){ const out = {}; for (const k in this.know) out[k] = {r:Math.round(this.know[k].r * 1000) / 1000, h:Math.round(this.know[k].h * 1000) / 1000}; return out; }
  saveMore(){ return {hist:this.hist, at:this.at, histAt:this.histAt}; }
}

// ----------------------------------------------------------------------
//  One trader
// ----------------------------------------------------------------------
class Trader {
  constructor(crew, def, idx, saved){
    this.crew = crew; this.def = def; this.idx = idx; this.stall = -1; this.due = false; this.restUntil = 0;
    this.key = 'bot:' + (crew.slot ? crew.slot + ':' : '') + def.id;
    const c = this;
    // stands in for a connection, so the trade code can treat a bot like a player
    this.client = {bot:this, acct:this.key, trade:null, send(){}, sendAcct(){}, get room(){ return c.crew.room; }};
    this.t = null; this.act = null; this.awayUntil = 0; this.nextThink = rnd(0.5, 4); this.sayUntil = 0; this.quiet = 0;
    this.seen = {}; this.greeted = {}; this.pitch = null; this.sulk = {}; this.stallAt = 0; this.pitchAt = rnd(12, 40); this.meetAt = rnd(15, 60); this.mood = 0; this.moodAt = 0;
    const s = saved && typeof saved === 'object' ? saved : null, mul = crew.coinMul();
    const REF = crew.ctx.REF, n = v => Math.max(0, Math.floor(+v || 0));
    this.st = {name:def.name, isBot:true, coins:s ? n(s.coins) : Math.round(def.coins * mul * rnd(0.85, 1.1)), gems:s ? n(s.gems) : def.gems,
      skins:s && Array.isArray(s.skins) ? s.skins.filter(id => crew.brain.base('s:' + id)) : [], tanks:s && Array.isArray(s.tanks) ? s.tanks.filter(k => typeof k === 'string' && crew.brain.base('t:' + k)).slice(0, 60) : [],
      wants:s && Array.isArray(s.wants) ? s.wants.filter(k => crew.brain.base(k)) : [], cost:s && s.cost || {}, mem:s && s.mem || {}, mul:s ? +s.mul || mul : mul};
    if (!s) this.restock(true);
    if (!this.st.wants.length) this.newWants();
  }
  // ---- what it owns
  get purse(){ return this.def.coins * this.crew.coinMul(); }
  listed(){ const out = []; for (const L of this.crew.room.listings.values()) if (L.seller === this.key) out.push(L); return out; }
  loose(){ return this.st.skins.map(id => 's:' + id).concat(this.st.tanks.map(id => 't:' + id)); }
  items(){ return this.loose().concat(this.listed().map(L => L.k + ':' + L.item)); }
  copies(key){ let n = 0; for (const k of this.items()) if (k === key) n++; return n; }
  spendable(){ return Math.max(0, Math.floor(this.st.coins - Math.min(this.purse * 0.06, 200))); }
  worth(){ let v = this.st.coins; for (const k of this.items()) v += this.crew.ctx.rapOf(k); return v; }
  // ---- what it thinks things are worth
  taste(key){
    const d = this.def, id = key.slice(2), s = key[0] === 's' && this.crew.ctx.REF.SKIN_BY_ID[id];
    let v = 1 + (hash01(d.id + key) - 0.5) * 0.12;   // everyone likes slightly different things
    if (s) v *= d.likes[s.rarity] || 1; else v *= d.tankFan ? 1.05 : 0.96;
    if (d.moody) v *= 1 + this.mood * 0.08;
    return v;
  }
  mem(acct){
    const M = this.st.mem, now = this.crew.ctx.now();
    let m = M[acct];
    if (!m) {
      const ks = Object.keys(M); if (ks.length > 150) { ks.sort((a, b) => M[a].at - M[b].at); for (const k of ks.slice(0, 30)) delete M[k]; }
      m = M[acct] = {n:0, h:0, r:0, x:0, at:now};
    }
    if (now - m.at > 15 * 60000) { m.h = 0; m.r = 0; m.x = 0; }   // haggling starts over after a while
    m.at = now;
    return m;
  }
  // regulars get slightly better prices; Nana helps players who own very little
  // (and someone who always haggles gets a slightly tougher first price: the bot has learned to leave room for it)
  bonus(acct){ if (!acct) return 0; const m = this.st.mem[acct]; let b = m ? Math.min(0.03, m.n * 0.004) : 0; if (m && m.n >= 2 && (m.g || 0) / m.n > 1.2) b -= 0.03; if (this.def.kind && this.crew.ctx.wealth(acct) < 1500) b += 0.02; return b; }
  // how strongly it believes in the forecast (0 = lives in the moment, 1 = bets on it)
  get faith(){ return clamp(this.def.risk * (this.def.moody ? 1 + this.mood * 0.6 : 1), 0, 1); }
  // what an item is worth to this bot, forecast included. Good news counts as much as it believes in it, bad news always counts
  see(key, e){ const f = this.crew.brain.future(key); return e * (1 + (f > 0 ? f * this.faith : f)); }
  dupe(key){ return this.def.bulk || (this.def.risk > 0.6 && this.crew.brain.future(key) > 0.08) ? 0.95 : 0.86; }   // investors stock up on what will rise
  // the most it pays for one item. h = how far it has been haggled (0 = first price, 1 = last price)
  buyPrice(key, h, acct, extra){
    const e = this.see(key, this.crew.brain.estBuy(key)); if (!e) return 0;
    const want = this.st.wants.includes(key), n = this.copies(key) + (extra || 0), d = this.def.buy;
    let p = e * this.taste(key) * (want && !extra ? 1.14 : 1) * Math.pow(this.dupe(key), n) * (lerp(d[0], d[1], h) + this.bonus(acct));
    return Math.max(p >= 0.5 ? 1 : 0, Math.floor(Math.min(p, e * (want ? 0.98 : 0.93))));   // never the full (future) value, not even for a wish
  }
  // the least it sells one item for
  sellPrice(key, h, acct){
    const e = this.crew.brain.fair(key), f = this.crew.brain.future(key); if (!e) return 1e9;   // no price yet: not for sale
    const d = this.def.sell, cost = f < -0.04 && this.faith > 0.3 ? 0 : this.st.cost[key] || 0;   // it will only get worse: sell it, even at a loss
    const p = e * Math.max(0.97, this.taste(key)) * (lerp(d[0], d[1], h) - this.bonus(acct)) * (f > 0.05 ? 1 + 0.1 * this.faith : 1);   // a believer wants a bit more for it
    return Math.max(1, Math.ceil(Math.max(p, e, Math.min(cost * 1.02, e * 1.25))));
  }
  // (a gem must stay cheaper than what crates and doubles give for it, or players could turn coins into gems into more coins)
  gemBuy(h){ return this.crew.ctx.rules().gemValue * (this.def.gemDealer ? lerp(0.84, 0.92, h) : lerp(0.68, 0.78, h)); }
  gemSell(h){ return this.crew.ctx.rules().gemValue * (this.def.gemDealer ? lerp(1.14, 1.05, h) : lerp(1.3, 1.15, h)); }
  // ---- stock
  // bots only ever bring in skins from crates and tanks from the shop. Drop, quest and special things only come from players
  catalog(){
    const R = this.crew.ctx.REF, out = [], own = this.items();
    for (const s of R.SKINS) { if (!RAR_W[s.rarity] || !R.canTradeSkin(s.id)) continue; const k = 's:' + s.id; if (this.crew.brain.base(k)) out.push([k, RAR_W[s.rarity] * (this.def.rar.includes(s.rarity) ? 3 : 0.15) * (own.includes(k) ? 0.1 : 1) * this.hunch(k)]); }
    for (const id in R.CLASSES) { const c = R.CLASSES[id]; if (c.shop && this.crew.brain.base('t:' + id)) out.push(['t:' + id, (this.def.tankFan ? 12 : 1.5) * (own.includes('t:' + id) ? 0.1 : 1) * this.hunch('t:' + id)]); }
    return out;
  }
  hunch(key){ return Math.max(0.15, 1 + this.crew.brain.grow(key) * this.faith * 4); }
  draw(list){ let x = Math.random() * list.reduce((n, e) => n + e[1], 0); for (const e of list) if ((x -= e[1]) < 0) return e[0]; return list.length ? list[0][0] : null; }
  take(key, cost){ (key[0] === 's' ? this.st.skins : this.st.tanks).push(key.slice(2)); if (cost) this.st.cost[key] = Math.round(cost); }
  drop(key){ const L = key[0] === 's' ? this.st.skins : this.st.tanks, i = L.indexOf(key.slice(2)); if (i < 0) return false; L.splice(i, 1); if (!L.includes(key.slice(2))) delete this.st.cost[key]; return true; }
  restock(first){
    const B = this.crew.brain, got = [];
    if (!first) {
      // sell what nobody here wanted, somewhere else, for less
      const old = this.loose().sort((a, b) => B.est(a) - B.est(b));
      while (old.length > this.def.stock - 2) { const k = old.splice(Math.floor(Math.random() * old.length), 1)[0]; if (this.drop(k)) this.st.coins += Math.round(B.est(k) * 0.6); }
    }
    for (let tries = 0; tries < 60 && this.items().length < this.def.stock; tries++) {
      const k = this.draw(this.catalog()); if (!k) break;
      const cost = Math.max(1, Math.round(B.est(k) * rnd(0.72, 0.86)));
      if (!first) { if (cost > this.spendable() * 0.6) continue; this.st.coins -= cost; }
      this.take(k, cost); got.push(k);
    }
    const cap = this.purse * 2.2; if (this.st.coins > cap) this.st.coins = Math.round(cap);   // the rest is "spent at home"
    if (!first || !this.st.wants.length) this.newWants();
    return got;
  }
  newWants(){
    const own = new Set(this.items()), list = this.catalog().filter(e => !own.has(e[0]) && this.taste(e[0]) > 0.9 && this.crew.brain.est(e[0]) * 0.8 < this.purse);
    // things only players can have are the best wishes of all
    const R = this.crew.ctx.REF; if (this.def.special) for (const s of R.SKINS) if (s.rarity === 'special' && this.crew.brain.base('s:' + s.id)) list.push(['s:' + s.id, 4 * this.hunch('s:' + s.id)]);
    if (this.def.tankFan) for (const id in R.CLASSES) if (!R.CLASSES[id].shop && this.crew.brain.base('t:' + id) && this.crew.brain.est('t:' + id) * 0.9 < this.purse) list.push(['t:' + id, 8]);
    const out = [];
    for (let i = 0; i < 40 && out.length < (this.def.wants || 2); i++) { const k = this.draw(list); if (k && !out.includes(k)) out.push(k); }
    this.st.wants = out;
  }
  // ---- talking
  chat(text){ if (this.crew.time < this.crew.chatAt) return; this.crew.chatAt = this.crew.time + 2.2; this.say(text); }   // small talk: not everyone at once
  say(text, to){ if (!this.t) return; this.sayUntil = this.crew.time + 2.2 + text.length * 0.045; this.crew.ctx.say(this.crew.room, this.t.uid, text, to || ''); }

  // ==================================================================
  //  DEALING WITH A PLAYER  (the trade window)
  // ==================================================================
  hello(tr, wantKeys){
    const acct = tr.a.acct, a = this.crew.ctx.account(acct), m = this.mem(acct), p = this.pitch;
    tr.want = {skins:[], tanks:[], gems:0}; tr.auto = []; tr.need = 0; tr.touched = this.crew.time;
    let keys = wantKeys || []; tr.hint = p && p.acct === acct && p.until > this.crew.time ? p.buy || '' : '';
    if (p && p.acct === acct && p.until > this.crew.time) { if (!keys.length && p.sell) keys = [p.sell]; m.h = Math.max(m.h, p.h); }   // keep the price it called out
    this.setWant(tr, a, {skins:keys.filter(k => k[0] === 's').map(k => k.slice(2)), tanks:keys.filter(k => k[0] === 't').map(k => k.slice(2)), gems:0});
    this.pitch = null;
    tr.say = m.n ? `Welcome back, ${a.name}! ${m.n >= 5 ? 'You get my regulars\' price.' : 'What can I do for you?'}` : pick(this.def.hi);
    const got = this.st.wants.find(k => this.crew.owns(a, k));
    if (tr.hint) tr.say = `Put your ${this.crew.nameOf(tr.hint)} on the table and I'll name my price.`;
    if (keys.length) this.answerSoon(tr);
    else if (tr.hint) return;
    else if (got) tr.say += ` I'd pay extra for your ${this.crew.nameOf(got)}.`;
  }
  // the player asked for these things of mine: anything standing on the ground is picked up first
  setWant(tr, a, w){
    const out = {skins:[], tanks:[], gems:clamp(Math.floor(+(w && w.gems) || 0), 0, this.st.gems)}, why = [];
    for (const [k, list] of [['s', w && w.skins], ['t', w && w.tanks]]) for (const id of (Array.isArray(list) ? list : []).slice(0, 30)) {
      if (typeof id !== 'string') continue;
      const key = k + ':' + id, dst = k === 's' ? out.skins : out.tanks;
      const used = dst.filter(x => x === id).length;
      let have = (k === 's' ? this.st.skins : this.st.tanks).filter(x => x === id).length;
      if (used >= have) { const L = this.listed().find(x => x.k === k && x.item === id); if (L) { this.crew.ctx.takeBack(this.crew.room, L); have++; } }
      if (used >= have) { why.push(`I don't have ${this.crew.nameOf(key)} any more`); continue; }
      dst.push(id);
    }
    tr.want = out;
    return why;
  }
  keysOf(o){ return (o.skins || []).map(id => 's:' + id).concat((o.tanks || []).map(id => 't:' + id)); }
  // what the table is worth to me
  judge(tr, h){
    const acct = tr.a.acct, give = tr.offer.a, n = {}, odd = [];
    let recv = give.coins + give.gems * this.gemBuy(h), cost = tr.want.gems * this.gemSell(h);
    for (const k of this.keysOf(give).sort((x, y) => this.crew.brain.est(y) - this.crew.brain.est(x))) { const v = this.buyPrice(k, h, acct, n[k] || 0); if (!v) odd.push(k); recv += v; n[k] = (n[k] || 0) + 1; }
    for (const k of this.keysOf(tr.want)) cost += this.sellPrice(k, h, acct);
    return {recv, cost, diff:recv - cost, odd};
  }
  answerSoon(tr){ tr.answerAt = this.crew.time + rnd(0.45, 1.1); tr.touched = this.crew.time; }
  // look at the table and put down my side of it
  answer(tr){
    tr.answerAt = 0;
    const acct = tr.a.acct, a = this.crew.ctx.account(acct); if (!a) return;
    const m = this.mem(acct), give = tr.offer.a, gives = this.keysOf(give), wants = this.keysOf(tr.want), money = give.coins + give.gems;
    let v = this.judge(tr, m.h), text = '', ok = false, coins = 0, extra = [];
    const empty = !gives.length && !wants.length && !money && !tr.want.gems;
    // the player typed their own number under my price: that's haggling
    if (!empty && !v.odd.length && v.diff < -0.5 && tr.need > 0 && money !== tr.lastMoney && money > 0) {
      const best = this.judge(tr, 1);
      if (best.diff >= 0 && m.r < this.def.rounds) {
        m.r++; m.g = (m.g || 0) + 1;
        let lo = m.h, hi = 1; for (let i = 0; i < 12; i++) { const mid = (lo + hi) / 2; if (this.judge(tr, mid).diff >= 0) hi = mid; else lo = mid; }
        if (Math.random() < 1 - (hi - m.h) * (0.9 - this.def.temper * 0.4)) { m.h = hi; v = this.judge(tr, m.h); text = pick(['Hmm… all right, deal.', 'You drive a hard bargain. Fine!', "Okay, okay. I'll take it."]); }
        else { m.h = Math.min(1, m.h + (hi - m.h) * 0.5); v = this.judge(tr, m.h); text = 'Close, but not yet. '; }
      } else if (best.diff < 0 && best.recv < best.cost * 0.6) text = pick(["That's way too low. ", 'You must be joking. ', 'Not even close. ']);
    }
    tr.lastMoney = money; tr.need = 0;
    if (empty) text = tr.say && !tr.offer.b.coins ? tr.say : 'Pick something of mine, or show me what you want to sell.';
    else if (v.odd.length) text = `I don't know what ${this.crew.nameOf(v.odd[0])} is worth, so I can't take it.`;
    else if (v.diff > -0.5) {
      // I owe the player: coins first, then something from my stock
      let owe = Math.max(0, Math.floor(v.diff + 0.5));
      coins = Math.min(owe, this.spendable()); owe -= coins;
      if (owe > 0) {
        const mine = this.loose().filter(k => !wants.includes(k)).map(k => [k, this.sellPrice(k, m.h, acct)]).sort((x, y) => y[1] - x[1]);
        for (const [k, p] of mine) if (p <= owe + coins && !extra.includes(k)) { extra.push(k); owe -= p; if (owe <= 0) { coins += owe; owe = 0; break; } }
      }
      const fair = v.recv - owe;
      if (owe > Math.max(3, v.recv * 0.05)) { ok = false; coins = 0; extra = []; text = `That's worth more than I have on me (${C(this.st.coins)}). Take something out, or pick more of my things.`; }
      else {
        ok = true;
        if (!text) {
          if (wants.length || tr.want.gems) text = coins || extra.length ? `Deal, and I'll add ${this.crew.listText(coins, extra)}.` : pick(['That works for me. Press accept!', "Looks fair. Let's do it.", 'Deal! Press accept.']);
          else text = `I'd give you ${this.crew.listText(coins, extra)} for that.` + (this.st.wants.some(k => gives.includes(k)) ? ' It was on my wish list!' : '') + this.reason(gives, true);
        }
      }
      void fair;
    } else {
      const need = Math.max(1, Math.ceil(-v.diff));
      tr.need = need;
      text += gives.length || money ? `I'd need ${C(need)} more.` : `That's ${C(need)}.` + this.reason(wants, false);
      if (tr.hint && !gives.includes(tr.hint)) text += ` Or swap it for your ${this.crew.nameOf(tr.hint)}.`;
      else if ((a.coins || 0) < give.coins + need) {
        const w = this.st.wants.find(k => this.crew.owns(a, k) && !gives.includes(k) && this.buyPrice(k, m.h, acct) >= need * 0.8);
        const s = !w && this.crew.tradeables(a).filter(k => !gives.includes(k)).map(k => [k, this.buyPrice(k, m.h, acct)]).filter(e => e[1] >= need).sort((x, y) => x[1] - y[1])[0];
        if (w || s) text += ` Or give me your ${this.crew.nameOf(w || s[0])}.`;
      }
    }
    const next = {coins, gems:tr.want.gems, skins:tr.want.skins.slice(), tanks:tr.want.tanks.slice()};
    for (const k of extra) (k[0] === 's' ? next.skins : next.tanks).push(k.slice(2));
    tr.auto = extra; tr.say = text.trim(); tr.good = ok;
    this.crew.ctx.botAnswer(tr, next, ok);
  }
  // says out loud why a price is higher or lower than people are used to
  reason(keys, buying){
    if (keys.length !== 1) return '';
    const k = keys[0], B = this.crew.brain, f = B.future(k), n = this.crew.nameOf(k);
    if (Math.abs(f) < 0.05) return '';
    if (buying) return f > 0 ? (this.faith > 0.35 ? ` I think ${n} will go up: ${B.why(k)}.` : '') : ` I can't pay more: ${B.why(k)}.`;
    return f > 0 ? ` It's worth it: ${B.why(k)}.` : ` That's cheap, because ${B.why(k)}.`;
  }
  // "sell it right now": one price, no talking
  quote(key, acct){ if (!this.t || this.client.trade || (this.sulk[acct] || 0) > this.crew.time) return 0; const m = this.st.mem[acct], p = this.buyPrice(key, m ? m.h : 0, acct); return p <= this.spendable() ? p : 0; }
  bought(key, price, acct){ this.take(key, price); this.st.coins -= price; const m = this.mem(acct); m.n++; m.h = 0; m.r = 0; this.crew.brain.demand(key, -0.03); this.st.wants = this.st.wants.filter(w => w !== key); if (!this.st.wants.length) this.newWants(); this.crew.rosterDirty = true; this.crew.ctx.changed(); this.say(pick(["Sold! I'll take good care of it.", 'Quick and easy. Thanks!', 'Deal! 🤝']), acct); }
  // the HAGGLE button
  haggle(tr){
    const acct = tr.a.acct, m = this.mem(acct), v = this.judge(tr, m.h), any = this.keysOf(tr.offer.a).length || this.keysOf(tr.want).length || tr.want.gems || tr.offer.a.gems;
    tr.touched = this.crew.time;
    if (!any || v.odd.length) { tr.say = 'Put something on the table first, then we can talk price.'; return this.crew.ctx.tradePush(tr); }
    if (m.r >= this.def.rounds || m.h >= 0.995) {
      m.x++;
      if (m.x > 2 + Math.round(this.def.temper * 2)) {
        this.sulk[acct] = this.crew.time + 40; m.x = 0;
        this.say(pick(['Enough haggling for now!', "I'm done talking. Come back later."]));
        return this.crew.ctx.endTrade(tr, `${this.def.name} got tired of haggling. Try again in a bit.`);
      }
      tr.say = this.def.final; return this.crew.ctx.tradePush(tr);
    }
    m.r++; m.g = (m.g || 0) + 1;
    const works = Math.random() < 0.55 + this.def.temper * 0.4 - m.r * 0.05;
    if (works) { m.h = Math.min(1, m.h + (1 - m.h) * rnd(0.35, 0.65)); if (m.r >= this.def.rounds) m.h = Math.min(1, m.h + 0.05); }
    this.answer(tr);
    tr.say = (works ? pick(['Hmm, okay. ', 'Fine, a little better: ', 'For you? All right. ', 'You are good at this. ']) : pick(['Nice try. ', "No, I can't do that. ", 'Not a chance. '])) + tr.say;
    this.crew.ctx.tradePush(tr);
  }
  // someone offers a price for one of my things on the ground
  bid(acct, L, price){
    const m = this.mem(acct), key = L.k + ':' + L.item, now = this.crew.time;
    if ((this.sulk[acct] || 0) > now) return {ok:false, msg:`${this.def.name} doesn't want to haggle right now.`};
    const cur = Math.min(L.price, this.sellPrice(key, m.h, acct));
    if (price >= cur) return {ok:true};
    const last = Math.min(L.price, this.sellPrice(key, 1, acct));
    if (m.r >= this.def.rounds) return {ok:false, msg:`${this.def.name}: "${this.def.final}" (${C(cur)})`};
    m.r++; m.g = (m.g || 0) + 1;
    if (price < last * 0.6) { this.say(pick(["That's way too low!", 'Ha! No.', 'For that? Never.'])); return {ok:false, msg:`${this.def.name} laughed at that offer. Try something closer to ${C(cur)}.`}; }
    if (price >= last && Math.random() < 0.35 + this.def.temper * 0.4) { m.h = 1; return {ok:true}; }
    m.h = Math.min(1, m.h + (1 - m.h) * rnd(0.3, 0.6));
    const p = Math.min(L.price, this.sellPrice(key, m.h, acct));
    this.say(`I could do ${C(p)}.`);
    return {ok:false, counter:p, msg:`${this.def.name} says: I could do ${C(p)}.`};
  }
  dealDone(acct, gave, got){
    const m = this.mem(acct), B = this.crew.brain; m.n++; m.h = 0; m.r = 0; m.x = 0;
    for (const k of this.keysOf(got)) { B.demand(k, -0.03); this.st.cost[k] = Math.round(this.see(k, B.est(k)) * 0.88); this.st.wants = this.st.wants.filter(w => w !== k); }
    for (const k of this.keysOf(gave)) B.demand(k, 0.04);
    if (!this.st.wants.length) this.newWants();
    this.say(pick(['Pleasure doing business!', 'Thanks! Come back soon.', 'Great trade! 🤝', 'We both won there. 🤝']), acct);
    this.nextThink = this.crew.time + rnd(2, 5);
    this.crew.rosterDirty = true; this.crew.ctx.changed();
  }
  // someone bought my thing off the ground
  sold(key, price, buyer, human){
    if (human) { this.mem(buyer).n++; this.crew.brain.demand(key, 0.04); this.say(pick(['Sold! Enjoy it.', 'Nice pick!', 'Thanks! 🪙']), buyer); }
    this.crew.ctx.changed();
  }

  // ==================================================================
  //  WALKING AROUND  (every action is a little script that runs a bit each tick)
  // ==================================================================
  stop(){ if (this.t) { this.t.input.x = 0; this.t.input.y = 0; } }
  face(x, y){ const t = this.t; if (!t) return; let d = Math.atan2(y - t.y, x - t.x) - t.angle; d = Math.atan2(Math.sin(d), Math.cos(d)); t.angle += d * 0.12; }
  *wait(s, look){ const end = this.crew.time + s; this.stop(); while (this.crew.time < end) { const o = look && look(); if (o) this.face(o.x, o.y); yield; } }
  *goTo(at, stop, maxT){
    const end = this.crew.time + (maxT || 24), pace = rnd(0.62, 0.9);
    while (this.crew.time < end) {
      const p = typeof at === 'function' ? at() : at, t = this.t; if (!p || !t) break;
      const dx = p.x - t.x, dy = p.y - t.y, d = Math.hypot(dx, dy);
      if (d <= stop) break;
      let ux = dx / d, uy = dy / d;
      // step around whoever is in the way
      for (const o of this.crew.room.w.tanks) {
        if (o === t || !o.alive) continue;
        const ox = o.x - t.x, oy = o.y - t.y, od = Math.hypot(ox, oy) || 1;
        if (od < 105 && (ox * ux + oy * uy) / od > 0.5 && od < d - 20) { const side = ux * oy - uy * ox > 0 ? 1 : -1; ux += uy * side * 0.9; uy -= dx / d * side * 0.9; }
      }
      const m = Math.hypot(ux, uy) || 1, sp = pace * Math.min(1, 0.35 + (d - stop) / 160);
      t.input.x = ux / m * sp; t.input.y = uy / m * sp; this.face(t.x + ux * 100, t.y + uy * 100);
      yield;
    }
    this.stop();
  }
  spot(){ return this.crew.ctx.REF.STALLS[this.stall] || null; }
  // put things out at my own stall
  *openStall(){
    const s = this.spot(); if (!s) return;
    yield* this.goTo({x:s.x, y:s.y - 6}, 14);
    yield* this.wait(rnd(0.6, 1.4), () => ({x:s.x, y:s.y + 100}));
    let put = 0, tip = '';
    for (let i = 0; i < 3; i++) {
      const x = s.x + (i - 1) * 125, y = s.y + 84;
      if (this.listed().some(L => Math.hypot(L.x - x, L.y - y) < 60)) continue;
      const out = new Set(this.listed().map(L => L.k + ':' + L.item)), list = this.loose().filter(k => this.crew.brain.est(k) > 0 && !out.has(k)).map(k => [k, this.crew.brain.est(k) * Math.max(0.1, 1 - this.crew.brain.grow(k) * this.faith * 3)]).sort((a, b) => b[1] - a[1]).map(e => e[0]);   // what will fall goes out first, what will rise stays in the bag
      if (!list.length) break;
      const key = list[Math.floor(Math.random() * Math.min(3, list.length))], floor = this.sellPrice(key, 1);
      const price = Math.max(floor, nice(this.sellPrice(key, rnd(0, 0.35))));
      const L = this.crew.ctx.listItem(this.crew.room, this.key, key[0], key.slice(2), price, x, y);
      if (L && this.crew.brain.future(key) < -0.05 && this.faith > 0.4) tip = `${this.crew.nameOf(key)} for ${C(price)}, under the normal price!`;
      if (L) { L.floor = floor; L.cutAt = this.crew.time + rnd(60, 110); put++; }
      yield* this.wait(rnd(0.5, 1.1), () => ({x, y}));
    }
    this.stallAt = this.crew.time + rnd(35, 70);
    if (put && tip) this.say(tip); else if (put) this.say(pick(['Fresh stock! Come and see.', 'New things on my stall!', `Selling ${this.listed().slice(0, 2).map(L => this.crew.nameOf(L.k + ':' + L.item)).join(' and ')}!`]));
    yield* this.wait(rnd(2, 5), () => this.crew.nearestHuman(this, 320) || {x:s.x, y:s.y + 100});
  }
  // nobody is buying: cut the price a little, down to the last price
  *cutPrices(list){
    const s = this.spot(); if (!s) return;
    yield* this.goTo({x:s.x, y:s.y - 6}, 16);
    for (const L of list) {
      if (!this.crew.room.listings.has(L.id)) continue;
      const key = L.k + ':' + L.item, low = this.sellPrice(key, 1);
      L.cutAt = this.crew.time + rnd(60, 110);
      if (L.price > low) { const was = L.price; L.price = Math.max(low, nice(L.price * rnd(0.93, 0.97))); if (L.price < was) { this.crew.ctx.sendListings(this.crew.room); this.say(`${this.crew.nameOf(key)}: now only ${C(L.price)}!`); } }
      else { this.crew.ctx.takeBack(this.crew.room, L); this.crew.brain.demand(key, -0.01); }   // nobody wants it: swap it for something else
      yield* this.wait(rnd(0.7, 1.4), () => L);
    }
  }
  // go and look at something for sale; buy it, make an offer, or walk on
  *inspect(L, plan){
    yield* this.goTo(L, 92);
    yield* this.wait(rnd(0.9, 2.2), () => L);
    const live = () => this.crew.room.listings.get(L.id) === L, key = L.k + ':' + L.item;
    if (!live()) { if (Math.random() < 0.5) this.say(pick(['Aw, someone was faster.', 'Gone already!'])); return; }
    this.seen[L.id] = this.crew.time;
    if (plan === 'buy') {
      if (L.price > this.buyPrice(key, 1) && !this.fromBot(L)) return;
      const r = this.crew.ctx.buyItem(this.crew.room, this.key, L);
      if (r.ok) { this.st.cost[key] = L.price; this.st.wants = this.st.wants.filter(w => w !== key); if (!this.st.wants.length) this.newWants(); this.crew.rosterDirty = true; const f = this.crew.brain.future(key); this.say(L.price > this.crew.ctx.rapOf(key) * 1.02 && f > 0.04 ? `Over the normal price, but ${this.crew.brain.why(key)}. It will go up!` : pick(["I'll take it!", `${this.crew.nameOf(key)}! Mine now.`, 'Good price. Sold!', 'Been looking for one of these.'])); }
      return;
    }
    if (plan === 'warn') { this.say(`@${L.sellerName}, ${C(L.price)} for ${this.crew.aName(key)}? It's worth about ${C(this.crew.brain.est(key))}!`, L.seller); return; }
    if (plan === 'bid') {
      const n = (L.bids = L.bids || {})[this.key] = (L.bids[this.key] || 0) + 1, p = this.buyPrice(key, n > 1 ? 1 : 0.55);
      if (p < L.price && p <= this.spendable() && this.crew.ctx.makeBid(this.crew.room, L, this.key, p)) this.say(`@${L.sellerName}, I'd pay ${C(p)} for the ${this.crew.nameOf(key)}.`, L.seller);
      yield* this.wait(rnd(2, 4), () => L);
      return;
    }
    if (Math.random() < 0.45) {
      const e = this.crew.brain.est(key), k = L.price / e;
      const f = this.crew.brain.future(key);
      this.chat(k < 1.35 && Math.abs(f) > 0.06 && Math.random() < 0.6 ? (f > 0 ? `${this.crew.nameOf(key)} will go up: ${this.crew.brain.why(key)}.` : `I'd wait. ${this.crew.nameOf(key)} will get cheaper: ${this.crew.brain.why(key)}.`) : k > 2 ? pick(['Wow, that price…', `${C(L.price)}? Too rich for me.`]) : k > 1.2 ? pick(['Nice, but a bit pricey.', 'Maybe if it gets cheaper.']) : k < 0.95 ? 'That one is a good deal, you know.' : pick(['Hmm, fair price.', 'Not bad at all.', "I'll think about it."]));
    }
  }
  fromBot(L){ return L.seller.startsWith('bot:'); }
  // walk up to a player with a real offer
  *pitchTo(c){
    const a = this.crew.ctx.account(c.acct); if (!a) return;
    const plan = this.planPitch(a, c.acct); if (!plan) return;
    this.crew.pitched.set(c.acct, {at:this.crew.time, x:c.tank.x, y:c.tank.y});   // one trader at a time
    yield* this.goTo(() => c.tank && c.tank.alive ? c.tank : null, 135, 12);
    if (!c.tank || !c.tank.alive || c.trade || Math.hypot(c.tank.x - this.t.x, c.tank.y - this.t.y) > 260) return;
    this.pitch = Object.assign(plan, {acct:c.acct, until:this.crew.time + 45});
    this.crew.pitched.set(c.acct, {at:this.crew.time, x:c.tank.x, y:c.tank.y});
    this.say(plan.text, c.acct);
    yield* this.wait(rnd(6, 9), () => c.tank);
  }
  planPitch(a, acct){
    const h = 0.4, opts = [], coins = a.coins || 0;
    // bets on the future: it wants something of yours that it thinks will rise, for coins or for one of its own things
    if (this.faith > 0.45) for (const k of this.crew.tradeables(a)) {
      const g = this.crew.brain.grow(k); if (g < 0.1 || this.st.wants.includes(k)) continue;
      const p = this.buyPrice(k, h, acct), nm = this.crew.nameOf(k); if (!p) continue;
      if (p <= this.spendable()) opts.push([1 + g * 3, {buy:k, h, text:`@${a.name}, I'd give you ${C(p)} for your ${nm}. I think it will go up: ${this.crew.brain.why(k)}.`}]);
      const mine = this.loose().map(x => [x, this.sellPrice(x, h, acct)]).filter(e => e[0] !== k && e[1] > p * 0.45 && e[1] <= p && p - e[1] <= this.spendable()).sort((x, y) => this.crew.brain.grow(x[0]) - this.crew.brain.grow(y[0]))[0];
      if (mine) opts.push([1 + g * 3, {buy:k, sell:mine[0], h, text:`@${a.name}, swap? My ${this.crew.nameOf(mine[0])}${p - mine[1] > 2 ? ' + ' + C(p - mine[1]) : ''} for your ${nm}.`}]);
    }
    for (const k of this.st.wants) if (this.crew.owns(a, k)) { const p = this.buyPrice(k, h, acct); if (p > 0 && p <= this.spendable()) opts.push([3, {buy:k, h, text:`@${a.name}, I'm looking for ${this.crew.aName(k)}! I'd pay ${C(p)} for yours.`}]); }
    for (const k of new Set(this.items())) {
      const have = this.crew.owns(a, k), p = this.sellPrice(k, h, acct), L = this.listed().find(x => x.k + ':' + x.item === k);
      if (!p || p > coins || (L && L.price <= p)) continue;
      opts.push([(p > coins * 0.12 ? 1.4 : 0.5) * (have ? 0.15 : 1), {sell:k, h, text:`@${a.name}, want my ${this.crew.nameOf(k)}? ${C(p)}, just for you.`}]);
    }
    if (!opts.length) return null;
    let x = Math.random() * opts.reduce((n, o) => n + o[0], 0);
    for (const o of opts) if ((x -= o[0]) < 0) return o[1];
    return opts[0][1];
  }
  // two bots talk; if one owns something the other values more, they agree on a price in the middle
  *meet(o){
    o.guest = this;
    try {
      yield* this.goTo(() => o.t, 92, 12);
      if (!o.t || o.client.trade || Math.hypot(o.t.x - this.t.x, o.t.y - this.t.y) > 180) return;
      const d = this.crew.findDeal(this, o);
      if (!d) { this.chat(this.crew.gossip(this)); yield* this.wait(3, () => o.t); if (o.t && !o.client.trade && Math.random() < 0.6) o.chat(pick(['Interesting!', 'I heard that too.', 'Really? Good to know.', 'Hmm, I might buy some then.'])); yield* this.wait(2.4, () => o.t); return; }
      const {from, to, key, lo, hi} = d, an = this.crew.aName(d.key), ask = nice(hi + (hi - lo) * 0.4 + 1), offer = nice(lo), deal = clamp(nice((lo + hi) / 2), Math.ceil(lo), Math.max(Math.ceil(lo), Math.floor(hi))), nm = this.crew.nameOf(key);
      const A = this === from ? [from, `Psst, I have ${an}. ${C(ask)}?`] : [to, `Is your ${nm} for sale?`], B = this === from ? [to, `${C(offer)} is what I'd pay.`] : [from, `For you? ${C(ask)}.`];
      A[0].say(A[1]); yield* this.wait(2.8, () => o.t); if (!o.t || o.client.trade) return;
      B[0].say(B[1]); yield* this.wait(2.8, () => o.t); if (!o.t || o.client.trade) return;
      from.say(`${C(deal)}, last word.`); yield* this.wait(2.4, () => o.t);
      if (!o.t || o.client.trade || to.spendable() < deal) return;
      if (!from.loose().includes(key)) { const L = from.listed().find(x => x.k + ':' + x.item === key); if (!L) return; this.crew.ctx.takeBack(this.crew.room, L); }
      if (!from.drop(key)) return;
      to.st.coins -= deal; from.st.coins += deal; to.take(key, deal); to.st.wants = to.st.wants.filter(w => w !== key); if (!to.st.wants.length) to.newWants();
      to.say(pick(['Deal! 🤝', 'Done! 🤝', 'Shake on it! 🤝'])); this.crew.rosterDirty = true; this.crew.deals++; this.crew.ctx.changed();
      yield* this.wait(1.8, () => o.t);
    } finally { if (o.guest === this) o.guest = null; }
  }
  // go home for a while (someone else comes in), come back later with new things
  *trip(){
    this.say(pick(['Off to find new stock. See you later!', 'Time for a supply run!', "That's it for me today. Bye!", 'Good trades, everyone. See you!']));
    yield* this.wait(1.2);
    for (const L of this.listed()) this.crew.ctx.takeBack(this.crew.room, L);
    const w = this.crew.ctx.REF, edge = w.CX + (this.t.x > w.CX ? 1 : -1) * (w.PLAZA_HALF - 60);
    yield* this.goTo({x:edge, y:this.t.y}, 30, 14);
    this.leave();
  }
  leave(){ if (this.t) { this.t.alive = false; this.t.dead = true; } this.t = null; this.stall = -1; this.due = false; this.tripAt = 0; this.restUntil = this.crew.time + rnd(60, 240); this.act = null; this.crew.rosterDirty = true; }
  arrive(){
    const w = this.crew.room.w, d = this.def, R = this.crew.ctx.REF, s = R.SKIN_BY_ID[d.skin] || R.SKIN_BY_ID.sky;
    const t = this.t = w.newTank(d.name, false, s.base);
    t.trader = this; t.skinId = s.id; t.shield = 0;
    w.setPlaza(true); w.placeTank(t); if (w.CLASSES[d.cls]) w.setClass(t, d.cls);
    t.x = R.CX + (t.x > R.CX ? 1 : -1) * (R.PLAZA_HALF - 90); t.y = R.CY + rnd(-0.8, 0.8) * R.PLAZA_HALF;   // walks in from the side
    w.refreshTank(t); t.hp = t.maxHp; w.tanks.push(t); this.stall = this.crew.freeStall();
    if (this.crew.time < 6) { const p = this.spot(); t.x = p ? p.x : R.CX + rnd(-900, 900); t.y = p ? p.y - 6 : R.CY + rnd(-600, 600); }   // the Plaza just opened: they are already here, not still walking in
    this.crew.rosterDirty = true; this.nextThink = this.crew.time + rnd(0.4, 1.5);
  }
  // pick the most useful thing to do right now
  think(){
    const cr = this.crew, T = cr.time, B = cr.brain, opts = [];
    const add = (score, fn) => { if (score > 0) opts.push([score * rnd(0.85, 1.15), fn]); };
    const s = this.spot(), mine = this.listed(), loose = this.loose();
    if (this.def.moody && T > this.moodAt) { this.mood = rnd(-1, 1); this.moodAt = T + rnd(90, 240); }
    const patience = this.tripAt - T;
    if (patience < 0) add(3 - Math.min(2, patience / 60), () => this.trip());
    if (s && mine.length < 3 && loose.length && T > this.stallAt) add(4 - mine.length, () => this.openStall());
    const stale = mine.filter(L => T > (L.cutAt || 0)); if (s && stale.length) add(2.2, () => this.cutPrices(stale));
    for (const L of cr.room.listings.values()) {
      if (L.seller === this.key || T - L.seenAt < this.def.react || T - (this.seen[L.id] || -999) < 50) continue;
      const key = L.k + ':' + L.item, e = B.est(key); if (!e) continue;
      const max = this.buyPrice(key, 1), bot = this.fromBot(L), dist = Math.hypot(L.x - this.t.x, L.y - this.t.y) / 1500;
      if (!bot && L.price < e * 0.35) { if (!L.warned && e > 40) { add(3, () => { L.warned = 1; return this.inspect(L, 'warn'); }); } continue; }   // too cheap to be true: probably a mistake, or meant for a friend
      const inner = this.see(key, e) * this.taste(key) * (this.st.wants.includes(key) ? 1.12 : 1) * Math.pow(this.dupe(key), this.copies(key));
      if (L.price <= this.spendable() && L.price <= (bot ? inner * 0.99 : max)) add(3 + 3 * ((bot ? inner : max) - L.price) / e - dist, () => this.inspect(L, 'buy'));
      else if (!bot && L.price <= e * 1.6 && max > 0 && ((L.bids || {})[this.key] || 0) < 2 && max <= this.spendable() && !cr.ctx.bidOpen(L.seller)) add(2.4 - dist + (this.st.wants.includes(key) ? 1 : 0), () => this.inspect(L, 'bid'));
      else add(0.5 - dist * 0.3, () => this.inspect(L, 'look'));
    }
    if (T > this.pitchAt) {
      let best = null, bd = 1e9;
      for (const c of cr.humans()) {
        const p = cr.pitched.get(c.acct); if (c.trade || cr.ctx.busy(c) || (this.sulk[c.acct] || 0) > T) continue;
        if (p && (T - p.at < 80 || (T - p.at < 400 && Math.hypot(p.x - c.tank.x, p.y - c.tank.y) < 60))) continue;   // don't pester, and leave people who are away alone
        const d = Math.hypot(c.tank.x - this.t.x, c.tank.y - this.t.y); if (d < bd) { bd = d; best = c; }
      }
      if (best) add(1.9 - bd / 2500, () => { this.pitchAt = T + rnd(80, 160); return this.pitchTo(best); });
    }
    if (T > this.meetAt) {
      const free = cr.bots.filter(b => b !== this && b.t && !b.client.trade && !b.guest && !b.act), o = free.find(b => Math.random() < 0.5 && cr.findDeal(this, b)) || pick(free) || null;   // looks around for someone with a real deal first
      if (o) add(cr.findDeal(this, o) ? 2 : 0.7, () => { this.meetAt = T + rnd(40, 90); o.nextThink = Math.max(o.nextThink, T + 9); return this.meet(o); });
    }
    if (s) add(1, () => this.mind(s));
    add(s ? 0.45 : 0.9, () => this.stroll());
    opts.sort((a, b) => b[0] - a[0]);
    return opts.length ? opts[0][1]() : null;
  }
  // stand at my stall and greet people
  *mind(s){
    yield* this.goTo({x:s.x, y:s.y - 6}, 18);
    const end = this.crew.time + rnd(6, 14);
    while (this.crew.time < end) {
      const c = this.crew.nearestHuman(this, 300);
      if (c) { this.face(c.x, c.y); const k = c.client.acct; if (Math.hypot(c.x - this.t.x, c.y - this.t.y) < 210 && this.crew.time - (this.greeted[k] ?? -999) > 120 && this.crew.time > this.sayUntil) { this.greeted[k] = this.crew.time; const m = this.st.mem[k]; this.chat(m && m.n ? `Welcome back, @${c.name}!` : pick(this.def.hi)); } }
      else this.face(s.x, s.y + 100);
      this.stop(); yield;
    }
    if (this.crew.humans().length && Math.random() < 0.3 && this.crew.time > this.sayUntil) this.chat(this.crew.gossip(this));
  }
  *stroll(){ const R = this.crew.ctx.REF, r = R.PLAZA_HALF * 0.55; yield* this.goTo({x:R.CX + rnd(-r, r), y:R.CY + rnd(-r, r)}, 30, 9); yield* this.wait(rnd(0.8, 2.2)); }
  *dealing(){ const tr = this.client.trade; yield* this.goTo(() => tr.a.tank && tr.a.tank.alive ? tr.a.tank : null, 125, 25); while (true) { this.stop(); if (tr.a.tank) this.face(tr.a.tank.x, tr.a.tank.y); yield; } }
  step(){
    const T = this.crew.time;
    if (!this.t) { if (this.due && T >= this.awayUntil) { const first = this.tripAt === undefined; const got = first ? [] : this.restock(); this.tripAt = T + rnd(180, 600); this.arrive(); this.crew.ctx.changed(); if (got.length) this.chat(`I'm back! Got ${got.slice(0, 2).map(k => this.crew.nameOf(k)).join(' and ')}.`); } return; }
    const tr = this.client.trade;
    if (tr) {
      if (!this.dealAct) { if (this.act) { this.act.return(); this.act = null; } this.dealAct = this.dealing(); }
      this.dealAct.next();
      if (tr.answerAt && T >= tr.answerAt) this.answer(tr);
      else if (T - tr.touched > 100) this.crew.ctx.endTrade(tr, `${this.def.name} had to go. You can start a new trade any time.`);
      return;
    }
    if (this.dealAct) { this.dealAct = null; this.stop(); this.nextThink = T + rnd(1, 2.5); }
    if (this.act) { if (this.act.next().done) { this.act = null; this.stop(); this.nextThink = T + rnd(0.3, 1.6); } return; }
    if (this.guest && this.guest.t) { this.stop(); this.face(this.guest.t.x, this.guest.t.y); return; }
    if (T >= this.nextThink) this.act = this.think(); else this.stop();
  }
  save(){ const s = this.st, L = this.listed(); return {coins:s.coins, gems:s.gems, skins:s.skins.concat(L.filter(x => x.k === 's').map(x => x.item)), tanks:s.tanks.concat(L.filter(x => x.k === 't').map(x => x.item)), wants:s.wants, cost:s.cost, mem:s.mem, mul:s.mul}; }
}

// ----------------------------------------------------------------------
//  All the traders of one Plaza
// ----------------------------------------------------------------------
class Crew {
  constructor(ctx, room, slot, brain, saved){
    this.ctx = ctx; this.room = room; this.slot = slot; this.brain = brain; this.saved = saved || {};
    this.time = 0; this.bots = []; this.pitched = new Map(); this.rosterDirty = true; this.deals = 0; this.settleAt = 20; this.payAt = 10; this.rosterAt = 0; this.chatAt = 0; this.rotaAt = 0; this.goal = 0; this.goalAt = 0;
    const gone = this.saved.at ? Math.max(0, ctx.now() - this.saved.at) / 60000 : 0;
    this.bots = DEFS.map((d, i) => new Trader(this, d, i, (this.saved.bots || {})[d.id]));
    this.goal = this.count(); this.goalAt = 45;
    this.bots.slice().sort((a, b) => a.idx + Math.random() * 14 - b.idx - Math.random() * 14).slice(0, this.goal).forEach((b, i) => { b.due = true; b.awayUntil = i * 0.05; });
    for (const b of this.bots) this.pay(b, gone);
    this.fit();
  }
  coinMul(){ return this.ctx.rules().botCoins; }
  count(){ return Math.round(clamp(this.ctx.rules().plazaBots, 0, DEFS.length)); }
  here(){ return this.bots.filter(b => b.t || b.due); }
  freeStall(){
    const R = this.ctx.REF, used = new Set(this.bots.filter(b => b.t).map(b => b.stall)), mine = [...(this.room.booths || new Map()).values()];
    for (let i = 0; i < R.STALLS.length; i++) { const s = R.STALLS[i]; if (!used.has(i) && !mine.some(o => Math.abs(o.x - s.x) < R.BOOTH.w * 2 && o.y - R.BOOTH.up < s.y + R.BOOTH.stallDown && o.y + R.BOOTH.down > s.y - R.BOOTH.up)) return i; }
    return -1;   // no stall left: walk around, buy, swap and chat
  }
  // who comes in and who goes home
  rota(){
    const n = this.count(), T = this.time;
    if (T > this.goalAt) { this.goalAt = T + rnd(40, 100); this.goal = n < 4 ? n : Math.round(clamp(n + rnd(-2.5, 2.5), 1, DEFS.length)); }
    const here = this.here();
    if (here.length < Math.min(this.goal, DEFS.length)) { const off = this.bots.filter(b => !b.t && !b.due), rested = off.filter(b => b.restUntil <= T), b = pick(rested) || off.sort((x, y) => x.restUntil - y.restUntil)[0]; if (b) { b.due = true; b.awayUntil = T + rnd(0.5, 5); this.rosterDirty = true; } }
    else if (here.length > this.goal) { const b = here.filter(x => x.t && !x.client.trade && x.tripAt > T).sort((x, y) => x.tripAt - y.tripAt)[0]; if (b) b.tripAt = T; }
  }
  // the best price anyone here pays for this right now
  bestBuyer(key, acct){ let best = null; for (const b of this.bots) { const p = b.quote(key, acct); if (p > 0 && (!best || p > best.price)) best = {bot:b, price:p}; } return best; }
  // the number of bots and how rich they are can be changed live in Tank Dev
  fit(){
    const want = this.count(), mul = this.coinMul();
    if (this.goal > want + 3 || (want < 4 && this.goal !== want)) this.goal = want;
    for (let here = this.here(); here.length > want + 3 || (want < 4 && here.length > want); here = this.here()) { const b = here[here.length - 1]; if (b.client.trade) this.ctx.endTrade(b.client.trade, `${b.def.name} left the Plaza.`); for (const L of b.listed()) this.ctx.takeBack(this.room, L); b.leave(); }
    for (const b of this.bots) if (b.st.mul !== mul) { b.st.coins = Math.round(b.st.coins * mul / (b.st.mul || 1)); b.st.mul = mul; this.rosterDirty = true; }
  }
  keep(b){ (this.saved.bots = this.saved.bots || {})[b.def.id] = b.save(); }
  save(){ for (const b of this.bots) this.keep(b); this.saved.at = this.ctx.now(); return this.saved; }
  // a poor bot slowly earns its purse back (never more than what it started with)
  pay(b, minutes){ if (b.st.coins < b.purse) b.st.coins = Math.min(Math.round(b.purse), b.st.coins + Math.max(1, Math.round(b.purse * 0.004 * minutes))); if (b.st.gems < b.def.gems) b.st.gems = Math.min(b.def.gems, b.st.gems + Math.ceil(b.def.gems * 0.004 * minutes)); }
  humans(){ return this.room.members().filter(c => c.tank && c.tank.alive && c.acct); }
  nearestHuman(b, range){ let best = null, bd = range; for (const c of this.humans()) { const d = Math.hypot(c.tank.x - b.t.x, c.tank.y - b.t.y); if (d < bd) { bd = d; best = c.tank; } } return best; }
  byKey(key){ return this.bots.find(b => b.key === key) || null; }
  byUid(uid){ return this.bots.find(b => b.t && b.t.uid === uid) || null; }
  nameOf(key){ const R = this.ctx.REF, id = key.slice(2); return key[0] === 's' ? (R.SKIN_BY_ID[id] || {name:'skin'}).name : R.isBox(id) ? R.SHAPE[id].name : (R.CLASSES[id] || {name:'tank'}).name + ' tank'; }
  aName(key){ const n = this.nameOf(key); return (/^[aeiou]/i.test(n) ? 'an ' : 'a ') + n; }
  owns(a, key){ return key[0] === 's' ? a.skins.includes(key.slice(2)) : (a.tanks || []).includes(key.slice(2)); }
  tradeables(a){ return [...new Set(a.skins.map(id => 's:' + id).concat((a.tanks || []).map(id => 't:' + id)))].filter(k => this.brain.base(k) > 0); }
  listText(coins, keys){ const L = keys.map(k => 'my ' + this.nameOf(k)); if (coins) L.unshift(C(coins)); return L.length > 1 ? L.slice(0, -1).join(', ') + ' and ' + L[L.length - 1] : L[0] || 'nothing'; }
  // what one bot owns that another bot values more
  findDeal(a, b){
    let best = null;
    // believers and doubters see a different future, and that is where the best deals are
    const inner = (x, key, own) => this.brain.est(key) * (1 + this.brain.future(key) * x.faith) * x.taste(key) * (x.st.wants.includes(key) ? 1.12 : 1) * Math.pow(x.dupe(key), x.copies(key) - (own ? 1 : 0));
    for (const [from, to] of [[a, b], [b, a]]) for (const key of new Set(from.items())) {
      if (!this.brain.est(key)) continue;
      const lo = inner(from, key, true) * 1.02, hi = inner(to, key, false) * 0.98;
      if (hi - lo > 1 && lo <= to.spendable() && (!best || hi - lo > best.hi - best.lo)) best = {from, to, key, lo, hi:Math.min(hi, to.spendable())};
    }
    return best;
  }
  // something true about the market right now
  gossip(b){
    const L = [], all = this.brain.keys().map(k => [k, this.brain.grow(k)]).sort((x, y) => y[1] - x[1]);
    if (all.length) { const up = all[Math.floor(Math.random() * Math.min(5, all.length))], dn = all[all.length - 1 - Math.floor(Math.random() * Math.min(4, all.length))]; if (up[1] > 0.06) L.push(`${this.nameOf(up[0])} will go up, trust me: ${this.brain.why(up[0])}.`); if (dn[1] < -0.04) L.push(`Don't keep ${this.nameOf(dn[0])} too long: ${this.brain.why(dn[0])}.`); }
    const ks = Object.keys(this.brain.know).filter(k => this.brain.base(k)).sort((x, y) => this.brain.trend(y) - this.brain.trend(x));
    if (ks.length && this.brain.trend(ks[0]) > 0.03) L.push(`${this.nameOf(ks[0])} is getting expensive. Sell now!`);
    const lo = ks[ks.length - 1]; if (lo && this.brain.trend(lo) < -0.03) L.push(`${this.nameOf(lo)} is cheap right now. Good time to buy.`);
    let deal = null; for (const x of this.room.listings.values()) { const e = this.brain.est(x.k + ':' + x.item); if (e && x.seller !== b.key && x.price < e * 1.03 && x.price > e * 0.35 && (!deal || x.price / e < deal[1])) deal = [x, x.price / e]; }
    if (deal) L.push(`${deal[0].sellerName} sells ${this.aName(deal[0].k + ':' + deal[0].item)} for ${C(deal[0].price)}. Not bad!`);
    if (b.st.wants.length) L.push(`Has anyone seen ${this.aName(pick(b.st.wants))}? I pay extra.`, `Looking for ${this.aName(pick(b.st.wants))}!`);
    const rich = this.bots.filter(x => x.t).sort((x, y) => y.st.coins - x.st.coins)[0]; if (rich && rich !== b) L.push(`${rich.def.name} has ${C(rich.st.coins)}. Imagine that.`);
    return L.length ? pick(L) : 'Quiet day at the market.';
  }
  // who is here, what they do and what they are looking for (sent to the players)
  roster(){ return this.here().map(b => ({key:b.key, uid:b.t ? b.t.uid : 0, name:b.def.name, style:b.def.style, blurb:b.def.blurb, skin:b.def.skin, stall:b.stall, wants:b.st.wants.slice(), stock:b.items(), gems:b.st.gems, away:b.t ? 0 : 1})); }
  step(dt){
    this.time += dt;
    for (const L of this.room.listings.values()) if (L.seenAt === undefined) L.seenAt = this.time;
    for (const b of this.bots) { try { b.step(); } catch (e) { if (this.time > (this.quietUntil || 0)) { this.quietUntil = this.time + 60; console.error('Trader bot problem (' + b.def.id + '):', e); } b.act = null; b.dealAct = null; b.nextThink = this.time + 3; } }
    if (this.time >= this.rotaAt) { this.rotaAt = this.time + 2.5; this.rota(); }
    if (this.time >= this.payAt) { this.payAt = this.time + 60; this.fit(); for (const b of this.bots) this.pay(b, 1); }
    if (this.time >= this.settleAt) { this.settleAt = this.time + 60; this.brain.settle(); this.ctx.changed(); }
    if (this.rosterDirty && this.time >= this.rosterAt) { this.rosterDirty = false; this.rosterAt = this.time + 1; this.ctx.sendRoster(this); }
  }
}
module.exports = {Brain, Crew, DEFS};
