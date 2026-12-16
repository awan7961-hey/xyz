// plugins/disconnect.js — .disconnect <number> (AWAN-MD v2, dev only, 2026-12-15)
//   Chat version of GET /disconnect/<number>?key=CONTROL_KEY (lib/web.js).
//   Dev apne number se kisi bhi server par chal rahe user ke bot ka socket
//   drop karta hai — session/creds mehfooz rehte hain, heal/adopt 15-60s me
//   bot ko dobara connect karta hai. Registry/creds ko haath nahi lagata.
//   Target is server par ho to seedha connection.drop() (HTTP nahi);
//   doosre server par ho to uski /disconnect route ko CONTROL_KEY se call.
//   Sirf dev chala sakta hai (devOnly).

'use strict';

const axios = require('axios');
const { cmd } = require('../cmd');
const config = require('../config');
// [SPR-FIX 2026-12-16] `sessions` top-level par NAHI — lib/supabase.js ka
// `sessions` export circular cycle ke dauran undefined hota hai (.spr wala
// hi bug); handler ke andar step 2 se pehle lazy require karte hain.
const connection = require('../lib/connection');

console.log('[SPR-FIX] disconnect.js loaded — sessions lazy-resolve (2026-12-16)');

const REMOTE_TIMEOUT_MS = 5000;

// ── [DISCONNECT] pure helpers (tests inhe file se nikaal kar eval karte hain) ──

// config.js normNum jaisa hi rule — 0334.../334.../92.../+92... → 92...
const normNum = (v = '') => {
  let d = String(v).replace(/\D/g, '');
  if (!d) return '';
  if (d.length === 10 && d.startsWith('0')) d = '92' + d.slice(1);   // 0334... → 92334...
  else if (d.length === 11 && d.startsWith('03')) d = '92' + d.slice(1);
  else if (d.length === 10 && d.startsWith('3')) d = '92' + d;       // 334... bina 0 ke
  return d;
};

// lib/web.js /disconnect route jaisi hi had — 10-15 digits.
const validNumber = (n) => /^\d{10,15}$/.test(n || '');

// _debugUsers() ke natije se target dhoondho: server (fallback home).
//   users: [{ n, live, home, server, ... }] — home/server '-' bhi ho sakte hain.
const findTarget = (dbg, number) => {
  const num = normNum(number);
  const list = (dbg && Array.isArray(dbg.users)) ? dbg.users : [];
  const u = list.find((x) => normNum(x && x.n) === num);
  if (!u) return null;
  const server = (u.server && u.server !== '-') ? u.server
    : ((u.home && u.home !== '-') ? u.home : '');
  return { number, server, live: !!u.live };
};

// _debugServers() ke natije se server ka record nikalo.
const findServer = (dbg, serverId) => {
  const list = (dbg && Array.isArray(dbg.servers)) ? dbg.servers : [];
  return list.find((x) => String(x && x.id) === String(serverId)) || null;
};

const serverUrl = (srv) => (srv && srv.url ? String(srv.url) : '');

const disconnectUrl = (base, number) => String(base || '').replace(/\/+$/, '') + '/disconnect/' + number;

// Remote /disconnect jawab: { status, dropped, message }
const readRemoteResult = (data) => {
  const d = (data && typeof data === 'object') ? data : {};
  return { dropped: d.dropped === true, message: typeof d.message === 'string' ? d.message : '' };
};

// axios error → saaf wajah (HTTP code ho to wahi, warna rabta issue).
const remoteErrorText = (e) => {
  const code = e && e.response && e.response.status;
  const msg = (e && e.response && e.response.data && typeof e.response.data.message === 'string') ? e.response.data.message : '';
  if (code === 401) return 'Key galat hai — us server ki CONTROL_KEY is server se match nahi karti.';
  if (code === 503) return 'Us server par CONTROL_KEY set nahi hai.';
  if (code === 429) return 'Bohat zyada requests — 1 minute baad dobara try karo.';
  if (code === 400) return 'Number sahi nahi hai.';
  if (msg) return msg;
  return 'Server se rabta nahi hua (offline ya URL ghalat).';
};

const usageText = () => '🔌 *Usage:* .disconnect <number>\nJaise: .disconnect 923001234567';

const notFoundText = (number) => `🔍 *+${number}* linked nahi mila — ye number kisi server par connected/linked nahi hai.`;

