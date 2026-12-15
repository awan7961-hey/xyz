'use strict';
// plugins/ssweb.js — Website Screenshot (ALAG file, .ssweb sirf yahan hai)
// ─────────────────────────────────────────────────────────────────────────────
//   `.ssweb <url>`                    → Mobile + Tablet + Desktop, aik ke
//                                        baad aik, har aik milte hi send.
//   `.ssweb <url> 1` / mobile        → sirf Mobile
//   `.ssweb <url> 2` / tablet        → sirf Tablet
//   `.ssweb <url> 3` / desktop       → sirf Desktop
//   `.ssweb <url> all`               → teeno (default jaisa)
//   Aliases: .screenshot, .ss
//
//   API 1 — OmegaTech (user ki API, pehle wali):
//     https://api.omegatech.app/api/tools/ssweb?action=screenshot
//       &url=<encoded>&device=<mobile|tablet|desktop>&raw=false
//     raw=false → JSON milta hai: { success:true, data:{ screenshot_url } }
//     raw=true  → seedha IMAGE milti hai (buffer), koi link nahi.
//     Dono mode AIK SAATH nahi chalte — is liye pehle raw=false (JSON),
//     aur sirf aakhir me fallback ke tor par raw=true (direct image).
//
//   API 2 — Microlink direct (OmegaTech ka bhi YEHI backend hai —
//     screenshot_url iad.microlink.io ka hota hai):
//     https://api.microlink.io/?url=<encoded>&screenshot=true
//       &viewport.width=..&viewport.height=.. (+ isMobile tablet/mobile)
//     JSON: { status:"success", data:{ screenshot:{ url } } }
//
//   PURANA MASLA (kyun "screenshot nahi liya ja saka" aata tha):
//     1) API kabhi fatafat jawab deti hai, kabhi der se — purana code
//        pehli fail par hi haar maan leta tha, dobara try hi nahi karta tha.
//     2) OmegaTech ki free DAILY LIMIT chhoti hai — limit khatam ho to
//        HTTP 500 { error:"Your daily rate limit has been reached..." }
//        aata hai, aur purana code asal wajah chhupa deta tha.
//   IS FILE MEIN FIX:
//     1) HAR device par RETRY: OmegaTech JSON 3 dafa (3s, 8s gap), phir
//        Microlink 2 dafa, phir aakhir me OmegaTech raw=true direct image.
//        Aik device fail ho to bhi baaki devices chalte hain.
//     2) Lamba timeout: har API call 120 second tak wait karti hai.
//     3) Cache: data/ssweb-cache.json (6 ghante) — dobara wohi site ho to
//        API call hoti hi nahi, seedha cached screenshot bhejta hai.
//     4) Sequential + har screenshot milte hi send — teeno ka wait nahi.
//     5) Fail ho to ASAL wajah batata hai (rate limit / timeout / API
//        error), khaali "screenshot nahi liya ja saka" kabhi nahi.
//   Koi nayi dependency nahi — axios + sharp pehle se package.json me hain.

const fs = require('fs');
const path = require('path');
const axios = require('axios');
const { cmd } = require('../cmd');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const SSWEB_API = 'https://api.omegatech.app/api/tools/ssweb';
const CACHE_FILE = path.join(__dirname, '..', 'data', 'ssweb-cache.json');
const CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 ghante
const API_TIMEOUT_MS = 120000; // 120s — API der se bhi jawab de to wait karo
const DOWNLOAD_TIMEOUT_MS = 90000;
const BETWEEN_DEVICES_MS = 1500;

const DEVICES = [
  { key: 'mobile', num: '1', label: 'Mobile 📱', width: 390, height: 844, mobile: true },
  { key: 'tablet', num: '2', label: 'Tablet 📟', width: 768, height: 1024, mobile: false },
  { key: 'desktop', num: '3', label: 'Desktop 🖥️', width: 1280, height: 800, mobile: false },
];

