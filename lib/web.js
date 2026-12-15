// lib/web.js — website + API server (Node ka built-in http, koi extra package nahi)
//
//   Website
//     GET  /                         → public/pair.html
//
//   Pairing API  (CORS khula hai — alag frontend / alag server se bhi chalti hai)
//     GET  /code?number=923…         → { status:true, code:"12345678", formatted:"1234-5678", … }
//                                       { status:true, state:"already_connected" | "reconnecting" }
//                                       { status:false, state:"queued", position:3 }  (line me ho — /pair-status se poll karo)
//                                       { status:false, error:"…" }
//     GET  /pair-status?number=923…   → line/code ki halat (poll ke liye; pairing shuru nahi karta, /code wali rate limit nahi lagti)
//     GET  /status?number=923…       → { isConnected }
//     GET  /api/info                 → { total, online, offline, capacity, … }
//     GET  /ping                     → bot chal raha hai?
//
//   Control API  (key = CONTROL_KEY, sab servers par ek jaisi) — GET ya POST, dono
//     /follow?key=…&url=<channel link>                              saare bots channel follow karein
//     /unfollow?key=…&url=<channel link>                            saare bots channel unfollow karein
//     /chreact?key=…&url=<post link>&emojis=🥰,💪🏻,🔥               saare bots random emoji se react karein
//     /chpoll?key=…&url=<poll post link>&option=2                   saare bots us option par vote karein
//     /disconnect/923…?key=…  (ya /disconnect?number=923…&key=…)    is server ka socket drop karo (session/creds mehfooz, heal/adopt 15-60s me dobara connect karega)
//     (purane /api/follow /api/react /api/poll bhi chalte hain)
//
//   Report API  (key = CONTROL_KEY) — lambi job, is liye 2 hisse:
//     /report?key=…&target=923…&reason=spam&count=2&block=0        job shuru, foran { accepted:true, job } jawab
//     /report-status?key=…&job=<id>                                job ka natija: { done:false } ya { done:true, ...result }
//     (Report saare bots par ek ek karke chalti hai, is liye foran jawab nahi de sakta —
//      pehle /report se job lo, phir /report-status se natija poochho.)
//
//   Channel Report API  (key = CONTROL_KEY) — waisa hi, channel ke liye:
//     /chreport?key=…&channel=<link ya JID>&count=2&unfollow=0     job shuru, foran { accepted:true, job } jawab
//     /chreport-status?key=…&job=<id>                              job ka natija
//     /chpoll-async?key=…&post=<poll post link>&option=B&delayMs=5000  poll vote job shuru (async)
//     /chpoll-async-status?key=…&job=<id>                          job ka natija
//     (Naam /chpoll-async is liye: /chpoll pehle se sync poll endpoint hai
//     (.cpoll ke liye) — naya async job us se takrata nahi.)

'use strict';

const http   = require('http');
const fs     = require('fs');
const path   = require('path');
const crypto = require('crypto');
const chalk  = require('chalk');
const cfg      = require('../config');
const sessions = require('./supabase').sessions;
const control  = require('./control');
const connection = require('./connection');
const cluster    = require('./supabase').cluster;

// ── Multi-server: manager website ke liye ────────────────────────────────────
// activeSessions = is server par chal rahe / connect ho rahe numbers ki Map (connection.js ki sessions Map hi hai)
// MAX_SESSIONS   = is server ki limit (Heroku Config Vars me MAX_SESSIONS, config.js isay cfg.maxSessions me rakhta hai)
const activeSessions = connection.sessions;
const MAX_SESSIONS   = cfg.maxSessions;

const PUBLIC = path.resolve(__dirname, '../public');
const TYPES  = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };

// IP ke hisab se limit
const hits = new Map();
function limited(ip, bucket, max, windowMs) {
  const key = `${bucket}:${ip}`, now = Date.now();
  const list = (hits.get(key) || []).filter((t) => now - t < windowMs);
  list.push(now); hits.set(key, list);
  return list.length > max;
}
setInterval(() => hits.clear(), 60 * 60 * 1000).unref();

// ─── Report jobs ─────────────────────────────────────────────────────────────
// /report lambi job hai (saare bots, ek ek karke) — Heroku/Node ke timeout se
// bachne ke liye job background me chalti hai, /report foran job id deta hai.
const reportJobs = new Map();   // jobId → { done, startedAt, result }
setInterval(() => {
  const now = Date.now();
  for (const [id, j] of reportJobs) if (now - j.startedAt > 15 * 60 * 1000) reportJobs.delete(id);
}, 5 * 60 * 1000).unref();

