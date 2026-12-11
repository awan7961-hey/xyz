// plugins/pack_web.js — MASTER web tools (wiki, dictionary, translate, currency, crypto, github, npm, ip, country, quran, lyrics, fdroid, news, joke, flirt, tempmail, tourl, tts, qr, ssweb, avatar, tz, time)
'use strict';

const { cmd } = require('../cmd');
const dl = require('../lib/downloader');

const CAT = 'tools';
const J = async (u, o = {}) =>
  (await dl.client.get(u, { timeout: 12000, headers: { 'user-agent': 'Mozilla/5.0' }, ...o })).data;

const web = (pattern, desc, example, fn, alias = []) =>
  cmd({ pattern, alias, desc, category: CAT, filename: __filename }, async (c, mk, m, ctx) => {
    if (example && !ctx.text) {
      const usageText = `Usage: \`.${pattern} ${example}\``;
      return typeof ctx.usage === 'function' ? ctx.usage(`${pattern} ${example}`) : ctx.reply(usageText);
    }
    try {
      const out = await fn(ctx);
      if (out) await ctx.reply(String(out));
    } catch (e) {
      console.error(`[${pattern}]`, e.message);
      await ctx.reply(`❌ ${pattern}: ${e.response?.status === 404 ? 'Nahi mila' : e.message}`);
    }
  });

// ═══════════════════════════════════════════════════════════════════════════
// 📚 WIKIPEDIA
// ═══════════════════════════════════════════════════════════════════════════
web('wiki', 'Wikipedia summary', 'Pakistan', async ({ text }) => {
  const d = await J(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(text.replace(/ /g, '_'))}`);
  return `📚 *${d.title}*\n\n${d.extract}\n\n🔗 ${d.content_urls?.mobile?.page || ''}`;
}, ['wikipedia']);

// ═══════════════════════════════════════════════════════════════════════════
// 📖 DICTIONARY
// ═══════════════════════════════════════════════════════════════════════════
web('define', 'English dictionary', 'serendipity', async ({ text }) => {
  const d = (await J(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(text)}`))[0];
  return `📖 *${d.word}* ${d.phonetic || ''}\n\n` +
    d.meanings.slice(0, 3).map((x) => `_${x.partOfSpeech}_: ${x.definitions[0].definition}`).join('\n');
}, ['dictionary', 'meaning']);

// ═══════════════════════════════════════════════════════════════════════════
// 🌐 TRANSLATE (upgraded)
// ═══════════════════════════════════════════════════════════════════════════
const LANGS = {
  en: 'English', es: 'Spanish', fr: 'French', de: 'German', pt: 'Portuguese',
  ar: 'Arabic', zh: 'Chinese', ja: 'Japanese', ko: 'Korean', ru: 'Russian',
  hi: 'Hindi', it: 'Italian', nl: 'Dutch', tr: 'Turkish', pl: 'Polish',
  id: 'Indonesian', ms: 'Malay', ur: 'Urdu', bn: 'Bengali', ta: 'Tamil',
  te: 'Telugu', fa: 'Persian', he: 'Hebrew', th: 'Thai', vi: 'Vietnamese',
  uk: 'Ukrainian', el: 'Greek', sv: 'Swedish', da: 'Danish', fi: 'Finnish',
  cs: 'Czech', ro: 'Romanian', bg: 'Bulgarian', hr: 'Croatian', sr: 'Serbian',
  sk: 'Slovak', hu: 'Hungarian', sw: 'Swahili',
};

