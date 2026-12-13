// lib/automation.js — hamesha chalne wale features (koi command ki zaroorat nahi)
//
//   • autostatusview / autostatuslike   status dekhna / like karna
//   • autoread / autoreact              messages read / react
//   • antilink                          group me link delete (+ warn / kick / 3rd link par kick)
//   • antibad                           group me gaali wale messages delete
//   • antiviewonce                      view-once media bot ke apne inbox me
//   • autotyping / autorecording        "typing…" / "recording…" dikhana
//   • welcome / goodbye                 group me member aaye / chale jaye
//   • antidelete                        "delete for everyone" hue messages bot ke apne number par
//   • anticall                          calls reject
//     auto stickers reaction 
//
//   Yeh connection.js se seedha attach hota hai — plugins par depend nahi karta.
//   On/Off defaults config.js me hain, aur chat se (.antidelete on/off wagaira) badal sakte ho.

'use strict';

const fs    = require('fs');
const path  = require('path');
const pino  = require('pino');
const chalk = require('chalk');
const { createCanvas, loadImage } = require('canvas');
const { jidNormalizedUser, getContentType, downloadMediaMessage, generateWAMessageContent, generateWAMessageFromContent, proto } = require('wahab-baileys');

const cfg = require('../config');
const database = require('./supabase').database;
const media    = require('./downloader').media;
const dbOf = (sock) => database.scope(sock.sessionId);
const { getGroupInfo, getMetadata } = require('./groupsettings');
const { digits, extractText, pick, getSenderNumber } = require('./functions');
const S = require('./settings');
const { groupSettings, ACTION_FEATURES, getScopedUserSetting, isGroupStatusEvent, extractGroupStatusText, groupStatusRevokeContent, groupStatusAction, hasAnyLink } = require('./groupsettings');
const stickerDb = require('./sticker').db;
const activity = require('./groupsettings').activity;
const AntiViewOnce = require('./viewonce');
const stickerReact = require('./sticker').react;

const warn = (what, err) => console.error(chalk.red(`[AWAN-MD] ${what}:`), err?.message || err);

const REACTABLE     = ['conversation', 'extendedTextMessage', 'imageMessage', 'videoMessage', 'stickerMessage', 'audioMessage'];

const WA_LINK  = /chat\.whatsapp\.com\/[A-Za-z0-9]{10,}/i;

// ═════════════════════════════════════════════════════════════════════════════
//  ANTIDELETE
// ═════════════════════════════════════════════════════════════════════════════
const CACHE_DIR = path.join(cfg.dataDir, 'cache');
const MAX_ITEMS = 500;
const MAX_FILE  = 30 * 1024 * 1024;
const TTL       = 6 * 60 * 60 * 1000;   // anti-delete cache 6h — user ki spec (24h NAHI)
const PERSIST_MAX_BYTES = 8 * 1024 * 1024;   // Supabase me sirf 8MB tak ki media (base64)

