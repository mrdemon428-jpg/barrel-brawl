// ======================================================================
//  REAL MONEY SHOP  (EXP and coins, paid by card on Stripe's own page)
//  - The game never sees a card number: players pay on checkout.stripe.com.
//  - The page only ever says WHICH pack. Prices and amounts come from PACKS in core.js, on the server.
//  - Nothing is handed over until Stripe itself tells this server that the payment went through. Orders wait
//    in the player's account (a.orders), so a crash, a restart or closing the game can't lose a paid order:
//    it is checked again as soon as they are back.
//  - STRIPE_KEY in .env turns it on. A test key (sk_test_...) opens the shop for the admin only.
// ======================================================================
const KEY = (process.env.STRIPE_KEY || '').trim();
const MODE = /^(sk|rk)_live_\w{10,}$/.test(KEY) ? 'live' : /^(sk|rk)_test_\w{10,}$/.test(KEY) ? 'test' : 'off';
// automatic tests may point this at a pretend Stripe, but only on this same computer
const API = /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(process.env.STRIPE_TEST_API || '') ? process.env.STRIPE_TEST_API : 'https://api.stripe.com';
if (KEY && MODE === 'off') console.warn('STRIPE_KEY does not look like a Stripe secret key (sk_live_... or sk_test_...): the shop stays closed.');

// which edition of Stripe's rules this code is written for: without it, a change on their side can close the shop overnight
const VERSION = '2026-09-30.endive';
async function stripe(method, path, form, idem){
  const h = {Authorization:'Bearer ' + KEY, 'Stripe-Version':VERSION};
  if (form) h['Content-Type'] = 'application/x-www-form-urlencoded';
  if (idem) h['Idempotency-Key'] = idem;
  const r = await fetch(API + '/v1/' + path, {method, headers:h, body:form ? new URLSearchParams(form).toString() : undefined, signal:AbortSignal.timeout(12000)});
  let j = null; try { j = await r.json(); } catch (e) {}
  if (!r.ok || !j) { const e = new Error((j && j.error && j.error.message) || 'Stripe answered ' + r.status); e.code = j && j.error && j.error.code; throw e; }
  return j;
}
// the name players know the game by (Tank Dev > Website), so buyers recognise what they are paying for
const gameName = s => { s = String(s || '').trim() || 'Tank Evolution'; return s === s.toLowerCase() ? s.replace(/(^|\s)\S/g, x => x.toUpperCase()) : s; };
// a payment page for one pack: {id, url}
function checkout(pack, key, name, base, idem, game){
  return stripe('POST', 'checkout/sessions', {
    mode:'payment', 'allowed_payment_method_types[0]':'card',
    'line_items[0][quantity]':1, 'line_items[0][price_data][currency]':'usd', 'line_items[0][price_data][unit_amount]':pack.cents,
    'line_items[0][price_data][product_data][name]':pack.name + ' for @' + name + ' in ' + gameName(game),
    client_reference_id:key, 'metadata[acct]':key, 'metadata[pack]':pack.id,
    expires_at:Math.floor(Date.now() / 1000) + 32 * 60,
    success_url:base + '/paid', cancel_url:base + '/paid?no=1',
  }, idem);
}
// 'paid', 'gone' (never paid, and can't be any more) or 'wait'
async function status(o, key){
  let s;
  try { s = await stripe('GET', 'checkout/sessions/' + encodeURIComponent(o.id)); }
  catch (e) { if (e.code === 'resource_missing') return 'gone'; throw e; }
  if (s.payment_status === 'paid') {
    if (s.id === o.id && s.metadata && s.metadata.acct === key && s.metadata.pack === o.pack && s.currency === 'usd' && s.amount_total >= o.cents) return 'paid';
    console.error('Shop: PAID ORDER DOES NOT MATCH, look it up on Stripe: ' + o.id + ' @' + key); return 'gone';
  }
  return s.status === 'expired' ? 'gone' : 'wait';
}
const page = (no, game) => `<!DOCTYPE html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${gameName(game).replace(/[&<>]/g, x => '&#' + x.charCodeAt(0) + ';')}</title><body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#2c3440;color:#fff;font:700 20px/1.5 'Segoe UI',Arial,sans-serif;text-align:center"><div style="padding:24px;max-width:460px"><div style="font-size:64px">${no ? '↩️' : '✅'}</div><h1 style="margin:0 0 8px">${no ? 'Nothing was bought' : 'Thank you!'}</h1><p>${no ? 'You were not charged.' : 'Your stuff is added to your account in a few seconds.'}</p><p>Close this tab and go back to the game.</p></div></body></html>`;
module.exports = {MODE, checkout, status, page};