cmd({
  pattern: 'translate',
  alias: ['tr'],
  desc: 'Translate: .tr <lang> <text> or .tr <text>',
  category: CAT,
  filename: __filename,
}, async (c, mk, m, ctx) => {
  const text = (ctx.text || '').trim();
  if (!text) {
    return ctx.reply(
      '🌐 *Translate*\n\n' +
      'Usage:\n' +
      '  `.tr <text>` — auto → English\n' +
      '  `.tr <lang> <text>` — auto → language\n' +
      '  `.tr <from>:<to> <text>` — explicit\n\n' +
      'Examples:\n' +
      '  `.tr Hello world`\n' +
      '  `.tr ur How are you`\n' +
      '  `.tr en:ur Hello world`\n\n' +
      'Codes: en es fr de pt ar ur hi zh ja ko ru…'
    );
  }

  let from = 'auto', to = 'en', body = text;
  const words = text.split(/\s+/);
  const first = words[0].toLowerCase();

  const pair = first.match(/^([a-z]{2}):([a-z]{2})$/);
  if (pair) {
    from = pair[1]; to = pair[2];
    body = words.slice(1).join(' ');
  } else if (LANGS[first] && words.length >= 2) {
    to = first; body = words.slice(1).join(' ');
  }

  if (!body) return ctx.reply('❌ Text do translate karne ke liye.');

  try {
    const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(body)}&langpair=${from}|${to}`;
    const { data } = await dl.client.get(url, { timeout: 15000 });
    const translated = data?.responseData?.translatedText;
    if (!translated || /mymemory/i.test(translated)) {
      return ctx.reply('❌ Translation failed. Try again.');
    }
    const srcName = LANGS[from] || (from === 'auto' ? 'Auto' : from.toUpperCase());
    const toName = LANGS[to] || to.toUpperCase();
    return ctx.reply(`${translated}\n_${srcName} → ${toName}_`);
  } catch (e) {
    console.error('[translate]', e.message);
    return ctx.reply('❌ Translation failed. Try again.');
  }
});

// ═══════════════════════════════════════════════════════════════════════════
// 💱 CURRENCY
// ═══════════════════════════════════════════════════════════════════════════
web('currency', 'Currency: .currency 100 usd pkr', '100 usd pkr', async ({ args }) => {
  const [amt, from, to] = [parseFloat(args?.[0]), (args?.[1] || '').toUpperCase(), (args?.[2] || '').toUpperCase()];
  if (!amt || !from || !to) return '❌ Format: .currency 100 usd pkr';
  const d = await J(`https://open.er-api.com/v6/latest/${from}`);
  if (!d.rates?.[to]) return '❌ Currency code galat';
  return `💱 ${amt} ${from} = *${(amt * d.rates[to]).toFixed(2)} ${to}*  (1 ${from} = ${d.rates[to].toFixed(4)} ${to})`;
}, ['exchange']);

// ═══════════════════════════════════════════════════════════════════════════
// 🪙 CRYPTO
// ═══════════════════════════════════════════════════════════════════════════
web('crypto', 'Crypto price', 'bitcoin', async ({ text }) => {
  const id = text.toLowerCase().trim();
  const d = await J(`https://api.coingecko.com/api/v3/simple/price?ids=${encodeURIComponent(id)}&vs_currencies=usd,pkr&include_24hr_change=true`);
  if (!d[id]) return '❌ Coin nahi mila (id likho: bitcoin, ethereum, solana …)';
  return `🪙 *${id}*\n💵 $${d[id].usd.toLocaleString()}\n🇵🇰 Rs ${d[id].pkr.toLocaleString()}\n📈 24h: ${d[id].usd_24h_change?.toFixed(2)}%`;
}, ['btc']);

// ═══════════════════════════════════════════════════════════════════════════
// 🐙 GITHUB
// ═══════════════════════════════════════════════════════════════════════════
web('github', 'GitHub user', 'torvalds', async ({ text }) => {
  const d = await J(`https://api.github.com/users/${encodeURIComponent(text.trim())}`);
  return `🐙 *${d.name || d.login}* (@${d.login})\n${d.bio || ''}\n📦 Repos: ${d.public_repos} · 👥 Followers: ${d.followers}\n🔗 ${d.html_url}`;
}, ['gh', 'ghuser']);

// ═══════════════════════════════════════════════════════════════════════════
// 📦 NPM
// ═══════════════════════════════════════════════════════════════════════════
web('npm', 'NPM package info', 'axios', async ({ text }) => {
  const d = await J(`https://registry.npmjs.org/${encodeURIComponent(text.trim())}/latest`);
  return `📦 *${d.name}* v${d.version}\n${d.description || ''}\n📜 ${d.license || '-'}\n🔗 https://npmjs.com/package/${d.name}`;
}, ['npmpkg']);

// ═══════════════════════════════════════════════════════════════════════════
// 🌍 IP INFO
// ═══════════════════════════════════════════════════════════════════════════
web('ip', 'IP info', '8.8.8.8', async ({ text }) => {
  const d = await J(`https://ipwho.is/${encodeURIComponent(text.trim())}`);
  if (!d.success) return '❌ IP sahi nahi';
  return `🌍 *${d.ip}*\n📍 ${d.city}, ${d.region}, ${d.country}\n🏢 ${d.connection?.isp || '-'}\n🕒 ${d.timezone?.id}`;
}, ['ipinfo']);

