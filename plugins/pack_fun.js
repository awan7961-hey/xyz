// plugins/pack_fun.js — MASTER FILE (fun + games + reactions + images + utils + info)
'use strict';

const { cmd } = require('../cmd');
const crypto = require('crypto');
const dl = require('../lib/downloader');
const media = require('../lib/downloader').media;

const pick = (a) => a[crypto.randomInt(a.length)];
const gen = (pattern, desc, fn, alias = [], category = 'fun') =>
  cmd({ pattern, alias, desc, category, filename: __filename }, async (c, mk, m, ctx) => {
    const out = await fn(ctx);
    if (out) return ctx.reply(String(out));
  });

// ═══════════════════════════════════════════════════════════════════════════
// 🎮 GAMES
// ═══════════════════════════════════════════════════════════════════════════

gen('coin', 'Sikka uchhalo', () => `🪙 *${pick(['Heads', 'Tails'])}*`, ['flip', 'toss']);

gen('dice', 'Dice roll (.dice 2)', ({ args }) => {
  const n = Math.max(1, Math.min(parseInt(args?.[0], 10) || 1, 10));
  const r = Array.from({ length: n }, () => crypto.randomInt(1, 7));
  const total = r.reduce((a, b) => a + b, 0);
  return `🎲 *${r.join(' + ')}* = *${total}*`;
});

gen('8ball', 'Magic 8 ball', ({ text, usage }) =>
  text
    ? `🎱 *Sawal:* ${text}\n*Jawab:* ${pick([
        'Haan bilkul ✅', 'Pakka ho jayega 💯', 'Shayad 🤔', 'Dobara poocho 🔄',
        'Nahi ❌', 'Bilkul nahi 🚫', 'Aasaar acche hain ✨', 'Mushkil hai 😬',
        'Pehle sochlo 🧠', 'Insha Allah 🤲',
      ])}`
    : usage?.('8ball kya main pass hounga?'), ['eightball']);

gen('choose', 'Choose: .choose chai | coffee', ({ text, usage }) => {
  const o = (text || '').split(/[|,]/).map((s) => s.trim()).filter(Boolean);
  return o.length < 2 ? usage?.('choose chai | coffee | juice') : `🤔 *Options:* ${o.join(' | ')}\n*Mera vote:* *${pick(o)}*`;
}, ['pickone']);

gen('ship', 'Ship: .ship ali & sara', ({ text, usage }) => {
  if (!text) return usage?.('ship ali & sara');
  const h = crypto.createHash('md5').update(String(text).toLowerCase()).digest()[0];
  const n = Math.round((h / 255) * 100);
  const bar = '█'.repeat(Math.round(n / 10)) + '░'.repeat(10 - Math.round(n / 10));
  const emoji = n > 80 ? '💞' : n > 60 ? '💖' : n > 40 ? '💛' : n > 20 ? '💔' : '🥀';
  return `💞 *${text}*\nMohabbat: *${n}%* ${emoji}\n[${bar}]`;
}, ['love']);

gen('rate', 'Rate: .rate biryani', ({ text }) => {
  const t = text || 'Tum';
  const n = crypto.randomInt(0, 101);
  const bar = '█'.repeat(Math.round(n / 10)) + '░'.repeat(10 - Math.round(n / 10));
  return `⭐ *${t}* — *${n}/100*\n[${bar}]`;
});

gen('roast', 'Roast: .roast <naam>', ({ text, pushname, usage }) => {
  const t = text || pushname;
  if (!t) return usage?.('roast <naam>');
  return `🔥 *${t}*,\n${pick([
    'tumhari speed WiFi se bhi slow hai.',
    'tum wo ho jise Google bhi "did you mean someone else?" kehta hai.',
    'tumhara IQ room temperature se kam hai.',
    'tumhare jokes se zyada log dentist se hanste hain.',
    'tumhari selfie dekh kar camera ne resign de diya.',
    'tumhare pass talent hai — bas wo kisi aur ke pass hai.',
    'tum wo puzzle ho jise koi solve nahi karna chahta.',
    'tumhari personality Windows 95 jaisi hai — purani aur crash hoti hai.',
  ])}`;
});

gen('compliment', 'Taareef: .compliment <naam>', ({ text, pushname, usage }) => {
  const t = text || pushname;
  if (!t) return usage?.('compliment <naam>');
  return `🌟 *${t}*,\n${pick([
    'tum bohat acche insaan ho.',
    'tumhari smile kamaal hai.',
    'tum jahan jate ho raunaq laga dete ho.',
    'tumhari sochh sab se alag hai.',
    'tumhare jaise log duniya me kam hain.',
    'tumhari baatein sun kar acha lagta hai.',
    'tum me leadership hai.',
    'tumhare dil ki koi misaal nahi.',
  ])}`;
});

// ─── Meters ────────────────────────────────────────────────────────────────
const METERS = [
  ['gay', '🏳️‍🌈', 'Gay'], ['cute', '🥰', 'Cute'], ['smart', '🧠', 'Smart'],
  ['handsome', '😎', 'Handsome'], ['beautiful', '🌸', 'Beauty'], ['lucky', '🍀', 'Luck'],
  ['crazy', '🤪', 'Crazy'], ['brave', '🦁', 'Bravery'], ['lazy', '😴', 'Lazy'],
  ['rich', '💰', 'Rich'], ['simp', '🥺', 'Simp'], ['stylish', '💅', 'Style'],
  ['funny', '😂', 'Funny'], ['kind', '💖', 'Kindness'], ['angry', '😡', 'Anger'],
];

for (const [p, e, d] of METERS) {
  gen(`${p}meter`, `${d}-meter`, ({ text, pushname }) => {
    const n = crypto.randomInt(0, 101);
    const bar = '█'.repeat(Math.round(n / 10)) + '░'.repeat(10 - Math.round(n / 10));
    return `${e} *${text || pushname || 'Tum'}* — ${d} meter: *${n}%*\n[${bar}]`;
  });
}

// ═══════════════════════════════════════════════════════════════════════════
// 🎬 REACTIONS — ZAHID MD API
// ═══════════════════════════════════════════════════════════════════════════

const REACTION_API_URL = 'https://zahid-api.vercel.app/api/reaction';
const REACTION_API_KEY = 'ZAHID788';

async function fetchFromZahidReaction(reaction) {
  const endpoint = `${REACTION_API_URL}?action=${encodeURIComponent(reaction)}&key=${encodeURIComponent(REACTION_API_KEY)}`;
  try {
    const res = await dl.client.get(endpoint, { timeout: 10000 });
    const data = res?.data ?? res;
    if (!data || data.status === false) return null;
    return data.result?.url || data.url || null;
  } catch (e) {
    console.error(`[reaction:${reaction}] API error:`, e.message);
    return null;
  }
}

