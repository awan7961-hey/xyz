'use strict';
// lib/viewonce.js — purana antiViewOnce.js + viewOnceCache.js + viewOnceTools.js (Level 1 merging)
// istemal: const AntiViewOnce = require('./viewonce');  AntiViewOnce.cache / AntiViewOnce.tools

// ─── lib/antiViewOnce.js (merged) ───
const __anti = (() => {
  let __exports = {};

const {
  downloadMediaMessage,
  downloadContentFromMessage,
  jidNormalizedUser,
} = require('wahab-baileys');
const media = require('./downloader').media;

const WRAPPERS = [
  'viewOnceMessage', 'viewOnceMessageV2', 'viewOnceMessageV2Extension',
  'ephemeralMessage', 'documentWithCaptionMessage', 'deviceSentMessage',
];
const MEDIA_TYPES = ['imageMessage', 'videoMessage', 'audioMessage', 'documentMessage', 'stickerMessage'];
const processed = new Map();

function findViewOnceMedia(message) {
  let node = message;
  let viewOnce = false;
  for (let depth = 0; node && depth < 12; depth += 1) {
    const key = WRAPPERS.find((name) => node[name]?.message);
    if (key) {
      if (key.startsWith('viewOnce')) viewOnce = true;
      node = node[key].message;
      continue;
    }
    const type = MEDIA_TYPES.find((name) => node[name]);
    if (!type) return null;
    const item = node[type];
    const marked = item.viewOnce === true || item.viewOnceV2 === true;
    if (!viewOnce && !marked) return null;
    return { type, media: item };
  }
  return null;
}

function selfJid(sock) {
  const id = sock.user?.id || sock.user?.lid;
  if (!id) return null;
  try { return jidNormalizedUser(id); }
  catch {
    const number = String(id).split(':')[0].split('@')[0].replace(/\D/g, '');
    return number ? `${number}@s.whatsapp.net` : null;
  }
}

async function downloadMedia(sock, msg, found) {
  const key = msg.key;
  try {
    const buffer = await downloadMediaMessage({ key, message: msg.message }, 'buffer', {}, {
      logger: sock.logger,
      reuploadRequest: (original) => sock.updateMediaMessage(original),
    });
    if (Buffer.isBuffer(buffer) && buffer.length) return buffer;
  } catch { /* fallback below */ }

  const kind = found.type.replace('Message', '');
  const stream = await downloadContentFromMessage(found.media, kind);
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  return Buffer.concat(chunks);
}

function senderLabel(jid) {
  return String(jid || '').split('@')[0].split(':')[0].replace(/\D/g, '') || 'Unknown';
}

function alreadyProcessed(sock, msg) {
  const id = msg.key?.id;
  if (!id) return false;
  const token = `${sock.sessionId || sock.ownerNumber || 'session'}:${id}`;
  if (processed.has(token)) return true;
  processed.set(token, Date.now());
  if (processed.size > 5000) {
    const cutoff = Date.now() - 6 * 60 * 60 * 1000;
    for (const [key, at] of processed) if (at < cutoff) processed.delete(key);
    while (processed.size > 5000) processed.delete(processed.keys().next().value);
  }
  return false;
}

async function AntiViewOnce(sock, msg, userConfig) {
  if (!msg?.message || !userConfig?.peek('antiViewOnce')) return false;
  if (alreadyProcessed(sock, msg)) return false;

  const found = findViewOnceMedia(msg.message);
  if (!found) return false;
  const destination = selfJid(sock);
  if (!destination) return false;

  try {
    const chat = msg.key?.remoteJid || '';
    const sender = msg.key?.participant || msg.participant || chat;
    const isGroup = chat.endsWith('@g.us');
    const groupName = isGroup
      ? await sock.groupMetadata(chat).then((m) => m?.subject || 'Unknown Group').catch(() => 'Unknown Group')
      : 'Private chat';
    const buffer = await downloadMedia(sock, msg, found);
    if (!buffer?.length) return false;

    const caption = String(found.media.caption || '').trim();
    const typeLabel = {
      imageMessage: 'Photo', videoMessage: 'Video', audioMessage: found.media.ptt ? 'Voice note' : 'Audio',
      documentMessage: 'Document', stickerMessage: 'Sticker',
    }[found.type];
    const info = [
      '🚨 *ANTI VIEW-ONCE DETECTED*', '',
      `👥 *Chat:* ${groupName}`,
      `👤 *Sender:* @${senderLabel(sender)}`,
      `📌 *Type:* ${typeLabel}`,
      ...(caption ? [`💬 *Caption:* ${caption}`] : []),
    ].join('\n');

    if (found.type === 'imageMessage') await sock.sendMessage(destination, { image: buffer, caption: info, mentions: [sender] });
    else if (found.type === 'videoMessage') {
      const prepared = await media.prepareVideo(buffer);
      await sock.sendMessage(destination, { video: prepared.buffer, mimetype: prepared.mimetype || found.media.mimetype || 'video/mp4', caption: info, mentions: [sender] });
    } else if (found.type === 'audioMessage') {
      await sock.sendMessage(destination, { text: info, mentions: [sender] });
      const prepared = await media.prepareAudio(buffer, { ptt: !!found.media.ptt });
      await sock.sendMessage(destination, { audio: prepared.buffer, mimetype: prepared.mimetype || found.media.mimetype || 'audio/ogg; codecs=opus', ptt: !!found.media.ptt, ...(prepared.seconds ? { seconds: prepared.seconds } : {}) });
    } else if (found.type === 'stickerMessage') {
      await sock.sendMessage(destination, { text: info, mentions: [sender] });
      await sock.sendMessage(destination, { sticker: buffer });
    } else {
      await sock.sendMessage(destination, { text: info, mentions: [sender] });
      await sock.sendMessage(destination, { document: buffer, mimetype: found.media.mimetype || 'application/octet-stream', fileName: found.media.fileName || 'view-once-file' });
    }
    return true;
  } catch (error) {
    console.error('[AWAN-MD] AntiViewOnce error:', error?.message || error);
    return false;
  }
}

__exports = AntiViewOnce;
__exports.findViewOnceMedia = findViewOnceMedia;
__exports.downloadMedia = downloadMedia;

  return __exports;
})();
// ─── lib/viewOnceCache.js (merged) ───
const __cache = (() => {
  let __exports = {};

const fs = require('fs');
const os = require('os');
const path = require('path');
const { getContentType, downloadMediaMessage, downloadContentFromMessage } = require('wahab-baileys');

const DIR = path.join(os.tmpdir(), 'awan-md-view-once');
const MAX_FILES = 40;
const MAX_BYTES = 30 * 1024 * 1024;
const TTL = 6 * 60 * 60 * 1000;   // view-once cache 6h — user ki spec (24h NAHI)
const PERSIST_MAX_BYTES = 8 * 1024 * 1024;   // Supabase me sirf 8MB tak ki media (base64);
// FIX 2026-12-13 (cache survive restart): view-once media tmp file ke saath Supabase
// `cache` table me bhi likhte hain (base64, 6h TTL) — Heroku restart par tmp ur jata hai,
// Supabase nahi. 8MB se bari media tmp-only rehti hai (DB bharne se bachao); chhoti
// (photo, voice note, aam video) restart ke baad bhi .rvo se mil jati hai.
const getSupabase = () => { try { return require('./supabase').supabase; } catch { return null; } };
const voCacheId = (id) => `vo|${id}`;
async function persistVo(id, buffer, type, meta) {
  const sb = getSupabase();
  if (!sb?.enabled?.() || !sb.cachePut || !buffer?.length || buffer.length > PERSIST_MAX_BYTES) return;
  await sb.cachePut(voCacheId(id), { type, meta, b64: buffer.toString('base64') }, new Date(Date.now() + TTL)).catch(() => {});
}
function dropVoPersisted(id) {
  const sb = getSupabase();
  if (sb?.enabled?.() && sb.cacheDel) void sb.cacheDel(voCacheId(id)).catch(() => {});
}
const MEDIA = {
  imageMessage: 'image', videoMessage: 'video', audioMessage: 'audio',
  stickerMessage: 'sticker', documentMessage: 'document',
};
const WRAPPERS = new Set([
  'ephemeralMessage', 'viewOnceMessage', 'viewOnceMessageV2',
  'viewOnceMessageV2Extension', 'documentWithCaptionMessage', 'deviceSentMessage',
]);
const entries = new Map();
const pending = new Map();

function unwrap(message) {
  let node = message;
  let viewOnce = false;
  for (let depth = 0; node && depth < 12; depth += 1) {
    const type = getContentType(node);
    if (type?.startsWith('viewOnce')) viewOnce = true;
    if (!WRAPPERS.has(type) || !node[type]?.message) break;
    node = node[type].message;
  }
  return { node, viewOnce };
}

function mediaOf(message) {
  const { node, viewOnce } = unwrap(message);
  const type = getContentType(node);
  const content = type ? node?.[type] : null;
  if (!MEDIA[type] || !content || (!viewOnce && content.viewOnce !== true && content.viewOnceV2 !== true)) return null;
  return { type, content, kind: MEDIA[type] };
}

function keyOf(key) {
  return key?.remoteJid && key?.id ? `${key.remoteJid}:${key.id}` : '';
}
function metadata(content) {
  return {
    mimetype: content.mimetype || '', caption: content.caption || '',
    fileName: content.fileName || '', ptt: !!content.ptt, gifPlayback: !!content.gifPlayback,
  };
}
function prune() {
  const now = Date.now();
  for (const [id, item] of entries) {
    if (now - item.at > TTL) { fs.rm(item.file, { force: true }, () => {}); entries.delete(id); dropVoPersisted(id); }
  }
  while (entries.size > MAX_FILES) {
    const [id, item] = entries.entries().next().value;
    fs.rm(item.file, { force: true }, () => {});
    entries.delete(id);
    dropVoPersisted(id);
  }
}
async function streamBuffer(stream) {
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  return Buffer.concat(chunks);
}
async function download(sock, msg, found) {
  try {
    const buffer = await downloadMediaMessage(msg, 'buffer', {}, {
      logger: sock.logger,
      reuploadRequest: (original) => sock.updateMediaMessage(original),
    });
    if (Buffer.isBuffer(buffer) && buffer.length) return buffer;
  } catch { /* direct stream fallback */ }
  return streamBuffer(await downloadContentFromMessage(found.content, found.kind));
}

async function capture(sock, msg) {
  if (!msg?.message || msg.key?.fromMe) return;
  const found = mediaOf(msg.message);
  if (!found || !keyOf(msg.key) || pending.has(keyOf(msg.key)) || entries.has(keyOf(msg.key))) return;
  const declared = Number(msg.message[found.type]?.fileLength || found.content.fileLength || 0);
  if (declared > MAX_BYTES) return;
  const id = keyOf(msg.key);
  const job = (async () => {
    const buffer = await download(sock, msg, found);
    if (!buffer?.length || buffer.length > MAX_BYTES) return;
    fs.mkdirSync(DIR, { recursive: true });
    const file = path.join(DIR, `${String(msg.key.id).replace(/[^\w-]/g, '')}.bin`);
    fs.writeFileSync(file, buffer);
    const meta = metadata(found.content);
    entries.set(id, { file, type: found.type, meta, at: Date.now() });
    prune();
    // Supabase persist — fire-and-forget (capture kabhi DB ka intezar nahi karta).
    void persistVo(id, buffer, found.type, meta).catch(() => {});
  })().catch((error) => console.error('[AWAN-MD][view-once-cache]', error?.message || error)).finally(() => pending.delete(id));
  pending.set(id, job);
}

async function resolve(key) {
  const exact = keyOf(key);
  const id = exact || key?.id;
  if (!id) return null;
  if (pending.has(exact)) await pending.get(exact).catch(() => {});
  let item = entries.get(exact) || entries.get(key?.id);
  // RAM/tmp me nahi → Supabase cache (restart ke baad bhi .rvo kaam kare).
  if (!item) {
    const sb = getSupabase();
    if (sb?.enabled?.() && sb.cacheGet) {
      const doc = await sb.cacheGet(voCacheId(exact || key.id)).catch(() => null);
      if (doc?.data?.b64 && doc.data.type) {
        try {
          const buffer = Buffer.from(doc.data.b64, 'base64');
          fs.mkdirSync(DIR, { recursive: true });
          const file = path.join(DIR, `${String(key.id).replace(/[^\w-]/g, '')}.bin`);
          fs.writeFileSync(file, buffer);
          item = { file, type: doc.data.type, meta: doc.data.meta || {}, at: Date.now() };
          entries.set(exact || key.id, item);
        } catch { item = null; }
      }
    }
  }
  if (!item) return null;
  try {
    return { type: item.type, meta: item.meta, buffer: fs.readFileSync(item.file) };
  } catch {
    entries.delete(id);
    return null;
  }
}

function payload(item, caption = '') {
  if (!item) return null;
  const text = [item.meta.caption, caption].filter(Boolean).join('\n\n');
  if (item.type === 'imageMessage') return { image: item.buffer, caption: text, mimetype: item.meta.mimetype || 'image/jpeg' };
  if (item.type === 'videoMessage') return { video: item.buffer, caption: text, mimetype: item.meta.mimetype || 'video/mp4', gifPlayback: item.meta.gifPlayback };
  if (item.type === 'audioMessage') return { audio: item.buffer, mimetype: item.meta.mimetype || 'audio/ogg; codecs=opus', ptt: item.meta.ptt };
  if (item.type === 'stickerMessage') return { sticker: item.buffer };
  if (item.type === 'documentMessage') return { document: item.buffer, mimetype: item.meta.mimetype || 'application/octet-stream', fileName: item.meta.fileName || 'view-once-file', caption: text };
  return null;
}

__exports = { capture, resolve, payload, mediaOf, unwrap, _ttlMs: TTL, _persistMaxBytes: PERSIST_MAX_BYTES };

  return __exports;
})();
// ─── lib/viewOnceTools.js (merged) ───
const __tools = (() => {
  let __exports = {};

const { downloadMediaMessage, downloadContentFromMessage } = require('wahab-baileys');

const WRAPPERS = [
  'viewOnceMessage', 'viewOnceMessageV2', 'viewOnceMessageV2Extension',
  'ephemeralMessage', 'documentWithCaptionMessage', 'deviceSentMessage',
];
const SUPPORTED = new Set(['imageMessage', 'videoMessage', 'audioMessage', 'stickerMessage', 'documentMessage']);

function unwrap(message) {
  let node = message;
  let viewOnce = false;
  for (let depth = 0; node && depth < 12; depth += 1) {
    const key = WRAPPERS.find((name) => node[name]?.message);
    if (key) {
      if (key.startsWith('viewOnce')) viewOnce = true;
      node = node[key].message;
      continue;
    }
    break;
  }
  const type = Object.keys(node || {}).find((key) => SUPPORTED.has(key));
  const item = type ? node[type] : null;
  if (!type || !item) return { node, type: null, media: null, viewOnce };
  return { node, type, media: item, viewOnce: viewOnce || item.viewOnce === true || item.viewOnceV2 === true };
}

function isViewOnce(message) {
  const found = unwrap(message);
  return found.type && found.viewOnce ? found : null;
}

async function download(sock, key, source, found) {
  let firstError;
  try {
    const buffer = await downloadMediaMessage({ key, message: source }, 'buffer', {}, {
      logger: sock.logger,
      reuploadRequest: (message) => sock.updateMediaMessage(message),
    });
    if (Buffer.isBuffer(buffer) && buffer.length) return { buffer, error: null };
  } catch (error) { firstError = error; }

  try {
    const stream = await downloadContentFromMessage(found.media, found.type.replace('Message', ''));
    const chunks = [];
    for await (const chunk of stream) chunks.push(chunk);
    const buffer = Buffer.concat(chunks);
    if (buffer.length) return { buffer, error: firstError };
  } catch (error) { return { buffer: null, error: firstError || error }; }
  return { buffer: null, error: firstError || new Error('MEDIA_EMPTY') };
}

function buildPayload(type, buffer, media, caption = '') {
  if (type === 'imageMessage') return { image: buffer, caption, mimetype: media.mimetype || 'image/jpeg' };
  if (type === 'videoMessage') return { video: buffer, caption, mimetype: media.mimetype || 'video/mp4', gifPlayback: !!media.gifPlayback };
  if (type === 'audioMessage') return { audio: buffer, mimetype: media.mimetype || 'audio/ogg; codecs=opus', ptt: !!media.ptt };
  if (type === 'stickerMessage') return { sticker: buffer };
  if (type === 'documentMessage') return { document: buffer, mimetype: media.mimetype || 'application/octet-stream', fileName: media.fileName || 'view-once-file', caption };
  return null;
}

__exports = { unwrap, isViewOnce, download, buildPayload, SUPPORTED };

  return __exports;
})();

__anti.cache = __cache;
__anti.tools = __tools;
module.exports = __anti;
