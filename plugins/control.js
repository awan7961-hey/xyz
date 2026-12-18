// plugins/control.js — SARA CONTROL SYSTEM EK HI FILE ME
//
//   Is file me ye sab commands hain (pehle alag alag plugin files me thi,
//   ab sab yahin hain — plugins/chpoll.js, plugins/chreact.js,
//   plugins/report.js, plugins/chreport.js DELETE kar do, warna commands
//   double register hongi):
//
//   DEV (category: dev):
//     .follow    <channel link> [#all|#1|#1,2]        — channel follow
//     .unfollow  <channel link> [#all|#1|#1,2]        — channel unfollow
//     .chpoll    <poll post link>, <option>, [delay 5s], [poll count]
//     .report    <number>, [wajah], [count 1-5], [block]   (+ .reportlist)
//     .chreport  <channel link/JID>, [count 1-5], [unfollow] (+ .chreportlist)
//   OWNER (category: owner):
//     .chreact   <post link>, <emoji1>, <emoji2>, …   — channel post par react
//     .creact    <server url> <post link> 💝,😎,🥰     — aik server par react
//
//   (.server command HATA DIYA — ab uska koi kaam nahi.)
//   (.cfollow/.cunfollow/.cpoll/.chpolllist pehle hi hataye ja chuke hain.)
//
//   ── SAARE SERVERS KAISE CHALTE HAIN ──
//   Server list lib/control.js ki SERVERS list se aati hai (EK HI JAGAH —
//   server add/change karna ho to sirf lib/control.js me karo).
//   Local server (jis par command chali) seedha lib/control.js se chalta
//   hai, baaki servers ko unke endpoint par CONTROL_KEY se request jati
//   hai (CONTROL_KEY sab servers par ek jaisi honi chahiye).
//   Follow/unfollow me # se server select hota hai:
//     #1 = Server 01, #2 = Server 02, #3 = Server 03, #4 = Server 04,
//     #5 = Mera Server (Dev).  #all ya # na likho = saare servers.

'use strict';

const fs = require('fs');
const path = require('path');
const { cmd } = require('../cmd');
const { digits, sleep } = require('../lib/functions');
const cfg = require('../config');
const control = require('../lib/control');
const { onlineBots } = control;

// Version marker — startup log se pata chalta hai consolidated plugin chal raha hai
console.log('[control] plugin loaded (follow/unfollow/chpoll/chreact/report/chreport — sab ek file me)');

// ─── Constants ───────────────────────────────────────────────────────────────
const REPORTS_FILE = path.join(__dirname, '..', 'data', 'reports.json');
const CHREPORTS_FILE = path.join(__dirname, '..', 'data', 'chreports.json');
const CHPOLLS_FILE = path.join(__dirname, '..', 'data', 'chpolls.json');
const REPORT_MAX_COUNT = 5;          // report/chreport: per account max reports
const POLL_EVERY_MS = 10000;         // job status kitni der baad poochho
const POLL_MAX_MS = 10 * 60 * 1000;  // natija ka zyada se zyada wait
const DEFAULT_DELAY_MS = 3000;       // chpoll: delay na likho to 3s
const MAX_DELAY_MS = 60000;          // chpoll: zyada se zyada 60s

// .chpoll SAARE SERVERS par chalta hai. Agar kabhi sirf is server par test
// karna ho to ye true kar dena — phir baaki kisi server ko request nahi jayegi.
const CHPOLL_LOCAL_ONLY = false;

// Har command ka apna log prefix (console me pehchan asaan)
const logReport = (...a) => console.log('[report]', ...a);
const logChreport = (...a) => console.log('[chreport]', ...a);
const logChpoll = (...a) => console.log('[chpoll]', ...a);

const cleanUrl = (u) => String(u || '').trim().replace(/\/+$/, '');
const safeStr = (v, n = 500) => String(v === undefined ? 'undefined' : (typeof v === 'string' ? v : JSON.stringify(v) ?? 'undefined')).slice(0, n);

// ═══════════════════════════════════════════════════════════════════════════
//  REPORT TEMPLATES — APNI REPORT SCRIPTS YAHAN LIKHO (.report ke liye)
//  Har template inverted commas ("...") ke andar, beech me COMMA.
//  {number} → scammer ka number khud lag jayega. {reason} → wajah.
//  Har report ke liye aik template RANDOM pick hoti hai (record ke liye).
//  Template ka text bot se WhatsApp ko NAHI jata (stanza me text ki field
//  nahi) — ye record + support wali report (Help > Contact Us) ke liye hai.
// ═══════════════════════════════════════════════════════════════════════════
const REPORT_TEMPLATES = [
  "This number {number} is sending fake prize links and adult content to many users. It is a scam number asking people to click dangerous links and contact it for illegal work. Please review this number and take action.",
  "Number {number} is involved in black money and smuggling links fraud. It sends illegal business offers and harmful links to innocent users. This is a fraud and scam account. Please ban this number.",
  "Ye number {number} fake links aur galat kaam ke messages bhej raha hai. Ye scam kar raha hai aur logon ko dhoka de raha hai. Please is number par action lein.",
];
// ═══════════════════════════════════════════════════════════════════════════

// ═══════════════════════════════════════════════════════════════════════════
//  CHANNEL REPORT TEMPLATES — APNI REPORT SCRIPTS YAHAN LIKHO (.chreport)
//  Har template inverted commas ("...") ke andar, beech me COMMA.
//  {channel} → channel ka naam/link khud lag jayega.
// ═══════════════════════════════════════════════════════════════════════════
const CHANNEL_TEMPLATES = [
  "This WhatsApp channel {channel} is spreading fake prize links, adult content and illegal business offers to many users. It is a scam channel run by fraudsters. Please review this channel and remove it.",
  "Channel {channel} is involved in black money and smuggling links fraud. It sends illegal offers and harmful links to innocent users. This is a fraud and scam channel. Please take action and ban this channel.",
  "Ye channel {channel} fake links aur galat kaam ke messages bhej raha hai. Ye scam kar raha hai aur logon ko dhoka de raha hai. Please is channel par action lein.",
];
// ═══════════════════════════════════════════════════════════════════════════

// ─── Shared helpers (sab commands yehi use karte hain) ──────────────────────
// Server list lib/control.js ki SERVERS list se aati hai (EK HI JAGAH).
// Website se nahi aati, yahan koi backup list nahi — control.js me badlo.
async function getServers(log) {
  const list = (control.SERVERS || []).filter((s) => s && cleanUrl(s.url))
    .map((s) => ({ id: s.id || s.url, name: s.name || s.id || s.url, url: cleanUrl(s.url) }));
  log(`servers: control.js se ${list.length} mile`);
  return list;
}

// Ye server (jis par command chal rahi hai) SERVERS list wala kaunsa hai?
function isThisServer(srv) {
  if (cfg.serverId && srv.id && String(srv.id) === String(cfg.serverId)) return true;
  if (cfg.publicUrl && cleanUrl(cfg.publicUrl) && cleanUrl(cfg.publicUrl) === cleanUrl(srv.url)) return true;
  return false;
}

async function fetchJson(url, timeoutMs) {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { /* ignore */ }
  return { http: res.status, data };
}

// ─── data/*.json records (chup chaap save — output me nahi dikhte) ──────────
function loadRecords(file) {
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Array.isArray(data) ? data : [];
  } catch { return []; }
}
function saveRecord(file, entry, log) {
  try {
    const list = loadRecords(file);
    list.push(entry);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(list.slice(-500), null, 2));
  } catch (e) { log('save nahi hui:', e.message); }
}
const loadReports = () => loadRecords(REPORTS_FILE);
const saveReport = (entry) => saveRecord(REPORTS_FILE, entry, logReport);
const loadChreports = () => loadRecords(CHREPORTS_FILE);
const saveChreport = (entry) => saveRecord(CHREPORTS_FILE, entry, logChreport);
const saveChpoll = (entry) => saveRecord(CHPOLLS_FILE, entry, logChpoll);