const REACT = [
  'hug', 'kiss', 'pat', 'slap', 'cry', 'sleep', 'bite', 'poke', 'tickle', 'highfive',
  'wink', 'dance', 'cuddle', 'smile', 'blush', 'wave', 'kill', 'lick', 'nom',   // 'kick' hataya: group wala .kick pehle load hota tha, ye ignore ho raha tha
  'bonk', 'yeet', 'happy', 'punch', 'shoot', 'shrug', 'stare', 'think', 'thumbsup', 'nod',
];

for (const r of REACT) {
  cmd({
    pattern: r,
    desc: `Anime ${r} reaction GIF`,
    category: 'reactions',
    filename: __filename,
  }, async (c, mk, m, ctx) => {
    try {
      const url = await fetchFromZahidReaction(r);
      if (!url) return ctx.reply(`❌ *${r}* reaction abhi available nahi hai.`);

      const buf = await dl.fetchBuffer(url);
      const prepared = await media.prepareVideo(buf);
      const videoBuf = Buffer.isBuffer(prepared) ? prepared : (prepared?.buffer || buf);
      const who = ctx.getTarget?.();
      const mentionTag = typeof who === 'string' ? `@${who.split('@')[0]}` : null;

      await ctx.sock.sendMessage(ctx.jid, {
        video: videoBuf,
        gifPlayback: true,
        caption: mentionTag ? `*${r.toUpperCase()}* → ${mentionTag}` : `*${r.toUpperCase()}*`,
        mentions: who ? [who] : [],
      }, { quoted: ctx.msg });

    } catch (e) {
      console.error(`Reaction ${r} failed:`, e.message);
      ctx.reply(`❌ *${r}* GIF laane me masla hua. Dobara try karo.`);
    }
  });
}

// ═══════════════════════════════════════════════════════════════════════════
// 🖼️ IMAGES — multi-source fallback
// ═══════════════════════════════════════════════════════════════════════════

async function tryUrls(fetchers) {
  for (const fn of fetchers) {
    try {
      const url = await fn();
      if (url && typeof url === 'string' && /^https?:\/\//.test(url)) return url;
    } catch { /* next */ }
  }
  return null;
}

const img = (pattern, desc, getUrl, alias = []) =>
  cmd({ pattern, alias, desc, category: 'images', filename: __filename }, async (c, mk, m, ctx) => {
    try {
      const url = await getUrl(ctx);
      if (!url) return ctx.reply(`❌ *${pattern}* image abhi available nahi. Thodi der baad try karo.`);

      const buf = await dl.fetchBuffer(url);
      if (!buf || !buf.length) return ctx.reply(`❌ *${pattern}* image download nahi hui.`);

      const caption = `📷 *${desc}*`;
      if (typeof ctx.sendImage === 'function') return ctx.sendImage(buf, caption);
      await ctx.sock.sendMessage(ctx.jid, { image: buf, caption }, { quoted: ctx.msg });
    } catch (e) {
      console.error(`Image ${pattern} failed:`, e.message);
      ctx.reply(`❌ *${pattern}* image abhi available nahi.`);
    }
  });

const J = async (u) => (await dl.client.get(u, { timeout: 10000, headers: { 'user-agent': 'Mozilla/5.0' } })).data;

img('cat', 'Random Cat', () => tryUrls([
  async () => (await J('https://api.thecatapi.com/v1/images/search'))[0]?.url,
  async () => (await J('https://some-random-api.com/animal/cat')).image,
]), ['meow']);

img('dog', 'Random Dog', () => tryUrls([
  async () => (await J('https://dog.ceo/api/breeds/image/random')).message,
  async () => (await J('https://some-random-api.com/animal/dog')).image,
]), ['woof']);

img('fox', 'Random Fox', () => tryUrls([
  async () => (await J('https://randomfox.ca/floof/')).image,
  async () => (await J('https://some-random-api.com/animal/fox')).image,
]));

img('panda', 'Random Panda', () => tryUrls([
  async () => (await J('https://some-random-api.com/animal/panda')).image,
]));

img('bird', 'Random Bird', () => tryUrls([
  async () => (await J('https://some-random-api.com/animal/bird')).image,
]));

img('meme', 'Random Meme', () => tryUrls([
  async () => (await J('https://meme-api.com/gimme')).url,
  async () => (await J('https://api.imgflip.com/get_memes')).data?.memes?.[0]?.url,
]), ['memes']);

// ═══════════════════════════════════════════════════════════════════════════
// 🔐 PASSWORD GENERATOR
// ═══════════════════════════════════════════════════════════════════════════

const PWD_LOWER = 'abcdefghijkmnopqrstuvwxyz';
const PWD_UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const PWD_DIGITS = '23456789';
const PWD_SYMBOLS = '!@#$%^&*()-_=+[]{};:,.?';
const PWD_ALL = PWD_LOWER + PWD_UPPER + PWD_DIGITS + PWD_SYMBOLS;
const randChar = (s) => s[crypto.randomInt(s.length)];

cmd({
  pattern: 'password',
  desc: 'Password generator: .password 16',
  category: 'utils',
  filename: __filename,
}, async (c, mk, m, ctx) => {
  const arg = (ctx.text || ctx.args?.[0] || '').trim();
  const len = parseInt(arg, 10);
  const finalLen = Number.isFinite(len) && len > 0 ? Math.min(len, 128) : 16;

  if (len && (len < 4 || len > 128)) {
    return ctx.reply('❌ Length 4 se 128 ke darmiyan honi chahiye.\nExample: `.password 16`');
  }

  const chars = [];
  if (finalLen >= 4) {
    chars.push(randChar(PWD_LOWER), randChar(PWD_UPPER), randChar(PWD_DIGITS), randChar(PWD_SYMBOLS));
  }
  while (chars.length < finalLen) chars.push(randChar(PWD_ALL));

  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  const password = chars.join('');

  return ctx.reply(
    `🔐 *Password Generated*\n\n` +
    `\`\`\`${password}\`\`\`\n\n` +
    `📏 Length: *${finalLen}*\n` +
    `_Kisi ko na batao — copy karke safe jaga rakho._`
  );
});

// ═══════════════════════════════════════════════════════════════════════════
// 💰 ZAKAT CALCULATOR
// ═══════════════════════════════════════════════════════════════════════════

cmd({
  pattern: 'zakat',
  desc: '2.5% zakat calculator: .zakat 500000',
  category: 'utils',
  filename: __filename,
}, async (c, mk, m, ctx) => {
  const raw = (ctx.text || '').replace(/[,\s]/g, '');
  const amount = Number(raw);
  if (!amount || amount <= 0) {
    return ctx.reply('Usage: `.zakat <amount>`\nExample: `.zakat 500000`\n_Calculates 2.5% on your zakatable wealth._');
  }
  const zakat = amount * 0.025;
  const fmt = (n) => n.toLocaleString('en-PK', { maximumFractionDigits: 2 });
  return ctx.reply(
    `💰 *Zakat Calculation*\n\n` +
    `Wealth: Rs ${fmt(amount)}\n` +
    `Zakat (2.5%): *Rs ${fmt(zakat)}*\n\n` +
    `_Payable on wealth held for one lunar year above nisab._`
  );
});

// ═══════════════════════════════════════════════════════════════════════════
// ⏰ WORLD CLOCK
// ═══════════════════════════════════════════════════════════════════════════

const ZONES = {
  lahore: 'Asia/Karachi', karachi: 'Asia/Karachi', islamabad: 'Asia/Karachi',
  peshawar: 'Asia/Karachi', quetta: 'Asia/Karachi', multan: 'Asia/Karachi',
  faisalabad: 'Asia/Karachi', rawalpindi: 'Asia/Karachi',
  dubai: 'Asia/Dubai', abudhabi: 'Asia/Dubai', sharjah: 'Asia/Dubai',
  doha: 'Asia/Qatar', riyadh: 'Asia/Riyadh', jeddah: 'Asia/Riyadh',
  makkah: 'Asia/Riyadh', mecca: 'Asia/Riyadh', madinah: 'Asia/Riyadh',
  kuwait: 'Asia/Kuwait', bahrain: 'Asia/Bahrain', muscat: 'Asia/Muscat',
  london: 'Europe/London', paris: 'Europe/Paris', berlin: 'Europe/Berlin',
  madrid: 'Europe/Madrid', rome: 'Europe/Rome', moscow: 'Europe/Moscow',
  istanbul: 'Europe/Istanbul', delhi: 'Asia/Kolkata', mumbai: 'Asia/Kolkata',
  kolkata: 'Asia/Kolkata', dhaka: 'Asia/Dhaka', kathmandu: 'Asia/Kathmandu',
  beijing: 'Asia/Shanghai', shanghai: 'Asia/Shanghai', tokyo: 'Asia/Tokyo',
  seoul: 'Asia/Seoul', singapore: 'Asia/Singapore', kualalumpur: 'Asia/Kuala_Lumpur',
  jakarta: 'Asia/Jakarta', bangkok: 'Asia/Bangkok', sydney: 'Australia/Sydney',
  melbourne: 'Australia/Melbourne', auckland: 'Pacific/Auckland',
  newyork: 'America/New_York', toronto: 'America/Toronto', chicago: 'America/Chicago',
  losangeles: 'America/Los_Angeles', sanfrancisco: 'America/Los_Angeles',
  vancouver: 'America/Vancouver',
};

const fmt12 = (h, mm) => {
  const ap = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(mm).padStart(2, '0')} ${ap}`;
};

cmd({
  pattern: 'time',
  desc: 'World clock: .time dubai',
  category: 'utils',
  filename: __filename,
}, async (c, mk, m, ctx) => {
  const args = ctx.text ? ctx.text.trim().split(/\s+/) : [];
  if (!args.length) {
    const t = new Date();
    const local = `${fmt12(t.getHours(), t.getMinutes())}\n_${t.toLocaleDateString('en-PK', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' })}_\n\nTry \`.time dubai\` for another city.`;
    return ctx.reply(`⏰ *Local time:* ${local}`);
  }
  const key = args.join('').toLowerCase().replace(/\s+/g, '');
  const zone = ZONES[key];
  if (!zone) return ctx.reply(`❌ Unknown city "${args.join(' ')}". Try: lahore, dubai, london, newyork, tokyo…`);
  try {
    const { data } = await dl.client.get(
      `https://timeapi.io/api/time/current/zone?timeZone=${encodeURIComponent(zone)}`,
      { timeout: 10000 }
    );
    if (!data || !data.hour) throw new Error('bad response');
    const city = args.join(' ').replace(/^\w/, (ch) => ch.toUpperCase());
    return ctx.reply(
      `⏰ *${city}*\n\n🕐 ${fmt12(data.hour, data.minute)}\n_${data.dayOfWeek}, ${data.day}/${data.month}/${data.year}_`
    );
  } catch (e) {
    console.error('time api failed:', e.message);
    return ctx.reply('❌ Could not fetch time — please retry shortly.');
  }
});