// ═══════════════════════════════════════════════════════════════════════════
// 🌏 COUNTRY INFO
// ═══════════════════════════════════════════════════════════════════════════
web('country', 'Mulk ki maloomat', 'Pakistan', async ({ text }) => {
  const d = (await J(`https://restcountries.com/v3.1/name/${encodeURIComponent(text)}`))[0];
  return `${d.flag} *${d.name.common}*\n🏛️ Capital: ${d.capital?.[0] || '-'}\n👥 Population: ${d.population.toLocaleString()}\n🌏 Region: ${d.region}\n🗣️ ${Object.values(d.languages || {}).join(', ')}\n💰 ${Object.values(d.currencies || {}).map((c) => c.name).join(', ')}`;
}, ['mulk']);

// ═══════════════════════════════════════════════════════════════════════════
// 📖 QURAN
// ═══════════════════════════════════════════════════════════════════════════
web('quranayah', 'Quran ayah', '2:255',   // pehle 'quran' tha jo islamic.js wale .quran se takra kar ignore ho raha tha
  async ({ text }) => {
  const ref = (text || '').trim();
  const mm = ref.match(/^(\d+)\s*[:\/]\s*(\d+)$/);
  if (!mm) return '❌ Usage: `.quranayah 2:255`';
  const [, s, a] = mm;
  const d = await J(`https://api.alquran.cloud/v1/ayah/${s}:${a}/editions/quran-uthmani,en.sahih`);
  const ar = d?.data?.[0];
  const en = d?.data?.[1];
  if (!ar || !en) return '❌ Verse not found.';
  const name = ar.surah?.englishName || `Surah ${s}`;
  return `📖 *${name} ${s}:${a}*\n\n${ar.text}\n\n_${en.text}_`;
});

// ═══════════════════════════════════════════════════════════════════════════
// 🎵 LYRICS
// ═══════════════════════════════════════════════════════════════════════════
web('lyrics', 'Gaane ke bol', 'tum hi ho', async ({ text }) => {
  const r = await J(`https://lrclib.net/api/search?q=${encodeURIComponent(text)}`);
  const s = Array.isArray(r) && r.find((x) => x.plainLyrics);
  if (!s) return '❌ Lyrics not found.';
  return `🎵 *${s.trackName || text}*\n${s.artistName || 'Unknown'}\n\n${s.plainLyrics.slice(0, 3500)}`;
});

// ═══════════════════════════════════════════════════════════════════════════
// 📦 FDROID
// ═══════════════════════════════════════════════════════════════════════════
web('fdroid', 'F-Droid package', 'org.fdroid.fdroid', async ({ text }) => {
  const pkg = text.trim();
  if (!/^[\w._-]+$/.test(pkg)) return '❌ Usage: `.fdroid org.fdroid.fdroid`';
  const d = await J(`https://f-droid.org/api/v1/packages/${pkg}`);
  if (!d || (!d.packageName && !d.name)) return '❌ Package not found.';
  return `📦 *${d.name || pkg}*\n\nID: \`${d.packageName || pkg}\`\n${(d.summary || '').slice(0, 700)}\n\nhttps://f-droid.org/packages/${pkg}/`;
});

// ═══════════════════════════════════════════════════════════════════════════
// 📰 NEWS HEADLINES (BBC RSS)
// ═══════════════════════════════════════════════════════════════════════════
const NEWS_FEEDS = {
  world: 'https://feeds.bbci.co.uk/news/world/rss.xml',
  tech: 'https://feeds.bbci.co.uk/news/technology/rss.xml',
  sports: 'https://feeds.bbci.co.uk/sport/rss.xml',
  business: 'https://feeds.bbci.co.uk/news/business/rss.xml',
  science: 'https://feeds.bbci.co.uk/news/science_and_environment/rss.xml',
};

const cleanXml = (s) => (s || '')
  .replace(/<!\[CDATA\[|\]\]>/g, '')
  .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&#39;/g, "'")
  .replace(/\s+/g, ' ').trim();

