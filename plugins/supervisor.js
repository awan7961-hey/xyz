// plugins/supervisor.js — .spr / .supervisor (AWAN-MD v2, dev only, 2026-12-15)
//   Supervisor view: saare servers ki asal halat seedha Supabase `servers`
//   table se (live heartbeat) — .servers wali hardcoded purani list NAHI.
//   Har server: id, alive/dead, users/limit, last-seen-ago, started_at.
//   Neeche totals + migration state. Sirf parhta hai — kuch badalta nahi.
//   Sirf dev chala sakta hai (devOnly).

'use strict';

const { cmd } = require('../cmd');

// [SPR-FIX 2026-12-16] `sessions` top-level par destructured NAHI karte.
// lib/supabase.js `module.exports.sessions` aakhir me (line 2266) set karta
// hai, lekin plugins cmd.js loadPlugins() se circular cycle (supabase ->
// connection -> cmd -> plugins) ke dauran load hote hain — us waqt `sessions`
// undefined hota hai, aur .spr "Cannot read properties of undefined
// (reading '_debugServers')" deta tha. Is liye handler ke andar lazy require.
console.log('[SPR-FIX] supervisor.js loaded — sessions lazy-resolve (2026-12-16)');

// lib/supabase.js ALIVE_MS (45s) jaisa hi rule — dhadkan 45s se purani to dead.
const ALIVE_MS = 45 * 1000;

const isAlive = (lastSeenMs, nowMs) => !!lastSeenMs && (nowMs - lastSeenMs) < ALIVE_MS;

const agoText = (lastSeenMs, nowMs) => {
  if (!lastSeenMs) return 'kabhi nahi';
  const s = Math.max(0, Math.floor((nowMs - lastSeenMs) / 1000));
  if (s < 5) return 'abhi';
  if (s < 60) return s + 's pehle';
  const m = Math.floor(s / 60);
  if (m < 60) return m + 'm pehle';
  return Math.floor(m / 60) + 'h ' + (m % 60) + 'm pehle';
};

const pktDateTime = (ms) => {
  if (!ms) return '-';
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Karachi', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(ms));
  const g = (t) => (p.find((x) => x.type === t) || {}).value || '';
  return g('year') + '-' + g('month') + '-' + g('day') + ' ' + g('hour') + ':' + g('minute');
};

const serverLine = (s, nowMs) => {
  const alive = typeof s.alive === 'boolean' ? s.alive : isAlive(s.lastSeen, nowMs);
  const badge = alive ? '🟢 LIVE' : '🔴 DEAD';
  const users = (s.count || 0) + '/' + (s.limit || 0);
  return `┃ ${badge} *${s.id}* — Users: *${users}*\n┃    last seen: ${agoText(s.lastSeen, nowMs)} · shuru: ${pktDateTime(s.startedAt)}`;
};

const buildReply = (dbg, nowMs) => {
  if (!dbg || !dbg.servers || !dbg.servers.length) return '🖥️ Koi server nahi mila (servers table khaali hai).';
  const lines = dbg.servers.map((s) => serverLine(s, nowMs)).join('\n');
  const mig = dbg.migration || { state: 'none' };
  const migAt = mig.at ? ' · ' + pktDateTime(new Date(mig.at).getTime()) : '';
  const migLine = mig.state === 'done' ? `┃ 🔄 *Migration:* ✅ poori${mig.users != null ? ' (' + mig.users + ' users' + migAt + ')' : ''}`
    : mig.state === 'pending' ? `┃ 🔄 *Migration:* ⏳ pending${mig.users != null ? ' (' + mig.users + ' users' + migAt + ')' : ''}`
    : '┃ 🔄 *Migration:* — koi migration nahi';
  return `╭━━━〔 🖥️ *SUPERVISOR — SERVERS* 〕━━━┈⊷\n┃\n${lines}\n┃\n${migLine}\n┃ 📈 *Total:* ${dbg.alive || 0}/${dbg.total || 0} alive · Users: *${dbg.users || 0}/${dbg.capacity || 0}*\n┃\n╰━━━━━━━━━━━━━━━━━━━━━━━━┈⊷`;
};

cmd({
  pattern: 'spr',
  alias: ['supervisor'],
  desc: 'Saare servers ki live halat (dev only)',
  category: 'dev',
  devOnly: true,
  filename: __filename,
}, async (conn, mek, m, ctx) => {
  try {
    // [SPR-FIX] lazy — require cache wahi object deta hai; handler chalte
    // waqt lib/supabase.js poora load ho chuka hota hai, `sessions` mil jata hai.
    const { sessions } = require('../lib/supabase');
    if (!sessions || typeof sessions._debugServers !== 'function') {
      return ctx.reply('❌ Sessions abhi tayyar nahi — lib/supabase.js ka `sessions` export nahi mila. Bot restart karo, phir dobara try karo.');
    }
    const dbg = await sessions._debugServers();
    return ctx.reply(buildReply(dbg, Date.now()));
  } catch (e) {
    return ctx.reply('❌ Servers parhne me masla aaya: ' + (e && e.message ? e.message : 'unknown'));
  }
});