// FIX 2026-12-13 (cache survive restart): anti-delete entries RAM + local file ke saath
// Supabase `cache` table me bhi likhte hain (6h TTL) — Heroku restart par data/cache
// ur jata hai, Supabase nahi. Media 8MB se bari ho to sirf text/proto persist hota hai
// (media tmp-only rehta hai). Boot par CACHE_DIR saaf karna theek hai — durable copy
// Supabase me hai, recover() use wahan se wapas lata hai.
const supabase = require('./supabase').supabase;
const adCacheId = (sessionKey, id) => `${sessionKey}|ad|${id}`;
// JSON round-trip me Buffer {type:'Buffer',data:[...]} ban jata hai — wapas Buffer banao
// (proto ke fileSha256 waghera forward karte waqt chahiye hote hain).
function reviveBuffers(value, seen = new WeakSet()) {
  if (Array.isArray(value)) {
    if (seen.has(value)) return value;
    seen.add(value);
    return value.map((v) => reviveBuffers(v, seen));
  }
  if (value && typeof value === 'object') {
    if (value.type === 'Buffer' && Array.isArray(value.data)) return Buffer.from(value.data);
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) return value;
    if (seen.has(value)) return value;
    seen.add(value);
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = reviveBuffers(v, seen);
    return out;
  }
  return value;
}
async function persistAntiDelete(entry) {
  if (!supabase?.enabled?.() || !supabase.cachePut || !entry?.id || !entry.sessionKey) return;
  const data = {
    id: entry.id, key: entry.key, chat: entry.chat, from: entry.from, name: entry.name,
    time: entry.time, type: entry.type, kind: entry.kind, text: entry.text, raw: entry.raw,
    mimetype: entry.mimetype, ptt: entry.ptt, gif: entry.gif, fileName: entry.fileName,
  };
  try {
    if (entry.file) {
      const buf = fs.readFileSync(entry.file);
      if (buf.length <= PERSIST_MAX_BYTES) data.b64 = buf.toString('base64');
    }
  } catch { /* media nahi mili to text/proto hi persist hoga */ }
  await supabase.cachePut(adCacheId(entry.sessionKey, entry.id), data, new Date(entry.time + TTL)).catch(() => {});
}
async function loadAntiDelete(sessionKey, id) {
  if (!supabase?.enabled?.() || !supabase.cacheGet || !sessionKey || !id) return null;
  const doc = await supabase.cacheGet(adCacheId(sessionKey, id)).catch(() => null);
  if (!doc?.data?.id) return null;
  const d = doc.data;
  const entry = {
    id: d.id, key: reviveBuffers(d.key), chat: d.chat, from: d.from, name: d.name || '',
    time: d.time, type: d.type, kind: d.kind, text: d.text || '', raw: reviveBuffers(d.raw),
    file: null, mimetype: d.mimetype, ptt: !!d.ptt, gif: !!d.gif, fileName: d.fileName,
    ready: Promise.resolve(), sessionKey,
  };
  if (d.b64) {
    try {
      fs.mkdirSync(CACHE_DIR, { recursive: true });
      const file = path.join(CACHE_DIR, `${sessionKey}_${d.id}`.replace(/\W/g, '') + '.bin');
      fs.writeFileSync(file, Buffer.from(d.b64, 'base64'));
      entry.file = file;
    } catch { /* media ke baghair bhi entry kaam karegi (text + warning) */ }
  }
  store.set(`${sessionKey}:${id}`, entry);
  return entry;
}

fs.rmSync(CACHE_DIR, { recursive: true, force: true });
fs.mkdirSync(CACHE_DIR, { recursive: true });

const store     = new Map();
const recovered = new Set();

const MEDIA_KIND = { imageMessage: 'image', videoMessage: 'video', audioMessage: 'audio', stickerMessage: 'sticker', documentMessage: 'document' };
const SKIP_TYPES = ['protocolMessage', 'reactionMessage', 'senderKeyDistributionMessage', 'messageContextInfo'];

const unlinkQuiet = (file) => { if (file) fs.rm(file, { force: true }, () => {}); };

function forget(id) {
  const e = store.get(id);
  if (e) unlinkQuiet(e.file);
  store.delete(id);
  // Supabase wali copy bhi saaf (fire-and-forget).
  if (supabase?.enabled?.() && supabase.cacheDel) {
    const i = id.indexOf(':');
    if (i > 0) void supabase.cacheDel(adCacheId(id.slice(0, i), id.slice(i + 1))).catch(() => {});
  }
}

function trim() {
  while (store.size > MAX_ITEMS) forget(store.keys().next().value);
  if (recovered.size > 2000) recovered.clear();
}

setInterval(() => {
  const limit = Date.now() - TTL;
  for (const [id, e] of store) if (e.time < limit) forget(id);
}, 30 * 60 * 1000).unref();

function remember(sock, msg) {
  if (!dbOf(sock).get('antiDelete') || msg.key.fromMe) return;

  const type = getContentType(msg.message);
  if (!type || SKIP_TYPES.includes(type)) return;

  const node  = msg.message[type] || {};
  const entry = {
    id: msg.key.id, key: msg.key, chat: msg.key.remoteJid,
    from: msg.key.participant || msg.key.remoteJid,
    name: msg.pushName || '', time: Date.now(),
    type, kind: MEDIA_KIND[type] || null,
    text: extractText(msg), raw: msg.message,
    file: null, mimetype: node.mimetype, ptt: !!node.ptt, gif: !!node.gifPlayback, fileName: node.fileName,
    ready: Promise.resolve(), sessionKey: sock.sessionId,
  };

  if (entry.kind) {
    const size = Number(String(node.fileLength || 0));
    if (size <= MAX_FILE) {
      entry.ready = downloadMediaMessage(msg, 'buffer', {}, {
        logger: pino({ level: 'silent' }), reuploadRequest: sock.updateMediaMessage,
      }).then((buffer) => {
        const file = path.join(CACHE_DIR, `${sock.sessionId}_${entry.id}`.replace(/\W/g, '') + '.bin');
        fs.writeFileSync(file, buffer);
        entry.file = file;
        // Media aa gayi — ab Supabase me persist (fire-and-forget).
        void persistAntiDelete(entry).catch(() => {});
      }).catch((e) => warn('antidelete media save', e));
    }
  }

  store.set(`${sock.sessionId}:${entry.id}`, entry);
  trim();
  // Text-only entry (ya bari media jiska download nahi hoga) — foran persist.
  if (!entry.kind) void persistAntiDelete(entry).catch(() => {});
}