// ═══════════════════════════════════════════════════════════════════════════
// 📏 UNIT CONVERTER
// ═══════════════════════════════════════════════════════════════════════════

const LENGTH = { mm: 0.001, cm: 0.01, m: 1, km: 1000, inch: 0.0254, in: 0.0254, ft: 0.3048, feet: 0.3048, yard: 0.9144, yd: 0.9144, mile: 1609.344, miles: 1609.344 };
const WEIGHT = { mg: 0.001, g: 1, gram: 1, grams: 1, kg: 1000, ton: 1000000, tonne: 1000000, oz: 28.3495, lb: 453.592, lbs: 453.592, pound: 453.592, pounds: 453.592, tola: 11.6638, ser: 933.1, maund: 37324 };
const TEMP = { c: true, celsius: true, f: true, fahrenheit: true, k: true, kelvin: true };
const toC = (v, u) => {
  u = u.toLowerCase();
  if (u === 'c' || u === 'celsius') return v;
  if (u === 'f' || u === 'fahrenheit') return (v - 32) * 5 / 9;
  if (u === 'k' || u === 'kelvin') return v - 273.15;
  return null;
};
const fromC = (v, u) => {
  u = u.toLowerCase();
  if (u === 'c' || u === 'celsius') return v;
  if (u === 'f' || u === 'fahrenheit') return v * 9 / 5 + 32;
  if (u === 'k' || u === 'kelvin') return v + 273.15;
  return null;
};
const fmtNum = (n) => String(parseFloat(n.toFixed(4)));

