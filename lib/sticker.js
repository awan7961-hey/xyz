'use strict';
// lib/sticker.js — purana stickerDb.js + sticker-react.js (Level 1 merging)
// istemal: require('./sticker').db / require('./sticker').react

// ─── lib/stickerDb.js (merged) ───
const __db = (() => {
  let __exports = {};
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const STICKER_DIR = path.join(__dirname, '../database/react_stickers');
const USER_STICKER_DIR = path.join(STICKER_DIR, 'users');
const METADATA_FILE = path.join(STICKER_DIR, 'metadata.json');
const MAX_STORAGE_MB = 500;
const DEFAULT_STICKER_IDS = [
  '9909dc058db1c01f4505b99f4e3ceb2a', '22875e7566f24b5788e44df80d5a252d',
  '5dbc32254fb0ee431bfd66b946fc7b81', 'a29d02a658f9033c9cb4e99e06a1f9a2',
  '5c2940cb7575f0c143749b204285e6fe', '16ff4c19e8d19add613d6617399a8292',
  'af3fa258b8842c542987e40f870761ea', '8bce3d4fe592e29da22f62ebb182af7a',
];

const safeScope = (scope) => String(scope || '').replace(/[^a-zA-Z0-9@._-]/g, '_').slice(0, 180);
const dirFor = (scope = '') => scope ? path.join(USER_STICKER_DIR, safeScope(scope)) : STICKER_DIR;
const metadataFor = (scope = '') => path.join(dirFor(scope), 'metadata.json');

function ensureInitialized(scope = '') {
  if (!fs.existsSync(dirFor(scope))) fs.mkdirSync(dirFor(scope), { recursive: true });
  if (!fs.existsSync(metadataFor(scope))) fs.writeFileSync(metadataFor(scope), JSON.stringify([], null, 2));
}
function readMetadata(scope = '') {
  ensureInitialized(scope);
  try { const value = JSON.parse(fs.readFileSync(metadataFor(scope), 'utf8')); return Array.isArray(value) ? value : []; } catch { return []; }
}
function writeMetadata(data, scope = '') { ensureInitialized(scope); fs.writeFileSync(metadataFor(scope), JSON.stringify(data, null, 2)); }
function getTotalStorageBytes(scope = '') {
  let total = 0;
  const dir = dirFor(scope);
  if (!fs.existsSync(dir)) return total;
  for (const entry of fs.readdirSync(dir)) {
    if (entry === 'metadata.json') continue;
    try { total += fs.statSync(path.join(dir, entry)).size; } catch {}
  }
  return total;
}
function saveSticker(buffer, metadata = {}, scope = '') {
  if (!Buffer.isBuffer(buffer) || !buffer.length) return null;
  if (getTotalStorageBytes(scope) + buffer.length > MAX_STORAGE_MB * 1024 * 1024) return null;
  ensureInitialized(scope);
  const id = crypto.randomBytes(16).toString('hex');
  const record = { id, filename: `${id}.webp`, size: buffer.length, isAnimated: !!metadata.isAnimated, savedAt: Date.now(), originalName: metadata.originalName || null };
  fs.writeFileSync(path.join(dirFor(scope), record.filename), buffer);
  writeMetadata([...readMetadata(scope), record], scope);
  return record;
}
function listStickers(scope = '') { return readMetadata(scope); }
function getAllStickersWithBuffers(scope = '') {
  return readMetadata(scope).map((record) => ({ ...record, buffer: fs.existsSync(path.join(dirFor(scope), record.filename)) ? fs.readFileSync(path.join(dirFor(scope), record.filename)) : null })).filter((x) => x.buffer);
}
function countStickers(scope = '') { return readMetadata(scope).length; }
function deleteSticker(id, scope = '') {
  const records = readMetadata(scope);
  const found = records.find((x) => x.id === id);
  if (!found) return false;
  fs.rmSync(path.join(dirFor(scope), found.filename), { force: true });
  writeMetadata(records.filter((x) => x.id !== id), scope);
  return true;
}
function listDefaultStickers() {
  return DEFAULT_STICKER_IDS.map((id, i) => ({ id, filename: `${id}.webp`, isAnimated: i === 2, size: fs.existsSync(path.join(STICKER_DIR, `${id}.webp`)) ? fs.statSync(path.join(STICKER_DIR, `${id}.webp`)).size : 0, isDefault: true }));
}
function getDefaultStickersWithBuffers() {
  return listDefaultStickers().map((x) => ({ ...x, buffer: fs.existsSync(path.join(STICKER_DIR, x.filename)) ? fs.readFileSync(path.join(STICKER_DIR, x.filename)) : null })).filter((x) => x.buffer);
}
__exports = { STICKER_DIR, USER_STICKER_DIR, DEFAULT_STICKER_IDS, saveSticker, listStickers, getAllStickersWithBuffers, countStickers, deleteSticker, listDefaultStickers, getDefaultStickersWithBuffers };

  return __exports;
})();
// ─── /tmp/sticker-react.js (merged) ───
const __react = (() => {
  let __exports = {};
// lib/sticker-react.js — bounded per-session sticker cache + safe auto-replies

const fs = require('fs');
const path = require('path');
const pino = require('pino');
const { downloadMediaMessage, getContentType } = require('wahab-baileys');
const cfg = require('../config');
const { digits } = require('./functions');
const { getGroupInfo } = require('./groupsettings');

const ROOT = path.join(cfg.dataDir, 'sticker-react');
const MAX_PER_USER = 30;
const MAX_PER_SESSION = 300;
const MAX_STICKER_BYTES = 512 * 1024;
const TTL = 30 * 24 * 60 * 60 * 1000;
const AUTO_COOLDOWN = 2500;

const pools = new Map();
const poolLoads = new Map();
const seen = new Map();
const cooldown = new Map();
const logger = pino({ level: 'silent' });

const safe = (v) => String(v || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 100) || 'unknown';
const sessionDir = (sock) => path.join(ROOT, safe(sock.sessionId));
const userDir = (sock, number) => path.join(sessionDir(sock), safe(digits(number)));
const sessionKey = (sock) => safe(sock.sessionId);

function unwrapMessage(message) {
  let current = message || {};
  for (let i = 0; i < 6; i += 1) {
    const wrapper = ['ephemeralMessage', 'viewOnceMessage', 'viewOnceMessageV2', 'viewOnceMessageV2Extension']
      .find((key) => current?.[key]?.message);
    if (!wrapper) break;
    current = current[wrapper].message;
  }
  return current;
}

function rememberSeen(key) {
  if (!key || seen.has(key)) return false;
  seen.set(key, Date.now());

  if (seen.size > 5000) {
    const cutoff = Date.now() - 60 * 60 * 1000;
    for (const [k, time] of seen) {
      if (time < cutoff) seen.delete(k);
    }
    while (seen.size > 5000) seen.delete(seen.keys().next().value);
  }
  return true;
}

async function listFiles(dir) {
  try {
    const names = await fs.promises.readdir(dir);
    const files = [];

    for (const name of names) {
      if (!name.endsWith('.webp')) continue;
      const file = path.join(dir, name);

      try {
        const stat = await fs.promises.stat(file);
        if (Date.now() - stat.mtimeMs > TTL) {
          await fs.promises.unlink(file).catch(() => {});
          continue;
        }
        if (stat.size > 0 && stat.size <= MAX_STICKER_BYTES) {
          files.push({ file, time: stat.mtimeMs, size: stat.size });
        }
      } catch {}
    }

    return files.sort((a, b) => a.time - b.time);
  } catch {
    return [];
  }
}

async function trimUser(dir) {
  const files = await listFiles(dir);
  while (files.length > MAX_PER_USER) {
    const old = files.shift();
    await fs.promises.unlink(old.file).catch(() => {});
  }
}

async function trimSession(dir) {
  let users = [];
  try {
    users = await fs.promises.readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }

  const all = [];
  for (const entry of users) {
    if (!entry.isDirectory()) continue;
    all.push(...await listFiles(path.join(dir, entry.name)));
  }

  all.sort((a, b) => a.time - b.time);
  while (all.length > MAX_PER_SESSION) {
    const old = all.shift();
    await fs.promises.unlink(old.file).catch(() => {});
  }
}

async function capture(sock, msg, resolvedNumber = '') {
  if (!msg?.message || msg.key?.fromMe) return false;

  const content = unwrapMessage(msg.message);
  if (getContentType(content) !== 'stickerMessage') return false;

  const senderJid = msg.key.participant || msg.key.remoteJid;
  const number = digits(resolvedNumber) || digits(msg.key.participantAlt) || digits(msg.key.remoteJidAlt) || digits(senderJid);
  const messageId = msg.key?.id;
  if (!number || !messageId) return false;

  const id = `${sessionKey(sock)}:${msg.key.remoteJid}:${messageId}:${number}`;
  if (!rememberSeen(`capture:${id}`)) return false;

  const node = content.stickerMessage || {};
  const declaredSize = Number(node.fileLength || 0);
  if (declaredSize > MAX_STICKER_BYTES) return false;

  const downloadMsg = { ...msg, message: content };
  const buffer = await downloadMediaMessage(downloadMsg, 'buffer', {}, {
    logger,
    reuploadRequest: sock.updateMediaMessage,
  });

  if (!Buffer.isBuffer(buffer) || !buffer.length || buffer.length > MAX_STICKER_BYTES) return false;

  const dir = userDir(sock, number);
  await fs.promises.mkdir(dir, { recursive: true });

  const filename = `${safe(messageId)}.webp`;
  const file = path.join(dir, filename);
  await fs.promises.writeFile(file, buffer);

  await trimUser(dir);
  await trimSession(sessionDir(sock));

  pools.delete(sessionKey(sock));
  await loadPool(sock);
  return true;
}

async function loadPool(sock) {
  const key = sessionKey(sock);
  if (pools.has(key)) return pools.get(key);
  if (poolLoads.has(key)) return poolLoads.get(key);

  const loading = (async () => {
    let users = [];
    try {
      users = await fs.promises.readdir(sessionDir(sock), { withFileTypes: true });
    } catch {}

    const all = [];
    for (const entry of users) {
      if (!entry.isDirectory()) continue;
      all.push(...await listFiles(path.join(sessionDir(sock), entry.name)));
    }

    all.sort((a, b) => a.time - b.time);
    const bounded = all.slice(-MAX_PER_SESSION);
    pools.set(key, bounded);
    return bounded;
  })();

  poolLoads.set(key, loading);
  try {
    return await loading;
  } finally {
    poolLoads.delete(key);
  }
}

async function randomSticker(sock) {
  const all = await loadPool(sock);
  if (!all.length) return null;

  const chosen = all[Math.floor(Math.random() * all.length)];
  try {
    return await fs.promises.readFile(chosen.file);
  } catch {
    const key = sessionKey(sock);
    pools.set(key, all.filter((item) => item.file !== chosen.file));
    return null;
  }
}

async function canSendInGroup(sock, jid, msg) {
  if (!String(jid || '').endsWith('@g.us')) return true;

  try {
    const info = await getGroupInfo(sock, jid, msg?.key?.participant || '', []);
    if (info.meta?.announce && !info.isBotAdmin) return false;
    return true;
  } catch {
    return false;
  }
}

async function autoReply(sock, msg) {
  const jid = msg?.key?.remoteJid;
  if (!jid || msg.key.fromMe || jid === 'status@broadcast' || jid.endsWith('@newsletter')) return false;

  const messageId = msg.key?.id;
  if (!messageId) return false;

  const id = `${sessionKey(sock)}:${jid}:${messageId}`;
  if (!rememberSeen(`auto:${id}`)) return false;

  const now = Date.now();
  const cooldownKey = `${sessionKey(sock)}:${jid}`;
  const last = cooldown.get(cooldownKey) || 0;
  if (now - last < AUTO_COOLDOWN) return false;

  const sticker = await randomSticker(sock);
  if (!sticker) return false;
  if (!await canSendInGroup(sock, jid, msg)) return false;

  cooldown.set(cooldownKey, now);
  if (cooldown.size > 2000) {
    const cutoff = now - 60 * 60 * 1000;
    for (const [key, time] of cooldown) {
      if (time < cutoff) cooldown.delete(key);
    }
    while (cooldown.size > 2000) cooldown.delete(cooldown.keys().next().value);
  }

  await sock.sendMessage(jid, { sticker }, { quoted: msg });
  return true;
}

async function countUserStickers(sock, number) {
  return (await listFiles(userDir(sock, number))).length;
}

async function sendUserPack(sock, jid, number, quoted, limit = 12) {
  const files = await listFiles(userDir(sock, number));
  if (!files.length) return 0;

  const count = Math.max(1, Math.min(30, Number(limit) || 20));
  const selected = files.slice(-count);
  let sent = 0;

  for (const item of selected) {
    try {
      const sticker = await fs.promises.readFile(item.file);
      await sock.sendMessage(jid, { sticker }, { quoted });
      sent++;
      if (sent < selected.length) await new Promise((resolve) => setTimeout(resolve, 250));
    } catch (error) {
      console.error('[AWAN-MD] .rs sticker send failed:', error?.message || error);
    }
  }

  return sent;
}

// ─── NAYA: Default Preloaded Stickers Buffer Provider for Auto Sticker React ───
// Agar user ne addfig mein apne stickers save nahi kiye, toh ye default buffers use honge.
const DEFAULT_STICKER_BUFFERS = [];
function addDefaultBuffer(buffer) {
  if (Buffer.isBuffer(buffer) && buffer.length > 0) {
    DEFAULT_STICKER_BUFFERS.push(buffer);
  }
}
function getAllBuffers() {
  return DEFAULT_STICKER_BUFFERS;
}

__exports = { capture, autoReply, sendUserPack, countUserStickers, canSendInGroup, addDefaultBuffer, getAllBuffers };

  return __exports;
})();

module.exports = { db: __db, react: __react };
