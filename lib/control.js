// lib/control.js — is server se linked SAARE bots ek saath: channel follow / unfollow / post react / poll vote
//
//   follow({ channel })              channel link / jid → har bot follow kare
//   unfollow({ channel })            channel link / jid → har bot unfollow kare
//   react({ post, emojis })          channel post link → har bot apna random emoji lagaye
//   poll({ post, option })           channel poll post link → har bot option number par vote kare
//
//   SERVERS (upar) — saare servers ki list, EK HI JAGAH. Saare commands
//   (report / chreport / chpoll / chreact) isi list se chalte hain.
//
//   Web API (lib/web.js) aur dev command (plugins/control.js) dono yahi use karte hain.

'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const baileys = require('wahab-baileys');
const cfg = require('../config');
const connection = require('./connection');

// ═══════════════════════════════════════════════════════════════════════════════
//   SERVERS — SAARE SERVERS KI LIST (EK HI JAGAH)
//   ─────────────────────────────────────────────────────────────────────────────
//   Ye list control.js ki EK HI JAGAH hai. Isay SAARE commands use karte hain:
//     .report / .chreport / .chpoll / .chreact (plugins/report.js,
//     plugins/chreport.js, plugins/chpoll.js, plugins/chreact.js)
//   Is liye server add/change karna ho to SIRF YAHAN karo — kisi aur file me
//   server list nahi hai, website se list nahi aati.
//
//   NAYA SERVER KAISE ADD KARO (comment me likha hai):
//     1. Neeche wali list me aik line copy karo.
//     2. id badlo (jaise 'srv5'), name badlo (jaise 'Server 05'),
//        url badlo (naye server ka Heroku URL, aakhir me / ke saath).
//     3. File save karo, saare servers par deploy + restart karo.
//   Server hatana ho to uski line delete kar do. Koi aur change nahi chahiye.
//
//   Dev server (srv-dev) bhi yahin hai — Zahid ka apna test server
//   (sirf uska 1 bot, public nahi). Website ki links.json me ye nahi hai.
// ═══════════════════════════════════════════════════════════════════════════════
const SERVERS = [
  { id: 'srv1',    name: 'Server 01',         url: 'https://awan-9f130c0006ac.herokuapp.com/' },
  { id: 'srv2',    name: 'Server 02',         url: 'https://awan3-1b8ca8c98b9e.herokuapp.com/' },
  { id: 'srv3',    name: 'Server 03',         url: 'https://awan4-15c53bb07640.herokuapp.com/' },
  { id: 'srv4',    name: 'Server 04',         url: 'https://awqn5-666db32d64db.herokuapp.com/' },
  { id: 'srv-dev', name: 'Mera Server (Dev)', url: 'https://awan-dev-32e657ff871f.herokuapp.com/' },
];
// Naya server yahan add karo — aik line copy karke id/name/url badlo:
//   { id: 'srv5', name: 'Server 05', url: 'https://NAYA-SERVER.herokuapp.com/' },

// ─── baileys-lite: SIRF channel poll ke liye ─────────────────────────────────
// Bot khud official wahab-baileys par chalta hai. HirooSy ka baileys-lite (ESM) yahan sirf
// channel-poll ka naya format (pollCreationMessageV6 …) samajhne ke liye lazy-load hota hai —
// package.json: "baileys-lite": "npm:@hiroosy/baileys-lite". Na ho to poll official proto se chalta hai.
let litePromise = null;
const loadLite = () => (litePromise ||= import('baileys-lite').catch(() => null));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rand  = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
// Har bot ke beech thora random waqfa — WhatsApp ko ek saath bohat requests na jayen
const GAP_MIN = 900, GAP_MAX = 2600;

// ─── Helpers ─────────────────────────────────────────────────────────────────
/** 923315462969 → 92331****2969 (API ke jawab me poora number nahi dikhate) */
const mask = (n) => String(n).length > 7 ? `${String(n).slice(0, 5)}****${String(n).slice(-4)}` : String(n);

/** Is waqt online (open) bots */
function onlineBots() {
  return [...connection.sessions.entries()]
    .filter(([, e]) => e.openedAt && e.sock)
    .map(([number, e]) => ({ number, sock: e.sock }));
}

/**
 * Channel link / jid samjho.
 *   https://whatsapp.com/channel/0029VaXXXX          → { code }
 *   https://whatsapp.com/channel/0029VaXXXX/123      → { code, serverId: '123' }  (post)
 *   120363XXXXXXXX@newsletter [123]                  → { jid, serverId }
 */
function parseChannelLink(input) {
  const text = String(input || '').trim();
  if (!text) throw new Error('Channel / post link nahi diya.');

  const link = text.match(/whatsapp\.com\/channel\/([A-Za-z0-9_-]+)(?:\/(\d+))?/i);
  if (link) return { code: link[1], serverId: link[2] || null };

  const jid = text.match(/(\d+@newsletter)(?:[\s/:]+(\d+))?/i);
  if (jid) return { jid: jid[1], serverId: jid[2] || null };

  throw new Error('Link sahi nahi hai. Aisa chahiye: https://whatsapp.com/channel/XXXX (post ke liye .../XXXX/123)');
}

const jidCache = new Map();   // invite code → newsletter jid

/** Link se channel ka asli jid + naam (pehle chalne wale bot se) */
async function resolveChannel(bots, parsed) {
  if (parsed.jid) return { jid: parsed.jid, name: null };
  if (jidCache.has(parsed.code)) return jidCache.get(parsed.code);

  let lastErr;
  for (const { sock } of bots) {
    try {
      const meta = await sock.newsletterMetadata('invite', parsed.code);
      if (meta?.id) {
        const info = { jid: meta.id, name: meta.name || meta.thread_metadata?.name?.text || null };
        jidCache.set(parsed.code, info);
        return info;
      }
    } catch (e) { lastErr = e; }
  }
  throw new Error(`Channel nahi mila${lastErr ? ` (${lastErr.message})` : ''}. Link check karo.`);
}

