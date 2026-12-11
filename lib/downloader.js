// lib/downloader.js — Complete Media Downloader Engine
// Har type ka media sahi WhatsApp format mein. Fast parallel download + multi-API race.
'use strict';

const axios = require('axios');
const http  = require('http');
const https = require('https');
// ─── lib/media.js (merged) ───
const media = (() => {
  let __exports = {};
// lib/media.js — media ko bhejne se pehle sahi format me badalta hai (WhatsApp me hamesha chale)
//   Audio : kisi bhi format → OGG Opus (audio/ogg; codecs=opus)
//   Video : mp4 ho to wahi, warna H.264 + AAC mp4
//   Image : jpeg/png ho to wahi, warna jpeg

const fs    = require('fs');
const os    = require('os');
const path  = require('path');
const axios = require('axios');
const { spawn } = require('child_process');

// ffmpeg: @ffmpeg-installer wala, warna system ka
let FFMPEG = 'ffmpeg';
try { FFMPEG = require('@ffmpeg-installer/ffmpeg').path; } catch { /* system ffmpeg */ }
process.env.FFMPEG_PATH = process.env.FFMPEG_PATH || FFMPEG;

const MAX_DOWNLOAD = 750 * 1024 * 1024;
// Bari files ko memory-heavy transcode na karo; ready MP4 direct send hota hai.
const MAX_CONVERT  = 80 * 1024 * 1024;
const OGG = 'audio/ogg; codecs=opus';

let running = 0;
const waiting = [];
async function slot() {
  if (running >= 2) await new Promise((r) => waiting.push(r));
  running++;
  return () => { running--; waiting.shift()?.(); };
}

// ─── Sniff ─────────────────────────────────────────────────────────────────
function sniff(b) {
  if (!b || b.length < 12) return { kind: 'unknown' };
  const s = (a, z) => b.toString('latin1', a, z);
  if (s(0, 4) === 'OggS')                                       return { kind: 'audio', ext: 'ogg',  mime: OGG };
  if (s(0, 3) === 'ID3' || (b[0] === 0xFF && (b[1] & 0xE0) === 0xE0)) return { kind: 'audio', ext: 'mp3', mime: 'audio/mpeg' };
  if (s(0, 4) === 'fLaC')                                       return { kind: 'audio', ext: 'flac', mime: 'audio/flac' };
  if (s(0, 4) === 'RIFF' && s(8, 12) === 'WAVE')                return { kind: 'audio', ext: 'wav',  mime: 'audio/wav' };
  if (s(0, 4) === 'RIFF' && s(8, 12) === 'WEBP')                return { kind: 'image', ext: 'webp', mime: 'image/webp' };
  if (b[0] === 0x1A && b[1] === 0x45 && b[2] === 0xDF && b[3] === 0xA3) return { kind: 'av', ext: 'webm', mime: 'video/webm' };
  if (s(4, 8) === 'ftyp') {
    const brand = s(8, 12);
    if (/^(M4A |M4B |F4A )/.test(brand)) return { kind: 'audio', ext: 'm4a', mime: 'audio/mp4' };
    if (/^(avif|avis)/.test(brand))      return { kind: 'image', ext: 'avif', mime: 'image/avif' };
    return { kind: 'av', ext: 'mp4', mime: 'video/mp4' };
  }
  if (b[0] === 0x89 && s(1, 4) === 'PNG')                       return { kind: 'image', ext: 'png',  mime: 'image/png' };
  if (b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF)          return { kind: 'image', ext: 'jpg',  mime: 'image/jpeg' };
  if (s(0, 4) === 'GIF8')                                       return { kind: 'image', ext: 'gif',  mime: 'image/gif' };
  const head = s(0, 1);
  if (head === '<' || head === '{' || head === '[')             return { kind: 'text' };
  return { kind: 'unknown' };
}

// ─── Download ──────────────────────────────────────────────────────────────
async function load(src) {
  if (Buffer.isBuffer(src)) return src;
  let lastErr;
  for (let i = 0; i < 2; i++) {
    try {
      const res = await axios.get(String(src), {
        responseType: 'arraybuffer', timeout: 120000, maxContentLength: MAX_DOWNLOAD, maxBodyLength: MAX_DOWNLOAD,
        headers: { 'User-Agent': 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/124 Mobile Safari/537.36' },
      });
      const buf = Buffer.from(res.data);
      if (!buf.length) throw new Error('khali file mili');
      return buf;
    } catch (e) { lastErr = e; }
  }
  throw new Error(`Media download nahi hui (${lastErr?.response?.status || lastErr?.message})`);
}

// ─── ffmpeg ────────────────────────────────────────────────────────────────
async function ffmpeg(input, inExt, outExt, args) {
  const release = await slot();
  const base = path.join(os.tmpdir(), `awan_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
  const inFile = `${base}_in.${inExt}`, outFile = `${base}_out.${outExt}`;
  try {
    fs.writeFileSync(inFile, input);
    const stderr = await new Promise((resolve, reject) => {
      const p = spawn(FFMPEG, ['-hide_banner', '-nostdin', '-y', '-i', inFile, ...args, outFile]);
      let err = '';
      p.stderr.on('data', (d) => { err += d; if (err.length > 20000) err = err.slice(-20000); });
      p.on('error', reject);
      p.on('close', (code) => (code === 0 ? resolve(err) : reject(new Error(`ffmpeg fail (${code}): ${err.split('\n').slice(-3).join(' ').trim()}`))));
      setTimeout(() => { try { p.kill('SIGKILL'); } catch { /* band */ } }, 180000).unref();
    });
    const m = stderr.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
    const seconds = m ? Math.round(+m[1] * 3600 + +m[2] * 60 + +m[3]) : undefined;
    return { buffer: fs.readFileSync(outFile), seconds };
  } finally {
    fs.rm(inFile, { force: true }, () => {});
    fs.rm(outFile, { force: true }, () => {});
    release();
  }
}

// ─── Audio → OGG Opus ──────────────────────────────────────────────────────
async function prepareAudio(src, { ptt = false } = {}) {
  const buf = await load(src);
  const f   = sniff(buf);
  if (f.kind === 'text') throw new Error('Server ne audio ki jagah error bheja. Dobara try karo.');
  if (f.ext === 'ogg') return { buffer: buf, mimetype: OGG };
  if (buf.length > MAX_CONVERT) return { buffer: buf, mimetype: f.mime || 'audio/mpeg' };

  try {
    const { buffer, seconds } = await ffmpeg(buf, f.ext || 'bin', 'ogg', [
      '-vn', '-map_metadata', '-1',
      '-c:a', 'libopus', '-b:a', ptt ? '48k' : '80k', '-vbr', 'on', '-application', ptt ? 'voip' : 'audio',
      '-ar', '48000', '-ac', ptt ? '1' : '2', '-f', 'ogg',
    ]);
    return { buffer, mimetype: OGG, seconds };
  } catch (e) {
    console.error('[media] audio convert fail:', e.message);
    return { buffer: buf, mimetype: f.mime || 'audio/mpeg' };
  }
}

// ─── Audio → MP3 (WhatsApp audio player ke liye) ───────────────────────────
async function prepareMp3(src) {
  const buf = await load(src);
  const f   = sniff(buf);
  if (f.kind === 'text') throw new Error('Server ne audio ki jagah error bheja.');
  if (f.ext === 'mp3') return { buffer: buf, mimetype: 'audio/mpeg' };
  if (buf.length > MAX_CONVERT) return { buffer: buf, mimetype: f.mime || 'audio/mpeg' };

  try {
    const { buffer, seconds } = await ffmpeg(buf, f.ext || 'bin', 'mp3', [
      '-vn', '-map_metadata', '-1',
      '-c:a', 'libmp3lame', '-b:a', '128k', '-ar', '44100', '-ac', '2',
      '-f', 'mp3',
    ]);
    return { buffer, mimetype: 'audio/mpeg', seconds };
  } catch (e) {
    console.error('[media] mp3 convert fail:', e.message);
    return { buffer: buf, mimetype: f.mime || 'audio/mpeg' };
  }
}

// ─── Video → mp4 ───────────────────────────────────────────────────────────
async function prepareVideo(src) {
  const buf = await load(src);
  const f   = sniff(buf);
  if (f.kind === 'text') throw new Error('Server ne video ki jagah error bheja.');
  if (f.ext === 'mp4') return { buffer: buf, mimetype: 'video/mp4' };

  try {
    const { buffer, seconds } = await ffmpeg(buf, f.ext || 'bin', 'mp4', [
      '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '27', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart',
    ]);
    return { buffer, mimetype: 'video/mp4', seconds };
  } catch (e) {
    console.error('[media] video convert fail:', e.message);
    return { buffer: buf, mimetype: f.mime || 'video/mp4' };
  }
}

// ─── Image → jpeg ──────────────────────────────────────────────────────────
async function prepareImage(src) {
  const buf = await load(src);
  const f   = sniff(buf);
  if (f.kind === 'text') throw new Error('Server ne image ki jagah error bheja.');
  if (f.ext === 'jpg' || f.ext === 'png') return { buffer: buf, mimetype: f.mime };

  try {
    return { buffer: await require('sharp')(buf).jpeg({ quality: 90 }).toBuffer(), mimetype: 'image/jpeg' };
  } catch (e) {
    console.error('[media] image convert fail:', e.message);
    return { buffer: buf, mimetype: f.mime || 'image/jpeg' };
  }
}

__exports = { prepareAudio, prepareMp3, prepareVideo, prepareImage, sniff, load, FFMPEG, OGG };

  return __exports;
})();


// ─── Settings ──────────────────────────────────────────────────────────────
const STAGGER_MS   = 1000;                  // 1.2s se thoda kam — tez race
const API_TIMEOUT  = 15000;
const MAX_FILE     = 750 * 1024 * 1024;
const DOC_SECONDS  = 1800;
// Video mode 150 MB tak; us se bari file WhatsApp document banegi.
const DOC_BYTES    = 150 * 1024 * 1024;
const VOICE_BYTES  = 20 * 1024 * 1024;
const CACHE_MS     = 5 * 60 * 1000;
const DL_TIMEOUT   = 600000;                // 10 min (badе files)

const UA = 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36';

const client = axios.create({
  httpAgent:  new http.Agent({ keepAlive: true, maxSockets: 64 }),
  httpsAgent: new https.Agent({ keepAlive: true, maxSockets: 64 }),
  maxRedirects: 10,
  timeout: DL_TIMEOUT,
  headers: { 'User-Agent': UA, Accept: '*/*' },
});

// ─── Helpers ───────────────────────────────────────────────────────────────
const short = (s, n = 90) => String(s || '').replace(/\s+/g, ' ').slice(0, n);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const toSeconds = (d) => {
  if (typeof d === 'number') return d;
  if (!d) return 0;
  const p = String(d).split(':').map(Number);
  if (p.some(Number.isNaN)) return Number(d) || 0;
  return p.reduce((a, b) => a * 60 + b, 0);
};

const cache = new Map();
const cacheGet = (k) => { const e = cache.get(k); if (e && Date.now() - e.t < CACHE_MS) return e.v; cache.delete(k); return null; };
const cacheSet = (k, v) => { cache.set(k, { t: Date.now(), v }); if (cache.size > 200) cache.delete(cache.keys().next().value); };

// ─── URL detection ─────────────────────────────────────────────────────────
const SKIP_KEY = /thumb|cover|avatar|profile|icon|logo|poster|banner|preview|author|music_info|watermark_thumb/i;
const IMG = /\.(jpe?g|png|webp|gif|avif)(\?|$)/i;
const AUD = /\.(mp3|m4a|opus|ogg|weba|aac|wav)(\?|$)/i;
const VID = /\.(mp4|mov|m4v|webm|mkv)(\?|$)/i;

// ─── Response parsing ──────────────────────────────────────────────────────
function collect(obj) {
  const out = [];
  (function walk(v, key) {
    if (typeof v === 'string') {
      if (/^https?:\/\//i.test(v) && !SKIP_KEY.test(key)) out.push({ url: v, key: String(key) });
    } else if (Array.isArray(v)) v.forEach((x) => walk(x, key));
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, k);
  })(obj, '');
  return out;
}

function score(c, kind) {
  let s = 0;
  const u = c.url, k = c.key.toLowerCase();
  if (kind === 'audio') {
    if (AUD.test(u)) s += 6;
    if (/audio|mp3|music|download|link|url/.test(k)) s += 2;
    if (VID.test(u)) s -= 1;
    if (IMG.test(u)) s -= 10;
  } else if (kind === 'video') {
    if (VID.test(u)) s += 6;
    if (/hd|high|1080|720/.test(k)) s += 3;
    if (/video|play|download|url|nowm|no_?watermark|link/.test(k)) s += 2;
    if (/(^|_)wm|watermark/.test(k) && !/nowm|no_?watermark/.test(k)) s -= 3;
    if (AUD.test(u)) s -= 6;
    if (IMG.test(u)) s -= 10;
  } else {
    if (IMG.test(u) || VID.test(u)) s += 3;
    if (AUD.test(u)) s -= 3;
  }
  if (/youtube\.com\/watch|youtu\.be\/|tiktok\.com\/@|instagram\.com\/(p|reel)|facebook\.com\//i.test(u)) s -= 20;
  return s;
}

function findKey(obj, names) {
  const q = [obj];
  while (q.length) {
    const cur = q.shift();
    if (!cur || typeof cur !== 'object') continue;
    for (const n of names) if (typeof cur[n] === 'string' && cur[n].trim()) return cur[n].trim();
    for (const n of names) if (typeof cur[n] === 'number') return cur[n];
    for (const v of Object.values(cur)) if (v && typeof v === 'object') q.push(v);
  }
  return null;
}

function meta(data) {
  const author = findKey(data, ['author', 'channel', 'uploader', 'artist', 'nickname', 'username']);
  return {
    title:    findKey(data, ['title', 'name', 'caption', 'desc']) || '',
    thumb:    findKey(data, ['thumbnail', 'thumb', 'cover', 'image', 'thumbnail_url']) || '',
    author:   typeof author === 'string' ? author : '',
    duration: toSeconds(findKey(data, ['duration', 'seconds', 'length'])),
  };
}

function genericPick(data, kind) {
  const list = collect(data).map((c) => ({ ...c, s: score(c, kind) })).filter((c) => c.s > -5);
  if (!list.length) return null;
  if (kind === 'media') {
    const seen = new Set();
    const items = [];
    for (const c of list) {
      if (seen.has(c.url)) continue;
      seen.add(c.url);
      items.push({ url: c.url, isVideo: VID.test(c.url) || /video|mp4/i.test(c.key) });
    }
    return items.length ? { items: items.slice(0, 10), ...meta(data) } : null;
  }
  list.sort((a, b) => b.s - a.s);
  return { url: list[0].url, alts: list.slice(1, 4).map((c) => c.url), ...meta(data) };
}

// ─── HTTP ──────────────────────────────────────────────────────────────────
async function fetchJson(url) {
  const r = await client.get(url, { timeout: API_TIMEOUT, validateStatus: (s) => s < 500 });
  if (r.status >= 400) throw new Error(`HTTP ${r.status}`);
  let d = r.data;
  if (typeof d === 'string') { try { d = JSON.parse(d); } catch { throw new Error('JSON nahi mila'); } }
  if (d && (d.status === false || d.success === false || d.error === true)) throw new Error(short(d.message || d.msg || d.error || 'API ne mana kiya'));
  return d;
}

async function probe(url) {
  const r = await client.get(url, {
    headers: { Range: 'bytes=0-2047' }, responseType: 'stream', timeout: 10000,
    validateStatus: (s) => s < 400,
  });
  const ct = String(r.headers['content-type'] || '').toLowerCase();
  const chunk = await new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error('probe timeout')), 8000);
    r.data.once('data', (c) => { clearTimeout(t); res(c); });
    r.data.once('end', () => { clearTimeout(t); res(Buffer.alloc(0)); });
    r.data.once('error', (e) => { clearTimeout(t); rej(e); });
  }).finally(() => { try { r.data.destroy(); } catch { /* ignore */ } });
  if (/text\/html|application\/json|text\/plain/.test(ct)) throw new Error(`link media nahi (${ct})`);
  if (media.sniff(chunk).kind === 'text') throw new Error('link media nahi (error page)');
  return true;
}

// ─── Parallel chunk download ───────────────────────────────────────────────
async function single(url, maxBytes, headers) {
  const r = await client.get(url, {
    headers, responseType: 'arraybuffer', timeout: DL_TIMEOUT,
    maxContentLength: maxBytes, maxBodyLength: maxBytes,
  });
  const buf = Buffer.from(r.data);
  if (!buf.length) throw new Error('khali file');
  return buf;
}

async function fetchBuffer(url, { maxBytes = MAX_FILE, headers = {} } = {}) {
  let total = 0, ranged = false;
  try {
    const r = await client.get(url, {
      headers: { ...headers, Range: 'bytes=0-0' }, responseType: 'stream', timeout: 10000,
      validateStatus: (s) => s < 400,
    });
    const cr = r.headers['content-range'];
    try { r.data.destroy(); } catch { /* ignore */ }
    if (r.status === 206 && cr) { total = Number(String(cr).split('/')[1]) || 0; ranged = total > 0; }
    else total = Number(r.headers['content-length']) || 0;
  } catch { /* unknown */ }

  if (total > maxBytes) throw new Error(`File bohat badi (${(total / 1048576).toFixed(0)}MB, limit ${(maxBytes / 1048576).toFixed(0)}MB)`);

  if (ranged && total > 3 * 1024 * 1024) {
    const parts = total > 25 * 1024 * 1024 ? 6 : 4;
    const size  = Math.ceil(total / parts);
    try {
      const chunks = await Promise.all(Array.from({ length: parts }, async (_, i) => {
        const start = i * size, end = Math.min(total - 1, start + size - 1);
        for (let t = 0; t < 3; t++) {
          try {
            const r = await client.get(url, {
              headers: { ...headers, Range: `bytes=${start}-${end}` },
              responseType: 'arraybuffer', timeout: DL_TIMEOUT,
            });
            const b = Buffer.from(r.data);
            if (r.status === 206 && b.length === end - start + 1) return b;
            throw new Error('chunk incomplete');
          } catch (e) { if (t === 2) throw e; await sleep(300); }
        }
      }));
      const buf = Buffer.concat(chunks);
      if (buf.length === total) return buf;
    } catch { /* fallback */ }
  }
  return single(url, maxBytes, headers);
}

// ─── Race engine ───────────────────────────────────────────────────────────
function race(providers, input, kind) {
  return new Promise((resolve, reject) => {
    const errors = [];
    let done = false, finished = 0;
    const started = new Set();

    const launch = (i) => {
      if (done || i >= providers.length || started.has(i)) return;
      started.add(i);
      const p = providers[i];
      (async () => {
        const data = p.call ? await p.call(input) : await fetchJson(p.url(input));
        const r = p.pick ? p.pick(data, input) : genericPick(data, kind);
        if (!r || !(r.url || r.items?.length)) throw new Error('link nahi mila');
        if (!p.skipProbe) await probe(r.url || r.items[0].url);
        return r;
      })().then((r) => {
        if (done) return;
        done = true;
        resolve({ ...r, provider: p.name });
      }).catch((e) => {
        errors.push(`${p.name}: ${short(e.message, 60)}`);
        launch(i + 1);
      }).finally(() => {
        finished++;
        if (!done && finished >= providers.length) {
          reject(new Error(`Sab APIs fail (${providers.length}). ${errors.slice(0, 3).join(' | ')}`));
        }
      });
      setTimeout(() => launch(i + 1), STAGGER_MS).unref?.();
    };
    if (!providers.length) return reject(new Error('Koi API set nahi'));
    launch(0);
  });
}

async function resolve(providers, input, kind = 'media') {
  const key = `${kind}:${providers[0]?.name}:${input}`;
  const hit = cacheGet(key);
  if (hit) return hit;
  const r = await race(providers, input, kind);
  cacheSet(key, r);
  return r;
}

const T = (name, build, pick) => ({ name, url: (input) => build(encodeURIComponent(input)), pick });
const L = (name, call, pick) => ({ name, call, pick });
const ruhend = (fn) => L(`ruhend-${fn}`, async (input) => {
  let rs; try { rs = require('ruhend-scraper'); } catch { throw new Error('ruhend-scraper nahi'); }
  if (typeof rs[fn] !== 'function') throw new Error(`ruhend ${fn} nahi`);
  return rs[fn](input);
});

// ─── Naming & Thumbnails ───────────────────────────────────────────────────
const safeName = (s = 'media') => String(s).replace(/[\\/:*?"<>|\n\r\t]+/g, '_').trim().slice(0, 80) || 'media';

async function buildDocThumb(jpegThumbnail, thumbUrl) {
  if (Buffer.isBuffer(jpegThumbnail) && jpegThumbnail.length) return jpegThumbnail;
  if (!thumbUrl) return null;
  try {
    const r = await client.get(thumbUrl, {
      responseType: 'arraybuffer',
      timeout: 12000,
      maxContentLength: 5 * 1024 * 1024,
    });
    const raw = Buffer.from(r.data);
    if (!raw.length) return null;
    try {
      const sharp = require('sharp');
      return await sharp(raw).resize(320, 180, { fit: 'cover' }).jpeg({ quality: 75 }).toBuffer();
    } catch {
      return raw;
    }
  } catch {
    return null;
  }
}

// ─── SMART SENDERS (media.js pe based) ─────────────────────────────────────

/**
 * VIDEO — auto: chhota -> normal video (mp4 H.264), bada/lamba -> document with title & thumbnail
 */
async function sendVideoSmart(ctx, buf, { title = 'video', seconds = 0, caption = '', jpegThumbnail, thumbUrl = '' } = {}) {
  const asDoc = seconds > DOC_SECONDS || buf.length > DOC_BYTES;
  const prepared = await media.prepareVideo(buf).catch(() => ({ buffer: buf, mimetype: 'video/mp4', seconds: 0 }));
  const finalBuf = prepared?.buffer || buf;
  const mimetype = prepared?.mimetype || 'video/mp4';
  const cleanTitle = safeName(title);

  if (asDoc || finalBuf.length > DOC_BYTES) {
    const thumb = await buildDocThumb(jpegThumbnail, thumbUrl);
    return ctx.sock.sendMessage(ctx.jid, {
      document: finalBuf,
      mimetype: 'video/mp4',
      fileName: `${cleanTitle}.mp4`,
      caption: `${caption}\n\n📁 _Badi file — document ke taur par_`.trim(),
      ...(thumb?.length ? { jpegThumbnail: thumb } : {}),
    }, { quoted: ctx.msg });
  }
  return ctx.sock.sendMessage(ctx.jid, {
    video: finalBuf,
    mimetype,
    caption,
    gifPlayback: false,
  }, { quoted: ctx.msg });
}

/**
 * AUDIO — kabhi document mein nahi jayegi; lambi/badi audio voice note (ptt: true) mein jayegi
 */
async function sendAudioSmart(ctx, buf, { seconds = 0, asVoice = false } = {}) {
  const longOrLarge = seconds > DOC_SECONDS || buf.length > VOICE_BYTES || !!asVoice;
  try {
    const { buffer, mimetype, seconds: dur } = await media.prepareAudio(buf, { ptt: longOrLarge });
    return await ctx.sock.sendMessage(ctx.jid, {
      audio: buffer,
      mimetype: mimetype || (longOrLarge ? 'audio/ogg; codecs=opus' : 'audio/mpeg'),
      ptt: longOrLarge,
      seconds: seconds || dur,
    }, { quoted: ctx.msg });
  } catch {
    const voicePrep = await media.prepareAudio(buf, { ptt: true }).catch(() => ({ buffer: buf, mimetype: 'audio/ogg; codecs=opus' }));
    return ctx.sock.sendMessage(ctx.jid, {
      audio: voicePrep.buffer || buf,
      mimetype: 'audio/ogg; codecs=opus',
      ptt: true,
    }, { quoted: ctx.msg });
  }
}

/**
 * VOICE NOTE (PTT) — OGG Opus voice message
 */
async function sendVoiceSmart(ctx, buf) {
  const { buffer, mimetype } = await media.prepareAudio(buf, { ptt: true });
  return ctx.sock.sendMessage(ctx.jid, {
    audio: buffer, mimetype: mimetype || 'audio/ogg; codecs=opus', ptt: true,
  }, { quoted: ctx.msg });
}

/**
 * IMAGE — auto JPEG/PNG, warna convert
 */
async function sendImageSmart(ctx, buf, { caption = '', title = 'image' } = {}) {
  const { buffer, mimetype } = await media.prepareImage(buf);
  return ctx.sock.sendMessage(ctx.jid, {
    image: buffer, mimetype: mimetype || 'image/jpeg', caption,
  }, { quoted: ctx.msg });
}

/**
 * UNIVERSAL — auto-detect aur bhejo
 * kind: 'auto' | 'video' | 'audio' | 'voice' | 'image' | 'document'
 */
async function sendMediaSmart(ctx, buf, opts = {}) {
  const { kind = 'auto', title = 'media', caption = '', seconds = 0, forceDoc = false, jpegThumbnail, thumbUrl = '' } = opts;
  const f = media.sniff(buf);

  if (forceDoc) {
    const thumb = await buildDocThumb(jpegThumbnail, thumbUrl);
    return ctx.sock.sendMessage(ctx.jid, {
      document: buf, mimetype: f.mime || 'application/octet-stream',
      fileName: `${safeName(title)}.${f.ext || 'bin'}`, caption,
      ...(thumb?.length ? { jpegThumbnail: thumb } : {}),
    }, { quoted: ctx.msg });
  }

  let realKind = kind;
  if (kind === 'auto') {
    if (f.kind === 'av' && f.ext === 'mp4') realKind = 'video';
    else if (f.kind === 'video' || f.kind === 'av') realKind = 'video';
    else if (f.kind === 'audio') realKind = 'audio';
    else if (f.kind === 'image') realKind = 'image';
    else realKind = 'document';
  }

  switch (realKind) {
    case 'video':  return sendVideoSmart(ctx, buf, { title, seconds, caption, jpegThumbnail, thumbUrl });
    case 'audio':  return sendAudioSmart(ctx, buf, { seconds });
    case 'voice':  return sendVoiceSmart(ctx, buf);
    case 'image':  return sendImageSmart(ctx, buf, { caption, title });
    case 'document':
    default: {
      const thumb = await buildDocThumb(jpegThumbnail, thumbUrl);
      return ctx.sock.sendMessage(ctx.jid, {
        document: buf, mimetype: f.mime || 'application/octet-stream',
        fileName: `${safeName(title)}.${f.ext || 'bin'}`, caption,
        ...(thumb?.length ? { jpegThumbnail: thumb } : {}),
      }, { quoted: ctx.msg });
    }
  }
}

// ─── Supplied API capability list ──────────────────────────────────────────
let supportedSitesCache = { at: 0, value: null };
async function fetchSupportedSites() {
  const config = require('../config');
  if (supportedSitesCache.value && Date.now() - supportedSitesCache.at < 30 * 60 * 1000) return supportedSitesCache.value;
  try {
    const { data } = await client.get(config.downloader.supportedSitesUrl, { timeout: 15000 });
    const value = data?.data || data;
    if (value && typeof value === 'object') supportedSitesCache = { at: Date.now(), value };
    return value;
  } catch (error) {
    console.warn('[downloader] supported-sites lookup skipped:', error.message);
    return null;
  }
}

// ─── Exports ───────────────────────────────────────────────────────────────
module.exports = {
  media,
  resolve, T, L, ruhend, fetchBuffer, probe, fetchJson, genericPick, meta, findKey, toSeconds, safeName,
  fetchSupportedSites,
  sendVideoSmart, sendAudioSmart, sendVoiceSmart, sendImageSmart, sendMediaSmart,
  media,   // taake plugin directly media.prepareAudio etc. use kar sake
  MAX_FILE, DOC_SECONDS, DOC_BYTES, client,
};