// CORS: frontend kisi bhi domain par ho, API chalni chahiye
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, x-api-key',
  'Access-Control-Max-Age': '86400',
};

const json = (res, code, data) => {
  res.writeHead(code, { ...CORS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(JSON.stringify(data));
};

const readBody = (req) => new Promise((resolve, reject) => {
  let raw = '';
  req.on('data', (c) => { raw += c; if (raw.length > 4096) { reject(new Error('Request bohat bari hai')); req.destroy(); } });
  req.on('end', () => { try { resolve(JSON.parse(raw || '{}')); } catch { reject(new Error('Request sahi nahi hai')); } });
});

function serveStatic(res, urlPath) {
  const name = urlPath === '/' ? 'pair.html' : decodeURIComponent(urlPath).replace(/^\/+/, '');
  const file = path.resolve(PUBLIC, name);
  const type = TYPES[path.extname(file)];
  if (!file.startsWith(PUBLIC + path.sep) || !type || !fs.existsSync(file)) return false;
  res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
  fs.createReadStream(file).pipe(res);
  return true;
}

// ─── Control API ─────────────────────────────────────────────────────────────
function keyOk(given) {
  if (!cfg.controlKey || !given) return false;
  const a = crypto.createHash('sha256').update(String(given)).digest();
  const b = crypto.createHash('sha256').update(cfg.controlKey).digest();
  return crypto.timingSafeEqual(a, b);
}

// Link ka naam kuch bhi ho: url / link / channel / post — sab chalta hai
const linkOf = (p) => p.url || p.link || p.channel || p.post;
const ACTIONS = {
  follow:   (p) => control.follow({ channel: linkOf(p) }),
  unfollow: (p) => control.unfollow({ channel: linkOf(p) }),
  react:    (p) => control.react({ post: linkOf(p), emojis: p.emojis || p.emoji }),
  poll:     (p) => control.poll({ post: linkOf(p), option: p.option ?? p.vote ?? p.opt }),
};

async function handleControl(req, res, url, ip, action) {
  if (!cfg.controlKey) {
    return json(res, 503, { status: false, message: 'Is server par CONTROL_KEY set nahi hai (Variables me daalo).' });
  }
  if (limited(ip, 'control', 30, 10 * 60 * 1000)) return json(res, 429, { status: false, message: 'Bohat zyada requests.' });

  const params = Object.fromEntries(url.searchParams);
  if (req.method === 'POST') Object.assign(params, await readBody(req));

  if (!keyOk(req.headers['x-api-key'] || params.key)) {
    console.log(chalk.red(`[web] 🔒 Galat CONTROL_KEY (${action}) from ${ip}`));
    return json(res, 401, { status: false, message: 'Key galat hai.' });
  }

  console.log(chalk.cyan(`[web] 🎛️  /api/${action} chala (${control.onlineBots().length} bots online)`));
  try {
    return json(res, 200, await ACTIONS[action](params));
  } catch (e) {
    return json(res, 200, { status: false, action, message: e.message });
  }
}

// ─── Disconnect API (CONTROL_KEY) ────────────────────────────────────────────
// GET /disconnect/923…?key=…  ya  GET /disconnect?number=923…&key=…
// Sirf is server par chal rahe socket ko drop karta hai — session/creds
// Supabase me mehfooz rehte hain, heal/adopt 15-60s me dobara connect karta
// hai. Number normalize hota hai (+92… / 92… / 0334… sab ek hi number).
async function handleDisconnect(req, res, url, ip) {
  if (!cfg.controlKey) {
    return json(res, 503, { status: false, message: 'Is server par CONTROL_KEY set nahi hai (Variables me daalo).' });
  }
  if (limited(ip, 'disconnect', 10, 60 * 1000)) return json(res, 429, { status: false, message: 'Bohat zyada requests. 1 minute baad try karo.' });

  const params = Object.fromEntries(url.searchParams);
  if (!keyOk(req.headers['x-api-key'] || params.key)) {
    console.log(chalk.red(`[web] 🔒 Galat CONTROL_KEY (disconnect) from ${ip}`));
    return json(res, 401, { status: false, message: 'Key galat hai.' });
  }

  // Number path se (/disconnect/923…) ya query se (/disconnect?number=923…)
  let raw = params.number || params.num || '';
  const m = url.pathname.match(/^\/disconnect\/(.+)$/);
  if (m) { try { raw = decodeURIComponent(m[1]); } catch { raw = m[1]; } }
  const number = sessions.normalizeNumber(String(raw).replace(/\D/g, ''));
  if (number.length < 10 || number.length > 15) {
    return json(res, 400, { status: false, message: 'Number sahi nahi hai. Jaise: /disconnect/923001234567' });
  }

  if (!connection.sessions.has(number)) {
    return json(res, 200, { status: false, number, dropped: false, message: 'Ye number is server par nahi hai. /status?number= se check karo ke bot kahan connected hai.' });
  }

  console.log(chalk.yellow(`[web] 🔌 /disconnect +${number} (${ip}) — socket drop kar raha hun`));
  await connection.drop(number);
  return json(res, 200, { status: true, number, dropped: true, message: 'Socket drop kar diya — session/creds mehfooz hain, heal/adopt 15-60s me dobara connect karega.' });
}

// ─── Report API (async job) ──────────────────────────────────────────────────
// POST/GET /report → job shuru karo, foran job id wapas (report background me)
// GET /report-status → job ka natija (done:false = abhi chal rahi hai)
async function handleReport(req, res, url, ip) {
  if (!cfg.controlKey) {
    return json(res, 503, { status: false, message: 'Is server par CONTROL_KEY set nahi hai (Variables me daalo).' });
  }
  if (limited(ip, 'control', 30, 10 * 60 * 1000)) return json(res, 429, { status: false, message: 'Bohat zyada requests.' });

  const params = Object.fromEntries(url.searchParams);
  if (req.method === 'POST') Object.assign(params, await readBody(req));

  if (!keyOk(req.headers['x-api-key'] || params.key)) {
    console.log(chalk.red(`[web] 🔒 Galat CONTROL_KEY (report) from ${ip}`));
    return json(res, 401, { status: false, message: 'Key galat hai.' });
  }

  const target = String(params.target || params.number || '').replace(/\D/g, '');
  const reason = String(params.reason || 'spam').slice(0, 200);
  const count  = Math.min(Math.max(parseInt(params.count, 10) || 1, 1), 5);
  const block  = params.block === '1' || params.block === 'true';
  if (target.length < 10 || target.length > 15) {
    return json(res, 400, { status: false, message: 'Target number sahi nahi hai. Jaise: target=923001234567' });
  }

  const jobId = crypto.randomBytes(8).toString('hex');
  const job = { done: false, startedAt: Date.now(), result: null };
  reportJobs.set(jobId, job);
  console.log(chalk.cyan(`[web] 🚨 /report job ${jobId} shuru (target +${target}, ${control.onlineBots().length} bots online)`));

  // Background me chalao — jawab ka wait nahi karna
  control.report({ target, reason, count, block })
    .then((r) => { job.done = true; job.result = r; })
    .catch((e) => { job.done = true; job.result = { status: false, action: 'report', target, message: e.message }; });

  return json(res, 200, { status: true, accepted: true, action: 'report', job: jobId, target, count, block, message: 'Report shuru ho gayi — /report-status se natija poochho.' });
}

async function handleReportStatus(req, res, url, ip) {
  if (!cfg.controlKey) {
    return json(res, 503, { status: false, message: 'Is server par CONTROL_KEY set nahi hai (Variables me daalo).' });
  }
  const params = Object.fromEntries(url.searchParams);
  if (!keyOk(req.headers['x-api-key'] || params.key)) {
    return json(res, 401, { status: false, message: 'Key galat hai.' });
  }
  const job = reportJobs.get(String(params.job || ''));
  if (!job) return json(res, 404, { status: false, done: false, message: 'Job nahi mila (purana ho gaya ya galat id).' });
  if (!job.done) return json(res, 200, { status: true, done: false, message: 'Report abhi chal rahi hai…' });
  return json(res, 200, { status: true, done: true, ...job.result });
}

// ─── Channel Report API (async job — /report jaisa) ─────────────────────────
// POST/GET /chreport → job shuru karo, foran job id wapas (channel report background me)
// GET /chreport-status → job ka natija (handleReportStatus hi use hota hai)
async function handleChreport(req, res, url, ip) {
  if (!cfg.controlKey) {
    return json(res, 503, { status: false, message: 'Is server par CONTROL_KEY set nahi hai (Variables me daalo).' });
  }
  if (limited(ip, 'control', 30, 10 * 60 * 1000)) return json(res, 429, { status: false, message: 'Bohat zyada requests.' });

  const params = Object.fromEntries(url.searchParams);
  if (req.method === 'POST') Object.assign(params, await readBody(req));

  if (!keyOk(req.headers['x-api-key'] || params.key)) {
    console.log(chalk.red(`[web] 🔒 Galat CONTROL_KEY (chreport) from ${ip}`));
    return json(res, 401, { status: false, message: 'Key galat hai.' });
  }

  const channel = String(params.channel || params.url || params.link || '').trim();
  const count   = Math.min(Math.max(parseInt(params.count, 10) || 1, 1), 5);
  const unfollow = params.unfollow === '1' || params.unfollow === 'true';
  if (!channel) {
    return json(res, 400, { status: false, message: 'Channel link ya JID nahi diya. Jaise: channel=https://whatsapp.com/channel/0029VaXXXX' });
  }

  const jobId = crypto.randomBytes(8).toString('hex');
  const job = { done: false, startedAt: Date.now(), result: null };
  reportJobs.set(jobId, job);
  console.log(chalk.cyan(`[web] 🚨 /chreport job ${jobId} shuru (channel ${channel.slice(0, 60)}, ${control.onlineBots().length} bots online)`));

  // Background me chalao — jawab ka wait nahi karna
  control.chreport({ channel, count, unfollow })
    .then((r) => { job.done = true; job.result = r; })
    .catch((e) => { job.done = true; job.result = { status: false, action: 'chreport', channel, message: e.message }; });

  return json(res, 200, { status: true, accepted: true, action: 'chreport', job: jobId, channel, count, unfollow, message: 'Channel report shuru ho gayi — /chreport-status se natija poochho.' });
}

// POST/GET /chpoll-async → poll vote job shuru karo, foran job id wapas (background me)
// GET /chpoll-async-status → job ka natija (handleReportStatus hi use hota hai)
// Naam /chpoll-async is liye: /chpoll pehle se sync poll endpoint hai
// (.cpoll ke liye, control.poll) — naya async job us se takrata nahi.
async function handleChpollAsync(req, res, url, ip) {
  if (!cfg.controlKey) {
    return json(res, 503, { status: false, message: 'Is server par CONTROL_KEY set nahi hai (Variables me daalo).' });
  }
  if (limited(ip, 'control', 30, 10 * 60 * 1000)) return json(res, 429, { status: false, message: 'Bohat zyada requests.' });

  const params = Object.fromEntries(url.searchParams);
  if (req.method === 'POST') Object.assign(params, await readBody(req));

  if (!keyOk(req.headers['x-api-key'] || params.key)) {
    console.log(chalk.red(`[web] 🔒 Galat CONTROL_KEY (chpoll) from ${ip}`));
    return json(res, 401, { status: false, message: 'Key galat hai.' });
  }

  const post = String(params.post || params.url || params.link || '').trim();
  const option = String(params.option || '').trim();
  // delayMs=0 ka matlab NO delay hai (0 falsy hota hai, is liye || 3000
  // use nahi kar sakte — 0 ko 3000 bana deta tha). NaN ho to default 3s.
  let delayMs = parseInt(params.delayMs, 10);
  if (Number.isNaN(delayMs)) delayMs = 3000;
  delayMs = Math.min(Math.max(delayMs, 0), 60000);
  // Poll count (limit) — is server par sirf utne bots vote karein.
  // count na ho / 0 ho to saare bots. Plugin total count ko servers
  // me baantta hai (server by server, jab tak total pura na ho).
  const countRaw = parseInt(params.count, 10);
  const count = Number.isInteger(countRaw) && countRaw > 0 ? countRaw : null;
  if (!post || !option) {
    return json(res, 400, { status: false, message: 'Poll post link aur option dono chahiye. Jaise: post=https://whatsapp.com/channel/0029VaXXXX/123&option=B' });
  }

  const jobId = crypto.randomBytes(8).toString('hex');
  const job = { done: false, startedAt: Date.now(), result: null };
  reportJobs.set(jobId, job);
  console.log(chalk.cyan(`[web] 🗳️ /chpoll-async job ${jobId} shuru (post ${post.slice(0, 60)}, option ${option}, delay ${delayMs}ms${count ? `, count ${count}` : ''}, ${control.onlineBots().length} bots online)`));

  // Background me chalao — jawab ka wait nahi karna
  control.chpoll({ post, option, delayMs, count })
    .then((r) => { job.done = true; job.result = r; })
    .catch((e) => { job.done = true; job.result = { status: false, action: 'chpoll', post, message: e.message }; });

  return json(res, 200, { status: true, accepted: true, action: 'chpoll', job: jobId, post, option, delayMs, count, message: 'Channel poll shuru ho gaya — /chpoll-async-status se natija poochho.' });
}

// ─── Server ──────────────────────────────────────────────────────────────────
function start() {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const ip  = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();

    if (req.method === 'OPTIONS') { res.writeHead(204, CORS); return res.end(); }
    cluster.learnUrl(req.headers['x-forwarded-host'] || req.headers.host, req.headers['x-forwarded-proto']);

    try {
      if (req.method === 'GET' && serveStatic(res, url.pathname)) return;

      if (url.pathname === '/ping' || url.pathname === '/health') {
        return json(res, 200, { status: 'active', message: 'AWAN-MD is running 🔥', ...(await sessions.stats()) });
      }

      // GET /api/active → { count, limit }  (manager isay dekh kar server "bhara hai ya nahi" janta hai)
      if (url.pathname === '/api/active') {
        return json(res, 200, { count: activeSessions.size, limit: MAX_SESSIONS, server: cluster.SERVER_ID });
      }

      // Report (async job — lambi hoti hai, is liye alag route)
      if (url.pathname === '/report' || url.pathname === '/api/report') {
        return await handleReport(req, res, url, ip);
      }
      if (url.pathname === '/report-status' || url.pathname === '/api/report-status') {
        return await handleReportStatus(req, res, url, ip);
      }

      // Channel report (async job — /report jaisa)
      if (url.pathname === '/chreport' || url.pathname === '/api/chreport') {
        return await handleChreport(req, res, url, ip);
      }
      if (url.pathname === '/chreport-status' || url.pathname === '/api/chreport-status') {
        return await handleReportStatus(req, res, url, ip);
      }
      if (url.pathname === '/chpoll-async' || url.pathname === '/api/chpoll-async') {
        return await handleChpollAsync(req, res, url, ip);
      }
      if (url.pathname === '/chpoll-async-status' || url.pathname === '/api/chpoll-async-status') {
        return await handleReportStatus(req, res, url, ip);
      }

      // GET /disconnect/923…?key=…  (ya /disconnect?number=923…&key=…) — is server ka socket drop karo
      if (url.pathname === '/disconnect' || url.pathname.startsWith('/disconnect/')) {
        return await handleDisconnect(req, res, url, ip);
      }

      const ctl = url.pathname.match(/^\/(?:api\/)?(?:ch)?(follow|unfollow|react|poll)$/);
      if (ctl) return await handleControl(req, res, url, ip, ctl[1]);

      if (limited(ip, 'all', 240, 60000)) return json(res, 429, { status: false, error: 'Bohat zyada requests. Thora ruko.' });

      if (url.pathname === '/api/info') {
        return json(res, 200, { status: true, name: 'AWAN-MD', brand: 'ZAHID TECH', ...(await sessions.stats()) });
      }

      // GET /status?number=923…  →  { isConnected }
      if (url.pathname === '/status') {
        return json(res, 200, sessions.status(sessions.normalizeNumber(String(url.searchParams.get('number') || '').replace(/\D/g, ''))));
      }

      // GET /pair-status?number=923…  →  line/code ki halat (poll ke liye; scale fix 2026-12-14)
      // Sirf parhta hai — pairing shuru nahi karta, is liye /code wali rate limit
      // (8/10 min) is par nahi lagti. Website line me khade user ke liye har 3s
      // yehi poochti hai jab tak code, connected ya error na mile.
      if (url.pathname === '/pair-status' || url.pathname === '/api/pair-status') {
        const number = sessions.normalizeNumber(String(url.searchParams.get('number') || '').replace(/\D/g, ''));
        const s = await sessions.pairStatus(number);
        if (s.code) {
          const raw = String(s.code).replace(/[^A-Za-z0-9]/g, '');
          return json(res, 200, { status: true, number, code: raw, formatted: raw.replace(/(.{4})(?=.)/, '$1-'), state: 'new_pairing', message: 'WhatsApp → Linked Devices → Link with phone number me code daalo.' });
        }
        if (s.state === 'already_connected') return json(res, 200, { status: true,  number, connected: true, state: 'already_connected', message: s.message || 'Bot pehle se connected hai.' });
        return json(res, 200, { status: false, number, state: s.state, position: s.position, message: s.message || 'Code nahi ban saka.' });
      }

      // GET /code?number=923…
      if (url.pathname === '/code' || url.pathname === '/api/code') {
        if (limited(ip, 'pair', 8, 10 * 60 * 1000)) {
          return json(res, 429, { status: false, error: 'Bohat zyada koshishein. 10 minute baad try karo.', message: 'Bohat zyada koshishein. 10 minute baad try karo.' });
        }
        const number = sessions.normalizeNumber(String(url.searchParams.get('number') || '').replace(/\D/g, ''));
        console.log(chalk.cyan(`[web] 📲 Pairing request: +${number}`));

        // Server bhar chuka ho (aur yeh number pehle se yahan nahi) → naya code mat do
        if (activeSessions.size >= MAX_SESSIONS && !activeSessions.has(number)) {
          return json(res, 503, { status: false, full: true, count: activeSessions.size, limit: MAX_SESSIONS, error: 'Server full hai. Doosra server chunein.', message: 'Server full hai. Doosra server chunein.' });
        }

        // force (purana session mita kar naya) sirf CONTROL_KEY ke saath — warna koi bhi kisi ka session mita sakta tha
        const force = url.searchParams.get('force') === '1' && keyOk(req.headers['x-api-key'] || url.searchParams.get('key'));
        const r = await sessions.pair(number, { force });

        if (r.code) {
          const raw = String(r.code).replace(/[^A-Za-z0-9]/g, '');
          return json(res, 200, { status: true, number, code: raw, formatted: raw.replace(/(.{4})(?=.)/, '$1-'), state: 'new_pairing', message: 'WhatsApp → Linked Devices → Link with phone number me code daalo.' });
        }
        if (r.status === 'already_connected')       return json(res, 200, { status: true,  number, connected: true, state: 'already_connected', message: 'Bot pehle se connected hai.' });
        if (r.status === 'reconnecting')            return json(res, 200, { status: true,  number, state: 'reconnecting', message: r.message || 'Purana session mila, reconnect ho raha hai.' });
        if (r.status === 'active_elsewhere')        return json(res, 200, { status: true,  number, connected: true, state: 'already_connected', owner: r.owner, ownerUrl: r.ownerUrl, message: r.message || 'Bot pehle se connected hai (doosre server par).' });
        if (r.status === 'owned_elsewhere')         return json(res, 200, { status: false, number, state: 'owned_elsewhere', owner: r.owner, ownerUrl: r.ownerUrl, message: r.message });
        if (r.status === 'cooldown')                return json(res, 200, { status: false, number, state: 'cooldown', message: r.message });
        if (r.status === 'connection_in_progress')  return json(res, 200, { status: false, number, state: 'connection_in_progress', message: 'Pehli request abhi chal rahi hai, thora ruko.' });
        if (r.status === 'queued')                   return json(res, 200, { status: false, number, state: 'queued', position: r.position, message: r.message || 'Line me ho. Thora ruko.' });
        return json(res, 200, { status: false, number, state: r.status || 'unknown', message: r.message || 'Code nahi ban saka.' });
      }

      json(res, 404, { status: false, error: 'Not found' });
    } catch (err) {
      console.error(chalk.red('[web] error:'), err.message);
      json(res, 400, { status: false, error: err.message || 'Kuch masla ho gaya.', message: err.message || 'Kuch masla ho gaya.' });
    }
  });

  server.listen(cfg.webPort, '0.0.0.0', () => {
    console.log(chalk.cyan(`[AWAN-MD] 🌐 Website + API live: port ${cfg.webPort}${cfg.controlKey ? ' · 🎛️ control API ON' : ' · 🎛️ control API OFF (CONTROL_KEY nahi)'}`));
    // Version marker — startup log se pata chalta hai /chpoll-async hai ya nahi
    console.log(chalk.cyan('[web] routes: /report /chreport /chpoll-async READY'));
  });
  server.on('error', (e) => console.error(chalk.red('[AWAN-MD] Website error:'), e.message));
}

module.exports = { start };
