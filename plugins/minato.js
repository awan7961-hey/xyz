// plugins/minato.js — Minato Zone (NEW FILE, 2026-12-15)
// Built ONLY from the live probe ~/workspace/AWAN-MD-ai-rewrite/minato-full-probe.json
// (114 endpoints probed live 2026-12-15: 89 WORKING, 25 DEAD).
// Base https://minato-api.onrender.com — every call needs ?apikey=minato
// (public docs default, not a secret). Response is usually
// { success, result } — result is sometimes a flat object or an array.
// ONLY WORKING endpoints are in this file. DEAD ones are NOT here — do not add:
//   AI Image, Upscale, /api/img/* FX (blur/pixelate/grayscale/circle/removebg/meme),
//   all 7 Cards, Fake Tweet, Fake YT Comment (raw binary in JSON = corrupt image),
//   Pinterest, Instagram Stalk, Channel React, Anime Maid/Megumin/Awoo/Konachan,
//   Dictionary (Cloudflare 502).
// NOT rebuilt here (already live elsewhere):
//   AI chat/gpt/gemini/mistral -> plugins/ai.js
//   YouTube mp3/mp4 (+query forms) -> plugins/playvideo.js (fallback)
//   NSFW status -> no command (status-only endpoint, nothing to show)
// Category is only 'minato'. No aliases. Bot replies in English.
'use strict';

const { cmd } = require('../cmd');
const axios = require('axios');

const BASE = 'https://minato-api.onrender.com';
const KEY = 'minato'; // public docs default apikey (not a secret)
const API_TIMEOUT = 60000;
const MEDIA_TIMEOUT = 120000;