async function recover(sock, id) {
  if (!dbOf(sock).get('antiDelete') || recovered.has(`${sock.sessionId}:${id}`)) return;
  // RAM me nahi → Supabase cache se wapas lao (restart ke baad bhi anti-delete kaam kare).
  let e = store.get(`${sock.sessionId}:${id}`);
  if (!e) e = await loadAntiDelete(sock.sessionId, id);
  if (!e) return;
  recovered.add(`${sock.sessionId}:${id}`);
  await e.ready;

  const me   = jidNormalizedUser(sock.user.id);
  const num  = digits(e.from);
  const when = new Date(e.time).toLocaleString('en-GB', { timeZone: 'Asia/Karachi' });

  let chat = 'Private chat';
  if (e.chat.endsWith('@g.us')) {
    chat = 'Group';
    try { chat = `Group: ${(await getMetadata(sock, e.chat)).subject}`; } catch { /* naam na mile to sirf Group */ }
  }

  const info =
    `🗑️ *ANTI-DELETE*\n\n` +
    `👤 From: @${num}${e.name ? ` (${e.name})` : ''}\n` +
    `💬 Chat: ${chat}\n` +
    `🕒 Time: ${when}\n` +
    `📎 Type: ${e.kind || (e.text ? 'text' : e.type.replace('Message', ''))}`;
  const mentions = [e.from];
  const caption  = e.text ? `${info}\n\n📝 ${e.text}` : info;

  try {
    if (!e.kind) {
      if (e.text) {
        await sock.sendMessage(me, { text: caption, mentions });
      } else {
        await sock.sendMessage(me, { text: info, mentions });
        await sock.sendMessage(me, { forward: { key: e.key, message: e.raw } });
      }
    } else if (!e.file) {
      await sock.sendMessage(me, { text: `${info}\n\n⚠️ Media save nahi ho saki (bohat bari file ya download fail).`, mentions });
    } else {
      const buffer = fs.readFileSync(e.file);
      switch (e.kind) {
        case 'image':
          await sock.sendMessage(me, { image: buffer, caption, mentions });
          break;
        case 'video':
          await sock.sendMessage(me, { video: buffer, caption, mentions, gifPlayback: e.gif });
          break;
        case 'audio':
          await sock.sendMessage(me, { text: info, mentions });
          {
            const a = await media.prepareAudio(buffer, { ptt: e.ptt });
            await sock.sendMessage(me, { audio: a.buffer, mimetype: a.mimetype, ptt: e.ptt, ...(a.seconds ? { seconds: a.seconds } : {}) });
          }
          break;
        case 'sticker':
          await sock.sendMessage(me, { text: info, mentions });
          await sock.sendMessage(me, { sticker: buffer });
          break;
        case 'document':
          await sock.sendMessage(me, { text: caption, mentions });
          await sock.sendMessage(me, { document: buffer, mimetype: e.mimetype || 'application/octet-stream', fileName: e.fileName || 'file' });
          break;
      }
    }
  } finally {
    forget(`${sock.sessionId}:${id}`);
  }
}

// ═════════════════════════════════════════════════════════════════════════════
//  STATUS, AUTOREAD, AUTOREACT, ANTILINK
// ═════════════════════════════════════════════════════════════════════════════
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const seenStatus = new Set();
const seenPrankReact = new Set();
const pendingPrankReact = new Set();

// FIX 2026-12-13 — Status lane PER-SESSION: pehle ek global chain thi, saare users ke
// status ek hi line me chalte the — ek user ki status flood sab ko rok deti thi. Ab har
// session (number) ki apni chain hai: ek session atke to doosra chalta rehta hai.
// Defaults wahi hain (autoViewStatus/autoLikeStatus ON), gap/cap bhi wahi (120ms / 120).
const statusLanes = new Map();   // sessionId → { chain, pending }
const statusLane = (sock, job) => {
  const id = sock?.sessionId || 'default';
  let lane = statusLanes.get(id);
  if (!lane) { lane = { chain: Promise.resolve(), pending: 0 }; statusLanes.set(id, lane); }
  if (lane.pending >= 120) return;   // status flood par purane status chhor do, bot halka rahe
  lane.pending += 1;
  lane.chain = lane.chain.then(job).catch(() => {}).then(() => sleep(120)).then(() => { lane.pending -= 1; });
};