cmd({
  pattern: 'unit',
  desc: 'Unit converter: .unit 10 km to miles',
  category: 'utils',
  filename: __filename,
}, async (c, mk, m, ctx) => {
  if (!ctx.text) {
    return ctx.reply(
      'Usage: `.unit <value> <from> to <to>`\n' +
      'Example: `.unit 10 km to miles`\n' +
      'Length: mm, cm, m, km, inch, ft, yard, mile\n' +
      'Weight: g, kg, oz, lb, tola, maund\n' +
      'Temp: C, F, K'
    );
  }
  const raw = ctx.text.toLowerCase();
  let val, from, to;
  const m1 = raw.match(/([\d.]+)\s+([a-z]+)\s+to\s+([a-z]+)/);
  if (m1) { val = parseFloat(m1[1]); from = m1[2]; to = m1[3]; }
  else {
    const m2 = raw.match(/([\d.]+)\s+([a-z]+)\s+([a-z]+)/);
    if (m2) { val = parseFloat(m2[1]); from = m2[2]; to = m2[3]; }
  }
  if (!val || !from || !to) return ctx.reply('❌ Try: `.unit 10 km to miles`');

  let result;
  if (TEMP[from] && TEMP[to]) {
    const c = toC(val, from);
    result = c != null ? fromC(c, to) : null;
  } else if (LENGTH[from] && LENGTH[to]) result = val * LENGTH[from] / LENGTH[to];
  else if (WEIGHT[from] && WEIGHT[to]) result = val * WEIGHT[from] / WEIGHT[to];
  else return ctx.reply(`❌ Can't convert ${from} to ${to}.`);

  if (result == null || isNaN(result)) return ctx.reply('❌ Conversion failed.');
  return ctx.reply(`📏 *${fmtNum(val)} ${from}* = *${fmtNum(result)} ${to}*`);
});

// ═══════════════════════════════════════════════════════════════════════════
// 🎂 AGE CALCULATOR
// ═══════════════════════════════════════════════════════════════════════════

const daysIn = (month, year) => {
  const dim = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (month === 2) {
    const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
    return leap ? 29 : 28;
  }
  return dim[month - 1];
};

cmd({
  pattern: 'age',
  desc: 'Age calculator: .age 1998-03-15',
  category: 'utils',
  filename: __filename,
}, async (c, mk, m, ctx) => {
  if (!ctx.text) return ctx.reply('Usage: `.age <YYYY-MM-DD>`\nExample: `.age 1998-03-15`');
  const match = ctx.text.trim().match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (!match) return ctx.reply('❌ Use format YYYY-MM-DD. Example: `.age 1998-03-15`');
  const y = parseInt(match[1], 10);
  const mo = parseInt(match[2], 10);
  const d = parseInt(match[3], 10);
  if (mo < 1 || mo > 12 || d < 1 || d > daysIn(mo, y)) return ctx.reply('❌ Invalid date. Example: `.age 1998-03-15`');
  const now = new Date();
  const ty = now.getFullYear(), tm = now.getMonth() + 1, td = now.getDate();
  if (y > ty || (y === ty && (mo > tm || (mo === tm && d > td)))) return ctx.reply('❌ That date is in the future!');
  let years = ty - y, months = tm - mo, days = td - d;
  if (days < 0) {
    months -= 1;
    let pm = tm - 1, py = ty;
    if (pm < 1) { pm = 12; py -= 1; }
    days += daysIn(pm, py);
  }
  if (months < 0) { years -= 1; months += 12; }
  const birth = new Date(y, mo - 1, d, 12, 0, 0);
  const totalDays = Math.floor((Date.now() - birth.getTime()) / 86400000);
  let nbYear = ty;
  if (mo < tm || (mo === tm && d <= td)) nbYear = ty + 1;
  const nextBday = new Date(nbYear, mo - 1, d, 12, 0, 0);
  const toBday = Math.floor((nextBday.getTime() - Date.now()) / 86400000);
  let out = `🎂 *Age*\n\n*${years}* years, *${months}* months, *${days}* days\n_That's ${totalDays} days alive!_`;
  if (toBday >= 0) out += `\n🎉 Next birthday in *${toBday}* days`;
  return ctx.reply(out);
});

// ═══════════════════════════════════════════════════════════════════════════
// 🎨 EMOJI MIX (Google Emoji Kitchen — offline CDN)
// ═══════════════════════════════════════════════════════════════════════════

const EK_BASE = 'https://www.gstatic.com/android/keyboard/emojikitchen';