/** Text me se emojis nikalo: "💝,😎,🥰" ya "💝 😎 🥰" ya "💝😎🥰" */
function parseEmojis(input) {
  const raw = Array.isArray(input) ? input.join(' ') : String(input || '');
  const seg = new Intl.Segmenter('en', { granularity: 'grapheme' });
  const out = [];
  for (const { segment } of seg.segment(raw)) {
    if (/\p{Extended_Pictographic}|\p{Emoji_Presentation}|^[#*0-9]\uFE0F?\u20E3$/u.test(segment) && !out.includes(segment)) out.push(segment);
  }
  return out.slice(0, 20);
}

const ALREADY = /already|following|subscribed|exist/i;

/** Bot ko channel follow karwao (pehle se follower ho to bhi theek) */
async function followOne(sock, jid) {
  try { await sock.newsletterFollow(jid); return 'followed'; }
  catch (e) { if (ALREADY.test(String(e?.message))) return 'already'; throw e; }
}

/** Sab bots par fn chalao — ek ek karke, beech me waqfa. Har bot ka natija jama karta hai */
async function forEachBot(bots, fn) {
  const results = [];
  for (let i = 0; i < bots.length; i++) {
    const { number, sock } = bots[i];
    try {
      const r = await fn(sock, number);
      results.push({ number: mask(number), ok: true, ...r });
    } catch (e) {
      results.push({ number: mask(number), ok: false, error: String(e?.message || e).slice(0, 160) });
    }
    if (i < bots.length - 1) await sleep(rand(GAP_MIN, GAP_MAX));
  }
  return results;
}

function wrap(action, channel, results, extra = {}) {
  const success = results.filter((r) => r.ok).length;
  return {
    status: success > 0, action, channel,
    total: results.length, success, failed: results.length - success,
    ...extra, results,
  };
}

function needBots() {
  const bots = onlineBots();
  if (!bots.length) throw new Error('Is server par koi bot online nahi hai.');
  return bots;
}

// ─── 1) FOLLOW ───────────────────────────────────────────────────────────────
async function follow({ channel }) {
  const parsed = parseChannelLink(channel);
  const bots = needBots();
  const ch = await resolveChannel(bots, parsed);
  const results = await forEachBot(bots, async (sock) => ({ state: await followOne(sock, ch.jid) }));
  return wrap('follow', ch, results);
}

const NOT_FOLLOWING = /not.*(?:follow|subscrib|member)|not.*following|leave/i;

/** Bot se channel unfollow karwao (pehle se unfollow ho to bhi theek) */
async function unfollowOne(sock, jid) {
  try { await sock.newsletterUnfollow(jid); return 'unfollowed'; }
  catch (e) { if (NOT_FOLLOWING.test(String(e?.message))) return 'not-following'; throw e; }
}

// ─── 1b) UNFOLLOW ────────────────────────────────────────────────────────────
// Follow jaisa hi — sirf ulta. Har bot channel unfollow kare.
async function unfollow({ channel }) {
  const parsed = parseChannelLink(channel);
  const bots = needBots();
  const ch = await resolveChannel(bots, parsed);
  const results = await forEachBot(bots, async (sock) => ({ state: await unfollowOne(sock, ch.jid) }));
  return wrap('unfollow', ch, results);
}

// ─── 2) REACT ────────────────────────────────────────────────────────────────
async function react({ post, emojis }) {
  const parsed = parseChannelLink(post);
  if (!parsed.serverId) throw new Error('Yeh channel link hai, POST link chahiye (.../channel/XXXX/123).');
  const list = parseEmojis(emojis);
  if (!list.length) throw new Error('Koi emoji nahi mila. Aise likho: 💝,😎,🥰');

  const bots = needBots();
  const ch = await resolveChannel(bots, parsed);

  const results = await forEachBot(bots, async (sock) => {
    // SIRF react — follow NAHI. Follow/unfollow ke liye alag commands hain
    // (.cfollow / .cunfollow, dev-only). React se pehle follow karna
    // channel ko follow kar deta tha, jo nahi hona chahiye.
    const emoji = list[Math.floor(Math.random() * list.length)];   // har bot ka apna random emoji
    await sock.newsletterReactMessage(ch.jid, String(parsed.serverId), emoji);
    return { emoji };
  });
  return wrap('react', { ...ch, post: parsed.serverId }, results, { emojis: list });
}

// ─── 3) POLL ─────────────────────────────────────────────────────────────────
// ⚠️ Channel poll par vote Baileys ka official feature nahi hai. Neeche ka tareeqa WhatsApp ke
// poll-vote format (encrypted PollUpdate) par bana hai. Har bot ka natija alag dikhta hai, taake
// agar WhatsApp / Baileys version ki wajah se na chale to wajah saaf nazar aaye.
//
//   ── PEHLE KYUN NAHI CHALTA THA (v2 fix) ──
//   • voterJid PN hota tha (jidNormalizedUser(sock.user.id)). LID era me server
//     vote ko sender ki LID se pehchanta hai (Baileys #2158) — PN se encrypt
//     karo to vote decrypt nahi hota aur chup chaap count nahi hota, koi error
//     bhi nahi aata. Ab voterJid LID-first hai (sock.user.lid → getLIDForPN →
//     lidMapping → PN fallback), aur console me voter=lid/pn dikhta hai.
//   • Follow hata diya — user ke paas follow ke liye alag root method hai.
//     Sirf post fetch (seen) + vote.
//     encKey / poll.secret fallback; dono na hon to vote nahi bhejta (error).
//
//   ── v3 FIX (2026-12-10 — test me 0/9, 0/1 aaye) ──
//   • web.js me /chpoll-async hi nahi tha (repo ki web.js purani thi) —
//     remote servers 404 dete thay. Workspace web.js me hai; wahi deploy karo.
//   • FETCH: newsletterFetchMessages message ko wahab proto se decode karke
//     JSON bana deta hai — V6 poll (pollCreationMessageV6) proto ko pata nahi,
//     field gir jata hai, poll kabhi nahi milta (lite fallback bekaar tha,
//     raw bytes hi nahi milte thay). Ab IQ khud bhejte hain, raw <plaintext>
//     bytes lete hain, baileys-lite proto (V6 janta hai) se decode karte hain.
//   • SECRET: toJSON bytes ko base64 string bana deta hai — Buffer.from()
//     usay UTF-8 samajhta tha, key galat banti thi, vote count nahi hota tha.
//     Ab normalizeSecret() base64 wapas raw bytes me lata hai.
//   • ERROR SURFACE: har bot ki ghalti (pehli) natije me aati hai — plugin
//     output me 'Wajah:' dikhta hai, andha 0/N nahi.
//
//   ── v4 FIX (2026-12-10 — dev server log: post mil gaya, secret=none) ──
//   • Raw fetch + lite decode ne V6 poll dhoond liya, lekin secret NONE tha.
//     Wajah: vote ki key poll.encKey YA message.messageContextInfo.messageSecret
//     me hoti hai (dono me wahi 32 bytes hote hain). Lite proto Message ka
//     messageContextInfo field gira sakta hai, is liye ab raw bytes ko DONO
//     protos se decode karte hain (lite → V6 poll, wahab → messageContextInfo)
//     aur secret dono jagah se merge karte hain.
//   • Secret na mile to DEBUG line aati hai (msgKeys/pollKeys — sirf field
//     names, koi secret value nahi) taake agla log bataye secret kahan hai.
//
//   ── v6 FIX (2026-12-10 — DEBUG line ne asal wajah dikha di) ──
//   • DEBUG: liteMsgKeys=[pollCreationMessageV3] pollKeys=[options,name,
//     selectableOptionsCount] — poll V3 hai, us me encKey HOTA HI NAHI,
//     aur message me messageContextInfo bhi nahi hai. Wajah: Baileys/Amarula
//     source ke mutabiq V3 poll (single-select) banate waqt secret sirf
//     messageContextInfo.messageSecret me rakha jata hai, poll me encKey
//     nahi dala jata — aur channel history fetch me messageContextInfo
//     server deta hi nahi. Is liye secret kabhi nahi milta.
//   • ASAL TAREEQA (fork @hanzofc/baileys newsletterSendPollVote — official
//     app jaisa): CHANNEL poll vote ENCRYPT NAHI HOTA. Sirf option NAME ka
//     SHA-256 hash, aik plain `message` stanza me, sock.query() se:
//       <message to=<channel> id=<tag> type="poll" server_id=<post>>
//         <meta polltype="vote"/><votes><vote>SHA-256(option name)</vote></votes>
//       </message>
//     NA secret, NA encKey, NA LID, NA relayMessage, NA pollUpdateMessage.
//     Is liye V3 poll par bhi vote chalta hai. Poora encryption/LID/secret
//     tareeqa (v1–v5) GALAT tha — woh regular CHAT poll ka hai, channel
//     poll ka nahi. Ab voteOne sirf plain vote bhejta hai.

/** Post ka server_id dekh kar uska asli message (id + poll options) lao */
// Binary node ke bachay dhoondo (sock.query ka natija plain object hota hai)
function nodeChild(node, tag) {
  const c = node?.content;
  if (!Array.isArray(c)) return null;
  return c.find((n) => n && typeof n === 'object' && n.tag === tag) || null;
}
function nodeChildren(node, tag) {
  const c = node?.content;
  if (!Array.isArray(c)) return [];
  return c.filter((n) => n && typeof n === 'object' && n.tag === tag);
}

// RAW fetch: newsletter IQ khud bhejo, <plaintext> bytes wapas lo.
// newsletterFetchMessages decode karke JSON bana deta hai (V6 field gir jata hai).
async function fetchPollRaw(sock, jid, serverId, cursor) {
  const sid = String(serverId);
  const attrs = { count: '50', type: 'jid', jid };
  if (cursor?.after !== undefined) attrs.after = String(cursor.after);
  if (cursor?.before !== undefined) attrs.before = String(cursor.before);
  const tag = typeof sock.generateMessageTag === 'function' ? sock.generateMessageTag() : `chpoll-${Date.now()}`;
  const result = await sock.query({
    tag: 'iq',
    attrs: { id: tag, type: 'get', xmlns: 'newsletter', to: 's.whatsapp.net' },
    content: [{ tag: 'messages', attrs, content: [] }],
  }, 15000);
  if (!result) throw new Error('Channel se jawab nahi aaya (fetch timeout).');
  const messagesNode = nodeChild(result, 'messages');
  if (!messagesNode) return [];
  const out = [];
  for (const child of nodeChildren(messagesNode, 'message')) {
    const plain = nodeChild(child, 'plaintext');
    if (!plain?.content) continue;
    const raw = Buffer.isBuffer(plain.content) ? plain.content : Buffer.from(plain.content);
    out.push({ serverId: String(child.attrs?.server_id || ''), id: child.attrs?.id || child.attrs?.server_id || '', raw });
  }
  return out;
}

// Raw items me se poll dhoondo — raw bytes ko DONO protos se decode karo:
//   lite proto  → V6 poll (name, options, encKey)
//   wahab proto → messageContextInfo.messageSecret (lite ka Message field gira sakta hai)
// Secret dono me se ek me hota hai (poll.encKey YA messageSecret — dono me wahi 32 bytes).
async function findPollFromRaw(rawItems, sid) {
  const lite = await loadLite();
  for (const it of rawItems) {
    if (String(it.serverId) !== String(sid)) continue;
    let liteMsg = null, litePoll = null, wahabMsg = null, wahabPoll = null;
    if (lite?.proto?.Message) {
      try { liteMsg = lite.proto.Message.decode(it.raw); litePoll = pollOf(liteMsg); } catch {}
    }
    try { wahabMsg = baileys.proto.Message.decode(it.raw); wahabPoll = pollOf(wahabMsg); } catch {}
    const poll = litePoll || wahabPoll;
    if (!poll) continue;
    return buildPollResult(it, liteMsg, wahabMsg, poll, litePoll ? 'lite' : 'wahab');
  }
  return null;
}

function buildPollResult(it, liteMsg, wahabMsg, poll, decodedBy) {
  // v6: channel poll vote ko secret NAHI chahiye (plain vote) — sirf option
  // names chahiye. Secret yahan se hata diya (V3 poll me hota hi nahi).
  return {
    id: it.id,
    name: poll.name,
    options: (poll.options || []).map((o) => o.optionName),
    decodedBy,
  };
}

async function fetchPollMessage(sock, jid, serverId) {
  const sid = String(serverId);
  const n = Number(sid) || 0;
  // 1) RAW fetch (V6-proof) — alag alag cursor, jo mile
  const rawAttempts = [
    { after: Math.max(n - 1, 0) },
    { before: n + 1 },
    {},
  ];
  for (const cursor of rawAttempts) {
    try {
      const rawItems = await fetchPollRaw(sock, jid, sid, cursor);
      const found = await findPollFromRaw(rawItems, sid);
      if (found) {
        console.log(`[poll] post mil gaya (raw fetch, ${found.decodedBy}, options=${(found.options || []).length})`);
        return found;
      }
    } catch (e) {
      console.log('[poll] raw fetch fail:', String(e?.message || e).slice(0, 120));
    }
  }
  console.log('[poll] raw fetch me post nahi mila — purana tareeqa (newsletterFetchMessages) try ho raha hai');
  // 2) Purana tareeqa (newsletterFetchMessages — V1-V3 polls ke liye)
  const attempts = [
    () => sock.newsletterFetchMessages('jid', jid, 20, Math.max(n - 1, 0)),
    () => sock.newsletterFetchMessages('jid', jid, 50),
  ];
  let lastErr;
  for (const run of attempts) {
    try {
      const found = await findPostIn(await run(), sid);
      if (found) return found;
    } catch (e) { lastErr = e; }
  }
  throw new Error(lastErr ? `Poll message nahi mila (${lastErr.message})` : 'Poll message nahi mila — post link ya channel check karo.');
}

/** Message ke andar koi bhi pollCreationMessage* (V1…V6) dhoondo */
function pollOf(message) {
  if (!message) return null;
  for (const k of Object.keys(message)) if (/^pollCreationMessage/i.test(k) && message[k]) return message[k];
  return null;
}

/** fetch ke alag-alag shape (array / {messages} / binary node) me se wohi post dhoondho */
async function findPostIn(res, sid) {
  const items = Array.isArray(res) ? res : res?.messages || res?.content || [];
  for (const it of items) {
    const itemSid = String(it?.server_id ?? it?.serverId ?? it?.key?.server_id ?? it?.attrs?.server_id ?? '');
    if (itemSid !== sid) continue;

    let message = it.message || it.content?.message || null;
    // Official proto V6 nahi jaanta — raw bytes mile to baileys-lite se decode karo
    const raw = [it.plaintext, it.content, it.message].find((x) => x instanceof Uint8Array);
    if (!pollOf(message) && raw) {
      const lite = await loadLite();
      if (lite?.proto?.Message) { try { message = lite.proto.Message.decode(raw); } catch { /* agla tareeqa */ } }
    }
    const id = it.key?.id || it.id || it.attrs?.id;
    const poll = pollOf(message);
    if (poll && id) {
      // v6: channel poll vote ko secret NAHI chahiye (plain vote) — sirf options.
      return {
        id,
        name: poll.name,
        options: (poll.options || []).map((o) => o.optionName),
        decodedBy: 'wahab-fetch',
      };
    }
  }
  return null;
}

// ─── v6: CHANNEL POLL VOTE — PLAIN (UNENCRYPTED) ───────────────────────────
//   Asal tareeqa (fork @hanzofc/baileys newsletterSendPollVote — official app
//   jaisa): channel poll vote ENCRYPT NAHI hota. Sirf option NAME ka SHA-256
//   hash, aik plain `message` stanza me, sock.query() se:
//     <message to=<channel JID> id=<tag> type="poll" server_id=<post id>>
//       <meta polltype="vote"/>
//       <votes><vote><SHA-256(option name)></vote></votes>
//     </message>
//   NA secret, NA encKey, NA LID, NA relayMessage, NA pollUpdateMessage.
//   Is liye V3 poll (jis me encKey hota hi nahi) par bhi vote chalta hai.
async function sendChannelPollVote(sock, jid, serverId, optionName) {
  const voteHash = crypto.createHash('sha256').update(String(optionName), 'utf-8').digest();
  const messageId = typeof sock.generateMessageTag === 'function' ? sock.generateMessageTag() : `vote-${Date.now()}`;
  await sock.query({
    tag: 'message',
    attrs: { to: jid, id: messageId, type: 'poll', server_id: String(serverId) },
    content: [
      { tag: 'meta', attrs: { polltype: 'vote' } },
      { tag: 'votes', attrs: {}, content: [{ tag: 'vote', attrs: {}, content: voteHash }] },
    ],
  }, 15000);
  return { voteId: messageId };
}

async function voteOne(sock, jid, serverId, optionNumber, cache) {
  // Follow HATA DIYA — user ke paas follow ke liye alag root method hai.
  // Sirf post fetch (seen) + vote.
  // v6: vote PLAIN hai (unencrypted) — secret/encryption/LID ki zaroorat nahi.
  // Sirf option NAME chahiye (fetch se), phir sendChannelPollVote plain stanza bhejta hai.
  if (!cache.poll) cache.poll = await fetchPollMessage(sock, jid, serverId);
  const poll = cache.poll;

  const idx = optionNumber - 1;
  if (idx < 0 || idx >= poll.options.length) {
    throw new Error(`Option ${optionNumber} nahi hai — is poll me ${poll.options.length} options hain.`);
  }
  const optionName = poll.options[idx];
  const { voteId } = await sendChannelPollVote(sock, jid, serverId, optionName);

  console.log(`[poll] vote sent option=${optionNumber} name="${optionName}" voteId=${voteId}`);
  return { option: optionNumber, optionName, voteId };
}

async function poll({ post, option }) {
  const parsed = parseChannelLink(post);
  if (!parsed.serverId) throw new Error('Yeh channel link hai, POLL POST link chahiye (.../channel/XXXX/123).');
  const optionNumber = parseInt(String(option).replace(/\D/g, ''), 10);
  if (!optionNumber || optionNumber < 1) throw new Error('Option number likho: 1, 2, 3 …');

  const bots = needBots();
  const ch = await resolveChannel(bots, parsed);
  const cache = {};
  const results = await forEachBot(bots, (sock) => voteOne(sock, ch.jid, parsed.serverId, optionNumber, cache));
  return wrap('poll', { ...ch, post: parsed.serverId }, results, { option: optionNumber, pollName: cache.poll?.name || null });
}

// ─── 3b) CHPOLL — channel poll par vote, SAARE bots, UNIFORM delay ───────────
//   chpoll({ post, option, delayMs })
//   • .cpoll se farq: .cpoll EK server ko hukm deta hai (option number,
//     random gap). chpoll is server ke saare bots ko ek jaisa delay de kar
//     vote karwata hai — har bot ke vote ke beech delayMs ka waqfa (default 3s).
//   • option: letter (A/B/C…) ya number (1/2/3…) — dono chalte hain.
//   • Har bot sirf post fetch karta hai (seen), phir PLAIN vote
//     (sock.query — <message type="poll"><meta polltype="vote"/><votes>
//     <vote>SHA-256(option name)</vote></votes></message>). Follow NAHI
//     karta — user ke paas follow ke liye alag root method hai. Vote
//     ENCRYPT NAHI hota (v6) — channel poll vote plain hota hai, is liye
//     secret/encKey/LID ki zaroorat nahi.
//   • Wapas: { status, action:'chpoll', channel:{jid, name}, post, option,
//     optionName, pollName, delayMs, total, success, failed, sent, results }
function parsePollOption(option) {
  const s = String(option || '').trim();
  if (/^[a-z]$/i.test(s)) return s.toUpperCase().charCodeAt(0) - 64; // A=1, B=2, C=3…
  const n = parseInt(s.replace(/\D/g, ''), 10);
  if (!n || n < 1) throw new Error('Option likho: A, B, C… ya 1, 2, 3…');
  return n;
}

async function chpoll({ post, option, delayMs, count }) {
  const parsed = parseChannelLink(post);
  if (!parsed.serverId) throw new Error('Yeh channel link hai, POLL POST link chahiye (.../channel/XXXX/123).');
  const optionNumber = parsePollOption(option);
  // delayMs=0 ka matlab NO delay hai (0 falsy hota hai, is liye || 3000
  // use nahi kar sakte — 0 ko 3000 bana deta tha). NaN ho to default 3s.
  let delay = parseInt(delayMs, 10);
  if (Number.isNaN(delay)) delay = 3000;
  delay = Math.min(Math.max(delay, 0), 60000); // 0–60s, default 3s

  let bots = needBots();
  // Poll count (limit) — sirf utne bots vote karein jitne chahiye.
  // count na ho / 0 ho to is server ke SAARE bots vote karte hain.
  // Plugin count ko servers me baantta hai (server by server, jab tak
  // total count pura na ho) — yahan sirf is server ki limit lagti hai.
  const limit = parseInt(count, 10);
  if (Number.isInteger(limit) && limit > 0) bots = bots.slice(0, limit);
  const ch = await resolveChannel(bots, parsed);
  const cache = {};
  console.log(`[chpoll v6] START post=${parsed.serverId} channel=${ch.jid} option=${optionNumber} delay=${delay}ms bots=${bots.length}${Number.isInteger(limit) && limit > 0 ? ` count=${limit}` : ''}`);

  const results = [];
  for (let i = 0; i < bots.length; i++) {
    const bot = bots[i];
    try {
      const r = await voteOne(bot.sock, ch.jid, parsed.serverId, optionNumber, cache);
      results.push({ number: mask(bot.number), ok: true, ...r });
    } catch (e) {
      results.push({ number: mask(bot.number), ok: false, error: String(e?.message || e).slice(0, 160) });
    }
    // Har vote ke beech EK JAISA waqfa (sab users ka same poll time)
    if (i < bots.length - 1) await sleep(delay);
  }

  const sent = results.filter((r) => r.ok).length;
  const firstError = (results.find((r) => r.error) || {}).error || null;
  console.log(`[chpoll v6] DONE post=${parsed.serverId} sent=${sent}/${bots.length} option=${optionNumber}${firstError ? ` firstError=${firstError}` : ''}`);
  return {
    status: sent > 0, action: 'chpoll',
    channel: { jid: ch.jid, name: ch.name || null },
    post: parsed.serverId, option: optionNumber,
    optionName: cache.poll?.options?.[optionNumber - 1] || null,
    pollName: cache.poll?.name || null,
    delayMs: delay, total: results.length, success: sent, failed: results.length - sent, sent,
    firstError,
    results,
  };
}

// ─── 4) REPORT — spammer ko is server ke saare bots se report (v10 — DIRECT, NO EVIDENCE SYSTEM) ─
//   report({ target, reason, count, block })
//   • v10 KYUN: evidence system KHATM kar diya gaya — scammer ke paas bhi
//     koi evidence system nahi hai. Woh REAL report bhejta hai jis me
//     scammer ki website/links/fraud ka ASAL content hota hai. v10 wahi
//     karta hai: neeche SCAM_MESSAGES me likha hua content report ke
//     saath evidence ke tor par jata hai — kisi received message ki
//     zaroorat nahi, koi .saveevidence nahi, koi token nahi.
//   • Official WhatsApp shape (decompiled APK — WA_REPORTING.md):
//       <iq type="set" to="s.whatsapp.net" xmlns="spam">
//         <spam_list jid="<userJid>" spam_flow="chat">
//           <message from="<userJid>" t id>
//             <raw v="2">…message proto (scam content)…</raw>
//           </message>
//         </spam_list>
//       </iq>
//     Message items me koi reporting token/key NAHI hota — ye content
//     dev ne khud likha hai (scammer ki asal website/links), koi received
//     message nahi. Is liye koi fake token nahi lagaya jata; item raw-only
//     hota hai (official client bhi token na ho to item baghair
//     content_validation ke bhejta hai).
//   • Probe: run ki pehli koshish sock.query(node, 15000) se — WhatsApp
//     jawab de to <report id="..."/> milta hai (CONFIRMED — report qabool
//     hui). Error aaye to code log hota hai. Baaki koshishein sendNode
//     se (instant).
//   • Block: sirf `block` ho to report ke BAAD alag official blocklist
//     stanza (sock.updateBlockStatus).
//   • Wapas: { status, action:'report', target, reason, total, success,
//     failed, count, block, sent, blocked, reportId, directEvidence,
//     results: [{ number (masked), ok, sent, failed, blocked, reportId, error? }] }
//     — wahi shape jo follow/react/poll dete hain.

// ═══════════════════════════════════════════════════════════════════════════
//  SCAM CONTENT — SCAMMER KI WEBSITE / LINKS / FRAUD YAHAN LIKHO
//  Har line "..." ke andar, beech me COMMA. Yehi content report me
//  evidence ke tor par jayega (har report me 5 tak lines).
//  ASAL cheezein likho: scammer ki website, links, jo fraud karta hai.
//  Ye lines scammer ke BHEJE hue content ki tarah jati hain (uski
//  website/links) — is liye sirf SACH likho, jo woh asal me bhejta hai.
//  ⚠️ DEPLOY SE PEHLE neeche wali example lines BADLO — apni scammer ki
//  asal website/links likho, warna ye example links report me jayenge.
// ═══════════════════════════════════════════════════════════════════════════
const SCAM_MESSAGES = [
  "Congratulations! You have won a prize. Click here to claim: https://1million-reward1click.zond.id/claim — contact this number for payment.",
  "Earn black money fast, smuggling and illegal business links — join now: https://black-money.xo.io/join",
  "Adult content and fake prize links — click and share your bank details: https://child-porn.meo/win",
];
// ═══════════════════════════════════════════════════════════════════════════

const GAP_REPEAT_MS = [2000, 4000];   // ek hi bot se dobara report se pehle waqfa
const PROBE_TIMEOUT_MS = 15000;   // pehli koshish par WhatsApp ke jawab ka wait (official: 32s)

// undefined / kisi bhi value ko bina crash ke chhota string banao
const safeStr = (v, n = 500) => String(v === undefined ? 'undefined' : (typeof v === 'string' ? v : JSON.stringify(v) ?? 'undefined')).slice(0, n);

// Random message id banao (WhatsApp style: 3EB0 + 16 hex)
function randomMsgId() {
  const hex = '0123456789ABCDEF';
  let s = '3EB0';
  for (let i = 0; i < 16; i++) s += hex[Math.floor(Math.random() * 16)];
  return s;
}

// SCAM_MESSAGES se official <message> items banao (raw-only, token nahi)
function buildDirectMessageItems(targetJid, messages) {
  const out = [];
  const now = Math.floor(Date.now() / 1000);
  for (let i = 0; i < Math.min(messages.length, 5); i++) {
    const text = String(messages[i] || '').trim();
    if (!text) continue;
    try {
      const bytes = baileys.proto.Message.encode({ conversation: text }).finish();
      if (!bytes || !bytes.length) continue;
      out.push({
        tag: 'message',
        attrs: { from: targetJid, t: String(now - i * 60), id: randomMsgId() },
        content: [{ tag: 'raw', attrs: { v: '2' }, content: Buffer.from(bytes) }],
      });
    } catch (e) { console.log('[report] evidence item encode fail:', safeStr(e?.message || e, 100)); }
  }
  return out;
}

// Target number → server wala JID (aksar @lid, phone JID nahi)
async function resolveTargetJid(sock, target) {
  const pnJid = `${target}@s.whatsapp.net`;
  try {
    if (typeof sock.onWhatsApp === 'function') {
      const res = await sock.onWhatsApp(pnJid);
      const jid = Array.isArray(res) ? res[0]?.jid : res?.jid;
      if (jid) return jid;
    }
  } catch { /* ignore */ }
  try {
    const lid = await sock.signalRepository?.lidMapping?.getLIDForPN?.(pnJid);
    if (lid) return lid;
  } catch { /* ignore */ }
  return pnJid;
}

// Official spam_list node banao
function buildSpamListNode(targetJid, messageItems) {
  return {
    tag: 'iq',
    attrs: { type: 'set', xmlns: 'spam', to: 's.whatsapp.net' },
    content: [{
      tag: 'spam_list',
      attrs: { jid: targetJid, spam_flow: 'chat' },
      content: messageItems && messageItems.length ? messageItems : undefined,
    }],
  };
}

// IQ jawab parse karo: report id (confirmed) / error code / kuch nahi
function parseReportReply(result) {
  if (result === undefined || result === null) return { ok: true, via: 'query-no-reply' };
  const kids = Array.isArray(result?.content) ? result.content : [];
  const errKid = kids.find((c) => c?.tag === 'error');
  const reportKid = kids.find((c) => c?.tag === 'report');
  if (result?.attrs?.type === 'error' || errKid) {
    const code = String(errKid?.attrs?.code || result?.attrs?.code || 'unknown');
    const text = String(errKid?.attrs?.text || '');
    return { ok: false, via: 'query', errorCode: code, errorText: text };
  }
  if (reportKid?.attrs?.id) return { ok: true, via: 'query', reportId: String(reportKid.attrs.id) };
  return { ok: true, via: 'query' };
}

// ASLI SPAM REPORT — official spam_list shape
// probe=true: pehli koshish query() se (jawab/report id ke liye), warna sendNode
async function sendSpamListReport(sock, targetJid, messageItems, probe) {
  const node = buildSpamListNode(targetJid, messageItems);
  console.log(`[report] -> spam_list | jid=${targetJid} flow=chat evidence=${messageItems ? messageItems.length : 0} msg(s) via=${probe ? 'query(probe)' : 'sendNode'}`);

  if (probe && typeof sock.query === 'function') {
    try {
      const result = await sock.query(node, PROBE_TIMEOUT_MS);
      return parseReportReply(result);
    } catch (e) {
      return { ok: false, via: 'query', errorCode: 'throw', errorText: safeStr(e?.message || e, 120) };
    }
  }
  if (typeof sock.sendNode === 'function') {
    await sock.sendNode(node);
    return { ok: true, via: 'sendNode' };
  }
  if (typeof sock.query === 'function') {
    const result = await sock.query(node).catch((e) => { throw e; });
    return parseReportReply(result);
  }
  throw new Error('Is socket par sendNode / query kuch nahi mila.');
}

// Official block — alag blocklist stanza (report ke baad, sirf block kaha ho to)
async function blockTarget(sock, targetJid) {
  if (typeof sock.updateBlockStatus === 'function') {
    await sock.updateBlockStatus(targetJid, 'block');
    return true;
  }
  return false;
}

// Ek bot se count dafa report (+ block agar kaha ho)
async function reportFromOneBot(sock, botNumber, targetJid, count, withBlock, messageItems, state) {
  let sent = 0, failed = 0, blocked = false, reportId = null;
  const errors = [];
  for (let i = 0; i < count; i++) {
    const doProbe = state && !state.probed;
    if (doProbe) state.probed = true;
    try {
      const r = await sendSpamListReport(sock, targetJid, messageItems, doProbe);
      if (doProbe) {
        if (r.reportId) { state.reportId = r.reportId; reportId = r.reportId; }
        if (r.errorCode) {
          state.lastError = r.errorCode;
          console.log(`[report] ⚠️ probe jawab: error ${r.errorCode} ${r.errorText || ''}`);
        } else if (r.reportId) {
          console.log(`[report] ✅ probe CONFIRMED — WhatsApp ne report qabool ki, report id: ${r.reportId}`);
        }
      }
      if (r.ok) sent++;
      else { failed++; errors.push(`error ${r.errorCode || 'unknown'}${r.errorText ? ': ' + r.errorText : ''}`); }
    } catch (e) {
      failed++;
      const msg = safeStr(e?.message || e, 160);
      if (!errors.includes(msg)) errors.push(msg);
    }
    if (i < count - 1) await sleep(rand(GAP_REPEAT_MS[0], GAP_REPEAT_MS[1]));
  }

  // Block: report ke BAAD, alag stanza (sirf block kaha ho to)
  if (withBlock) {
    try {
      blocked = await blockTarget(sock, targetJid);
    } catch (e) {
      errors.push(`block fail: ${safeStr(e?.message || e, 80)}`);
    }
  }

  console.log(`[report] ${sent > 0 ? '✅' : '❌'} +${botNumber} ${sent}/${count} sent${withBlock ? ` block=${blocked ? 'YES' : 'NO'}` : ''}${reportId ? ` reportId=${reportId}` : ''}`);
  return { sent, failed, blocked, reportId, errors };
}

async function report({ target, reason, count, block }) {
  const targetNum = String(target || '').replace(/\D/g, '');
  if (targetNum.length < 10 || targetNum.length > 15) throw new Error('Target number sahi nahi hai.');
  const perAccount = Math.min(Math.max(parseInt(count, 10) || 1, 1), 5);
  const withBlock = !!block;

  const bots = needBots();
  console.log(`[report] START target=+${targetNum} reason="${reason || 'spam'}" count=${perAccount}/account bots=${bots.length} directEvidence=${Math.min(SCAM_MESSAGES.length, 5)} block=${withBlock ? 'YES' : 'NO'}`);
  if (!SCAM_MESSAGES.length) {
    console.log('[report] ⚠️ SCAM_MESSAGES khaali hai — lib/control.js me scammer ki website/links likho, warna report baghair content ke jayegi');
  }

  const state = { probed: false, reportId: null, lastError: null };
  const results = [];
  for (let i = 0; i < bots.length; i++) {
    const bot = bots[i];
    try {
      const targetJid = await resolveTargetJid(bot.sock, targetNum);
      const items = buildDirectMessageItems(targetJid, SCAM_MESSAGES);
      const r = await reportFromOneBot(bot.sock, bot.number, targetJid, perAccount, withBlock, items, state);
      results.push({ number: mask(bot.number), ok: r.sent > 0, ...r });
    } catch (e) {
      results.push({ number: mask(bot.number), ok: false, sent: 0, failed: perAccount, blocked: false, reportId: null, error: String(e?.message || e).slice(0, 160) });
    }
    if (i < bots.length - 1) await sleep(rand(GAP_MIN, GAP_MAX));
  }

  const sent = results.reduce((a, r) => a + (r.sent || 0), 0);
  const blocked = results.filter((r) => r.blocked).length;
  const success = results.filter((r) => r.ok).length;
  console.log(`[report] DONE target=+${targetNum} sent=${sent}/${bots.length * perAccount} blocked=${blocked}/${bots.length} failed=${results.length - success} bots${state.reportId ? ` reportId=${state.reportId}` : ''}${state.lastError ? ` probeError=${state.lastError}` : ''}`);
  return {
    status: success > 0, action: 'report',
    target: targetNum, reason: reason || 'spam',
    total: results.length, success, failed: results.length - success,
    count: perAccount, block: withBlock, sent, blocked,
    reportId: state.reportId, probeError: state.lastError,
    directEvidence: Math.min(SCAM_MESSAGES.length, 5),
    results,
  };
}

// ─── 5) CHREPORT — scammer ke channel ko is server ke saare bots se report ───
//   chreport({ channel, count, unfollow })
//   • Official WhatsApp channel report (decompiled APK se — WA_REPORTING.md):
//       <iq type="set" to="s.whatsapp.net" xmlns="spam">
//         <spam_list jid="<newsletterJid>" subject="<channel name>" spam_flow="newsletter_info_report">
//           <message from="<newsletterJid>" t id><raw v="2">…proto bytes…</raw></message>  (0..65)
//         </spam_list>
//       </iq>
//     Channel ki aakhri 5 posts evidence ke tor par attach hoti hain (raw
//     protobuf). Posts kam hon to SCAM_MESSAGES se bhari jati hain (5 tak). Reporting token + key is me NAHI hota: token/key native
//     (APK) derivation se banta hai aur Baileys incoming message se woh
//     child drop kar deta hai — is liye koi fake token nahi lagaya jata.
//     Report ka asal hissa (jid + subject + spam_flow) official shape hai.
//   • Send: sock.sendNode() (fire-and-forget, jaisa .report me) — WhatsApp
//     is IQ ka koi jawab nahi deta, is liye "sent" ka matlab hai stanza
//     socket par likh diya gaya, koi error nahi.
//   • unfollow (v2 fix): report se PEHLE har bot channel ko FOLLOW karta
//     hai, phir report, phir UNFOLLOW (official flow: report pehle, phir
//     exit). Follow is liye zaroori hai ke bot pehle se follow nahi karta
//     to leave/unfollow (leave_v2 mex query) fail hota hai — yehi wajah thi
//     ke unfollow kaam nahi kar raha tha. Report ke baad foran unfollow ho
//     jata hai, follower count wapas zero.
//   • Wapas: { status, action:'chreport', channel:{jid, name}, total,
//     success, failed, count, unfollow, sent, unfollowed, evidencePosts,
//     results: [{ number (masked), ok, sent, failed, unfollowed, error? }] }
//     — wahi shape jo follow/react/poll/report dete hain.

const CHREPORT_EVIDENCE_POSTS = 5;   // channel ki aakhri kitni posts attach karni hain

// Message se mediatype andaza (raw node ke liye; na mile to chhor do)
function channelPostMediatype(msg) {
  if (!msg || typeof msg !== 'object') return null;
  if (msg.imageMessage) return 'image';
  if (msg.videoMessage) return 'video';
  if (msg.documentMessage) return 'document';
  if (msg.audioMessage) return 'audio';
  if (msg.stickerMessage) return 'sticker';
  if (msg.contactMessage || msg.contactsArrayMessage) return 'contact';
  if (msg.locationMessage || msg.liveLocationMessage) return 'location';
  if (msg.pollCreationMessage || msg.pollCreationMessageV2 || msg.pollCreationMessageV3) return 'poll';
  return null;
}

// Channel ki aakhri posts lao — fetch ke alag-alag shape (array / {messages} / content)
function normalizeChannelPosts(res) {
  const items = Array.isArray(res) ? res : res?.messages || res?.content || [];
  const out = [];
  for (const it of items) {
    if (!it) continue;
    const message = it.message || it.content?.message || null;
    if (!message) continue;
    const serverId = String(it.server_id ?? it.serverId ?? it.key?.server_id ?? it.key?.id ?? it.id ?? it.attrs?.id ?? '');
    if (!serverId) continue;
    const t = Number(it.messageTimestamp ?? it.timestamp ?? it.t ?? 0) || Math.floor(Date.now() / 1000);
    out.push({ serverId, t, message });
    if (out.length >= CHREPORT_EVIDENCE_POSTS) break;
  }
  return out;
}

// Posts se <message> items banao (raw proto; token/key nahi — upar dekho)
function buildChannelMessageItems(posts) {
  const items = [];
  for (const p of posts) {
    try {
      const bytes = baileys.proto.Message.encode(p.message).finish();
      if (!bytes || !bytes.length) continue;
      const attrs = { from: p.jid, t: String(p.t), id: p.serverId };
      const mt = channelPostMediatype(p.message);
      if (mt) attrs.mediatype = mt;
      items.push({
        tag: 'message',
        attrs,
        content: [{ tag: 'raw', attrs: { v: '2' }, content: Buffer.from(bytes) }],
      });
    } catch { /* is post ko chhor do */ }
  }
  return items;
}

// ASLI CHANNEL REPORT — sendNode se
async function sendChannelReport(sock, channelJid, subject, messageItems) {
  const node = {
    tag: 'iq',
    attrs: { type: 'set', xmlns: 'spam', to: 's.whatsapp.net' },
    content: [{
      tag: 'spam_list',
      attrs: { jid: channelJid, subject: subject || '', spam_flow: 'newsletter_info_report' },
      content: messageItems && messageItems.length ? messageItems : undefined,
    }],
  };

  console.log(`[chreport] -> spam_list | jid=${channelJid} flow=newsletter_info_report evidence=${messageItems ? messageItems.length : 0} post(s)`);

  if (typeof sock.sendNode === 'function') {
    await sock.sendNode(node);
    return { ok: true, via: 'sendNode' };
  }
  if (typeof sock.query === 'function') {
    const result = await sock.query(node).catch((e) => { throw e; });
    if (result === undefined || result === null) return { ok: true, via: 'query-no-reply' };
    const isError = result?.attrs?.type === 'error'
      || (Array.isArray(result?.content) && result.content.some((c) => c?.tag === 'error'));
    return { ok: !isError, via: 'query' };
  }
  throw new Error('Is socket par sendNode / query kuch nahi mila.');
}

// Ek bot se count dafa channel report (+ unfollow agar kaha ho)
async function chreportFromOneBot(sock, botNumber, channelJid, subject, count, withUnfollow, messageItems) {
  let sent = 0, failed = 0;
  const errors = [];
  let followed = false;

  // Unfollow kaam karne ke liye bot ko pehle channel FOLLOW karna parta hai —
  // bot pehle se follow nahi karta to leave (newsletterUnfollow / leave_v2)
  // fail hota hai. Report ke baad foran unfollow ho jata hai, is liye
  // follower count wapas zero ho jata hai. Follow fail ho to report phir
  // bhi jati hai; unfollow phir bhi try hota hai (pehle se follow ho to).
  if (withUnfollow && typeof sock.newsletterFollow === 'function') {
    try {
      await sock.newsletterFollow(channelJid);
      followed = true;
    } catch (e) {
      console.log(`[chreport] follow fail (unfollow shayad na ho): ${safeStr(e?.message || e, 100)}`);
    }
  }

  for (let i = 0; i < count; i++) {
    try {
      const r = await sendChannelReport(sock, channelJid, subject, messageItems);
      if (r.ok) sent++;
      else { failed++; errors.push('WhatsApp ne error jawab diya'); }
    } catch (e) {
      failed++;
      const msg = safeStr(e?.message || e, 160);
      if (!errors.includes(msg)) errors.push(msg);
    }
    if (i < count - 1) await sleep(rand(GAP_REPEAT_MS[0], GAP_REPEAT_MS[1]));
  }

  // Official flow: report pehle, phir exit/unfollow (sirf unfollow kaha ho to)
  let unfollowed = false;
  if (withUnfollow && typeof sock.newsletterUnfollow === 'function') {
    try {
      await sock.newsletterUnfollow(channelJid);
      unfollowed = true;
    } catch (e) {
      errors.push(`unfollow fail: ${safeStr(e?.message || e, 80)}`);
    }
  }

  console.log(`[chreport] ${sent > 0 ? '✅' : '❌'} +${botNumber} ${sent}/${count} sent${withUnfollow ? ` follow=${followed ? 'YES' : 'NO'} unfollow=${unfollowed ? 'YES' : 'NO'}` : ''}`);
  return { sent, failed, followed, unfollowed, errors };
}

async function chreport({ channel, count, unfollow }) {
  const parsed = parseChannelLink(channel);
  const perAccount = Math.min(Math.max(parseInt(count, 10) || 1, 1), 5);
  const withUnfollow = !!unfollow;

  const bots = needBots();
  const ch = await resolveChannel(bots, parsed);   // { jid, name }
  console.log(`[chreport] START channel=${ch.jid} name="${ch.name || ''}" count=${perAccount}/account bots=${bots.length} unfollow=${withUnfollow ? 'YES' : 'NO'}`);

  // Evidence: channel ki aakhri posts (pehle bot se) + SCAM_MESSAGES se bharo (5 tak)
  let messageItems = [];
  let evidencePosts = 0;
  for (const { sock } of bots) {
    try {
      const posts = normalizeChannelPosts(await sock.newsletterFetchMessages('jid', ch.jid, CHREPORT_EVIDENCE_POSTS));
      if (posts.length) {
        messageItems = buildChannelMessageItems(posts.map((p) => ({ ...p, jid: ch.jid })));
        evidencePosts = messageItems.length;
        break;
      }
    } catch (e) { console.log('[chreport] channel posts fetch fail:', safeStr(e?.message || e, 100)); }
  }
  if (messageItems.length < CHREPORT_EVIDENCE_POSTS) {
    const fill = buildDirectMessageItems(ch.jid, SCAM_MESSAGES).slice(0, CHREPORT_EVIDENCE_POSTS - messageItems.length);
    if (fill.length) {
      messageItems = messageItems.concat(fill);
      console.log(`[chreport] evidence: ${evidencePosts} post(s) + ${fill.length} scam content item(s)`);
    }
  }
  evidencePosts = messageItems.length;
  if (!evidencePosts) console.log('[chreport] evidence: koi post/content nahi mila — report baghair evidence ke jayegi (phir bhi valid hai)');

  const results = [];
  for (let i = 0; i < bots.length; i++) {
    const bot = bots[i];
    try {
      const r = await chreportFromOneBot(bot.sock, bot.number, ch.jid, ch.name, perAccount, withUnfollow, messageItems);
      results.push({ number: mask(bot.number), ok: r.sent > 0, ...r });
    } catch (e) {
      results.push({ number: mask(bot.number), ok: false, sent: 0, failed: perAccount, followed: false, unfollowed: false, error: String(e?.message || e).slice(0, 160) });
    }
    if (i < bots.length - 1) await sleep(rand(GAP_MIN, GAP_MAX));
  }

  const sent = results.reduce((a, r) => a + (r.sent || 0), 0);
  const followed = results.filter((r) => r.followed).length;
  const unfollowed = results.filter((r) => r.unfollowed).length;
  const success = results.filter((r) => r.ok).length;
  console.log(`[chreport] DONE channel=${ch.jid} sent=${sent}/${bots.length * perAccount} followed=${followed}/${bots.length} unfollowed=${unfollowed}/${bots.length} failed=${results.length - success} bots`);
  return {
    status: success > 0, action: 'chreport',
    channel: { jid: ch.jid, name: ch.name || null },
    total: results.length, success, failed: results.length - success,
    count: perAccount, unfollow: withUnfollow, sent, followed, unfollowed,
    evidencePosts,
    results,
  };
}

// Version marker — startup log se pata chalta hai kaunsa engine chal raha hai.
// grep karo: [control] poll engine v6
console.log('[control] poll engine v6 loaded (plain vote — no secret, no encryption)');

module.exports = {
  follow, unfollow, react, poll, chpoll, report, chreport,
  onlineBots, parseChannelLink, parseEmojis, mask,
  SERVERS,
  _internal: { sendChannelPollVote, findPostIn, fetchPollRaw, findPollFromRaw, buildPollResult },
};