function handleStatus(sock, msg) {
  const key = msg?.key;
  if (!key || key.remoteJid !== 'status@broadcast' || !key.id || key.fromMe) return;

  const poster = key.participant || msg.participant || key.participantAlt || key.participantPn ||
    msg.participantAlt || msg.participantPn;
  const statusKey = poster && !key.participant ? { ...key, participant: poster } : key;

  const seenKey = `${sock.sessionId}:${key.id}`;
  if (seenStatus.has(seenKey)) return;
  seenStatus.add(seenKey);
  if (seenStatus.size > 10000) seenStatus.delete(seenStatus.values().next().value);

  const db = dbOf(sock);
  const autoView = !!db.get('autoViewStatus');
  const autoLike = !!db.get('autoLikeStatus');
  if (!autoView && !autoLike) return;

  statusLane(sock, async () => {
    let seen = false;
    for (let attempt = 1; attempt <= 2 && !seen; attempt++) {
      try { await sock.readMessages([statusKey]); seen = true; }
      catch (e) {
        if (attempt === 2) {
          warn(`auto status view (${key.id})`, e);
          if (poster && typeof sock.sendReceipt === 'function') {
            await sock.sendReceipt('status@broadcast', poster, [key.id], 'read').catch((fe) =>
              warn(`auto status direct view (${key.id})`, fe));
          }
        } else await sleep(400);
      }
    }
    if (!autoLike) return;

    if (!poster) { warn(`auto status like (${key.id})`, 'Status poster JID missing; reaction skipped'); return; }

    const configured = db.get('autoLikeEmoji');
    const defaults = cfg.defaults?.autoLikeEmoji;
    const emojis = Array.isArray(configured) && configured.length
      ? configured.filter((e) => typeof e === 'string' && e.trim())
      : (Array.isArray(defaults) && defaults.length ? defaults : ['❤️', '🌹', '✨', '🥰', '💖']);
    const emoji = pick(emojis) || '❤️';

    const reactKey = { remoteJid: 'status@broadcast', id: key.id, participant: poster, fromMe: false };
    let lastError;
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        await sock.sendMessage('status@broadcast',
          { react: { text: emoji, key: reactKey } },
          { statusJidList: [poster] });
        console.log(chalk.green(`[AWAN-MD] [${sock.sessionId}] ${emoji} Status react sent (${key.id})`));
        return;
      } catch (e) {
        lastError = e;
        if (attempt < 2) await sleep(600 * attempt);
      }
    }
    warn(`auto status like (${key.id})`, lastError);
    seenStatus.delete(seenKey);
  });
}

const isTrusted = (sock, ids) =>
  ids.includes(sock.ownerNumber) ||
  cfg.devNumbers.some((n) => ids.includes(n)) ||
  dbOf(sock).peek('sudo').some((n) => ids.includes(n));

const POPULAR_BOT_CMDS = new Set([
  'menu', 'help', 'list', 'ping', 'alive', 'runtime', 'owner', 'play', 'song', 'video', 'ytmp3', 'ytmp4', 'yt', 'yts',
  'tiktok', 'tt', 'fb', 'facebook', 'ig', 'insta', 'instagram', 'twitter', 'sticker', 's', 'toimg', 'ai', 'gpt', 'gemini',
  'chatgpt', 'imagine', 'tagall', 'hidetag', 'kick', 'add', 'promote', 'demote', 'antilink', 'antibot', 'attp', 'quote',
  'weather', 'joke', 'quran', 'surah', 'ayat', 'pair', 'repo', 'script', 'bot', 'info', 'speed', 'test',
]);

function looksLikeBotCommand(text) {
  const m = text.trim().match(/^[^\p{L}\p{N}\s@]{1,2}([\p{L}\p{N}_]{1,25})(?:\s|$)/u);
  if (!m) return false;
  const word = m[1].toLowerCase();
  if (POPULAR_BOT_CMDS.has(word)) return true;
  const { commands } = require('../cmd');
  return commands.some((c) => c.pattern === word || (c.alias || []).includes(word));
}

const isBotMessageId = (id = '') => id.length === 16 && id.startsWith('BAE5');

const ASSET_BOT = path.join(__dirname, '../assets/bot.png');
const safeImage = async (url) => {
  try { return url ? await loadImage(url) : null; } catch { return null; }
};
const panelImage = (ctx, image, x, y, width, height, stroke) => {
  ctx.save();
  const radius = 28;
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, radius);
  ctx.clip();
  if (image) {
    const scale = Math.max(width / image.width, height / image.height);
    const w = image.width * scale, h = image.height * scale;
    ctx.drawImage(image, x + (width - w) / 2, y + (height - h) / 2, w, h);
  } else {
    ctx.fillStyle = '#26354a'; ctx.fillRect(x, y, width, height);
  }
  ctx.restore();
  ctx.strokeStyle = stroke; ctx.lineWidth = 8;
  ctx.beginPath(); ctx.roundRect(x, y, width, height, radius); ctx.stroke();
};