const EK_E = ["2615","2648","2649","2650","2651","2652","2653","2753","2757","1fa84","1f600","1f603","1f604","1f601","1f606","1f605","1f602","1f923","1f62d","1f609","1f617","1f619","1f61a","1f618","1f970","1f60d","1f929","1f973","1f643","1f642","1f972","1f979","1f60b","1f61b","1f61d","1f61c","1f92a","1f607","1f60a","NaN","1f60f","1f60c","1f614","1f611","1f610","1f636","1fae1","1f914","1f92b","1fae2","1f92d","1f971","1f917","1fae3","1f631","1f928","1f9d0","1f612","1f644","NaN","1f624","1f620","1f621","1f92c","1f97a","1f61f","1f625","1f622","NaN","1f641","1fae4","1f615","1f910","1f630","1f628","1f627","1f626","1f62e","1f62f","1f632","1f633","1f92f","1f62c","1f613","1f61e","1f616","1f623","1f629","1f62b","1f635","1fae5","1f634","1f62a","1f924","1f31c","1f31a","1f31d","1f31e","1fae0","NaN","1f974","1f975","1f976","1f922","1f92e","1f927","1f912","1f915","1f637","1f920","1f911","1f60e","1f913","1f978","1f925","1f921","1f47b","1f4a9","1f47d","1f47e","1f916","1f383","1f608","1f47f","1f525","1f4ab","2b50","1f31f","1f4a5","1f4af","NaN","1f38a","1fa77","1f49a","1fa75","1f90e","1fa76","1f5a4","NaN","1f498","1f49d","1f496","1f497","1f493","1f49e","1f495","1f48c","NaN","NaN","1f494","1f48b","1fac2","1f9e0","1f9a0","1f9b4","1f480","NaN","1fae6","1f44d","1f937","1fa82","1f490","1f339","1f33a","1f337","1f338","1fab7","1f4ae","NaN","1fabb","1f33c","1f344","1f33e","1f33f","1f335","1f332","1fab5","1faa8","26c4","1f30a","1f300","NaN","1f30b","1f304","NaN","NaN","NaN","1f308","1f30d","1f648","1f435","1f981","1f42f","1f431","1f436","1f43a","1f43b","1f428","1f43c","1f42d","1f430","1f98a","1f99d","1f42e","1f437","1f984","1f422","1f438","1f429","1f410","1f98c","1f999","1f9a5","1f994","1f987","1f989","1f426","1f414","1fabf","NaN","1f427","1f988","1f433","1f41f","1f99e","1f980","1f419","1fab8","1f982","NaN","1f41a","1f40c","1fab2","1fab3","1f41d","1f41e","1f353","1f352","1f34e","1f349","1f34a","1f96d","1f34d","1f34c","1f34b","1f348","1f95d","1f345","NaN","1f9c5","1f33d","1f966","1f952","1f96c","1f951","1f9c4","1f954","1f330","1f95c","1f35e","1fad3","1f95e","1f9c0","1f953","1f969","1f32d","1f96a","1f968","1f32e","1f32f","1f96b","1f35c","1f363","1f364","1f35a","1f371","1f95f","1f359","1f358","1f365","1f960","1f382","1f9c1","1f36c","1f36a","1f9c2","1f9ca","1f9c3","NaN","1f6d1","1f6a8","26fd","1f6df","1f697","1f69a","1f69c","1f695","1f68c","1f6f6","1f6f8","NaN","1f3a0","1f3aa","NaN","1f307","1f9f3","1f388","1f381","1f386","1faa9","1f947","1f948","1f949","1f3c6","26bd","26be","1f94e","1f3c0","1f3d0","1f3c8","1f3c9","1f945","1f94c","1f3bf","1f6fc","1f94f","1f3a3","1f94b","1f94a","1f3b1","1f3b3","1fa80","1f9e9","1f3ae","1f3b2","1f3b0","1f004","1f0cf","NaN","1f3a8","NaN","1faa1","1f9f5","1f9f6","1f3b9","1f3a4","1f3a7","NaN","NaN","1f3ac","NaN","1f4df","1f4e0","1faab","1f4be","1f4bf","1f4bb","NaN","1f4a1","1f9fc","1f451","1f48d","1f48e","NaN","1f9ec","NaN","1f4cf","NaN","1f4da","NaN","1f4ca","1f4c8","1f4c9","NaN","1f4f0","1f4e6","NaN","NaN","23f0","1f52e","1f3fa","1faa4","1f198","1f4f4","NaN","1f195","1f193","1f199","1f197","1f192","NaN","1f4ac","1f40d","1f40e","1f463","NaN","26c5","NaN","1f30c","1f37c","1f409","231a","1f962","1f6a6","1f6b2","1f682","NaN","26f3","1f3af","NaN","1f455","1f460","1f45f","1f9ea","1fa7a","NaN","1f514","1f3b6","NaN","NaN","NaN","1f440","1fab9","NaN","NaN","1f9a9","1f355","1f5fc","1fa98","NaN","1f3a2","1f3a1","1f3e0","1f3be","1f3cf","NaN","1fa70","1f3ad","1f50b","1f393","NaN","NaN","NaN","NaN","NaN","NaN","1f940","1f342","1f331","1f98b","1fad5","1f6f9","1f4f1","1f9f2","1f50e","NaN","1fae9","1f44a","1f64c","1f64f","1faf5","1f680","1f4f7","1f9f1","NaN","NaN","1f377","1f99a","1f9a8","264a","264b","264c","264d","264e","264f","26ce","1fa94","1f512","2705","1fae7","1f3f8","1fa90","1f6d2","NaN","1f343","1f333","1f373","1f37e","1f6f4","1fa87","1f9e6","1faad","1fadb","1f362","1f361","1f3d1","1f9ff","NaN","1f9e1","1f49b","1f499","1f49c","1f90d","1f4aa","NaN","1f4fa","NaN","NaN","1f457","23f3","1f479","NaN","NaN","NaN","NaN","1fa81","1f4b8","2693","NaN","NaN","1fac0","1fac1","1fa78","1f9b7","1f33b","1f341","1f340","1fab4","1f334","1f4a7","26a1","1f9aa","1f997","1f43e","1f350","1fad2","1fad0","1f347","1f965","1fada","1f955","1f360","1fad1","1fad8","1f950","1f96f","1f9c7","1f357","1f356","1f354","1f35f","1fad4","1f959","1f9c6","1f958","1f35d","1f963","1f372","1f35b","1f367","1f368","1f366","1f967","1f370","1f36e","1f36d","1f36b","1f369","1f36f","1f9c8","1f37f","1f964","1f9cb","1f95b","1f375","1fad6","1f9c9","1f942","1fad7","1f379","1f376","1f6a7","1f5ff","1f3f0","NaN","1f380","1f94d","1f3d2","1f6f7","1fa83","1f3d3","1f3b7","1f3ba","1f3b8","1fa95","1f3bb","1f941","1fa88","1fa97","NaN","1f50c","NaN","NaN","1f9f9","1f9fa","1f45c","NaN","231b","1f4e3","NaN","1f508","NaN","NaN","NaN","1f47a","1f957","1f52c","1fadc","1fa8f"];

const EK_D = [20201001,20260128,20250130,20240530,20210521,20230301,20260202,20211115,20210218,20230127,20240206,20221107,20230803,20251029,20230216,20240610,20260429,20231113,20220815,20230821,20221101,20241023,20230818,20241021,20220203,20231128,20220406,20230418,20220110,20210831,20230126,20250501,20250430,20220506,20250204,20240715,20250731,20230221,20240214,20230426,20230421,20250519,20230405,20220823,20230118];