const http = axios.create({
  timeout: API_TIMEOUT_MS,
  maxBodyLength: 100 * 1024 * 1024,
  maxContentLength: 100 * 1024 * 1024,
  headers: { 'User-Agent': UA },
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ── Pure helpers (tests inhe check karte hain) ───────────────────────────────

function isImageBuffer(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 100) return false;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return true; // PNG
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return true; // JPEG
  if (buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46) return true; // WEBP
  return false;
}

function isRateLimitError(msg) {
  return /rate limit|daily.*limit|upgrade to a pro|quota|too many requests/i.test(String(msg || ''));
}

function isTimeoutError(err) {
  const m = String(err?.message || err || '').toLowerCase();
  return err?.code === 'ECONNABORTED' || /timeout|timed out|socket hang up/i.test(m);
}

/** `.ssweb <url> [1|2|3|mobile|tablet|desktop|all]` — URL + device select karo. */
function parseSswebArgs(text) {
  const tokens = String(text || '').trim().split(/\s+/).filter(Boolean);
  const urlToken = tokens.find((t) =>
    /^https?:\/\//i.test(t) || /^[\w-]+(\.[\w-]+)+(:\d+)?(\/\S*)?$/.test(t));
  const selToken = tokens.find((t) =>
    t !== urlToken && /^(1|2|3|mobile|mob|tablet|tab|desktop|desk|all)$/i.test(t));
  let url = null;
  if (urlToken) {
    try {
      const u = new URL(/^https?:\/\//i.test(urlToken) ? urlToken : `https://${urlToken}`);
      if (['http:', 'https:'].includes(u.protocol)) url = u.href;
    } catch { url = null; }
  }
  if (url) {
    const host = new URL(url).hostname.toLowerCase();
    const blocked = host === 'localhost' || host.endsWith('.localhost') || host === '127.0.0.1'
      || host === '::1' || /^10\./.test(host) || /^192\.168\./.test(host)
      || /^172\.(1[6-9]|2\d|3[01])\./.test(host);
    if (blocked) url = null;
  }
  return { url, sel: selToken ? selToken.toLowerCase() : null };
}

/** Selector se devices ki list: '1'/mobile → [mobile], khaali/all → teeno. */
function selectDevices(sel) {
  if (!sel || sel === 'all') return DEVICES;
  const hit = DEVICES.find((d) => d.key === sel || d.num === sel
    || (sel === 'mob' && d.key === 'mobile')
    || (sel === 'tab' && d.key === 'tablet')
    || (sel === 'desk' && d.key === 'desktop'));
  return hit ? [hit] : DEVICES;
}

// ── Cache (6 ghante, data/ssweb-cache.json — data/ gitignore me hai) ─────────

function loadCache() {
  try {
    const data = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8'));
    if (data && typeof data === 'object') return data;
  } catch { /* pehli dafa / kharab file */ }
  return {};
}

function saveCache(cache) {
  try {
    fs.mkdirSync(path.dirname(CACHE_FILE), { recursive: true });
    const entries = Object.entries(cache).slice(-60);
    fs.writeFileSync(CACHE_FILE, JSON.stringify(Object.fromEntries(entries)));
  } catch (e) { console.error('[ssweb] cache save fail:', e.message); }
}

function cacheGet(url, device) {
  const hit = loadCache()[`${device}::${url}`];
  if (hit && hit.url && Date.now() - (hit.at || 0) < CACHE_TTL_MS) return hit.url;
  return null;
}

function cacheSet(url, device, shotUrl) {
  const cache = loadCache();
  cache[`${device}::${url}`] = { url: shotUrl, at: Date.now() };
  saveCache(cache);
}

// ── Image download (retry ke saath) ──────────────────────────────────────────

async function downloadImage(url, attempts = 2) {
  let lastErr = null;
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await http.get(url, {
        responseType: 'arraybuffer',
        timeout: DOWNLOAD_TIMEOUT_MS,
        maxRedirects: 5,
        validateStatus: () => true,
      });
      const buf = Buffer.from(res.data || []);
      if (res.status < 400 && isImageBuffer(buf)) return buf;
      throw new Error(`image download HTTP ${res.status}`);
    } catch (e) {
      lastErr = e;
      console.error(`[ssweb] download try ${i + 1} fail:`, e.message);
      if (i < attempts - 1) await sleep(3000);
    }
  }
  throw lastErr || new Error('image download fail');
}

// ── API 1: OmegaTech JSON (raw=false → screenshot_url) ───────────────────────

async function fetchViaOmegaJson(device, targetHref) {
  const res = await http.get(
    `${SSWEB_API}?action=screenshot&url=${encodeURIComponent(targetHref)}&device=${device}&raw=false`,
    { timeout: API_TIMEOUT_MS, validateStatus: () => true }
  );
  const shot = res.data?.data?.screenshot_url || res.data?.screenshot_url;
  if (shot && typeof shot === 'string') return shot;
  const apiErr = res.data?.error || res.data?.message || `HTTP ${res.status}`;
  throw new Error(String(apiErr));
}

// ── API 1b: OmegaTech DIRECT IMAGE (raw=true → seedha image buffer) ─────────
// Sirf aakhir me fallback — JSON mode se alag call, aik saath nahi.
async function fetchViaOmegaRaw(device, targetHref) {
  const res = await http.get(
    `${SSWEB_API}?action=screenshot&url=${encodeURIComponent(targetHref)}&device=${device}&raw=true`,
    { responseType: 'arraybuffer', timeout: API_TIMEOUT_MS, validateStatus: () => true }
  );
  const buf = Buffer.from(res.data || []);
  if (res.status < 400 && isImageBuffer(buf)) return buf;
  const text = buf.toString('utf8', 0, 200);
  throw new Error(`raw=true HTTP ${res.status} ${text.replace(/\s+/g, ' ').slice(0, 100)}`);
}

// ── API 2: Microlink direct (OmegaTech ka bhi yehi backend hai) ─────────────

async function fetchViaMicrolink(dev, targetHref) {
  const q = new URLSearchParams({
    url: targetHref,
    screenshot: 'true',
    'viewport.width': String(dev.width),
    'viewport.height': String(dev.height),
  });
  if (dev.mobile) q.set('viewport.isMobile', 'true');
  const res = await http.get(`https://api.microlink.io/?${q.toString()}`, {
    timeout: API_TIMEOUT_MS,
    validateStatus: () => true,
  });
  const shot = res.data?.data?.screenshot?.url;
  if (shot && typeof shot === 'string') return shot;
  throw new Error(res.data?.message || `Microlink HTTP ${res.status}`);
}

// ── Aik device ka screenshot — poora retry chain ─────────────────────────────
// Order: cache → Omega JSON x3 → Microlink x2 → Omega raw=true x1.
// Har step fail ho to agla try hota hai; haar sirf sab khatam hone par.
async function fetchScreenshot(dev, targetHref) {
  const cached = cacheGet(targetHref, dev.key);
  if (cached) {
    try {
      return { ok: true, buf: await downloadImage(cached), from: 'cache' };
    } catch (e) {
      console.error('[ssweb] cache download fail, API se lunga:', e.message);
    }
  }

  let lastErr = null;
  let rateLimited = false;

  // OmegaTech JSON — 3 koshish (3s, 8s gap). API der se jawab de to bhi mile.
  for (let i = 0; i < 3; i++) {
    try {
      const shotUrl = await fetchViaOmegaJson(dev.key, targetHref);
      const buf = await downloadImage(shotUrl);
      cacheSet(targetHref, dev.key, shotUrl);
      return { ok: true, buf, from: 'omega-json' };
    } catch (e) {
      lastErr = e;
      console.error(`[ssweb] omega-json ${dev.key} try ${i + 1} fail:`, e.message);
      if (isRateLimitError(e.message)) { rateLimited = true; break; } // limit hai to retry bekaar
      if (i < 2) await sleep(i === 0 ? 3000 : 8000);
    }
  }

  // Microlink direct — 2 koshish (OmegaTech ka backend, alag quota).
  for (let i = 0; i < 2; i++) {
    try {
      const shotUrl = await fetchViaMicrolink(dev, targetHref);
      const buf = await downloadImage(shotUrl);
      cacheSet(targetHref, dev.key, shotUrl);
      return { ok: true, buf, from: 'microlink' };
    } catch (e) {
      lastErr = e;
      console.error(`[ssweb] microlink ${dev.key} try ${i + 1} fail:`, e.message);
      if (i < 1) await sleep(4000);
    }
  }

  // Aakhri: OmegaTech raw=true — seedha image, koi link nahi.
  try {
    const buf = await fetchViaOmegaRaw(dev.key, targetHref);
    return { ok: true, buf, from: 'omega-raw' };
  } catch (e) {
    lastErr = e;
    console.error(`[ssweb] omega-raw ${dev.key} fail:`, e.message);
  }

  // Sab fail — ASAL wajah batao, khaali "nahi liya ja saka" nahi.
  let reason;
  if (rateLimited || isRateLimitError(lastErr?.message)) {
    reason = 'OmegaTech API daily limit is over. Try again tomorrow or upgrade to PRO — Microlink is not responding either.';
  } else if (isTimeoutError(lastErr)) {
    reason = 'The API did not answer in 2 minutes (timeout). Try again — screenshots often work on the second try.';
  } else {
    reason = `API error: ${String(lastErr?.message || lastErr || 'unknown').slice(0, 150)}`;
  }
  return { ok: false, reason };
}

// Bari screenshot (3840px) ko 1280px JPEG banao — WhatsApp send tez ho.
async function shrinkShot(buf) {
  try {
    const sharp = require('sharp');
    const img = sharp(buf);
    const meta = await img.metadata();
    if (meta.width && meta.width > 1280) {
      return await img.resize(1280, null, { withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer();
    }
    return await img.jpeg({ quality: 82 }).toBuffer();
  } catch {
    return buf;
  }
}

// ── Command ──────────────────────────────────────────────────────────────────

cmd({
  pattern: 'ssweb',
  alias: ['screenshot', 'ss'],
  desc: 'Website screenshot: .ssweb <url> [1=mobile 2=tablet 3=desktop]',
  category: 'tools',
  filename: __filename,
}, async (conn, mek, m, ctx) => {
  const { url, sel } = parseSswebArgs(ctx.text);
  if (!url) {
    return ctx.usage('ssweb <url> [1|2|3]\n.ssweb example.com\n.ssweb example.com 1 — Mobile only\n.ssweb example.com 2 — Tablet only\n.ssweb example.com 3 — Desktop only');
  }
  const devices = selectDevices(sel);
  const names = devices.map((d) => d.label).join(' + ');
  await ctx.reply(`📸 Taking screenshot...\n${names}\n${url}\n_I'll send each screenshot as soon as it's ready._`);

  let sent = 0;
  let fetched = 0;
  let lastSendError = '';
  for (const dev of devices) {
    try {
      const result = await fetchScreenshot(dev, url);
      if (!result.ok) {
        await ctx.reply(`❌ ${dev.label} — failed.\n${result.reason || ''}`.trim());
      } else {
        fetched++;
        const caption = `📸 *${dev.label} — ${url}*` + (ctx.config?.footer ? `\n\n${ctx.config.footer}` : '');
        try {
          await ctx.sendImage(await shrinkShot(result.buf), caption);
          sent++;
        } catch (e) {
          lastSendError = String(e?.message || e).slice(0, 150);
          console.error('[ssweb] send fail', dev.key, e.message);
          await ctx.reply(`❌ ${dev.label} — screenshot was ready, but sending failed: ${lastSendError}`);
        }
      }
    } catch (e) {
      console.error('[ssweb] device error', dev.key, e?.stack || e?.message);
      await ctx.reply(`❌ ${dev.label} — error: ${String(e?.message || e).slice(0, 120)}`);
    }
    await sleep(BETWEEN_DEVICES_MS);
  }

  if (devices.length > 1 && sent === 0) {
    if (fetched > 0) {
      await ctx.reply(`Screenshots were ready but could not be sent.${lastSendError ? ` Error: ${lastSendError}` : ''}`);
    } else {
      await ctx.reply('All devices failed — see the reasons above. Try again in a bit, the API often answers on the second try.');
    }
  }
});

module.exports = { parseSswebArgs, selectDevices, isRateLimitError, isImageBuffer, DEVICES, fetchScreenshot, shrinkShot };