async function welcomeCard(sock, groupJid, userJid, userName, meta, isAdd) {
  const width = 1200, height = 630;
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  const bg = await safeImage(ASSET_BOT);
  if (bg) {
    const scale = Math.max(width / bg.width, height / bg.height);
    const w = bg.width * scale, h = bg.height * scale;
    ctx.drawImage(bg, (width - w) / 2, (height - h) / 2, w, h);
  } else { ctx.fillStyle = '#101827'; ctx.fillRect(0, 0, width, height); }
  ctx.fillStyle = 'rgba(7, 15, 28, .76)'; ctx.fillRect(0, 0, width, height);

  const groupUrl = await sock.profilePictureUrl(groupJid, 'image').catch(() => null);
  const userUrl = await sock.profilePictureUrl(userJid, 'image').catch(() => null);
  const [groupImage, userImage] = await Promise.all([safeImage(groupUrl), safeImage(userUrl)]);
  panelImage(ctx, groupImage, 70, 145, 350, 250, '#7dd3fc');
  panelImage(ctx, userImage, 780, 145, 350, 250, '#f9a8d4');

  ctx.textAlign = 'center'; ctx.fillStyle = '#fff';
  ctx.font = 'bold 54px Sans'; ctx.fillText(isAdd ? 'WELCOME' : 'GOODBYE', width / 2, 112);
  ctx.font = 'bold 34px Sans'; ctx.fillStyle = '#bae6fd';
  ctx.fillText(String(meta.subject || 'WhatsApp Group').slice(0, 30), 245, 445);
  ctx.fillStyle = '#fbcfe8';
  ctx.fillText(String(userName || userJid).slice(0, 22), 955, 445);
  ctx.font = '26px Sans'; ctx.fillStyle = '#e5e7eb';
  ctx.fillText(`Members: ${meta.participants?.length || 0}`, 245, 485);
  ctx.fillText(isAdd ? 'joined the group' : 'left the group', 955, 485);
  const footer = String(S.profile(dbOf(sock)).footer || S.profile(dbOf(sock)).botName || 'AWAN-MD').replace(/^>\s*/, '');
  ctx.font = 'bold 30px Sans'; ctx.fillStyle = '#fff';
  ctx.fillText(footer.slice(0, 40), width / 2, 560);
  return canvas.toBuffer('image/png');
}

function isStatusMention(msg) {
  const m = msg.message || {};
  if (m.groupStatusMentionMessage || m.statusMentionMessage || m.groupMentionedMessage?.message?.groupStatusMentionMessage) return true;
  const t = m.protocolMessage?.type;
  return t === 25 || t === 'STATUS_MENTION_MESSAGE';
}

const MEDIA_TYPES = ['imageMessage', 'videoMessage', 'audioMessage', 'documentMessage', 'documentWithCaptionMessage'];

function findViolation(sock, msg, gs) {
  const type = getContentType(msg.message || {});
  const text = extractText(msg);
  const is   = (feature) => gs[feature] && gs[feature] !== 'off';

  const isGroupStatus = isGroupStatusEvent(msg);
  if (is('antiGcStatus') && isGroupStatus) {
    const statusText = [msg.message, msg._rawMessage, msg.rawMessage, msg]
      .map((part) => extractGroupStatusText(part)).filter(Boolean).join('\n');
    const mode = groupStatusAction(gs.antiGcStatus, statusText);
    if (!mode) return null;
    return {
      feature: 'antiGcStatus', mode,
      why: hasAnyLink(statusText) ? 'group status me link share karna mana hai' : 'group ke icon par status lagana mana hai',
    };
  }

  if (is('antiMentionStatus') && isStatusMention(msg))
    return { feature: 'antiMentionStatus', mode: gs.antiMentionStatus, why: 'group ko apne status me mention kiya' };

  if (is('antiBot') && (isBotMessageId(msg.key.id) || (text && looksLikeBotCommand(text))))
    return { feature: 'antiBot', mode: gs.antiBot, why: 'is group me bot use karna mana hai' };

  if (is('antiSticker') && (type === 'stickerMessage' || (type === 'videoMessage' && msg.message.videoMessage?.gifPlayback)))
    return { feature: 'antiSticker', mode: gs.antiSticker, why: 'sticker / gif bhejna mana hai' };

  if (is('antiMedia') && MEDIA_TYPES.includes(type) && !(type === 'videoMessage' && msg.message.videoMessage?.gifPlayback && is('antiSticker')))
    return { feature: 'antiMedia', mode: gs.antiMedia, why: 'photo / video / audio / file bhejna mana hai' };

  if (text && is('antiLink')) {
    const hit = gs.antiLink === 'on' ? WA_LINK.test(text) : (WA_LINK.test(text) || hasAnyLink(text));
    if (hit) return { feature: 'antiLink', mode: gs.antiLink, why: 'link bhejna mana hai' };
  }

  if (text && gs.antiBad) {
    const word = S.findBadWord(text, dbOf(sock).peek('badWords') || S.DEFAULT_BAD_WORDS);
    if (word) return { feature: 'antiBad', mode: 'delete', why: 'gaali / bura lafz mana hai' };
  }
  return null;
}