const cleanName = (v, fb = 'media') =>
  String(v || fb).replace(/[\\/:*?"<>|\r\n]/g, '').replace(/\s+/g, ' ').trim().slice(0, 80) || fb;

// ─── Minato call ────────────────────────────────────────────────────────────
async function minato(path, params = {}) {
  const { data } = await axios.get(BASE + path, {
    params: { apikey: KEY, ...params },
    timeout: API_TIMEOUT,
  });
  if (data && data.success === false) {
    const err = (data.result && data.result.error) || data.error || data.message || 'Minato request failed';
    throw new Error(typeof err === 'string' ? err : 'Minato request failed');
  }
  return data;
}

/** result wrapper hatayo — result ho to wohi, warna poora object (flat/array). */
function unwrap(data) {
  if (data && typeof data === 'object' && data.result !== undefined) return data.result;
  return data;
}

/** Kisi bhi text API response se jawab nikalo (field har endpoint ka alag hai). */
function extractText(data) {
  if (typeof data === 'string') return data.trim();
  if (!data || typeof data !== 'object') return '';
  const direct = data.response || data.result || data.answer || data.reply || data.text || data.story;
  if (typeof direct === 'string' && direct.trim()) return direct.trim();
  if (Array.isArray(direct)) {
    const joined = direct.filter((x) => typeof x === 'string').join('').trim();
    if (joined) return joined;
  }
  if (direct && typeof direct === 'object') {
    const nested = direct.text || direct.response || direct.result || direct.answer || direct.reply;
    if (typeof nested === 'string' && nested.trim()) return nested.trim();
  }
  const inner = data.data;
  if (typeof inner === 'string' && inner.trim()) return inner.trim();
  if (inner && typeof inner === 'object') return extractText(inner);
  return '';
}

function pickUrl(obj) {
  if (!obj || typeof obj !== 'object') return null;
  for (const k of ['download', 'dl_url', 'url', 'image', 'image_url']) {
    if (typeof obj[k] === 'string' && /^https?:\/\//i.test(obj[k])) return obj[k];
  }
  return null;
}

function sniff(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'image'; // JPEG
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image'; // PNG
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) return 'gif'; // GIF8
  if (buf.slice(4, 8).toString() === 'ftyp') return 'video'; // MP4
  if (buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46) {
    if (buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50) return 'image'; // WEBP
    return 'audio'; // WAV
  }
  if ((buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0)) return 'audio'; // MP3
  if (buf[0] === 0x4f && buf[1] === 0x67 && buf[2] === 0x67 && buf[3] === 0x53) return 'audio'; // OGG
  return null;
}

async function fetchBuf(url, maxBytes = 200 * 1024 * 1024) {
  const { data } = await axios.get(url, {
    responseType: 'arraybuffer',
    timeout: MEDIA_TIMEOUT,
    maxContentLength: maxBytes,
    maxBodyLength: maxBytes,
    maxRedirects: 8,
  });
  const buf = Buffer.from(data);
  if (!buf.length) throw new Error('Empty file received');
  return buf;
}

// Media hamesha raw Buffer se bhejo — kabhi { buffer, mimetype } object nahi
// (Baileys ko Buffer ya { url } chahiye hota hai, warna send fail hota hai).
async function sendMedia(ctx, buf, caption = '', fileName = 'media') {
  const kind = sniff(buf);
  if (kind === 'image') {
    return ctx.sock.sendMessage(ctx.jid, { image: buf, caption }, { quoted: ctx.msg });
  }
  if (kind === 'gif') {
    return ctx.sock.sendMessage(ctx.jid, { video: buf, gifPlayback: true, caption }, { quoted: ctx.msg });
  }
  if (kind === 'video') {
    return ctx.sock.sendMessage(ctx.jid, {
      video: buf, mimetype: 'video/mp4', caption,
      fileName: fileName.endsWith('.mp4') ? fileName : `${fileName}.mp4`,
    }, { quoted: ctx.msg });
  }
  if (kind === 'audio') {
    return ctx.sock.sendMessage(ctx.jid, {
      audio: buf, mimetype: 'audio/mpeg', ptt: false,
      fileName: fileName.endsWith('.mp3') ? fileName : `${fileName}.mp3`,
    }, { quoted: ctx.msg });
  }
  throw new Error('Downloaded file is not a recognised image, video or audio');
}

// ─── Command builders ───────────────────────────────────────────────────────
function reg(pattern, desc, fn) {
  cmd({ pattern, desc, category: 'minato', filename: __filename }, async (conn, mek, m, ctx) => {
    try {
      await fn(ctx);
    } catch (e) {
      console.error(`[minato:${pattern}]`, e.message);
      await ctx.reply(`❌ ${e.message}`).catch(() => {});
    }
  });
}

async function inputOrUsage(ctx, line) {
  const t = (ctx.text || '').trim();
  if (!t) { await ctx.usage(line); return null; }
  return t;
}

/** Text endpoint: input -> Minato -> formatted text reply. */
function textCmd(pattern, desc, path, paramFn, formatFn, usageLine) {
  reg(pattern, desc, async (ctx) => {
    const t = await inputOrUsage(ctx, usageLine);
    if (t === null) return;
    const data = await minato(path, paramFn(t));
    let out = formatFn(unwrap(data), t);
    if (!out || !String(out).trim()) out = extractText(data);
    if (!out || !String(out).trim()) throw new Error('Minato returned an empty result');
    await ctx.reply(String(out).slice(0, 60000));
  });
}

/** Media endpoint: input -> Minato download link -> Buffer -> send. */
function mediaCmd(pattern, desc, path, paramFn, usageLine, opts = {}) {
  reg(pattern, desc, async (ctx) => {
    const t = await inputOrUsage(ctx, usageLine);
    if (t === null) return;
    const data = await minato(path, paramFn(t));
    const r = unwrap(data);
    const url = pickUrl(r);
    if (!url) throw new Error('Minato returned no download link');
    const buf = await fetchBuf(url, opts.maxBytes || 200 * 1024 * 1024);
    await sendMedia(ctx, buf, opts.caption ? opts.caption(r, t) : '', opts.fileName ? opts.fileName(r, t) : 'media');
  });
}

/** No-input endpoint: Minato -> formatted text reply. */
function noInputCmd(pattern, desc, path, formatFn, params = {}) {
  reg(pattern, desc, async (ctx) => {
    const data = await minato(path, params);
    let out = formatFn(unwrap(data));
    if (!out || !String(out).trim()) out = extractText(data);
    if (!out || !String(out).trim()) throw new Error('Minato returned an empty result');
    await ctx.reply(String(out).slice(0, 60000));
  });
}

/** No-input image endpoint: Minato -> image link -> send as image. */
function picCmd(pattern, desc, path, captionFn) {
  reg(pattern, desc, async (ctx) => {
    const data = await minato(path);
    const r = unwrap(data);
    const url = pickUrl(r);
    if (!url) throw new Error('Minato returned no image link');
    const buf = await fetchBuf(url, 50 * 1024 * 1024);
    await sendMedia(ctx, buf, captionFn ? captionFn(r) : '');
  });
}

const optLines = (obj, keys) =>
  keys.filter(([k]) => obj[k] !== undefined && obj[k] !== null && obj[k] !== '').map(([k, label]) => `${label}: ${obj[k]}`).join('\n');

// ═══════════════════════════════════════════════════════════════════════════
//  DOWNLOADERS
// ═══════════════════════════════════════════════════════════════════════════
mediaCmd('mspotify', 'Download a Spotify track as audio', '/api/spotify',
  (t) => ({ url: t }), 'mspotify <spotify_track_url>',
  { fileName: (r) => cleanName(`${r.title || 'spotify'} - ${r.artist || ''}`) });
mediaCmd('mtiktok', 'Download a TikTok video', '/api/download/tiktok',
  (t) => ({ url: t }), 'mtiktok <tiktok_url>',
  { fileName: (r) => cleanName(r.title || 'tiktok') });
mediaCmd('minsta', 'Download an Instagram reel/post', '/api/download/instagram',
  (t) => ({ url: t }), 'minsta <instagram_url>',
  { fileName: (r) => cleanName(r.title || 'instagram') });
mediaCmd('mfb', 'Download a Facebook video', '/api/download/facebook',
  (t) => ({ url: t }), 'mfb <facebook_video_url>',
  { fileName: (r) => cleanName(r.title || 'facebook') });
mediaCmd('mtwitter', 'Download a Twitter/X video or image', '/api/download/twitter',
  (t) => ({ url: t }), 'mtwitter <twitter_post_url>',
  { fileName: (r) => cleanName(r.title || 'twitter') });

textCmd('mytsearch', 'Search YouTube videos', '/api/download/ytsearch',
  (t) => ({ query: t }),
  (r) => {
    const list = (r.results || []).slice(0, 5);
    if (!list.length) return '';
    return `🎬 *YouTube Search: ${r.query || ''}*\n\n` + list.map((v, i) =>
      `${i + 1}. *${v.title}*\n   ⏱️ ${v.duration || 'N/A'} • 👁️ ${v.views || 'N/A'}\n   ${v.url}`).join('\n\n');
  }, 'mytsearch <song or video name>');

textCmd('mytinfo', 'Show YouTube video info + formats', '/api/youtube/info',
  (t) => ({ url: t }),
  (r) => {
    const aud = (r.audio || []).slice(0, 6).map((a) => `• ${a.format || a.quality || 'audio'}`).join('\n');
    const vid = (r.video || []).slice(0, 6).map((v) => `• ${v.format || v.quality || 'video'}`).join('\n');
    return `🎬 *${r.title || 'YouTube Video'}*\n\n` +
      `⏱️ Duration: ${r.duration || 'N/A'}\n` +
      `📥 Downloadable: ${r.downloadable ? 'Yes' : 'No'}\n` +
      (aud ? `\n🎵 *Audio formats:*\n${aud}` : '') +
      (vid ? `\n\n🎥 *Video formats:*\n${vid}` : '') +
      `\n🔗 ${r.url || ''}`;
  }, 'mytinfo <youtube_url>');

// ═══════════════════════════════════════════════════════════════════════════
//  STALK
// ═══════════════════════════════════════════════════════════════════════════
textCmd('mtikstalk', 'Show a TikTok profile', '/api/stalk/tiktok',
  (t) => ({ username: t.replace(/^@/, '') }),
  (r) => `🎵 *TikTok Profile*\n\n` +
    optLines(r, [['username', '👤 Username'], ['nickname', '📛 Nickname'], ['bio', '📝 Bio'],
      ['followers', '👥 Followers'], ['following', '➡️ Following'], ['likes', '❤️ Likes'],
      ['videos', '🎬 Videos'], ['verified', '✅ Verified']]),
  'mtikstalk <username>');

textCmd('mghstalk', 'Show a GitHub profile', '/api/stalk/github',
  (t) => ({ username: t.replace(/^@/, '') }),
  (r) => `🐙 *GitHub Profile*\n\n` +
    optLines(r, [['username', '👤 Username'], ['name', '📛 Name'], ['bio', '📝 Bio'],
      ['public_repos', '📦 Public repos'], ['followers', '👥 Followers'], ['following', '➡️ Following'],
      ['location', '📍 Location'], ['blog', '🔗 Blog'], ['created_at', '📅 Joined']]),
  'mghstalk <username>');

// ═══════════════════════════════════════════════════════════════════════════
//  AI & TOOLS
// ═══════════════════════════════════════════════════════════════════════════
textCmd('mlyrics', 'Get song lyrics', '/api/lyrics',
  (t) => ({ query: t }),
  (r) => `🎵 *${r.title || ''}*${r.artist ? ` — ${r.artist}` : ''}\n` +
    (r.album ? `💿 Album: ${r.album}\n` : '') +
    `\n${r.lyrics || ''}`,
  'mlyrics <song name>');

reg('mtts', 'Convert text to speech (audio)', async (ctx) => {
  const t = await inputOrUsage(ctx, 'mtts [lang] <text>\n\nExample: mtts Hello, how are you?\nExample: mtts es Hola, como estas?');
  if (t === null) return;
  const words = t.split(/\s+/);
  let lang = 'en';
  let text = t;
  if (words.length > 1 && /^[a-z]{2}(-[a-z]{2})?$/i.test(words[0])) {
    lang = words[0].toLowerCase();
    text = words.slice(1).join(' ');
  }
  const data = await minato('/api/tts', { lang, text });
  const r = unwrap(data);
  const url = pickUrl(r);
  if (!url) throw new Error('Minato returned no audio link');
  const buf = await fetchBuf(url, 50 * 1024 * 1024);
  await sendMedia(ctx, buf, '', 'tts');
});

reg('mqr', 'Generate a QR code image', async (ctx) => {
  const t = await inputOrUsage(ctx, 'mqr <text or link>');
  if (t === null) return;
  const data = await minato('/api/qr', { text: t });
  const r = unwrap(data);
  const dataUrl = r.qrDataUrl || r.qr || r.dataUrl || '';
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image')) {
    throw new Error('Minato returned no QR image');
  }
  const buf = Buffer.from(dataUrl.split(',')[1] || '', 'base64');
  if (sniff(buf) !== 'image') throw new Error('QR image could not be decoded');
  await ctx.sock.sendMessage(ctx.jid, { image: buf, caption: `🔳 *QR Code*\n\n${t}` }, { quoted: ctx.msg });
});

mediaCmd('mssweb', 'Screenshot a website', '/api/ssweb',
  (t) => ({ url: t }), 'mssweb <website_url>',
  { caption: (r, t) => `🌐 ${t}` });

textCmd('mnsfw', 'Check if an image is NSFW', '/api/tools/nsfw',
  (t) => ({ url: t }),
  (r) => `🛡️ *NSFW Check*\n\nVerdict: *${r.verdict || 'unknown'}*\nNSFW: ${r.nsfw ? 'Yes ⚠️' : 'No ✅'}`,
  'mnsfw <image_url>');

textCmd('mupload', 'Upload a file/image URL and get a hosted link', '/api/tools/upload',
  (t) => ({ url: t }),
  (r) => `🔗 *Uploaded!*\n\n${r.url || ''}` + (r.permanent ? '' : '\n⏳ Temporary link'),
  'mupload <file_or_image_url>');

// ═══════════════════════════════════════════════════════════════════════════
//  IMAGE FX (text results only — image-returning FX are DEAD, not built)
// ═══════════════════════════════════════════════════════════════════════════
textCmd('mascii', 'Convert an image to ASCII art', '/api/img/ascii',
  (t) => ({ url: t }),
  (r) => '```\n' + String(r.ascii || '').slice(0, 4000) + '\n```',
  'mascii <image_url>');

textCmd('mcolors', 'List the main colors of an image', '/api/img/colors',
  (t) => ({ url: t }),
  (r) => {
    const list = (r.colors || []).slice(0, 10);
    if (!list.length) return '';
    return '🎨 *Top colors*\n\n' + list.map((c, i) => `${i + 1}. ${c.hex} — ${c.percent}%`).join('\n');
  }, 'mcolors <image_url>');

// ═══════════════════════════════════════════════════════════════════════════
//  FUN
// ═══════════════════════════════════════════════════════════════════════════
noInputCmd('mjoke', 'Get a random joke', '/api/fun/joke', (r) => `😂 *Joke*\n\n${r.text || ''}`);
noInputCmd('mroast', 'Get a random roast', '/api/fun/roast', (r) => `🔥 *Roast*\n\n${r.text || ''}`);
noInputCmd('minsult', 'Get a random insult', '/api/fun/insult', (r) => `😤 *Insult*\n\n${r.text || ''}`);
noInputCmd('mcompliment', 'Get a random compliment', '/api/fun/compliment', (r) => `💛 *Compliment*\n\n${r.text || ''}`);
noInputCmd('mflirt', 'Get a random flirt line', '/api/fun/flirt', (r) => `😘 *Flirt*\n\n${r.text || ''}`);

reg('mmeme', 'Get a random meme image', async (ctx) => {
  const data = await minato('/api/fun/meme');
  const r = unwrap(data);
  const url = pickUrl(r);
  if (!url) throw new Error('Minato returned no meme image');
  try {
    const buf = await fetchBuf(url, 50 * 1024 * 1024);
    await sendMedia(ctx, buf, r.title ? `😂 *${r.title}*` : '😂 *Meme*');
  } catch {
    await ctx.reply(`😂 *${r.title || 'Meme'}*\n\n${url}`);
  }
});

// ═══════════════════════════════════════════════════════════════════════════
//  ANIME
// ═══════════════════════════════════════════════════════════════════════════
picCmd('mneko', 'Get a random neko image', '/api/anime/neko', (r) => '🐱 *Neko*');
picCmd('mwaifu', 'Get a random waifu image', '/api/anime/waifu', (r) => '🌸 *Waifu*');
picCmd('mhusbando', 'Get a random husbando image', '/api/anime/husbando', (r) => '💙 *Husbando*');
picCmd('mkitsune', 'Get a random kitsune image', '/api/anime/kitsune', (r) => '🦊 *Kitsune*');

noInputCmd('manime', 'Get a random anime', '/api/anime/random', (r) => {
  const extra = optLines(r, [['episodes', '🎬 Episodes'], ['score', '⭐ Score'], ['rating', '🔞 Rating'],
    ['year', '📅 Year'], ['status', '📺 Status']]);
  const genres = Array.isArray(r.genres) ? r.genres.join(', ') : '';
  return `🎌 *${r.title || 'Anime'}*${r.title_japanese ? ` (${r.title_japanese})` : ''}\n\n` +
    (r.synopsis ? `${String(r.synopsis).slice(0, 1500)}\n\n` : '') +
    (genres ? `🏷️ Genres: ${genres}\n` : '') + extra;
});

const quoteFmt = (r) => `💬 *"${r.quote || r.text || ''}"*` +
  (r.character ? `\n— ${r.character}` : '') +
  (r.anime ? ` (${r.anime})` : '');
noInputCmd('manimequote', 'Get a random anime quote', '/api/anime/quotes', quoteFmt);
textCmd('mcharquote', 'Get a quote by an anime character', '/api/anime/char-quotes',
  (t) => ({ character: t }), quoteFmt, 'mcharquote <character name>');
textCmd('mshowquote', 'Get a quote from an anime show', '/api/anime/show-quotes',
  (t) => ({ show: t }), quoteFmt, 'mshowquote <anime name>');

// ═══════════════════════════════════════════════════════════════════════════
//  REACTIONS (GIFs — flaky upstream, so /api/gif?type= falls back to /api/gif/<type>)
// ═══════════════════════════════════════════════════════════════════════════
const REACT_TYPES = ['hug', 'slap', 'kiss', 'pat', 'cuddle', 'poke', 'dance', 'cry', 'bite',
  'blush', 'bonk', 'wave', 'wink', 'smile', 'smug', 'tickle', 'highfive', 'handhold',
  'yeet', 'punch', 'feed', 'happy', 'bored', 'angry', 'confused', 'facepalm', 'shrug', 'sleep', 'laugh'];

reg('mreact', 'Send a reaction GIF', async (ctx) => {
  const t = (ctx.text || '').trim().toLowerCase();
  if (!t || !REACT_TYPES.includes(t)) {
    return ctx.usage('mreact <type>\n\nTypes: ' + REACT_TYPES.join(', '));
  }
  let data;
  try {
    data = await minato('/api/gif', { type: t });
  } catch {
    data = await minato(`/api/gif/${t}`);
  }
  const r = unwrap(data);
  const url = pickUrl(r);
  if (!url) throw new Error('Minato returned no GIF link');
  const buf = await fetchBuf(url, 50 * 1024 * 1024);
  if (sniff(buf) === 'gif') {
    await ctx.sock.sendMessage(ctx.jid, { video: buf, gifPlayback: true, caption: `🎭 *${t}*` }, { quoted: ctx.msg });
  } else {
    await sendMedia(ctx, buf, `🎭 *${t}*`);
  }
});

// ═══════════════════════════════════════════════════════════════════════════
//  UTILITIES
// ═══════════════════════════════════════════════════════════════════════════
reg('mtranslate', 'Translate text to another language', async (ctx) => {
  const t = await inputOrUsage(ctx, 'mtranslate <language> <text>\n\nExample: mtranslate hindi hello friend\nExample: mtranslate urdu good morning');
  if (t === null) return;
  const [to, ...rest] = t.split(/\s+/);
  const text = rest.join(' ');
  if (!text) return ctx.usage('mtranslate <language> <text>\n\nExample: mtranslate hindi hello friend');
  const data = await minato('/api/tools/translate', { to, text });
  const r = unwrap(data);
  if (!r.translated) throw new Error('Minato returned no translation');
  await ctx.reply(`🌐 *Translation*\n\n${r.translated}\n\n(${r.from || '?'} → ${r.to || to})`);
});

textCmd('mweather', 'Get the weather of a city', '/api/tools/weather',
  (t) => ({ city: t }),
  (r) => `🌤️ *Weather — ${r.city || ''}${r.country ? `, ${r.country}` : ''}*\n\n` +
    optLines(r, [['region', '📍 Region'], ['condition', '☁️ Condition'], ['temperature', '🌡️ Temperature (°C)'],
      ['feelsLike', '🤔 Feels like (°C)'], ['humidity', '💧 Humidity (%)'], ['wind', '💨 Wind'], ['windSpeed', '💨 Wind speed']]),
  'mweather <city>');

textCmd('mwiki', 'Search Wikipedia', '/api/tools/wiki',
  (t) => ({ q: t, lang: 'en' }),
  (r) => `📖 *${r.title || ''}*\n${r.description ? `${r.description}\n` : ''}\n${String(r.summary || '').slice(0, 1500)}`,
  'mwiki <topic>');

reg('mcurrency', 'Convert currency', async (ctx) => {
  const t = await inputOrUsage(ctx, 'mcurrency <amount> <FROM> <TO>\n\nExample: mcurrency 10 USD EUR');
  if (t === null) return;
  const parts = t.split(/\s+/);
  if (parts.length < 3 || isNaN(Number(parts[0]))) {
    return ctx.usage('mcurrency <amount> <FROM> <TO>\n\nExample: mcurrency 10 USD EUR');
  }
  const [amount, from, to] = parts;
  const data = await minato('/api/tools/currency', { amount, from: from.toUpperCase(), to: to.toUpperCase() });
  const r = unwrap(data);
  const rates = r.rates && typeof r.rates === 'object'
    ? Object.entries(r.rates).map(([k, v]) => `• ${k}: ${v}`).join('\n') : '';
  if (!rates) throw new Error('Minato returned no rates');
  await ctx.reply(`💱 *${r.amount || amount} ${r.from || from.toUpperCase()}*\n\n${rates}${r.date ? `\n\n📅 ${r.date}` : ''}`);
});

textCmd('mshort', 'Shorten a long URL', '/api/tools/shorturl',
  (t) => ({ url: t }),
  (r) => `🔗 *Short link*\n\n${r.short || ''}\n\nOriginal: ${r.url || ''}`,
  'mshort <long_url>');

textCmd('mnpm', 'Search npm packages', '/api/tools/npm',
  (t) => ({ q: t }),
  (r) => {
    const list = Array.isArray(r) ? r.slice(0, 5) : [];
    if (!list.length) return '';
    return '📦 *npm search*\n\n' + list.map((p, i) =>
      `${i + 1}. *${p.name}* — v${p.version || '?'}\n   ${p.description || ''}`).join('\n\n');
  }, 'mnpm <package name>');

textCmd('mcountry', 'Get country info', '/api/tools/country',
  (t) => ({ name: t }),
  (r) => `🌍 *${r.name || ''}* ${r.flag || ''}\n\n` +
    optLines(r, [['official', '🏛️ Official'], ['code', '🔤 Code'], ['code3', '🔤 Code (3)'],
      ['capital', '🏙️ Capital'], ['region', '🗺️ Region'], ['population', '👥 Population'],
      ['currency', '💰 Currency'], ['languages', '🗣️ Languages'], ['callingCode', '📞 Calling code']]),
  'mcountry <country name>');

textCmd('mtime', 'Get the time in a timezone', '/api/tools/time',
  (t) => ({ tz: t }),
  (r) => `🕐 *${r.timezone || ''}*\n\n${r.formatted || r.iso || ''}`,
  'mtime <timezone e.g. Asia/Karachi>');

textCmd('mcalc', 'Calculate an expression', '/api/tools/calc',
  (t) => ({ expr: t }),
  (r) => `🧮 *${r.expression || ''}*\n\n= *${r.result}*`,
  'mcalc <expression e.g. (5+5)*2^3>');

// ═══════════════════════════════════════════════════════════════════════════
//  RELIGION
// ═══════════════════════════════════════════════════════════════════════════
textCmd('mquran', 'Get a Quran ayah', '/api/religion/quran',
  (t) => ({ ayah: t }),
  (r) => `📖 *Quran ${r.reference || ''}* — ${r.surah || ''}\n\n${r.arabic || ''}\n\n${r.translation || r.english || r.text || ''}`,
  'mquran <surah:ayah e.g. 2:255>');

textCmd('mbible', 'Get a Bible verse', '/api/religion/bible',
  (t) => ({ ref: t }),
  (r) => `📖 *${r.reference || 'Bible'}*\n\n${r.text || ''}`,
  'mbible <reference e.g. john 3:16>');

// ═══════════════════════════════════════════════════════════════════════════
//  GAMES
// ═══════════════════════════════════════════════════════════════════════════
noInputCmd('mtrivia', 'Get a trivia question', '/api/game/trivia', (r) => {
  const opts = (r.options || []).slice(0, 4).map((o, i) => `${'ABCD'[i]}. ${o}`).join('\n');
  const ans = r.answer || r.correct || r.correctAnswer || '';
  return `🧠 *Trivia*\n\n❓ ${r.question || ''}\n\n${opts}` + (ans ? `\n\n✅ Answer: ${ans}` : '');
}, { difficulty: 'easy' });
noInputCmd('mtruth', 'Get a truth question', '/api/game/truth', (r) => `🎲 *Truth*\n\n${r.text || ''}`);
noInputCmd('mdare', 'Get a dare', '/api/game/dare', (r) => `🎲 *Dare*\n\n${r.text || ''}`);
noInputCmd('mriddle', 'Get a riddle', '/api/game/riddle', (r) =>
  `🧩 *Riddle*\n\n${r.riddle || ''}` + (r.answer ? `\n\n💡 Answer: ${r.answer}` : ''));

module.exports = { minato, unwrap, extractText, pickUrl, fetchBuf, sniff, sendMedia, REACT_TYPES };
