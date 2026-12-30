// Server chat: cleans what people type. Swear words become ***, and links, emails and phone numbers are hidden.
const MAX = 120;
// found anywhere inside a word
const ANYWHERE = ['fuck', 'fuk', 'fck', 'bitch', 'nigg', 'faggot', 'asshole', 'arsehole', 'motherf', 'wank', 'porn', 'dildo', 'bastard', 'whore', 'rapist', 'jerkoff', 'blowjob', 'handjob', 'bullshit', 'dumbass', 'jackass', 'pedophil', 'paedophil'];
// only as a whole word (they also hide inside normal words)
const WHOLE = new Set(['shit', 'shits', 'shitty', 'shitter', 'shithead', 'cunt', 'cunts', 'dick', 'dicks', 'dickhead', 'cock', 'cocks', 'pussy', 'pussies', 'slut', 'sluts', 'slutty', 'fag', 'fags', 'ass', 'asses', 'arse', 'piss', 'pissed', 'prick', 'twat', 'twats', 'penis', 'vagina', 'boob', 'boobs', 'tits', 'titties', 'sex', 'sexy', 'rape', 'raped', 'raping', 'nude', 'nudes', 'horny', 'cum', 'cumming', 'retard', 'retarded', 'retards', 'spic', 'chink', 'kike', 'tranny', 'kys', 'stfu', 'wtf', 'milf', 'hentai', 'nigga', 'nigger', 'negro', 'pedo', 'paedo']);
const LEET = {'0':'o', '1':'i', '3':'e', '4':'a', '5':'s', '7':'t', '8':'b', '@':'a', '$':'s', '!':'i', '|':'i', '+':'t'};
const plain = w => [...w.toLowerCase().normalize('NFKD')].map(c => LEET[c] || c).join('').replace(/[^a-z]/g, '');
const squash = w => w.replace(/(.)\1+/g, '$1');
const SQ = new Set([...WHOLE].map(squash).filter(w => w.length > 3)), SQ_ANY = ANYWHERE.map(squash);
function isBad(word){
  const w = plain(word); if (w.length < 3) return false;
  if (WHOLE.has(w) || ANYWHERE.some(b => w.includes(b))) return true;
  const s = squash(w); if (s === w) return false;   // "shiiiit", "fuuuck"
  return SQ.has(s) || SQ_ANY.some(b => b.length > 3 && s.includes(b));
}
function clean(raw){
  let t = String(raw === undefined || raw === null ? '' : raw).slice(0, 600).normalize('NFC').replace(/[\u0000-\u001f\u007f-\u009f\u00ad\u200b-\u200f\u2028-\u202f\u2060-\u206f\ufeff]/g, ' ')
    .replace(/[\u0300-\u036f\u0489]{2,}/g, '').replace(/\s+/g, ' ').trim();
  t = [...t].slice(0, MAX).join('').replace(/([^\d])\1{7,}/gu, '$1$1$1$1$1').trim();
  let hidden = false; const hide = () => { hidden = true; return '***'; };
  t = t.replace(/\S+@\S+\.\S+/g, hide)                                                                  // email
    .replace(/\b(?:https?:\/\/|www\.)\S+/gi, hide)                                                      // link
    .replace(/\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|gg|io|xyz|tv|co|uk|au|nz|link|site|online|info|shop|ru|ly)\b(?:\/\S*)?/gi, hide)
    .replace(/\+?(?:\(?\d\)?[\s.-]{0,2}){8,14}\d/g, m => /00$/.test(m) ? m : hide());   // phone number (prices like 5,000,000 or 1000000000 stay)
  let words = t.split(' ');
  // letters with spaces between them: "f u c k"
  for (let i = 0; i < words.length; i++) {
    let j = i; while (j < words.length && words[j].length <= 3 && plain(words[j]).length === 1) j++;
    if (j - i >= 3 && isBad(words.slice(i, j).join(''))) words.splice(i, j - i, '***'); else if (j > i) i = j - 1;
  }
  words = words.map(w => isBad(w) ? '***' : w);
  return {text:words.join(' '), hidden};
}
module.exports = {clean, MAX};