const LABEL = {
  antiLink: '🚫 Anti-Link', antiBad: '🤬 Anti-Bad', antiBot: '🤖 Anti-Bot', antiSticker: '🎭 Anti-Sticker',
  antiMedia: '🖼️ Anti-Media', antiMentionStatus: '📢 Anti-Mention-Status', antiGcStatus: '🚫 Anti-GC-Status',
};
const MAX_WARN = 2;

async function groupGuard(sock, msg) {
  const db  = dbOf(sock);
  const jid = msg.key.remoteJid;
  const g   = groupSettings(db, jid);
  const gs  = g.all();

  if (gs.antiLink === 'off' && !gs.antiBad && !ACTION_FEATURES.some((f) => gs[f] !== 'off')) return false;

  const v = findViolation(sock, msg, gs);
  if (!v) return false;

  const sender = msg.key.participant;
  const num    = await getSenderNumber(sock, msg);
  const ids    = [digits(sender), num];
  if (isTrusted(sock, ids)) return false;

  if (v.feature === 'antiGcStatus') {
    const { isAdmin, isBotAdmin } = await getGroupInfo(sock, jid, sender, ids);
    if (isAdmin || !isBotAdmin) return false;
    try {
      const revokeContent = groupStatusRevokeContent(jid, msg);
      if (!revokeContent) throw new Error('group status revoke ke liye message ID ya author JID missing');
      revokeContent.protocolMessage.type = proto.Message.ProtocolMessage.Type.REVOKE;
      const revoke = generateWAMessageFromContent(jid, revokeContent, { userJid: sock.user?.id });
      await sock.relayMessage(jid, revoke.message, {
        messageId: revoke.key.id,
        additionalAttributes: { edit: '8' },
        additionalNodes: [{ tag: 'meta', attrs: { is_group_status: 'true', origin: 'group_status' } }],
      });
      console.log(chalk.green(`[AWAN-MD] [${sock.sessionId}] group status revoked (${msg.key.id})`));
    } catch (e) { warn('antigcstatus revoke', e); }
  } else {
    const { isAdmin, isBotAdmin } = await getGroupInfo(sock, jid, sender, ids);
    if (isAdmin || !isBotAdmin) return false;
    await sock.sendMessage(jid, { delete: msg.key });
  }
  const who   = `@${digits(sender)}`;
  const label = LABEL[v.feature];
  const notify = (text) => sock.sendMessage(jid, { text, mentions: [sender] },
    v.feature === 'antiGcStatus' ? { quoted: msg } : {});
  const kick = async (reason) => {
    await sock.groupParticipantsUpdate(jid, [sender], 'remove');
    await notify(`👢 *${label}*\n${who} ${reason} — group se nikal diya.`);
  };

  const mode = v.mode === 'on' ? 'warnkick' : v.mode;
  if (mode === 'kick') { await kick(v.why); return true; }

  if (mode === 'warnkick') {
    const key   = num || digits(sender);
    const count = g.addWarn(v.feature, key);
    if (count > MAX_WARN) { g.clearWarn(v.feature, key); await kick(`ne ${MAX_WARN + 1} baar rule toda`); return true; }
    await notify(`⚠️ *${label} — Warning ${count}/${MAX_WARN}*\n${who} ${v.why}.\n_${MAX_WARN + 1}rd baar par group se nikal diya jayega._`);
    return true;
  }

  if (mode === 'warn') await notify(`⚠️ *${label} — Warning*\n${who} ${v.why}.`);
  else if (v.feature !== 'antiBot') await notify(`${label}\n${who} ${v.why}.`);
  return true;
}

async function antiViewOnce(sock, msg) {
  if (!dbOf(sock).get('antiViewOnce')) return false;
  const source = msg._rawMessage || msg.message;
  return AntiViewOnce(sock, { ...msg, message: source }, dbOf(sock));
}