// ═══════════════════════════════════════════════════════════════════════════
//  FOLLOW / UNFOLLOW — DEV ONLY, #server selection (server URL nahi lagana)
//    .follow <channel link>            → SAARE servers par follow
//    .follow <channel link> #all       → SAARE servers par follow
//    .follow <channel link> #1         → sirf Server 01 par follow
//    .follow <channel link> #1,2       → Server 01 aur Server 02 par follow
//    .unfollow <channel link> #all     → saare servers se unfollow
//    .unfollow <channel link> #2       → sirf Server 02 se unfollow
//  Follow par SIRF follow hota hai, unfollow par SIRF unfollow.
//  Jis bot ne pehle follow nahi kiya, unfollow us par nahi chalta
//  (koi error nahi — bas "pehle se follow nahi tha" gina jata hai).
// ═══════════════════════════════════════════════════════════════════════════

const ACTIONS = {
  follow:   { icon: '📢', label: 'Follow' },
  unfollow: { icon: '📢', label: 'Unfollow' },
  react:    { icon: '💝', label: 'React'  },
};

function parseFollowArgs(text) {
  const s = String(text || '').trim();
  const linkMatch = s.match(/(https?:\/\/\S*whatsapp\.com\/channel\/[A-Za-z0-9_-]+(?:\/\d+)?|\d+@newsletter)/i);
  const link = linkMatch ? linkMatch[1] : '';
  const selMatch = s.match(/#([A-Za-z0-9,]+)/);
  let selection = null; // null = saare servers
  if (selMatch) {
    const raw = selMatch[1].toLowerCase();
    if (raw !== 'all') {
      const nums = raw.split(',').map((n) => parseInt(n, 10)).filter((n) => Number.isInteger(n) && n > 0);
      selection = [...new Set(nums)]; // duplicate number hata do
      if (!selection.length) selection = null;
    }
  }
  return { link, selection };
}

// Selection ko asal servers me badlo.
//   selection null (#all ya # nahi likha) → saare servers + local
//     (local list me na ho to bhi chalega — "saare server" ka matlab yehi hai).
//   selection [1,2] → sirf wohi servers.
function resolveTargets(selection) {
  const all = (control.SERVERS || []).filter((s) => s && cleanUrl(s.url));
  if (!selection) {
    const targets = all.map((srv) => ({ srv, isLocal: isThisServer(srv) }));
    if (!targets.some((t) => t.isLocal)) {
      targets.unshift({ srv: { id: cfg.serverId || 'local', name: 'Is server (local)', url: cfg.publicUrl || '' }, isLocal: true });
    }
    return targets;
  }
  return selection
    .map((n) => all[n - 1])
    .filter(Boolean)
    .map((srv) => ({ srv, isLocal: isThisServer(srv) }));
}

// Aik server par follow/unfollow chalao (local seedha, remote HTTP se)
async function runFollowOnServer(target, action, link) {
  const name = target.srv.name || target.srv.id || 'server';
  try {
    if (target.isLocal) {
      const result = await control[action]({ channel: link });
      return { name, ok: true, result };
    }
    if (!cfg.controlKey) return { name, ok: false, error: 'CONTROL_KEY set nahi hai' };
    const base = cleanUrl(target.srv.url);
    const qs = new URLSearchParams({ key: cfg.controlKey, url: link });
    let res;
    try {
      res = await fetch(`${base}/${action}?${qs}`, { signal: AbortSignal.timeout(180000) });
    } catch (e) {
      return { name, ok: false, error: `server se rabta nahi hua (${e.name === 'TimeoutError' ? 'timeout' : e.message})` };
    }
    const data = await res.json().catch(() => null);
    if (!data) return { name, ok: false, error: `server ka jawab samajh nahi aaya (HTTP ${res.status})` };
    if (res.status === 401) return { name, ok: false, error: 'CONTROL_KEY galat hai' };
    if (res.status === 503) return { name, ok: false, error: 'server par CONTROL_KEY set nahi hai' };
    return { name, ok: true, result: data };
  } catch (e) {
    return { name, ok: false, error: String(e?.message || e).slice(0, 120) };
  }
}

function formatFollowSummary(action, serverResults) {
  const a = ACTIONS[action];
  let channelName = null;
  let totalBots = 0, okBots = 0, okServers = 0;
  const lines = [];

  for (const s of serverResults) {
    if (!s.ok || !s.result) { lines.push(`❌ ${s.name}: fail (${s.error || 'koi natija nahi'})`); continue; }
    const r = s.result;
    if (!r.status && !r.results?.length) { lines.push(`❌ ${s.name}: fail (${r.message || r.error || 'koi masla aaya'})`); continue; }
    if (r.success > 0) okServers++;
    if (r.channel?.name && !channelName) channelName = r.channel.name;
    totalBots += r.total || 0;
    okBots += r.success || 0;

    // Breakdown: naya follow / pehle se tha — ya unfollow / pehle se follow nahi tha
    const states = (r.results || []).filter((b) => b.ok).map((b) => b.state);
    let detail = '';
    if (action === 'follow') {
      const fresh = states.filter((st) => st === 'followed').length;
      const already = states.filter((st) => st === 'already').length;
      const parts = [];
      if (fresh) parts.push(`naya follow ${fresh}`);
      if (already) parts.push(`pehle se follow tha ${already}`);
      if (parts.length) detail = ` (${parts.join(', ')})`;
    } else {
      const done = states.filter((st) => st === 'unfollowed').length;
      const notFollowing = states.filter((st) => st === 'not-following').length;
      const parts = [];
      if (done) parts.push(`unfollow ${done}`);
      if (notFollowing) parts.push(`pehle se follow nahi tha ${notFollowing}`);
      if (parts.length) detail = ` (${parts.join(', ')})`;
    }
    const failCount = r.failed || 0;
    const firstErr = (r.results || []).find((b) => !b.ok)?.error;
    lines.push(`${failCount ? '⚠️' : '✅'} ${s.name}: ${r.success}/${r.total} bots${detail}${failCount ? `, fail ${failCount}${firstErr ? ` — wajah: ${firstErr}` : ''}` : ''}`);
  }

  const head = `${a.icon} *${a.label} ${okBots ? 'ho gaya' : 'nahi hua'}*${channelName ? `\n📺 Channel: ${channelName}` : ''}`;
  const tail = `\n🤖 Total: ${okBots}/${totalBots} bots, ${okServers}/${serverResults.length} servers`;
  return `${head}\n\n${lines.join('\n')}${tail}`;
}

async function handleFollowUnfollow(ctx, action) {
  const { reply, usage } = ctx;
  const { link, selection } = parseFollowArgs(ctx.text);
  const usageText =
    `${action} <channel link> [#all | #1 | #1,2]\n` +
    `Misal: ${action} https://whatsapp.com/channel/0029VaXXXX #all\n` +
    `Ya: ${action} https://whatsapp.com/channel/0029VaXXXX #1,2\n` +
    `(# na likho to saare servers. #1=Server 01, #2=Server 02, #3=Server 03, #4=Server 04, #5=Mera Server)`;
  if (!link) return usage(usageText);

  const targets = resolveTargets(selection);
  if (!targets.length) {
    const total = (control.SERVERS || []).length;
    return reply(`❌ Server number galat hai. Kul ${total} servers hain (#1 se #${total} tak), ya #all likho.`);
  }

  const where = selection ? targets.map((t) => t.srv.name || t.srv.id).join(', ') : 'saare servers';
  await reply(`⏳ ${ACTIONS[action].label} shuru… (${where})`);

  // Saare selected servers PARALLEL — har server ke bots apne server par
  // ek ek karke chalte hain, lekin servers ek dusre ka wait nahi karte.
  const serverResults = await Promise.all(targets.map((t) => runFollowOnServer(t, action, link)));
  await reply(formatFollowSummary(action, serverResults));
}

cmd({
  pattern: 'follow', desc: 'DEV: channel follow karo (saare servers ya #1, #1,2, #all)', category: 'dev', devOnly: true, filename: __filename,
}, (conn, mek, m, ctx) => handleFollowUnfollow(ctx, 'follow'));

cmd({
  pattern: 'unfollow', desc: 'DEV: channel unfollow karo (saare servers ya #1, #1,2, #all)', category: 'dev', devOnly: true, filename: __filename,
}, (conn, mek, m, ctx) => handleFollowUnfollow(ctx, 'unfollow'));

// ═══════════════════════════════════════════════════════════════════════════
//  CH POLL — DEV ONLY: apne CHANNEL ke POLL par SAARE SERVERS ke bots se vote
//    .chpoll <poll post link>, <option>, [delay 5s], [poll count]
//    .chpoll https://whatsapp.com/channel/0029VaXXXX/123, A
//    .chpoll https://whatsapp.com/channel/0029VaXXXX/123, B, 5s
//    .chpoll https://whatsapp.com/channel/0029VaXXXX/123, A, 5s, 10
//  • Option (LAAZMI): letter (A, B, C, D, E, F, G…) ya number (1, 2, 3…).
//  • Delay: har vote ke beech EK JAISA waqfa. Delay ke saath 's' laazmi hai
//    (3s / 5s / 10s / 60s). Na likho to default 3s. Max 60s.
//  • Poll count: delay ke baad comma laga kar jitne poll chahiye (1, 2, 5,
//    10…). Count likho to SIRF utne vote jayenge (server by server, jab tak
//    total pura na ho). Count na likho to SAARE servers ke saare bots.
//  • Follow NAHI karta — follow ke liye .follow hai. Vote PLAIN hota hai
//    (channel poll vote encrypt nahi hota — option name ka SHA-256 hash).
//  • Output: shuru me "Poll send ho rahe hain" (+ delay), end me SIRF
//    "Poll send ho gaye hain". Aur kuch nahi.
// ═══════════════════════════════════════════════════════════════════════════

// Aik server par chpoll job shuru karo
async function startServerChpoll(srv, params) {
  const qs = new URLSearchParams({
    key: cfg.controlKey,
    post: params.post,
    option: params.option,
    delayMs: String(params.delayMs),
  });
  // Poll count (limit) — is server par sirf utne bots vote karein
  if (params.count) qs.set('count', String(params.count));
  try {
    const { http, data } = await fetchJson(`${cleanUrl(srv.url)}/chpoll-async?${qs}`, 30000);
    if (http === 404) return { ok: false, error: 'server update nahi hua (is par /chpoll-async nahi hai)' };
    if (http === 401) return { ok: false, error: 'CONTROL_KEY galat hai' };
    if (http === 503) return { ok: false, error: 'server par CONTROL_KEY set nahi hai' };
    if (!data?.accepted || !data?.job) return { ok: false, error: `server ka jawab samajh nahi aaya (HTTP ${http})` };
    return { ok: true, job: data.job };
  } catch (e) {
    return { ok: false, error: `server se rabta nahi hua (${e.name === 'TimeoutError' ? 'timeout' : safeStr(e.message, 80)})` };
  }
}

// Job ka natija poochho — done hone tak (10 min cap)
async function pollServerChpoll(srv, jobId) {
  const started = Date.now();
  while (Date.now() - started < POLL_MAX_MS) {
    try {
      const qs = new URLSearchParams({ key: cfg.controlKey, job: jobId });
      const { http, data } = await fetchJson(`${cleanUrl(srv.url)}/chpoll-async-status?${qs}`, 15000);
      if (http === 200 && data?.done) return { ok: true, result: data };
      if (http === 404) return { ok: false, error: 'job nahi mila (server restart ho gaya?)' };
    } catch (e) { logChpoll(`poll ${srv.id} fail:`, safeStr(e?.message || e, 80)); }
    await sleep(POLL_EVERY_MS);
  }
  return { ok: false, error: 'natija 10 min me nahi aaya (poll server par chal raha hoga)' };
}

// Saare servers par chpoll chalao — local server seedha, baaki HTTP se
async function runChpollAllServers(params) {
  const servers = await getServers(logChpoll);
  const local = servers.find(isThisServer);
  const remotes = servers.filter((s) => s !== local);

  const serverResults = [];
  const jobs = [];

  // 1) Local server (is wali machine) — seedha lib/control.js se, HTTP nahi.
  //    Agar ye server list me hi nahi hai to bhi local chalao.
  const localPromise = (async () => {
    try {
      const result = await control.chpoll(params);
      return { id: local ? local.id : (cfg.serverId || 'local'), name: local ? local.name : 'Is server', ok: true, result };
    } catch (e) {
      return { id: local ? local.id : (cfg.serverId || 'local'), name: local ? local.name : 'Is server', ok: false, error: safeStr(e?.message || e, 120) };
    }
  })();

  // 2) Baaki servers — /chpoll-async se job shuru (parallel)
  const started = await Promise.all(remotes.map(async (srv) => {
    const s = await startServerChpoll(srv, params);
    if (!s.ok) return { id: srv.id, name: srv.name, ok: false, error: s.error };
    jobs.push({ srv, job: s.job });
    return null;
  }));
  for (const s of started) if (s) serverResults.push(s);

  // 3) Jobs ka natija poochho (parallel)
  const polled = await Promise.all(jobs.map(async ({ srv, job }) => {
    const p = await pollServerChpoll(srv, job);
    if (!p.ok) return { id: srv.id, name: srv.name, ok: false, error: p.error };
    return { id: srv.id, name: srv.name, ok: true, result: p.result };
  }));
  serverResults.push(...polled);

  // 4) Local ka natija bhi le lo
  serverResults.push(await localPromise);

  return { servers, serverResults };
}

// Poll count diya ho to server by server chalao (local pehle), jab tak
// total count pura na ho. Har server ko baaki count ki limit milti hai,
// is liye total vote count se zyada nahi jate. Count chhota ho (1, 2, 5,
// 10) to aam tor par pehla server hi pura kar deta hai.
async function runChpollWithCount(params, count) {
  const servers = await getServers(logChpoll);
  const local = servers.find(isThisServer);
  const remotes = servers.filter((s) => s !== local);
  // Targets: local hamesha pehle (list me ho ya na ho), phir baaki servers
  const targets = [{ srv: local || null, isLocal: true }, ...remotes.map((srv) => ({ srv, isLocal: false }))];

  let remaining = count;
  const agg = { sent: 0, attempts: 0, firstError: null, pollName: null, optionName: null, optionNumber: null, failedServers: [] };
  const take = (r) => {
    if (r.pollName && !agg.pollName) agg.pollName = r.pollName;
    if (r.optionName && !agg.optionName) agg.optionName = r.optionName;
    if (r.option && !agg.optionNumber) agg.optionNumber = r.option;
    agg.attempts += r.total || 0;
    agg.sent += r.sent || 0;
    remaining -= r.sent || 0;
    if (!agg.firstError) agg.firstError = r.firstError || (r.results || []).find((b) => b.error)?.error || null;
  };

  for (const t of targets) {
    if (remaining <= 0) break;
    if (t.isLocal) {
      try {
        take(await control.chpoll({ ...params, count: remaining }));
      } catch (e) {
        agg.failedServers.push(`${t.srv ? t.srv.name : 'Is server'} (${safeStr(e?.message || e, 100)})`);
        if (!agg.firstError) agg.firstError = safeStr(e?.message || e, 120);
      }
    } else {
      const s = await startServerChpoll(t.srv, { ...params, count: remaining });
      if (!s.ok) { agg.failedServers.push(`${t.srv.name || t.srv.id} (${s.error})`); continue; }
      const polled = await pollServerChpoll(t.srv, s.job);
      if (!polled.ok) { agg.failedServers.push(`${t.srv.name || t.srv.id} (${polled.error})`); continue; }
      const r = polled.result;
      if (!r.status && (r.message || '').length) { agg.failedServers.push(`${t.srv.name || t.srv.id} (${safeStr(r.message, 100)})`); continue; }
      take(r);
    }
  }
  return agg;
}

// Args (COMMA + SPACE dono chalte hain)
//   .chpoll <link>, A          → saare bots, 3s delay
//   .chpoll <link>, B, 5s      → saare bots, 5s delay
//   .chpoll <link>, A, 5s, 10  → sirf 10 vote, 5s delay
//   .chpoll <link>, A, 10      → sirf 10 vote, 3s delay (default)
function parseChpollArgs(text) {
  const tokens = String(text || '').trim().split(/[\s,]+/).filter(Boolean);
  const post = tokens[0] || '';
  let option = null, delayMs = DEFAULT_DELAY_MS, count = null;
  for (const tok of tokens.slice(1)) {
    if (/^\d+(?:\.\d+)?\s*(ms|s)$/i.test(tok)) {
      // '5s' / '10s' / '500ms' → delay
      const m = tok.match(/^(\d+(?:\.\d+)?)\s*(ms|s)$/i);
      const v = parseFloat(m[1]);
      delayMs = m[2].toLowerCase() === 'ms' ? Math.round(v) : Math.round(v * 1000);
    } else if (/^[a-z]$/i.test(tok) && option === null) {
      option = tok.toUpperCase();
    } else if (/^\d+$/.test(tok)) {
      if (option === null) option = tok;              // pehla bare number = option number
      else if (count === null) count = parseInt(tok, 10); // doosra bare number = poll count
    }
  }
  if (delayMs > MAX_DELAY_MS) delayMs = MAX_DELAY_MS;
  if (delayMs < 0) delayMs = 0;
  if (count !== null && count < 1) count = null; // 0 ya galat = saare bots
  return { post, option, delayMs, count };
}

// ─── .chpoll — DEV ONLY, sirf 'chpoll', koi alias nahi ──────────────────────
// ⚠️ DEV ONLY — abhi sirf dev chala sakta hai (devOnly: true).
//    Agar baad me sab ko allow karna ho to neeche devOnly: true ko
//    devOnly: false kar dena. Bas itna hi change chahiye, aur kuch nahi.
cmd({
  pattern: 'chpoll',
  desc: 'DEV: channel poll par saare servers ke bots se vote karo (option + delay + count)',
  category: 'dev',
  devOnly: true,
  filename: __filename,
}, async (conn, mek, m, ctx) => {
  const { reply, usage, senderNumber } = ctx;

  const parsedArgs = parseChpollArgs(ctx.text);
  const post = parsedArgs.post;
  const option = parsedArgs.option;
  const delayMs = parsedArgs.delayMs;
  const count = parsedArgs.count;
  if (!post || !option) {
    return usage(
      'chpoll <poll post link>, <option A/B>, [delay 5s], [poll count]\n' +
      'Misal: chpoll https://whatsapp.com/channel/0029VaXXXX/123, A\n' +
      'Ya: chpoll https://whatsapp.com/channel/0029VaXXXX/123, B, 5s\n' +
      'Ya: chpoll https://whatsapp.com/channel/0029VaXXXX/123, A, 5s, 10\n' +
      '(count likho to sirf utne vote, na likho to saare servers ke saare bots)'
    );
  }
  const delaySec = delayMs / 1000;

  if (!onlineBots().length) return reply('❌ Is server par koi bot online nahi hai.');

  logChpoll(`START post="${post.slice(0, 80)}" option=${option} delay=${delayMs}ms${count ? ` count=${count}` : ''}`);

  // Shuru me SIRF yehi — poll send ho rahe hain, kitne delay se.
  await reply(
    `🗳️ Poll send ho rahe hain…\n` +
    `⏱️ Delay: ${delaySec}s (har vote ke beech)` +
    (count ? `\n🔢 Poll count: ${count}` : '') +
    (CHPOLL_LOCAL_ONLY ? `\nServer: sirf is server (Mera Server)` : '')
  );

  // CONTROL_KEY nahi to sirf is server par chalegi
  const multiServer = !!cfg.controlKey && !CHPOLL_LOCAL_ONLY;
  if (!multiServer && !CHPOLL_LOCAL_ONLY) {
    await reply('⚠️ CONTROL_KEY set nahi hai — sab servers par ek jaisi lagao, warna poll sirf is server par chalega.');
  }

  let sent = 0, attempts = 0;
  let firstError = null;
  let pollName = null, optionName = null, optionNumber = null;
  const failedServers = [];

  if (multiServer && count) {
    // Poll count diya hai — server by server, jab tak total count pura na ho
    const agg = await runChpollWithCount({ post, option, delayMs }, count);
    sent = agg.sent; attempts = agg.attempts; firstError = agg.firstError;
    pollName = agg.pollName; optionName = agg.optionName; optionNumber = agg.optionNumber;
    failedServers.push(...agg.failedServers);
    logChpoll(`DONE post=${post.slice(0, 60)} sent=${sent}/${attempts} count=${count}`);
  } else if (multiServer) {
    // Count nahi diya — saare servers, parallel, saare bots
    const { serverResults } = await runChpollAllServers({ post, option, delayMs });
    for (const s of serverResults) {
      if (!s.ok || !s.result) { failedServers.push(`${s.name || s.id} (${s.error || 'koi natija nahi'})`); continue; }
      const r = s.result;
      if (!r.status && (r.message || '').length) { failedServers.push(`${s.name || s.id} (${safeStr(r.message, 100)})`); continue; }
      if (r.pollName && !pollName) pollName = r.pollName;
      if (r.optionName && !optionName) optionName = r.optionName;
      if (r.option && !optionNumber) optionNumber = r.option;
      attempts += r.total || 0;
      sent += r.sent || 0;
      if (!firstError) firstError = r.firstError || (r.results || []).find((b) => b.error)?.error || null;
    }
    logChpoll(`DONE post=${post.slice(0, 60)} sent=${sent}/${attempts} serversOk=${serverResults.length - failedServers.length}/${serverResults.length}`);
  } else {
    // Sirf is server par (local — CHPOLL_LOCAL_ONLY ya CONTROL_KEY nahi hai)
    try {
      const r = await control.chpoll({ post, option, delayMs, count });
      if (r.pollName) pollName = r.pollName;
      if (r.optionName) optionName = r.optionName;
      if (r.option) optionNumber = r.option;
      attempts = r.total || 0;
      sent = r.sent || 0;
      firstError = r.firstError || (r.results || []).find((b) => b.error)?.error || null;
      logChpoll(`DONE (local) post=${post.slice(0, 60)} sent=${sent}/${attempts}`);
    } catch (e) {
      return reply(`❌ Channel poll nahi chala: ${safeStr(e?.message || e, 160)}`);
    }
  }

  // Record chup chaap save (output me nahi dikhta — numbers sirf record me hain)
  saveChpoll({
    post, pollName, option, optionNumber, optionName,
    delayMs, count, attempts, sent,
    failedServers,
    by: digits(senderNumber),
    at: new Date().toISOString(),
  });

  // ── FINAL OUTPUT — SIRF yehi, aur kuch nahi ──
  if (sent > 0) {
    await reply('✅ Poll send ho gaye hain');
  } else {
    await reply('❌ Poll nahi gaye' + (firstError ? ` — ${safeStr(firstError, 120)}` : ''));
  }
});

// ═══════════════════════════════════════════════════════════════════════════
//  CH REACT — OWNER ONLY: channel post par react (saare servers)
//    .chreact <post link>, <emoji1>, <emoji2>, …
//    .chreact https://whatsapp.com/channel/0029VaXXXX/123, 😂,❤️,🔥
//  • Post link ke baad jitne marzi emoji, comma ya space se alag karke.
//  • SIRF react hota hai — follow NAHI hota (follow ke liye .follow hai).
//  • Output: SIRF "React send ho gaye hain". Aur kuch nahi.
// ═══════════════════════════════════════════════════════════════════════════

function parseChreactEmojis(input) {
  if (!input) return [];
  // Split by commas first if present, otherwise split unicode characters/emojis
  let parts = input.split(',').map((p) => p.trim()).filter((p) => p);

  // If user didn't use commas (e.g. "😂❤️🔥"), split into individual emoji characters
  if (parts.length === 1 && !input.includes(',')) {
    const unicodeArray = Array.from(input.trim());
    if (unicodeArray.length > 0) {
      parts = unicodeArray;
    }
  }
  return parts;
}

function isValidChannelPostUrl(url) {
  const pattern = /^https?:\/\/(?:www\.)?whatsapp\.com\/channel\/[a-zA-Z0-9]+\/\d+$/;
  return pattern.test(url);
}

cmd({
  pattern: 'chreact',
  desc: 'OWNER: channel post par react karo (post link + comma se emoji)',
  category: 'owner',
  ownerOnly: true,
  react: '🎯',
  filename: __filename,
}, async (conn, mek, m, { reply, args, command, usage }) => {
  try {
    if (!args[0]) {
      return usage(`${command} <channel_post_url> <emojis>\n\n*Example:* .${command} https://whatsapp.com/channel/xxx/123 😂,❤️,🔥`);
    }

    const url = args[0];
    if (!isValidChannelPostUrl(url)) {
      return reply('❌ *Invalid URL format!*\n*Example:* https://whatsapp.com/channel/xxx/123');
    }

    // Post link ke baad jitne marzi emoji — comma ya space se
    const emojiText = args.slice(1).join(' ').trim();
    const emojis = parseChreactEmojis(emojiText);
    if (!emojis.length) {
      return reply('❌ *No emojis found!*\n*Example:* .chreact https://whatsapp.com/channel/xxx/123 😂,❤️,🔥');
    }
    const emojisString = emojis.join(',');

    const servers = (control.SERVERS || []).filter((s) => s && cleanUrl(s.url));
    if (!servers.length) return reply('❌ *Server list khali hai (lib/control.js me SERVERS dekho).*');

    const local = servers.find(isThisServer);
    const remotes = servers.filter((s) => s !== local);

    // 1) Is server par seedha react (local) — await karo
    if (local || !remotes.length) {
      await control.react({ post: url, emojis: emojisString });
    }

    // 2) Baaki servers ko /chreact request (fire-and-forget — unka kaam
    //    lamba hota hai, jawab ka wait nahi karte; CONTROL_KEY se jata hai)
    if (remotes.length) {
      if (!cfg.controlKey) return reply('❌ *CONTROL_KEY set nahi hai — remote servers par react nahi jayega.*');
      for (const srv of remotes) {
        const reactUrl = `${cleanUrl(srv.url)}/chreact?key=${encodeURIComponent(cfg.controlKey)}&url=${encodeURIComponent(url)}&emojis=${encodeURIComponent(emojisString)}`;
        fetch(reactUrl, { signal: AbortSignal.timeout(5000) }).catch(() => {});
      }
    }

    // Output: SIRF yehi — aur kuch nahi.
    await reply('✅ React send ho gaye hain');
  } catch (error) {
    console.error('Channel React Error:', error);
    await reply(`❌ React nahi gaye — ${String(error?.message || error).slice(0, 120)}`);
  }
});

// ═══════════════════════════════════════════════════════════════════════════
//  C REACT — OWNER ONLY: aik server ke bots se channel post par react
//    .creact <server url> <post link> 💝,😎,🥰
//    <server url> ki jagah  here  likho to isi server ke bots par chalta hai.
//  • Output: SIRF "React send ho gaye hain". Aur kuch nahi.
// ═══════════════════════════════════════════════════════════════════════════

const isLocalWord = (s) => /^(here|local|this)$/i.test(s);

function normalizeServer(input) {
  let s = String(input || '').trim().replace(/\/+$/, '');
  if (!s) return null;
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
  try { return new URL(s).origin; } catch { return null; }
}

async function runCreact(server, link, emojis) {
  if (isLocalWord(server)) return control.react({ post: link, emojis });

  const base = normalizeServer(server);
  if (!base) throw new Error('Server URL sahi nahi hai. Jaise: https://mera-bot.up.railway.app');
  if (!cfg.controlKey) throw new Error('CONTROL_KEY set nahi hai (Variables me daalo — sab servers par ek jaisi).');

  const qs = new URLSearchParams({ key: cfg.controlKey, url: link, emojis });
  let res;
  try {
    res = await fetch(`${base}/chreact?${qs}`, { signal: AbortSignal.timeout(180000) });
  } catch (e) {
    throw new Error(`Server se rabta nahi hua (${e.name === 'TimeoutError' ? 'timeout' : e.message}).`);
  }
  const data = await res.json().catch(() => null);
  if (!data) throw new Error(`Server ka jawab samajh nahi aaya (HTTP ${res.status}). URL sahi hai?`);
  return data;
}

cmd({
  pattern: 'creact', desc: 'OWNER: server ke saare bots channel post par react karein', category: 'owner', ownerOnly: true, filename: __filename,
}, async (conn, mek, m, ctx) => {
  const { reply, usage } = ctx;
  const server = ctx.args[0];
  const link = ctx.args[1];
  const emojis = ctx.args.slice(2).join(' ');
  if (!server || !link || !emojis) return usage('creact <server url> <post link> 💝,😎,🥰');

  await reply(`⏳ ${ACTIONS.react.label} shuru… (saare bots ek ek karke, thora waqt lagega)`);
  let data;
  try { data = await runCreact(server, link, emojis); }
  catch (e) { return reply(`❌ ${e.message}`); }
  if (!data.status && !data.results?.length) {
    return reply(`❌ *React fail*\n${data.message || data.error || 'Koi masla aaya.'}`);
  }
  await reply('✅ React send ho gaye hain');
});

// ═══════════════════════════════════════════════════════════════════════════
//  REPORT — DEV ONLY: spammer ko SAARE SERVERS ke saare bots se report
//    .report 923001234567, spam, 5, block   → number, wajah, count, block
//    .report 923001234567, 5                → number aur count
//    .report (spammer ke message par reply karke) → uska number target
//    .reportlist
//  • Report official spam_list shape me jati hai (flow "chat"). Evidence
//    content lib/control.js ke SCAM_MESSAGES section se aata hai — wahan
//    scammer ki asal website/links likho (har server par wahi control.js).
//  • `block` likho to report ke BAAD har bot number ko block bhi karta hai.
//  • Output: shuru me reporting status, aakhir me target + kitni reports
//    send hui + kin numbers se send hui. Aur kuch nahi.
// ═══════════════════════════════════════════════════════════════════════════

function pickReportTemplate(target, reason) {
  const list = Array.isArray(REPORT_TEMPLATES) && REPORT_TEMPLATES.length
    ? REPORT_TEMPLATES
    : ['This number {number} is sending spam and scam messages. Please review and take action.'];
  const raw = list[Math.floor(Math.random() * list.length)];
  const text = String(raw)
    .replaceAll('{number}', `+${target}`)
    .replaceAll('{reason}', reason || 'spam');
  return { text, index: list.indexOf(raw) + 1, total: list.length };
}

// ─── Number / args (COMMA-SEPARATED SUPPORT: number, reason, count, block) ───
function cleanNumber(input) {
  const n = digits(input || '');
  if (n.length < 10 || n.length > 15) return null;
  return n;
}

async function lidToPhone(sock, jid) {
  if (!jid || !String(jid).endsWith('@lid')) return cleanNumber(jid);
  try {
    const pn = await sock.signalRepository?.lidMapping?.getPNForLID?.(jid);
    if (pn) return cleanNumber(pn);
  } catch { /* ignore */ }
  return cleanNumber(jid);
}

function parseBlockFlag(val) {
  return /^(block|yes|true|1)$/i.test(String(val || '').trim());
}

function parseOptionsTail(parts, hasExplicitNumber) {
  // parts: agar number diya gaya hai to parts[0] number hai, warna reply mode mein sab options hain
  let reason = 'spam';
  let count = 1;
  let withBlock = false;

  const rest = hasExplicitNumber ? parts.slice(1) : parts;
  if (!rest.length) return { reason, count, withBlock };

  // Agar comma use hua hai to clear positional mapping:
  // [reason], [count], [block]
  // Lekin agar pehla item hi number hai (e.g. "923001234567, 5, block"), to reason = 'spam' aur count = 5
  // Agar pehla item "block" hai (e.g. "923001234567, block"), to withBlock = true
  let idx = 0;

  if (rest[idx] !== undefined && rest[idx] !== '') {
    if (parseBlockFlag(rest[idx])) {
      withBlock = true;
      idx++;
    } else if (/^\d+$/.test(rest[idx])) {
      count = parseInt(rest[idx], 10);
      idx++;
    } else {
      reason = rest[idx];
      idx++;
    }
  }

  if (rest[idx] !== undefined && rest[idx] !== '') {
    if (parseBlockFlag(rest[idx])) {
      withBlock = true;
      idx++;
    } else if (/^\d+$/.test(rest[idx])) {
      count = parseInt(rest[idx], 10);
      idx++;
    }
  }

  if (rest[idx] !== undefined && rest[idx] !== '') {
    if (parseBlockFlag(rest[idx])) {
      withBlock = true;
    }
  }

  // Fallback: agar kisi part mein space ke saath "5 block" likha ho
  for (const item of rest.slice(idx)) {
    for (const tok of String(item).split(/\s+/)) {
      if (!tok) continue;
      if (parseBlockFlag(tok)) withBlock = true;
      else if (/^\d+$/.test(tok)) count = parseInt(tok, 10);
    }
  }

  return { reason: reason.trim() || 'spam', count, withBlock };
}

async function parseReportArgs(sock, text, quoted, chatJid) {
  const raw = String(text || '').trim();
  const hasComma = raw.includes(',');
  const parts = hasComma
    ? raw.split(',').map((p) => p.trim())
    : raw.split(/\s+/).filter(Boolean);

  const replySender = quoted?.participant
    || (/(@s\.whatsapp\.net|@lid)$/.test(chatJid || '') ? chatJid : null);

  // Reply mode
  if (quoted?.stanzaId && replySender) {
    const target = await lidToPhone(sock, replySender);
    if (!target) return { error: 'number' };

    const { reason, count, withBlock } = parseOptionsTail(parts, false);
    return {
      target,
      reason,
      count,
      withBlock,
      mode: 'reply',
      quoted: { ...quoted, participant: replySender },
    };
  }

  // Number mode
  const target = cleanNumber(parts[0]);
  if (!target) return { error: 'number' };

  const { reason, count, withBlock } = parseOptionsTail(parts, true);
  return { target, reason, count, withBlock, mode: 'number' };
}

// Aik server par report job shuru karo → { job } ya error
async function startServerReport(srv, params) {
  const qs = new URLSearchParams({
    key: cfg.controlKey,
    target: params.target,
    reason: params.reason,
    count: String(params.count),
    block: params.block ? '1' : '0',
  });
  try {
    const { http, data } = await fetchJson(`${cleanUrl(srv.url)}/report?${qs}`, 30000);
    if (http === 404) return { ok: false, error: 'server update nahi hua (is par /report nahi hai)' };
    if (http === 401) return { ok: false, error: 'CONTROL_KEY galat hai' };
    if (http === 503) return { ok: false, error: 'server par CONTROL_KEY set nahi hai' };
    if (!data?.accepted || !data?.job) return { ok: false, error: `server ka jawab samajh nahi aaya (HTTP ${http})` };
    return { ok: true, job: data.job };
  } catch (e) {
    return { ok: false, error: `server se rabta nahi hua (${e.name === 'TimeoutError' ? 'timeout' : safeStr(e.message, 80)})` };
  }
}

// Job ka natija poochho — done hone tak (10 min cap)
async function pollServerReport(srv, jobId) {
  const started = Date.now();
  while (Date.now() - started < POLL_MAX_MS) {
    try {
      const qs = new URLSearchParams({ key: cfg.controlKey, job: jobId });
      const { http, data } = await fetchJson(`${cleanUrl(srv.url)}/report-status?${qs}`, 15000);
      if (http === 200 && data?.done) return { ok: true, result: data };
      if (http === 404) return { ok: false, error: 'job nahi mila (server restart ho gaya?)' };
    } catch (e) { logReport(`poll ${srv.id} fail:`, safeStr(e?.message || e, 80)); }
    await sleep(POLL_EVERY_MS);
  }
  return { ok: false, error: 'natija 10 min me nahi aaya (report server par chal rahi hogi)' };
}

// Saare servers par report chalao — local server seedha, baaki HTTP se
async function runReportAllServers(params) {
  const servers = await getServers(logReport);
  const local = servers.find(isThisServer);
  const remotes = servers.filter((s) => s !== local);

  const serverResults = [];   // { id, name, ok, result?, error? }
  const jobs = [];

  // 1) Local server (is wali machine) — seedha lib/control.js se, HTTP nahi.
  //    Agar ye server list me hi nahi hai to bhi local chalao — warna is
  //    server ke bots kabhi report nahi karenge.
  const localPromise = (async () => {
    try {
      const result = await control.report(params);
      return { id: local ? local.id : (cfg.serverId || 'local'), name: local ? local.name : 'Is server', ok: true, result };
    } catch (e) {
      return { id: local ? local.id : (cfg.serverId || 'local'), name: local ? local.name : 'Is server', ok: false, error: safeStr(e?.message || e, 120) };
    }
  })();

  // 2) Baaki servers — /report se job shuru (parallel)
  const started = await Promise.all(remotes.map(async (srv) => {
    const s = await startServerReport(srv, params);
    if (!s.ok) return { id: srv.id, name: srv.name, ok: false, error: s.error };
    jobs.push({ srv, job: s.job });
    return null;
  }));
  for (const s of started) if (s) serverResults.push(s);

  // 3) Jobs ka natija poochho (parallel)
  const polled = await Promise.all(jobs.map(async ({ srv, job }) => {
    const p = await pollServerReport(srv, job);
    if (!p.ok) return { id: srv.id, name: srv.name, ok: false, error: p.error };
    return { id: srv.id, name: srv.name, ok: true, result: p.result };
  }));
  serverResults.push(...polled);

  // 4) Local ka natija bhi le lo
  serverResults.push(await localPromise);

  return { servers, serverResults };
}

// ─── .report ────────────────────────────────────────────────────────────────
cmd({
  pattern: 'report',
  alias: ['spamreport'],
  desc: 'DEV: spammer ko saare servers ke bots se report karo',
  category: 'dev',
  devOnly: true,
  filename: __filename,
}, async (conn, mek, m, ctx) => {
  const { reply, usage, senderNumber } = ctx;

  const quoted = m.quoted || null;
  const chatJid = m.key?.remoteJid || ctx.chatId || ctx.chat || null;
  const parsed = await parseReportArgs(conn, ctx.text, quoted, chatJid);

  if (parsed.error === 'number') {
    return usage(
      'report 923xxxxxxxxx, wajah, count(1-5), block\n' +
      'Misal: report 923001234567, spam, 5, block\n' +
      'Ya reply karke: report spam, 5, block'
    );
  }

  let { target, reason, count, withBlock, mode } = parsed;
  if (count > REPORT_MAX_COUNT) {
    await reply(`⚠️ Count ${count} zyada hai — max ${REPORT_MAX_COUNT} per account rakha gaya hai (ban risk se bachne ke liye).`);
    count = REPORT_MAX_COUNT;
  }
  if (count < 1) count = 1;

  const bots = onlineBots();
  const botNumbers = new Set(bots.map((b) => digits(b.number)));
  if (target === digits(senderNumber) || cfg.devNumbers.includes(target) || botNumbers.has(target)) {
    return reply('❌ Apne aap ko, dev ko ya kisi connected bot number ko report nahi kar sakte.');
  }

  const tpl = pickReportTemplate(target, reason);
  logReport(`START target=+${target} reason="${reason}" mode=${mode} count=${count}/account template=#${tpl.index}/${tpl.total} block=${withBlock ? 'YES' : 'NO'}`);

  // Reporting status (shuru me, mukhtasar)
  await reply(
    `🚨 *Reporting shuru…*\n\n` +
    `Target: +${target}\n` +
    `Wajah: ${reason}\n` +
    `Per account: ${count} report\n` +
    `Block: ${withBlock ? 'YES' : 'NO'}\n` +
    `Servers: check ho rahe hain…`
  );

  // CONTROL_KEY nahi to sirf is server par chalegi
  const multiServer = !!cfg.controlKey;
  if (!multiServer) {
    await reply('⚠️ CONTROL_KEY set nahi hai — sab servers par ek jaisi lagao, warna report sirf is server par chalegi.');
  }

  let sent = 0, attempts = 0;
  let fromNumbers = [];
  const failedServers = [];

  if (multiServer) {
    const { serverResults } = await runReportAllServers({ target, reason, count, block: withBlock });
    for (const s of serverResults) {
      if (!s.ok || !s.result) { failedServers.push(`${s.name || s.id} (${s.error || 'koi natija nahi'})`); continue; }
      const r = s.result;
      attempts += (r.total || 0) * (r.count || count);
      sent += r.sent || 0;
      for (const b of (r.results || [])) if ((b.sent || 0) > 0) fromNumbers.push(b.number);
    }
    logReport(`DONE target=+${target} sent=${sent}/${attempts} serversOk=${serverResults.length - failedServers.length}/${serverResults.length}`);
  } else {
    // Sirf is server par (local)
    try {
      const r = await control.report({ target, reason, count, block: withBlock });
      attempts = (r.total || 0) * (r.count || count);
      sent = r.sent || 0;
      for (const b of (r.results || [])) if ((b.sent || 0) > 0) fromNumbers.push(b.number);
      logReport(`DONE (local only) target=+${target} sent=${sent}/${attempts}`);
    } catch (e) {
      return reply(`❌ Report nahi chali: ${safeStr(e?.message || e, 160)}`);
    }
  }

  // Record chup chaap save (output me nahi dikhta)
  saveReport({
    target, reason, mode, countPerAccount: count, withBlock,
    flow: 'chat',
    templateIndex: tpl.index, templateText: tpl.text,
    attempts, sent, from: fromNumbers,
    failedServers,
    by: digits(senderNumber),
    at: new Date().toISOString(),
  });

  // ── FINAL OUTPUT — sirf yehi: target, kitni send hui, kin numbers se ──
  fromNumbers = [...new Set(fromNumbers)];
  const shown = fromNumbers.slice(0, 30);
  let out =
    `🚨 *Spam Report — Natija*\n\n` +
    `Target: +${target}\n` +
    `✅ Reports send: ${sent}` +
    (attempts ? `/${attempts}` : '') +
    `\n\n` +
    `📱 *Jin numbers se send hui:*\n` +
    (shown.length ? shown.map((n) => `• ${n}`).join('\n') : '— koi nahi —') +
    (fromNumbers.length > shown.length ? `\n… aur ${fromNumbers.length - shown.length}` : '');
  if (failedServers.length) {
    out += `\n\n❌ Fail: ${failedServers.slice(0, 3).join(', ')}${failedServers.length > 3 ? ` (aur ${failedServers.length - 3})` : ''}`;
  }
  if (sent === 0) out += `\n\n❌ Koi report send nahi hui.`;
  await reply(out);
});

// ─── .reportlist — aakhri reports ────────────────────────────────────────────
cmd({
  pattern: 'reportlist',
  alias: ['reports'],
  desc: 'DEV: aakhri spam reports dekho',
  category: 'dev',
  devOnly: true,
  filename: __filename,
}, async (conn, mek, m, ctx) => {
  const list = loadReports().slice(-10).reverse();
  if (!list.length) return ctx.reply('📁 Abhi koi report save nahi hai.\nUse: .report 923xxxxxxxxx [count]');
  const lines = list.map((r, i) =>
    `${i + 1}. +${r.target} — ${r.reason}\n   ✅ ${r.sent}/${r.attempts} send · ${new Date(r.at).toLocaleString('en-PK', { timeZone: 'Asia/Karachi' })}`
  ).join('\n\n');
  await ctx.reply(`📁 *Aakhri Spam Reports*\n\n${lines}\n\nFile: data/reports.json`);
});

// ═══════════════════════════════════════════════════════════════════════════
//  CH REPORT — DEV ONLY: scammer ke CHANNEL ko SAARE SERVERS ke bots se report
//    .chreport <channel link ya JID> [count 1-5] [unfollow]
//    .chreport https://whatsapp.com/channel/0029VaXXXX, 2, unfollow
//    .chreport 120363123456789012@newsletter, 3
//    .chreportlist
//  • Report official newsletter spam_list shape me jati hai
//    (flow "newsletter_info_report"), channel ki aakhri 5 posts evidence
//    ke tor par attach hoti hain (live fetch).
//  • `unfollow` likho to har bot pehle channel ko FOLLOW karta hai, phir
//    report, phir UNFOLLOW (follow is liye ke bot pehle se follow nahi
//    karta to leave/unfollow fail hota hai). Sirf report chahiye to
//    `unfollow` mat likho.
//  • Output: shuru me reporting status, aakhir me channel + kitni reports
//    send hui + kin numbers se send hui. Aur kuch nahi.
// ═══════════════════════════════════════════════════════════════════════════

function pickChannelTemplate(channel) {
  const list = Array.isArray(CHANNEL_TEMPLATES) && CHANNEL_TEMPLATES.length
    ? CHANNEL_TEMPLATES
    : ['This channel {channel} is spreading spam and scam content. Please review and remove it.'];
  const raw = list[Math.floor(Math.random() * list.length)];
  const text = String(raw).replaceAll('{channel}', channel || '');
  return { text, index: list.indexOf(raw) + 1, total: list.length };
}

// Aik server par chreport job shuru karo → { job } ya error
async function startServerChreport(srv, params) {
  const qs = new URLSearchParams({
    key: cfg.controlKey,
    channel: params.channel,
    count: String(params.count),
    unfollow: params.unfollow ? '1' : '0',
  });
  try {
    const { http, data } = await fetchJson(`${cleanUrl(srv.url)}/chreport?${qs}`, 30000);
    if (http === 404) return { ok: false, error: 'server update nahi hua (is par /chreport nahi hai)' };
    if (http === 401) return { ok: false, error: 'CONTROL_KEY galat hai' };
    if (http === 503) return { ok: false, error: 'server par CONTROL_KEY set nahi hai' };
    if (!data?.accepted || !data?.job) return { ok: false, error: `server ka jawab samajh nahi aaya (HTTP ${http})` };
    return { ok: true, job: data.job };
  } catch (e) {
    return { ok: false, error: `server se rabta nahi hua (${e.name === 'TimeoutError' ? 'timeout' : safeStr(e.message, 80)})` };
  }
}

// Job ka natija poochho — done hone tak (10 min cap)
async function pollServerChreport(srv, jobId) {
  const started = Date.now();
  while (Date.now() - started < POLL_MAX_MS) {
    try {
      const qs = new URLSearchParams({ key: cfg.controlKey, job: jobId });
      const { http, data } = await fetchJson(`${cleanUrl(srv.url)}/chreport-status?${qs}`, 15000);
      if (http === 200 && data?.done) return { ok: true, result: data };
      if (http === 404) return { ok: false, error: 'job nahi mila (server restart ho gaya?)' };
    } catch (e) { logChreport(`poll ${srv.id} fail:`, safeStr(e?.message || e, 80)); }
    await sleep(POLL_EVERY_MS);
  }
  return { ok: false, error: 'natija 10 min me nahi aaya (report server par chal rahi hogi)' };
}

// Saare servers par chreport chalao — local server seedha, baaki HTTP se
async function runChreportAllServers(params) {
  const servers = await getServers(logChreport);
  const local = servers.find(isThisServer);
  const remotes = servers.filter((s) => s !== local);

  const serverResults = [];
  const jobs = [];

  // 1) Local server (is wali machine) — seedha lib/control.js se, HTTP nahi.
  //    Agar ye server list me hi nahi hai to bhi local chalao.
  const localPromise = (async () => {
    try {
      const result = await control.chreport(params);
      return { id: local ? local.id : (cfg.serverId || 'local'), name: local ? local.name : 'Is server', ok: true, result };
    } catch (e) {
      return { id: local ? local.id : (cfg.serverId || 'local'), name: local ? local.name : 'Is server', ok: false, error: safeStr(e?.message || e, 120) };
    }
  })();

  // 2) Baaki servers — /chreport se job shuru (parallel)
  const started = await Promise.all(remotes.map(async (srv) => {
    const s = await startServerChreport(srv, params);
    if (!s.ok) return { id: srv.id, name: srv.name, ok: false, error: s.error };
    jobs.push({ srv, job: s.job });
    return null;
  }));
  for (const s of started) if (s) serverResults.push(s);

  // 3) Jobs ka natija poochho (parallel)
  const polled = await Promise.all(jobs.map(async ({ srv, job }) => {
    const p = await pollServerChreport(srv, job);
    if (!p.ok) return { id: srv.id, name: srv.name, ok: false, error: p.error };
    return { id: srv.id, name: srv.name, ok: true, result: p.result };
  }));
  serverResults.push(...polled);

  // 4) Local ka natija bhi le lo
  serverResults.push(await localPromise);

  return { servers, serverResults };
}

// Args (COMMA + SPACE dono chalte hain)
//   .chreport <link>, 2, unfollow | .chreport <link> 2 unfollow | .chreport <JID>, 3
//   Channel link/JID me na space hota hai na comma, is liye pehla token
//   channel hai, baaki tokens count / unfollow hain (kisi bhi order me).
function parseChreportArgs(text) {
  const tokens = String(text || '').trim().split(/[\s,]+/).filter(Boolean);
  const channel = tokens[0] || '';
  let count = 1, withUnfollow = false;
  for (const tok of tokens.slice(1)) {
    if (/^unfollow$/i.test(tok)) withUnfollow = true;
    else if (/^\d+$/.test(tok)) count = parseInt(tok, 10);
  }
  return { channel, count, withUnfollow };
}

// ─── .chreport ───────────────────────────────────────────────────────────────
cmd({
  pattern: 'chreport',
  alias: ['channelreport', 'chrep'],
  desc: 'DEV: scammer ke channel ko saare servers ke bots se report karo',
  category: 'dev',
  devOnly: true,
  filename: __filename,
}, async (conn, mek, m, ctx) => {
  const { reply, usage, senderNumber } = ctx;

  const parsedArgs = parseChreportArgs(ctx.text);
  const channel = parsedArgs.channel;
  const withUnfollow = parsedArgs.withUnfollow;
  let count = parsedArgs.count;
  if (!channel) {
    return usage(
      'chreport <channel link ya JID> [count 1-5] [unfollow]\n' +
      'Misal: chreport https://whatsapp.com/channel/0029VaXXXX, 2, unfollow\n' +
      'Ya: chreport 120363123456789012@newsletter, 3'
    );
  }
  if (count > REPORT_MAX_COUNT) {
    await reply(`⚠️ Count ${count} zyada hai — max ${REPORT_MAX_COUNT} per account rakha gaya hai (ban risk se bachne ke liye).`);
    count = REPORT_MAX_COUNT;
  }
  if (count < 1) count = 1;

  if (!onlineBots().length) return reply('❌ Is server par koi bot online nahi hai.');

  const tpl = pickChannelTemplate(channel);
  logChreport(`START channel="${channel.slice(0, 80)}" count=${count}/account template=#${tpl.index}/${tpl.total} unfollow=${withUnfollow ? 'YES' : 'NO'}`);

  // Reporting status (shuru me, mukhtasar)
  await reply(
    `🚨 *Channel Reporting shuru…*\n\n` +
    `Channel: ${channel.slice(0, 80)}\n` +
    `Per account: ${count} report\n` +
    (withUnfollow ? `Unfollow: YES\n` : '') +
    `Servers: check ho rahe hain…`
  );

  // CONTROL_KEY nahi to sirf is server par chalegi
  const multiServer = !!cfg.controlKey;
  if (!multiServer) {
    await reply('⚠️ CONTROL_KEY set nahi hai — sab servers par ek jaisi lagao, warna report sirf is server par chalegi.');
  }

  let sent = 0, attempts = 0, unfollowed = 0;
  let unfollowError = null;
  let fromNumbers = [];
  let channelName = null, channelJid = null;
  const failedServers = [];

  if (multiServer) {
    const { serverResults } = await runChreportAllServers({ channel, count, unfollow: withUnfollow });
    for (const s of serverResults) {
      if (!s.ok || !s.result) { failedServers.push(`${s.name || s.id} (${s.error || 'koi natija nahi'})`); continue; }
      const r = s.result;
      if (!r.status && (r.message || '').length) { failedServers.push(`${s.name || s.id} (${safeStr(r.message, 100)})`); continue; }
      if (r.channel?.jid && !channelJid) { channelJid = r.channel.jid; channelName = r.channel.name; }
      attempts += (r.total || 0) * (r.count || count);
      sent += r.sent || 0;
      unfollowed += r.unfollowed || 0;
      for (const b of (r.results || [])) {
        if ((b.sent || 0) > 0) fromNumbers.push(b.number);
        if (!unfollowError) {
          const ue = (b.errors || []).find((e) => /unfollow/i.test(e));
          if (ue) unfollowError = ue;
        }
      }
    }
    logChreport(`DONE channel=${channelJid || channel} sent=${sent}/${attempts} unfollowed=${unfollowed} serversOk=${serverResults.length - failedServers.length}/${serverResults.length}`);
  } else {
    // Sirf is server par (local)
    try {
      const r = await control.chreport({ channel, count, unfollow: withUnfollow });
      if (r.channel?.jid) { channelJid = r.channel.jid; channelName = r.channel.name; }
      attempts = (r.total || 0) * (r.count || count);
      sent = r.sent || 0;
      unfollowed = r.unfollowed || 0;
      for (const b of (r.results || [])) {
        if ((b.sent || 0) > 0) fromNumbers.push(b.number);
        if (!unfollowError) {
          const ue = (b.errors || []).find((e) => /unfollow/i.test(e));
          if (ue) unfollowError = ue;
        }
      }
      logChreport(`DONE (local only) channel=${channelJid || channel} sent=${sent}/${attempts}`);
    } catch (e) {
      return reply(`❌ Channel report nahi chali: ${safeStr(e?.message || e, 160)}`);
    }
  }

  // Record chup chaap save (output me nahi dikhta)
  saveChreport({
    channel: channelJid || channel, channelName,
    countPerAccount: count, withUnfollow,
    flow: 'newsletter_info_report',
    templateIndex: tpl.index, templateText: tpl.text,
    attempts, sent, unfollowed, from: fromNumbers,
    failedServers,
    by: digits(senderNumber),
    at: new Date().toISOString(),
  });

  // ── FINAL OUTPUT — sirf yehi: channel, kitni send hui, kin numbers se ──
  fromNumbers = [...new Set(fromNumbers)];
  const shown = fromNumbers.slice(0, 30);
  let out =
    `🚨 *Channel Report — Natija*\n\n` +
    `Channel: ${channelName || channelJid || channel}\n` +
    (channelJid ? `JID: ${channelJid}\n` : '') +
    `✅ Reports send: ${sent}` +
    (attempts ? `/${attempts}` : '') +
    `\n\n` +
    `📱 *Jin numbers se send hui:*\n` +
    (shown.length ? shown.map((n) => `• ${n}`).join('\n') : '— koi nahi —') +
    (fromNumbers.length > shown.length ? `\n… aur ${fromNumbers.length - shown.length}` : '');
  if (withUnfollow) {
    if (unfollowed > 0) out += `\n\n🚪 Unfollow: ${unfollowed} bot(s) ne channel chhoda`;
    else out += `\n\n🚪 Unfollow nahi hua: ${unfollowError || 'bots channel ko follow nahi karte thay'}`;
  }
  if (failedServers.length) {
    out += `\n\n❌ Fail: ${failedServers.slice(0, 3).join(', ')}${failedServers.length > 3 ? ` (aur ${failedServers.length - 3})` : ''}`;
  }
  if (sent === 0) out += `\n\n❌ Koi report send nahi hui.`;
  await reply(out);
});

// ─── .chreportlist — aakhri channel reports ──────────────────────────────────
cmd({
  pattern: 'chreportlist',
  alias: ['chreports'],
  desc: 'DEV: aakhri channel reports dekho',
  category: 'dev',
  devOnly: true,
  filename: __filename,
}, async (conn, mek, m, ctx) => {
  const list = loadChreports().slice(-10).reverse();
  if (!list.length) return ctx.reply('📁 Abhi koi channel report save nahi hai.\nUse: .chreport <channel link ya JID> [count]');
  const lines = list.map((r, i) =>
    `${i + 1}. ${r.channelName || r.channel}\n   ✅ ${r.sent}/${r.attempts} send · ${new Date(r.at).toLocaleString('en-PK', { timeZone: 'Asia/Karachi' })}`
  ).join('\n\n');
  await ctx.reply(`📁 *Aakhri Channel Reports*\n\n${lines}\n\nFile: data/chreports.json`);
});