const EK_K = ["2615","2648","2649","2650","2651","2652","2653","2693","2705","2753","2757","1f307","1f308","1f30d","1f31c","1f31e","1f31f","1f32a-fe0f","1f32d","1f332","1f335","1f336-fe0f","1f337","1f338","1f33c","1f34b","1f34d","1f353","1f37d-fe0f","1f382","1f383","1f388","1f38a","1f3a7","1f40c","1f410","1f419","1f41d","1f422","1f426","1f428","1f429","1f42d","1f430","1f431","1f435","1f436","1f437","1f43c","1f441-fe0f","1f451","1f47b","1f47d","1f47f","1f480","1f48b","1f48c","1f48e","1f490","1f493","1f494","1f495","1f496","1f497","1f498","1f49d","1f49e","1f4a9","1f4ab","1f4af","1f4f0","1f525","1f52e","1f573-fe0f","1f577-fe0f","1f600","1f601","1f602","1f603","1f604","1f605","1f606","1f607","1f608","1f609","1f60a","1f60b","1f60c","1f60d","1f60e","1f60f","1f610","1f611","1f612","1f613","1f614","1f615","1f616","1f617","1f618","1f619","1f61a","1f61b","1f61c","1f61d","1f61e","1f61f","1f620","1f621","1f622","1f623","1f624","1f625","1f626","1f627","1f628","1f629","1f62a","1f62b","1f62c","1f62d","1f62e-200d-1f4a8","1f62e","1f62f","1f630","1f631","1f632","1f633","1f634","1f635","1f636-200d-1f32b-fe0f","1f636","1f637","1f641","1f642","1f643","1f644","1f648","1f910","1f911","1f912","1f913","1f914","1f915","1f916","1f917","1f920","1f921","1f922","1f923","1f924","1f925","1f927","1f928","1f929","1f92a","1f92b","1f92c","1f92d","1f92e","1f92f","1f937","1f951","1f970","1f971","1f972","1f973","1f974","1f975","1f976","1f978","1f97a","1f981","1f982","1f984","1f987","1f989","1f98c","1f994","1f999","1f9a0","1f9a5","1f9c0","1f9c1","1f9d0","1fa84","2601-fe0f","2639-fe0f","263a-fe0f","2665-fe0f","26c4","2763-fe0f","2764-fe0f-200d-1fa79","2b50","1f30a","1f004","1f0cf","1f192","1f193","1f195","1f197","1f198","1f199","1f300","1f30b","1f30c","1f31a","1f31d","1f321-fe0f","1f329-fe0f","1f32c-fe0f","1f32e","1f32f","1f330","1f331","1f333","1f334","1f339","1f33a","1f33b","1f33d","1f33f","1f340","1f341","1f343","1f344","1f345","1f347","1f348","1f349","1f34a","1f34c","1f350","1f352","1f354","1f356","1f358","1f359","1f35a","1f35b","1f35c","1f35d","1f35e","1f35f","1f360","1f363","1f364","1f365","1f366","1f367","1f368","1f369","1f36a","1f36b","1f36c","1f370","1f371","1f372","1f373","1f375","1f376","1f379","1f37c","1f37f","1f380","1f381","1f393","1f399-fe0f","1f39e-fe0f","1f39f-fe0f","1f3a1","1f3a2","1f3a4","1f3a8","1f3aa","1f3ac","1f3ad","1f3ae","1f3af","1f3b1","1f3b2","1f3b3","1f3b7","1f3b8","1f3b9","1f3ba","1f3bb","1f3be","1f3bf","1f3c0","1f3c6","1f3c8","1f3c9","1f3ce-fe0f","1f3cf","1f3d0","1f3d1","1f3d2","1f3d3","1f3d5-fe0f","1f3d6-fe0f","1f3db-fe0f","1f3dd-fe0f","1f3de-fe0f","1f3df-fe0f","1f3e0","1f3f5-fe0f","1f3f8","1f414","1f41a","1f41e","1f41f","1f427","1f42f","1f433","1f43a","1f43b","1f43e","1f44d","1f460","1f48d","1f499","1f49a","1f49b","1f49c","1f4a5","1f4a7","1f4ac","1f4ae","1f4b8","1f4bb","1f4be","1f4bf","1f4c8","1f4c9","1f4ca","1f4cf","1f4da","1f4df","1f4e0","1f4e3","1f4f1","1f4f4","1f4f7","1f4fa","1f508","1f50b","1f50c","1f50e","1f512","1f514","1f52c","1f54a-fe0f","1f587-fe0f","1f58d-fe0f","1f5a4","1f5a8-fe0f","1f5c3-fe0f","1f5d1-fe0f","1f5dd-fe0f","1f680","1f682","1f68c","1f695","1f697","1f6a8","1f6cb-fe0f","1f6d1","1f6df","1f6e0-fe0f","1f6f6","1f6f7","1f6f8","1f6f9","1f6fc","1f90d","1f90e","1f940","1f941","1f947","1f948","1f949","1f94a","1f94b","1f94c","1f94d","1f94e","1f94f","1f950","1f952","1f953","1f954","1f955","1f957","1f958","1f959","1f95c","1f95d","1f95e","1f960","1f962","1f963","1f964","1f965","1f966","1f967","1f968","1f969","1f96a","1f96b","1f96c","1f96d","1f96f","1f979","1f980","1f988","1f98a","1f98b","1f997","1f99d","1f99e","1f9a9","1f9aa","1f9b4","1f9b7","1f9c2","1f9c4","1f9c5","1f9c6","1f9c7","1f9c9","1f9cb","1f9e0","1f9e1","1f9e6","1f9e9","1f9ea","1f9ec","1f9f2","1f9f3","1f9f5","1f9f6","1f9f9","1f9fc","1f9ff","1fa70","1fa75","1fa76","1fa77","1fa78","1fa7a","1fa80","1fa81","1fa83","1fa90","1fa95","1fa97","1fa98","1faa1","1faa8","1faa9","1faab","1fab2","1fab3","1fab4","1fab5","1fab7","1fab8","1fab9","1fabb","1fabf","1fac0","1fac1","1fac2","1fad0","1fad1","1fad2","1fad3","1fad4","1fad5","1fad8","1fada","1fadb","1fae0","1fae1","1fae2","1fae3","1fae4","1fae5","1fae6","1fae7","2049-fe0f","231b","23f0","23f3","2602-fe0f","2604-fe0f","260e-fe0f","262e-fe0f","262f-fe0f","264a","264b","264c","264d","264e","264f","265f-fe0f","2660-fe0f","267b-fe0f","267e-fe0f","2696-fe0f","26a1","26bd","26be","26c5","26ce","26d3-fe0f","26f3","26f8-fe0f","2702-fe0f","2708-fe0f","270f-fe0f","2712-fe0f","2764-fe0f","1f3b0","1f4a1","1f5ef-fe0f","1f945","26a0-fe0f","1f327-fe0f","1faa4","1f386","1f440","1f47e","1f42e","1f438","1f463","1f33e","26f0-fe0f","1f3d4-fe0f","1f34e","1f357","1f95f","1f362","1f361","1f36e","1f36d","1f36f","1f9c8","1f9c3","1f95b","1fad6","1f942","1f37e","1f377","1f6a7","26fd","1f6a6","1f6f4","1f6b2","1f3cd-fe0f","1f69a","1f69c","1f3a0","1f5fc","1f5ff","1f3f0","1f3da-fe0f","1f6e3-fe0f","1f3a3","1fa87","1fa88","1f6d2","1f6cd-fe0f","1f9f1","1f9fa","1f455","1f457","1f45c","1f45f","2699-fe0f","1f4e6","1f5f3-fe0f","231a","1f570-fe0f","1f3fa","2668-fe0f","2622-fe0f","2623-fe0f","1f479","1f47a","1f5e3-fe0f","1fad7","1fa94","1faad","1f342","a9-fe0f","ae-fe0f","1f3b6","1fa82","1f9ca","1f5bc-fe0f","1f409","1f304","1f40e","1f40d","1f355","1fae9","1f4aa","1f44a","1f64c","1f64f","1faf5","1fadc","1fa8f","1f642-200d-2195-fe0f","1f642-200d-2194-fe0f","1f99a","1f9a8"];