cmd({
  pattern: 'news',
  alias: ['headlines', 'khabrein'],
  desc: 'BBC headlines: .news [world|tech|sports|business|science]',
  category: 'info',
  filename: __filename,
}, async (c, mk, m, ctx) => {
  const topic = (ctx.text || 'world').toLowerCase().trim();
  const feed = NEWS_FEEDS[topic];
  if (!feed) {
    return ctx.reply('Topics: `world` `tech` `sports` `business` `science`\nExample: `.news tech`');
  }
  try {
    const res = await dl.client.get(feed, { timeout: 15000, headers: { 'user-agent': 'Mozilla/5.0' } });
    const xml = typeof res.data === 'string' ? res.data : '';
    const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, 7);
    if (!items.length) return ctx.reply('❌ No headlines found.');
    const lines = [`📰 *${topic.charAt(0).toUpperCase() + topic.slice(1)} Headlines*\n`];
    items.forEach((it, i) => {
      const title = cleanXml((it[1].match(/<title>([\s\S]*?)<\/title>/) || [])[1] || '');
      if (title) lines.push(`*${i + 1}.* ${title}`);
    });
    lines.push('\n_via BBC News_');
    return ctx.reply(lines.join('\n\n'));
  } catch (e) {
    console.error('[news]', e.message);
    return ctx.reply('❌ Could not fetch headlines. Try again.');
  }
});

// ═══════════════════════════════════════════════════════════════════════════
// ═══════════════════════════════════════════════════════════════════════════
// 💕 FLIRT
// ═══════════════════════════════════════════════════════════════════════════
cmd({
  pattern: 'flirt',
  alias: ['pickup', 'pickupline'],
  desc: 'Random flirt line',
  category: 'fun',
  filename: __filename,
}, async (c, mk, m, ctx) => {
  try {
    const { data } = await dl.client.get(
      'https://api.shizo.top/quote/flirt?apikey=shizo',
      { timeout: 12000 }
    );
    const text = data?.result;
    if (!text) return ctx.reply('❌ Could not fetch a pickup line. Try again.');
    const target = ctx.getTarget?.();
    if (target && typeof target === 'string') {
      const name = target.split('@')[0];
      await ctx.sock.sendMessage(ctx.jid, {
        text: `Hey @${name}, ${text}`,
        mentions: [target],
      }, { quoted: ctx.msg });
      return;
    }
    return ctx.reply(text);
  } catch (e) {
    console.error('[flirt]', e.message);
    return ctx.reply('❌ Could not fetch a pickup line. Try again.');
  }
});

// ═══════════════════════════════════════════════════════════════════════════
// 📧 TEMP MAIL (in-memory)
// ═══════════════════════════════════════════════════════════════════════════
const TEMPMAIL_STORE = new Map();

cmd({
  pattern: 'tempmail',
  alias: ['tmpmail'],
  desc: 'Get temp email',
  category: CAT,
  filename: __filename,
}, async (c, mk, m, ctx) => {
  const sender = ctx.sender || ctx.senderJid || ctx.jid;
  const login = `fakbot${crypto.randomInt(100000, 999999)}`;
  TEMPMAIL_STORE.set(sender, { login, domain: '1secmail.com' });
  return ctx.reply(
    `📧 *Temp Email*\n\n\`${login}@1secmail.com\`\n\nUse \`.readmail\` to check inbox.\n_Note: bot restart pe email reset ho jayega._`
  );
});

cmd({
  pattern: 'readmail',
  desc: 'Check temp mail inbox',
  category: CAT,
  filename: __filename,
}, async (c, mk, m, ctx) => {
  const sender = ctx.sender || ctx.senderJid || ctx.jid;
  const acc = TEMPMAIL_STORE.get(sender);
  if (!acc) return ctx.reply('❌ No temp email. Use `.tempmail` first.');
  try {
    const list = await J(`https://www.1secmail.com/api/v1/?action=getMessages&login=${acc.login}&domain=${acc.domain}`);
    if (!Array.isArray(list) || !list.length) {
      return ctx.reply(`📭 Inbox empty.\n\`${acc.login}@${acc.domain}\``);
    }
    const lines = [`📥 *${list.length} message(s):*\n`];
    for (const msg of list.slice(0, 5)) {
      const md = await J(`https://www.1secmail.com/api/v1/?action=readMessage&login=${acc.login}&domain=${acc.domain}&id=${msg.id}`);
      const body = (md?.textBody || md?.body || '').slice(0, 200);
      lines.push(`📧 *From:* ${msg.from || '?'}\n*Subject:* ${msg.subject || '(no subject)'}\n${body ? `_${body}_\n` : ''}`);
    }
    return ctx.reply(lines.join('\n'));
  } catch (e) {
    console.error('[readmail]', e.message);
    return ctx.reply('❌ Could not check inbox.');
  }
});