const presenceAt = new Map();
async function showPresence(sock, jid) {
  const db   = dbOf(sock);
  const type = db.get('autoRecording') ? 'recording' : db.get('autoTyping') ? 'composing' : null;
  if (!type) return;

  const key = `${sock.sessionId}:${jid}`;
  if (Date.now() - (presenceAt.get(key) || 0) < 6000) return;
  presenceAt.set(key, Date.now());
  if (presenceAt.size > 2000) presenceAt.clear();

  await sock.presenceSubscribe(jid).catch(() => {});
  await sock.sendPresenceUpdate(type, jid);
  setTimeout(() => sock.sendPresenceUpdate('paused', jid).catch(() => {}), 5000).unref?.();
}

async function onMessage(sock, msg) {
  const jid = msg.key.remoteJid;

  // Intentionally limited to WhatsApp message-stub events; settings are scoped per linked account.
  if (msg.messageStubType != null) {
    const db = dbOf(sock);
    const supportedChat = typeof jid === 'string' && (jid.endsWith('@g.us') || jid.endsWith('@s.whatsapp.net') || jid.endsWith('@lid'));
    if (db.get('prankReact') && supportedChat && msg.key?.id) {
      const eventKey = `${sock.sessionId}:${jid}:${msg.key.id}:${msg.messageStubType}`;
      if (seenPrankReact.has(eventKey) || pendingPrankReact.has(eventKey)) return false;
      pendingPrankReact.add(eventKey);
      const emojis = ['❤️', '💕', '💖', '🤍', '💝', '👀', '✨', '🥰', '🌹'];
      let sent = false;
      let lastError;
      try {
        for (let attempt = 1; attempt <= 3; attempt++) {
          try {
            await sock.sendMessage(jid, { react: { text: pick(emojis), key: msg.key } });
            sent = true;
            seenPrankReact.add(eventKey);
            if (seenPrankReact.size > 10000) seenPrankReact.delete(seenPrankReact.values().next().value);
            break;
          } catch (error) {
            lastError = error;
            if (attempt < 3) await sleep(500 * attempt);
          }
        }
        if (!sent) warn('prankreact', lastError);
      } finally {
        pendingPrankReact.delete(eventKey);
      }
    }
    return false;
  }

  if (jid === 'status@broadcast') {
    try { handleStatus(sock, msg); } catch (e) { warn('status', e); }
    return false;
  }

  const groupStatus = jid.endsWith('@g.us') && !msg.key.fromMe && isGroupStatusEvent(msg);
  if (groupStatus) {
    // Mark it seen before settings/admin exemptions so allowed admin statuses
    // are still viewed and disallowed posts are read before revoke.
    try { await sock.readMessages([msg.key]); }
    catch (e) { warn('group status read', e); }
  }

  if (jid.endsWith('@g.us') && !msg.key.fromMe && (isStatusMention(msg) || groupStatus)) {
    await groupGuard(sock, msg).catch((e) => { warn('antigcstatus', e); return false; });
    return true; // statuses are never bot commands, even when admins are exempt or policy is link-only
  }

  const proto = msg.message?.protocolMessage;
  if (proto) {
    if (proto.type === 0 || proto.type === 'REVOKE') {
      await recover(sock, proto.key?.id).catch((e) => warn('antidelete', e));
    }
    return false;
  }

  if (dbOf(sock).get('antiViewOnce')) {
    try { await antiViewOnce(sock, msg); } catch (e) { warn('antiviewonce', e); }
  }
  if (msg.key.fromMe) return false;

  try { remember(sock, msg); } catch (e) { warn('antidelete remember', e); }

  const db = dbOf(sock);

  void showPresence(sock, jid).catch((e) => warn('autotyping', e));
  try {
    if (db.get('readMessage')) void sock.readMessages([msg.key]).catch(() => {});

    const isCommand = extractText(msg).startsWith(db.get('prefix'));
    if (db.get('autoReact') && !isCommand && REACTABLE.includes(getContentType(msg.message))) {
      await sock.sendMessage(jid, { react: { text: pick(db.get('autoReactEmoji')), key: msg.key } });
    }
  } catch (e) { warn('autoread/autoreact', e); }

  const isCommand = extractText(msg).startsWith(db.get('prefix'));
  const isGroup = jid.endsWith('@g.us');
  let senderNumber = '';

  senderNumber = await getSenderNumber(sock, msg).catch(() => '');

  if (isGroup) {
    activity.touch(sock, jid, [digits(msg.key.participant), senderNumber]);

    const blocked = await groupGuard(sock, msg).catch((e) => {
      warn('group guard', e);
      return false;
    });
    if (blocked) return true;
  }

  try {
    const senderKey = senderNumber || digits(msg.key.participant) || digits(msg.key.remoteJid);
    const enabledForThisUser = getScopedUserSetting(db, jid, senderKey, 'autoStickerReact', false);
    if (enabledForThisUser && !isCommand) {
      const userScope = `${sock.sessionId}:${senderKey || 'unknown'}`;
      const savedStickers = stickerDb.getAllStickersWithBuffers(userScope);
      const legacyStickers = savedStickers.length ? [] : stickerDb.getAllStickersWithBuffers();
      const defaults = savedStickers.length ? [] : [
        ...stickerDb.getDefaultStickersWithBuffers(),
        ...(stickerReact.getAllBuffers ? stickerReact.getAllBuffers().map((buffer) => ({ buffer })) : []),
      ];
      const available = savedStickers.length ? savedStickers : (legacyStickers.length ? legacyStickers : defaults);
      const targetStickerBuffer = available.length ? available[Math.floor(Math.random() * available.length)].buffer : null;

      if (targetStickerBuffer) {
        const parentMessageKey = {
          remoteJid: jid,
          fromMe: msg.key.fromMe || false,
          id: msg.key.id,
          participant: msg.key.participant || null
        };
        if (parentMessageKey.participant == null) {
          delete parentMessageKey.participant;
        }

        const stickerContent = await generateWAMessageContent(
          { sticker: targetStickerBuffer },
          { upload: sock.waUploadToServer }
        );

        stickerContent.messageContextInfo = {
          messageAssociation: {
            associationType: 11,
            parentMessageKey: parentMessageKey
          }
        };

        const fullMessage = generateWAMessageFromContent(
          jid,
          stickerContent,
          { userJid: sock.user.id }
        );

        await sock.relayMessage(
          jid,
          fullMessage.message,
          { messageId: fullMessage.key.id }
        );
      }
    }
  } catch (e) {
    warn('auto sticker react', e);
  }

  try {
    await stickerReact.capture(sock, msg, senderNumber);

    if (db.get('autoSticker') && !isCommand) {
      await stickerReact.autoReply(sock, msg);
    }
  } catch (e) {
    warn('autosticker', e);
  }

  return false;
}