const EK_O = [0,1278,2108,2938,3756,4572,5380,6196,6876,8146,9492,11016,12210,13760,14648,16102,17150,18898,20350,21276,22208,23122,24062,25410,26714,27952,29218,30138,31338,32788,34198,35600,37036,38744,40482,41438,42732,43764,44616,45450,46280,47146,48516,49358,50796,51772,52636,53422,54450,55502,57016,58388,60078,61116,62444,63510,65118,66504,68018,69026,70392,71734,73268,74750,76128,77560,79034,80478,81838,83276,84668,86202,87694,89260,90636,91988,93400,94776,96434,97828,99216,100610,102030,103400,104716,106100,107458,108862,110206,111878,113590,114994,116362,117732,119114,120476,122118,123492,124882,126260,127984,129356,130756,132122,133486,134876,136240,137620,138996,140330,141710,143122,144514,145894,147262,148702,150054,151434,152812,154196,155568,156972,158410,159784,161162,162506,163862,165252,166640,168074,169472,170888,172248,173588,174958,176330,177728,179086,180274,181650,183066,184458,186026,187364,188730,190040,191440,192818,194228,195582,196994,198346,199744,201196,202596,204018,205382,206734,208224,209584,210952,212426,214018,214924,216488,217854,219460,220874,222262,223594,225008,226620,228340,229356,230464,231798,233044,234048,234978,235856,236670,237546,238334,239224,240332,241718,243392,246088,247434,248816,250326,251250,252752,254518,256506,257880,258542,259812,261092,262376,263638,264918,266196,267472,268742,270018,271104,271872,272648,273302,274730,276134,276762,277408,278098,278960,279690,280346,281718,282994,283670,284346,285038,285724,286378,287518,288412,289300,289986,290680,291562,292486,293920,294612,295996,296818,297472,298188,298874,299540,300176,300828,301520,303018,303692,304342,304986,305662,306918,307596,308266,308910,309572,310288,310938,312122,312814,313452,314100,315362,316024,316630,317286,318384,319064,319712,321596,322886,323514,324882,326142,327060,328208,329460,330714,331418,332674,333860,334534,335816,336720,337536,338834,339558,340220,340908,341612,342264,343288,344472,345818,347444,349010,349738,350552,351360,352170,352904,353578,354238,354914,355616,356294,357004,357696,358398,359302,360060,361260,362284,362958,363774,365202,365984,366844,368174,368996,369792,370442,372874,374108,375098,375910,376736,377574,378396,379698,380384,381684,382958,384122,385402,386662,387374,388630,389886,390586,391214,392878,394564,396842,397780,399506,400760,401734,402648,403300,404550,405156,406186,407346,408596,409332,410530,411810,413084,413922,414594,415290,416616,417296,418030,419042,419678,420702,421374,422638,423346,424652,425364,426534,427222,427912,429922,430688,431422,432256,433090,434298,434964,436476,437990,439492,440758,441600,442250,443048,444216,444874,445534,446172,446890,447586,448270,448956,449838,450520,451186,451872,452548,453786,454734,455408,456050,456708,457394,458060,458802,459492,460154,461462,462110,462848,463512,464868,466134,467440,468258,469472,470156,471480,472242,473298,473952,474628,475302,476290,476990,477690,478318,478964,479654,480434,481162,481982,482806,484268,485474,486732,488062,489254,489902,490578,491206,492232,493038,494336,495214,496100,496976,497666,498802,499476,500138,500846,501778,502424,503072,503724,504338,505184,506442,507702,508312,509186,509866,510676,511848,512512,513304,513950,514818,515516,516196,517668,518328,519010,519662,520376,521022,522160,522848,523498,524288,525374,526714,528056,529398,530800,532592,533970,534670,535952,536632,537864,538556,539814,540958,541652,542714,543976,544798,545624,546448,547270,548084,548890,549702,550442,551958,553246,554508,555156,556274,557454,558598,559404,560704,561754,562976,564346,565348,566212,566888,567714,569068,570394,571812,573140,574420,576176,577774,579190,580472,581252,582076,582848,584150,584786,586160,586840,587546,588192,588856,589660,590500,591136,591778,592434,593056,594524,595190,595834,596452,597618,598282,598980,600254,601560,602358,603370,604066,605326,606396,607146,607840,608624,609272,609938,610812,612112,613102,613710,614828,615972,616742,617384,618652,619372,620030,621300,622108,623356,624604,625970,626592,627868,629040,630398,631312,632086,632760,633992,634682,635492,636358,637102,637846,638586,639858,641274,642704,643970,645512,646822,647952,648884,650042,651294,652082,653000,654024,654920,655774,656458,657106,658352,659504,660348,661280];

const cpHex = (cp) => cp.toString(16).toLowerCase();
function emojiToHex(str) {
  if (!str) return null;
  const parts = [...str.trim()].map((ch) => ch.codePointAt(0));
  if (!parts.length) return null;
  const cleaned = parts.filter((cp) => cp !== 0xfe0f);
  if (!cleaned.length) return null;
  return cleaned.map(cpHex).join('-');
}
function findIndexInK(hex) {
  let i = EK_K.indexOf(hex);
  if (i >= 0) return i;
  i = EK_K.indexOf(hex + '-fe0f');
  if (i >= 0) return i;
  return -1;
}
function getBase(hex) {
  const i = findIndexInK(hex);
  if (i < 0) return null;
  return { date: EK_D[Math.floor(i / 2)] ?? 20230801, offsetIdx: i };
}
const buildEkUrl = (date, l, r) => `${EK_BASE}/${date}/emoji_u${l}/u${r}_u${l}.png`;
async function tryFetchUrl(url) {
  try {
    const res = await dl.client.head(url, { timeout: 8000, validateStatus: (s) => s === 200 });
    return res.status === 200 ? url : null;
  } catch { return null; }
}

cmd({
  pattern: 'emojimix',
  desc: 'Mix two emojis: .emojimix 😂+😍',
  category: 'fun',
  filename: __filename,
}, async (c, mk, m, ctx) => {
  const text = (ctx.text || '').trim();
  if (!text) {
    return ctx.reply('🎨 *Emoji Mix*\n\nUsage: `.emojimix 😂+😍`\nYa: `.emojimix 😂 😍`');
  }
  const parts = text.split(/[+\s]+/).filter(Boolean);
  if (parts.length < 2) return ctx.reply('❌ Do emoji do. Example: `.emojimix 😂+😍`');
  const hex1 = emojiToHex(parts[0]);
  const hex2 = emojiToHex(parts[1]);
  if (!hex1 || !hex2) return ctx.reply('❌ Valid emoji do. Example: `.emojimix 😂+😍`');

  const base1 = getBase(hex1);
  const base2 = getBase(hex2);
  const candidates = [];
  if (base1) {
    candidates.push(buildEkUrl(base1.date, hex1, hex2));
    candidates.push(buildEkUrl(base1.date, hex2, hex1));
  }
  if (base2) {
    candidates.push(buildEkUrl(base2.date, hex1, hex2));
    candidates.push(buildEkUrl(base2.date, hex2, hex1));
  }

  let foundUrl = null;
  for (const url of candidates) {
    if (await tryFetchUrl(url)) { foundUrl = url; break; }
  }
  if (!foundUrl) return ctx.reply('❌ Ye combination available nahi. Doosre emoji try karo.');

  try {
    const buf = await dl.fetchBuffer(foundUrl);
    await ctx.sock.sendMessage(ctx.jid, {
      image: buf,
      caption: `🎨 ${parts[0]} + ${parts[1]}`,
    }, { quoted: ctx.msg });
  } catch (e) {
    console.error('emojimix failed:', e.message);
    ctx.reply('❌ Mix laane me masla hua. Dobara try karo.');
  }
});