// ═══════════════════════════════════════════════════════════════════════════
// 🔊 TTS
// ═══════════════════════════════════════════════════════════════════════════
cmd({
  pattern: 'tts',
  alias: ['say', 'speak'],
  desc: 'Text-to-speech: .tts <text> or .tts es:Hola',
  category: CAT,
  filename: __filename,
}, async (c, mk, m, ctx) => {
  const text = (ctx.text || '').trim();
  if (!text) {
    return ctx.reply('🎙️ Usage: `.tts <text>`\nOr: `.tts es:Hola mundo`\nLangs: en es fr de pt ar ur hi zh ja ko ru…');
  }
  let lang = 'en';
  let body = text;
  const m1 = text.match(/^([a-z]{2}):(.+)$/i);
  if (m1) { lang = m1[1].toLowerCase(); body = m1[2].trim(); }
  if (body.length > 200) body = body.slice(0, 200);
  try {
    const googleTTS = require('google-tts-api');
    const url = googleTTS.getAudioUrl(body, {
      lang,
      slow: false,
      host: 'https://translate.google.com',
    });
    const buf = await dl.fetchBuffer(url);
    if (!buf || buf.length < 100) return ctx.reply('❌ TTS failed.');

    if (typeof ctx.sendAudio === 'function') return ctx.sendAudio(buf, { ptt: true });
    await ctx.sock.sendMessage(ctx.jid, {
      audio: buf,
      mimetype: 'audio/mp4',
      ptt: true,
    }, { quoted: ctx.msg });
  } catch (e) {
    console.error('[tts]', e.message);
    return ctx.reply('❌ TTS failed. `npm i google-tts-api` check karo.');
  }
});

// ═══════════════════════════════════════════════════════════════════════════
// 🖼️ WEB IMAGES (qr, ssweb, avatar)
// ═══════════════════════════════════════════════════════════════════════════
const webimg = (pattern, desc, example, build, alias = []) =>
  cmd({ pattern, alias, desc, category: CAT, filename: __filename }, async (c, mk, m, ctx) => {
    if (!ctx.text) {
      const usageText = `Usage: \`.${pattern} ${example}\``;
      return typeof ctx.usage === 'function' ? ctx.usage(`${pattern} ${example}`) : ctx.reply(usageText);
    }
    try {
      const url = build(encodeURIComponent(ctx.text.trim()));
      const buf = await dl.fetchBuffer(url);
      const caption = `🖼️ *${desc}*`;
      if (typeof ctx.sendImage === 'function') return ctx.sendImage(buf, caption);
      await ctx.sock.sendMessage(ctx.jid, { image: buf, caption }, { quoted: ctx.msg });
    } catch (e) {
      console.error(`[${pattern}]`, e.message);
      await ctx.reply(`❌ ${pattern}: image laane me masla hua.`);
    }
  });

webimg('qr', 'QR code', 'https://example.com',
  (t) => `https://api.qrserver.com/v1/create-qr-code/?size=500x500&data=${t}`, ['qrcode']);

webimg('avatar', 'Avatar', 'Awan',
  (t) => `https://ui-avatars.com/api/?name=${t}&size=512&background=random&bold=true`);

// ═══════════════════════════════════════════════════════════════════════════
// 🕒 TIMEZONE (moment-timezone optional)
// ═══════════════════════════════════════════════════════════════════════════
let momentTz = null;
try { momentTz = require('moment-timezone'); } catch { /* optional */ }

web('tz', 'Timezone waqt', 'Asia/Karachi', async ({ text }) => {
  if (!momentTz) return '❌ moment-timezone install nahi hai. `npm i moment-timezone`';
  const z = momentTz.tz.names().find(
    (n) => n.toLowerCase().replace(/_/g, ' ').endsWith(text.toLowerCase().trim())
      || n.toLowerCase() === text.toLowerCase().trim()
  );
  if (!z) return '❌ Timezone nahi mila.';
  return `🕒 *${z}*\n${momentTz().tz(z).format('dddd, DD MMM YYYY — hh:mm:ss A')}`;
}, ['timezone']);