const noServerText = (number) => `🔍 *+${number}* mil gaya, lekin uska server maloom nahi (home/server khaali) — .debugusers se check karo.`;

const noUrlText = (serverId) => `⚠️ Server *${serverId}* ki URL Supabase servers table me nahi mili — server heartbeat nahi de raha.`;

const offlineText = (serverId) => `⚠️ Server *${serverId}* offline lagta hai — heartbeat nahi de raha. Baad me dobara try karo.`;

const noKeyText = () => '❌ Is server (dev) par CONTROL_KEY set nahi hai — pehle Heroku Config Vars me CONTROL_KEY lagao, phir .disconnect chalega.';

const droppedText = (number, server) =>
  `🔌 *+${number}* ka socket drop kar diya (server: ${server}).\nSession/creds mehfooz hain — bot khud 15-60s me dobara connect ho jayega.`;

const notDroppedText = (number, server, reason) =>
  `⚠️ *+${number}* drop nahi hua (server: ${server}).\n${reason}`;

// ── [DISCONNECT] pure helpers end ──

cmd({
  pattern: 'disconnect',
  desc: 'Kisi user ke bot ka socket drop karo (dev only)',
  category: 'dev',
  devOnly: true,
  filename: __filename,
}, async (conn, mek, m, ctx) => {
  const { args = [], reply } = ctx;
  const raw = String(args[0] || '').trim();
  if (!raw) return reply(usageText());
  const number = normNum(raw);
  if (!validNumber(number)) return reply('❌ Number sahi nahi hai. Jaise: .disconnect 923001234567');

  // 1. Socket yahin (is server) par chal raha ho to seedha drop karo — HTTP nahi.
  try {
    if (connection.sessions.has(number)) {
      await connection.drop(number);
      return reply(droppedText(number, config.serverId || 'is server'));
    }
  } catch (e) {
    return reply(notDroppedText(number, config.serverId || 'is server', 'Drop karte waqt masla aaya: ' + (e && e.message ? e.message : 'unknown')));
  }

  // 2. Target kahan hai? _debugUsers se server nikalo.
  // [SPR-FIX 2026-12-16] sessions yahan lazy — top-level destructure
  // circular cycle me undefined pakarta tha (.spr wala hi bug). Step 1
  // (local drop) ko sessions nahi chahiye, is liye guard yahin lagaya.
  const { sessions } = require('../lib/supabase');
  if (!sessions || typeof sessions._debugUsers !== 'function' || typeof sessions._debugServers !== 'function') {
    return reply('❌ Sessions abhi tayyar nahi — lib/supabase.js ka `sessions` export nahi mila. Bot restart karo, phir dobara try karo.');
  }
  let dbg;
  try { dbg = await sessions._debugUsers(); }
  catch (e) { return reply('❌ Users parhne me masla aaya: ' + (e && e.message ? e.message : 'unknown')); }
  const target = findTarget(dbg, number);
  if (!target) return reply(notFoundText(number));
  if (!target.server) return reply(noServerText(number));

  // 3. Server yahi ho lekin socket yahan na ho (pehle step me check ho chuka).
  if (target.server === config.serverId) {
    return reply(notDroppedText(number, target.server, 'Ye number is server par abhi chal nahi raha (socket nahi hai).'));
  }

  // 4. Doosre server ki URL nikalo.
  let srv;
  try { srv = await sessions._debugServers(); }
  catch (e) { return reply('❌ Servers parhne me masla aaya: ' + (e && e.message ? e.message : 'unknown')); }
  const rec = findServer(srv, target.server);
  if (!rec || !serverUrl(rec)) return reply(noUrlText(target.server));
  if (rec.alive === false) return reply(offlineText(target.server));
  if (!config.controlKey) return reply(noKeyText());

  // 5. Remote /disconnect call (key header me — URL/log me nahi).
  let res;
  try {
    res = await axios.get(disconnectUrl(serverUrl(rec), number), {
      headers: { 'x-api-key': config.controlKey },
      timeout: REMOTE_TIMEOUT_MS,
    });
  } catch (e) {
    return reply(notDroppedText(number, target.server, remoteErrorText(e)));
  }
  const r = readRemoteResult(res && res.data);
  if (r.dropped) return reply(droppedText(number, target.server));
  return reply(notDroppedText(number, target.server, r.message || 'Server ne drop nahi kiya.'));
});
