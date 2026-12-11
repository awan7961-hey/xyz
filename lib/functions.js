// lib/functions.js — chote helper functions (uptime, bytes, greeting, sleep, message helpers)

const moment = require('moment');
const { getContentType } = require('wahab-baileys');

// ─── Bot start time for uptime calc ──────────────────────────────────────────
const BOT_START = Date.now();

/**
 * Format milliseconds → human-readable uptime string
 * @param {number} ms
 * @returns {string}
 */
function formatUptime(ms) {
  const s  = Math.floor(ms / 1000)       % 60;
  const m  = Math.floor(ms / 60000)      % 60;
  const h  = Math.floor(ms / 3600000)    % 24;
  const d  = Math.floor(ms / 86400000);
  const parts = [];
  if (d) parts.push(`${d}d`);
  if (h) parts.push(`${h}h`);
  if (m) parts.push(`${m}m`);
  parts.push(`${s}s`);
  return parts.join(' ');
}

/**
 * Format raw bytes → KB / MB / GB
 * @param {number} bytes
 * @param {number} [decimals=2]
 * @returns {string}
 */
function formatBytes(bytes, decimals = 2) {
  if (!bytes) return '0 B';
  const k     = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i     = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / k ** i).toFixed(decimals))} ${sizes[i]}`;
}

/**
 * Time-of-day greeting
 * @returns {string}
 */
function getGreeting() {
  const h = parseInt(moment().format('HH'));
  if (h >= 5  && h < 12) return '🌅 Good Morning';
  if (h >= 12 && h < 17) return '☀️ Good Afternoon';
  if (h >= 17 && h < 21) return '🌆 Good Evening';
  return '🌙 Good Night';
}

/**
 * Current bot uptime as formatted string
 * @returns {string}
 */
function getUptime() {
  return formatUptime(Date.now() - BOT_START);
}

/**
 * Async sleep
 * @param {number} ms
 * @returns {Promise<void>}
 */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));


// ─── Message helpers ─────────────────────────────────────────────────────────

/** JID ya number se sirf digits: '923001234567:12@s.whatsapp.net' → '923001234567' */
const digits = (jid = '') => String(jid).split('@')[0].split(':')[0].replace(/\D/g, '');

/**
 * LID (@lid) ko asli phone number me badalta hai (Baileys v7). Na mile to jo digits hain wohi.
 */
async function resolveNumber(sock, jid) {
  if (!jid) return '';
  if (String(jid).endsWith('@lid')) {
    try {
      const pn = await sock.signalRepository?.lidMapping?.getPNForLID?.(jid);
      if (pn) return digits(pn);
    } catch { /* mapping nahi mili */ }
  }
  return digits(jid);
}

/** Message bhejne wale ka asli number (private ya group, LID ho ya na ho) */
async function getSenderNumber(sock, msg) {
  const k   = msg.key;
  const alt = k.participant ? k.participantAlt : k.remoteJidAlt;   // v7: LID ke sath asli number
  if (alt && !String(alt).endsWith('@lid')) return digits(alt);
  return resolveNumber(sock, k.participant || k.remoteJid);
}

/** Kisi bhi message type se text nikalo */
function extractText(msg) {
  let m = msg.message || {};
  // Ephemeral/view-once wrappers hide the actual text/caption on newer clients.
  for (let i = 0; i < 5; i += 1) {
    const wrapper = ['ephemeralMessage', 'viewOnceMessage', 'viewOnceMessageV2', 'viewOnceMessageV2Extension']
      .find((key) => m?.[key]?.message);
    if (!wrapper) break;
    m = m[wrapper].message;
  }

  const nativeParams = m.interactiveResponseMessage?.nativeFlowResponseMessage?.paramsJson;
  let nativeId = '';
  if (nativeParams) {
    try {
      const parsed = typeof nativeParams === 'string' ? JSON.parse(nativeParams) : nativeParams;
      nativeId = parsed.id || parsed.selectedId || parsed.selectedRowId || parsed.display_text || '';
    } catch { /* malformed button response: normal text paths still work */ }
  }
  return m.conversation
    || m.extendedTextMessage?.text
    || m.imageMessage?.caption
    || m.videoMessage?.caption
    || m.documentMessage?.caption
    || m.buttonsResponseMessage?.selectedButtonId
    || m.templateButtonReplyMessage?.selectedId
    || m.listResponseMessage?.singleSelectReply?.selectedRowId
    || nativeId
    || m.interactiveResponseMessage?.body?.text
    || '';
}

/** Message ka contextInfo (reply / mention ki maloomat) */
function getContext(msg) {
  const m = msg.message;
  if (!m) return null;
  return m[getContentType(m)]?.contextInfo || null;
}

/** Reply kiye gaye message ka text */
function quotedText(msg) {
  const q = getContext(msg)?.quotedMessage;
  return q?.conversation || q?.extendedTextMessage?.text || q?.imageMessage?.caption || q?.videoMessage?.caption || '';
}

const MEDIA_TYPES = ['imageMessage', 'videoMessage', 'stickerMessage', 'audioMessage', 'documentMessage'];

function unwrapAudioSticker(node, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 8) return null;
  if (node.stickerMessage) return node.stickerMessage;
  const children = [
    node.audioStickerMessage?.message,
    node.audioStickerMessage,
    node.ephemeralMessage?.message,
    node.viewOnceMessage?.message,
    node.viewOnceMessageV2?.message,
    node.viewOnceMessageV2Extension?.message,
    node.message,
  ];
  for (const child of children) {
    const found = unwrapAudioSticker(child, depth + 1);
    if (found) return found;
  }
  return null;
}

/**
 * Media dhoondo: ya to khud message me, ya reply kiye gaye message me (View Once wrappers support ke sath).
 * @returns {{ type: string, message: object } | null}
 */
function findMedia(msg) {
  const m = msg.message || {};
  const direct = MEDIA_TYPES.find((t) => m[t]) || MEDIA_TYPES.find((t) => m.viewOnceMessage?.message?.[t] || m.viewOnceMessageV2?.message?.[t] || m.viewOnceMessageV2Extension?.message?.[t] || m.ephemeralMessage?.message?.[t]);
  if (direct) return { type: direct, message: msg };

  const directAudioSticker = unwrapAudioSticker(m);
  if (directAudioSticker) return { type: 'stickerMessage', message: { key: msg.key, message: { stickerMessage: directAudioSticker } } };

  const c = getContext(msg);
  const q = c?.quotedMessage;
  if (!q) return null;

  // Quoted message ko unwrap karna taake View Once ya Ephemeral ke andar ka media mil jaye
  let unwrappedQ = q;
  for (let i = 0; i < 5; i++) {
    const wrapKey = ['ephemeralMessage', 'viewOnceMessage', 'viewOnceMessageV2', 'viewOnceMessageV2Extension'].find(k => unwrappedQ?.[k]?.message);
    if (!wrapKey) break;
    unwrappedQ = unwrappedQ[wrapKey].message;
  }

  const quotedAudioSticker = unwrapAudioSticker(unwrappedQ);
  if (quotedAudioSticker) {
    return {
      type: 'stickerMessage',
      message: {
        key: { remoteJid: msg.key.remoteJid, id: c.stanzaId, participant: c.participant, fromMe: false },
        message: { stickerMessage: quotedAudioSticker },
      },
    };
  }

  const type = MEDIA_TYPES.find((t) => unwrappedQ[t]);
  if (!type) return null;

  return {
    type,
    message: {
      key: { remoteJid: msg.key.remoteJid, id: c.stanzaId, participant: c.participant, fromMe: false },
      message: q,
    },
  };
}


// ─── Small utilities ─────────────────────────────────────────────────────────

const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

const SUP = ['⁰', '¹', '²', '³', '⁴', '⁵', '⁶', '⁷', '⁸', '⁹'];
/** 12 → '¹²' (menu ke numbers ke liye) */
const superscript = (n) => String(n).split('').map((d) => SUP[d]).join('');

/**
 * API response (JSON) me se download links dhoondta hai — chahe response ka shape kuch bhi ho.
 * Thumbnail / profile wale links chhod deta hai.
 */
function pickUrls(obj) {
  const skip = /thumb|cover|avatar|profile|icon|logo|poster|banner/i;
  const found = new Set();
  (function walk(v, key = '') {
    if (typeof v === 'string') {
      if (/^https?:\/\//i.test(v) && !skip.test(key)) found.add(v);
    } else if (Array.isArray(v)) {
      v.forEach((x) => walk(x, key));
    } else if (v && typeof v === 'object') {
      for (const [k, x] of Object.entries(v)) walk(x, k);
    }
  })(obj);
  return [...found];
}

module.exports = {
  formatUptime, formatBytes, getGreeting, getUptime, sleep, BOT_START,
  digits, resolveNumber, getSenderNumber, extractText, getContext, quotedText, findMedia, pick, superscript, pickUrls,
};