function attach(sock) {
  sock.ev.on('messages.update', async (updates) => {
    for (const { key, update } of updates) {
      if (!key?.id) continue;
      const revoked = update?.messageStubType === 1 || (update && 'message' in update && update.message === null);
      if (revoked) await recover(sock, key.id).catch((e) => warn('antidelete', e));
    }
  });

  sock.ev.on('group-participants.update', async ({ id, participants, action }) => {
    try {
      const isAdd = action === 'add';
      if (!isAdd && action !== 'remove') return;
      const gs = groupSettings(dbOf(sock), id);
      if (!gs.get(isAdd ? 'welcome' : 'goodbye')) return;

      const tpl  = gs.get(isAdd ? 'welcomeMsg' : 'goodbyeMsg') || (isAdd ? S.DEFAULT_WELCOME : S.DEFAULT_GOODBYE);
      const meta = await sock.groupMetadata(id);
      const meIds = [sock.user?.id, sock.user?.lid].filter(Boolean).map(digits);

      for (const p of participants) {
        const user = typeof p === 'string' ? p : p.id;
        if (!user || meIds.includes(digits(user))) continue;
        const text = S.fillTemplate(tpl, { user: digits(user), group: meta.subject, count: meta.participants.length, desc: meta.desc });

        try {
          const userName = await Promise.resolve(sock.getName?.(user)).catch(() => '');
          const card = await welcomeCard(sock, id, user, userName, meta, isAdd);
          await sock.sendMessage(id, { image: card, caption: text, mentions: [user] });
        } catch {
          await sock.sendMessage(id, { text, mentions: [user] });
        }
      }
    } catch (e) { warn('welcome/goodbye', e); }
  });

  sock.ev.on('call', async (calls) => {
    if (!dbOf(sock).get('antiCall')) return;
    for (const call of calls) {
      if (call.status !== 'offer') continue;
      try {
        await sock.rejectCall(call.id, call.from);
        const setting = String(dbOf(sock).get('rejectCallMsg') || 'off');
        const lower   = setting.toLowerCase();
        if (lower !== 'off') {
          await sock.sendMessage(call.from, { text: lower === 'on' ? S.DEFAULT_CALL_MSG : setting });
        }
      } catch (e) { warn('anticall', e); }
    }
  });
}

module.exports = { attach, onMessage };