// ═══════════════════════════════════════════════════════════════════════════
// 🏏 CRICKET SCORES — ESPN Cricinfo
// ═══════════════════════════════════════════════════════════════════════════

const ESPN_API = 'https://hs-consumer-api.espncricinfo.com/v1/pages/matches/current?lang=en&latest=true';

const fmtMatch = (m) => {
  try {
    const teams = (m.teams || []).map((t) => t.team?.longName || t.team?.name || '?');
    const home = teams[0] || '?';
    const away = teams[1] || '?';
    let scoreLine = '';
    const innings = (m.innings || []).slice(-2);
    if (innings.length) {
      scoreLine = '\n   ' + innings.map((i) => {
        const team = i.team?.abbreviation || i.team?.name || '?';
        const runs = i.runs ?? 0;
        const wkts = i.wickets ?? 0;
        const overs = i.overs ?? '0';
        return `\`${team} ${runs}/${wkts} (${overs})\``;
      }).join('  •  ');
    }
    const status = m.statusText || (m.state === 'live' ? '🔴 LIVE' : m.state === 'preview' ? '📅 Upcoming' : '✅ Result');
    return `• *${home}* vs *${away}*${scoreLine}\n   _${status}_`;
  } catch { return '• (parse error)'; }
};

cmd({
  pattern: 'score',
  desc: 'Live cricket scores: .score',
  category: 'info',
  filename: __filename,
}, async (c, mk, m, ctx) => {
  try {
    const { data } = await dl.client.get(ESPN_API, {
      timeout: 12000,
      headers: { 'user-agent': 'Mozilla/5.0' },
    });
    const matches = data?.content?.matches || [];
    if (!matches.length) return ctx.reply('❌ Abhi koi cricket match nahi mila.');

    const live = matches.filter((x) => x.state === 'live');
    const upcoming = matches.filter((x) => x.state === 'preview');
    const finished = matches.filter((x) => x.state === 'post');

    const lines = ['🏏 *Cricket Scores*\n'];
    if (live.length) {
      lines.push('🔴 *LIVE NOW*');
      live.slice(0, 5).forEach((mt) => lines.push(fmtMatch(mt)));
      lines.push('');
    }
    if (upcoming.length) {
      lines.push('📅 *Upcoming*');
      upcoming.slice(0, 5).forEach((mt) => lines.push(fmtMatch(mt)));
      lines.push('');
    }
    if (finished.length) {
      lines.push('✅ *Recent Results*');
      finished.slice(0, 5).forEach((mt) => lines.push(fmtMatch(mt)));
    }
    lines.push('\n_via ESPNcricinfo_');
    return ctx.reply(lines.join('\n'));
  } catch (e) {
    console.error('cricket api failed:', e.message);
    return ctx.reply('❌ Cricket scores laane me masla hua. Thodi der baad try karo.');
  }
});

// ═══════════════════════════════════════════════════════════════════════════
// 🔍 MESSAGE INSPECTOR (safe alternative to .crm)
// ═══════════════════════════════════════════════════════════════════════════

const unwrapMsg = (content) => {
  if (!content || typeof content !== 'object') return content;
  const keys = ['ephemeralMessage', 'viewOnceMessage', 'viewOnceMessageV2', 'viewOnceMessageV2Extension', 'documentWithCaptionMessage'];
  for (const k of keys) if (content[k]?.message) return unwrapMsg(content[k].message);
  return content;
};

const previewMsg = (val, depth = 0) => {
  if (depth > 3) return '[…]';
  if (val == null) return 'null';
  if (Buffer.isBuffer(val)) return `[Buffer ${val.length}b]`;
  if (typeof val === 'string') return val.length > 60 ? JSON.stringify(val.slice(0, 60) + '…') : JSON.stringify(val);
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  if (Array.isArray(val)) return '[' + val.slice(0, 3).map((v) => previewMsg(v, depth + 1)).join(', ') + (val.length > 3 ? ', …' : '') + ']';
  if (typeof val === 'object') {
    const ks = Object.keys(val).slice(0, 8);
    return '{\n' + ks.map((k) => `  ${k}: ${previewMsg(val[k], depth + 1)}`).join(',\n') + (Object.keys(val).length > 8 ? ',\n  …' : '') + '\n}';
  }
  return String(val);
};

cmd({
  pattern: 'msgjson',
  desc: 'Inspect replied message structure (safe, no relay)',
  category: 'info',
  filename: __filename,
}, async (c, mk, m, ctx) => {
  const quoted =
    m?.message?.extendedTextMessage?.contextInfo?.quotedMessage ||
    m?.message?.imageMessage?.contextInfo?.quotedMessage ||
    m?.message?.videoMessage?.contextInfo?.quotedMessage ||
    null;
  if (!quoted) return ctx.reply('❌ Kisi message ko reply karke `.msgjson` likho.');
  const content = unwrapMsg(quoted);
  const ks = Object.keys(content || {});
  if (!ks.length) return ctx.reply('❌ Message empty ya unsupported type.');
  const type = ks[0];
  const body = previewMsg(content, 0);
  const out = `🔍 *Message Inspector*\n\n*Type:* \`${type}\`\n\n*Structure (preview):*\n\`\`\`\n${body}\n\`\`\``;
  return ctx.reply(out.slice(0, 4000));
});
// ═══════════════════════════════════════════════════════════════════════════
// 📝 SHAYARI
// ═══════════════════════════════════════════════════════════════════════════

const SHAYARI_API = 'https://shizoapi.onrender.com/api/texts/shayari?apikey=shizo';

cmd({
  pattern: 'shayari',
  alias: ['shayri'],
  desc: 'Random shayari',
  category: 'fun',
  filename: __filename,
}, async (c, mk, m, ctx) => {
  try {
    const { data } = await dl.client.get(SHAYARI_API, { timeout: 15000 });
    const text = data?.result;
    if (!text || typeof text !== 'string' || !text.trim()) {
      return ctx.reply('❌ Shayari nahi mili. Dobara try karo.');
    }
    return ctx.reply(text.trim());
  } catch (e) {
    console.error('shayari failed:', e.message);
    return ctx.reply('❌ Shayari laane me masla hua. Dobara try karo.');
  }
});
