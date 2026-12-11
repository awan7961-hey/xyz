'use strict';

const axios = require('axios');
const FormData = require('form-data');
const { downloadContentFromMessage } = require('wahab-baileys');
const { cmd } = require('../cmd');

const MAX_SIZE_BYTES = 100 * 1024 * 1024;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const FOOTER_TEXT = 'Powered by AWAN-MD';

const http = axios.create({
  timeout: 45000,
  maxBodyLength: MAX_SIZE_BYTES + 1024 * 1024,
  maxContentLength: MAX_SIZE_BYTES + 1024 * 1024,
  headers: { 'User-Agent': UA },
});

function unwrapMessage(msg) {
  let curr = msg?.message || msg;
  for (let i = 0; i < 8 && curr; i++) {
    const wrapped = curr.ephemeralMessage?.message || curr.viewOnceMessage?.message || curr.viewOnceMessageV2?.message || curr.viewOnceMessageV2Extension?.message || curr.documentWithCaptionMessage?.message;
    if (!wrapped) break;
    curr = wrapped;
  }
  return curr;
}

function detectMediaNode(rawMsg) {
  const msg = unwrapMessage(rawMsg);
  if (!msg || typeof msg !== 'object') return null;
  if (msg.imageMessage) return { kind: 'image', node: msg.imageMessage, type: 'image', ext: 'jpg', mime: msg.imageMessage.mimetype || 'image/jpeg' };
  if (msg.videoMessage) return { kind: 'video', node: msg.videoMessage, type: 'video', ext: 'mp4', mime: msg.videoMessage.mimetype || 'video/mp4' };
  if (msg.audioMessage) {
    const voice = Boolean(msg.audioMessage.ptt);
    return { kind: voice ? 'voice' : 'audio', node: msg.audioMessage, type: 'audio', ext: voice ? 'ogg' : 'mp3', mime: msg.audioMessage.mimetype || (voice ? 'audio/ogg' : 'audio/mpeg') };
  }
  if (msg.stickerMessage) return { kind: 'sticker', node: msg.stickerMessage, type: 'sticker', ext: 'webp', mime: msg.stickerMessage.mimetype || 'image/webp' };
  if (msg.documentMessage) {
    const doc = msg.documentMessage;
    const fileName = doc.fileName || 'file.bin';
    return { kind: 'document', node: doc, type: 'document', ext: fileName.includes('.') ? fileName.split('.').pop().toLowerCase() : 'bin', mime: doc.mimetype || 'application/octet-stream', fileName };
  }
  return null;
}

function getQuotedOrCurrentMedia(mek, m) {
  const quoted = m?.quoted || mek?.message?.extendedTextMessage?.contextInfo?.quotedMessage || m?.msg?.contextInfo?.quotedMessage || null;
  return (quoted && detectMediaNode(quoted)) || detectMediaNode(mek) || detectMediaNode(m) || null;
}

async function streamToBuffer(stream) {
  const chunks = [];
  for await (const chunk of stream) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  return Buffer.concat(chunks);
}

function extractUrl(text) {
  const found = String(text || '').match(/https?:\/\/[^\s"'<>\\]+/i);
  if (!found) return null;
  try {
    const u = new URL(found[0]);
    return ['http:', 'https:'].includes(u.protocol) ? u.href : null;
  } catch { return null; }
}

function publicUrl(value) {
  const url = extractUrl(value);
  if (!url) return null;
  const host = new URL(url).hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost') || host === '127.0.0.1' || host === '::1' || /^10\./.test(host) || /^192\.168\./.test(host) || /^172\.(1[6-9]|2\d|3[01])\./.test(host)) return null;
  return url;
}

function sanitizeFilename(name) {
  return String(name || 'file.bin').replace(/[^\w.\-]/g, '_').slice(0, 100) || 'file.bin';
}

// ---------- Permanent / long-lived providers only ----------

async function uploadCatbox(buffer, filename, mime) {
  const form = new FormData();
  form.append('reqtype', 'fileupload');
  form.append('fileToUpload', buffer, {
    filename: sanitizeFilename(filename),
    contentType: mime,
    knownLength: buffer.length,
  });
  const { data, status } = await http.post('https://catbox.moe/user/api.php', form, {
    headers: {
      ...form.getHeaders(),
      'User-Agent': UA,
      Accept: 'text/plain, */*',
      Origin: 'https://catbox.moe',
      Referer: 'https://catbox.moe/',
      'Sec-Fetch-Site': 'same-origin',
      'Sec-Fetch-Mode': 'cors',
    },
    maxRedirects: 5,
    validateStatus: () => true,
  });
  const text = typeof data === 'string' ? data.trim() : '';
  if (status < 200 || status >= 300 || !/^https:\/\/files\.catbox\.moe\/\S+$/i.test(text)) {
    throw new Error(`Catbox: HTTP ${status} - ${text.slice(0, 80) || 'empty response'}`);
  }
  return { url: text, host: 'Catbox (Permanent)' };
}

async function uploadPone(buffer, filename, mime) {
  const form = new FormData();
  form.append('files[]', buffer, {
    filename: sanitizeFilename(filename),
    contentType: mime,
    knownLength: buffer.length,
  });
  const { data, status } = await http.post('https://pone.rs/upload.php', form, {
    headers: {
      ...form.getHeaders(),
      Accept: 'application/json, text/plain, */*',
      Origin: 'https://pone.rs',
      Referer: 'https://pone.rs/',
      'User-Agent': UA,
    },
    maxRedirects: 5,
    validateStatus: () => true,
  });
  const url = publicUrl(data?.files?.[0]?.url || data?.url || data?.files?.[0]?.name);
  if (status < 200 || status >= 300 || !url) {
    throw new Error(`Pone.rs: HTTP ${status} - ${JSON.stringify(data || {}).slice(0, 120)}`);
  }
  return { url, host: 'Pone.rs (Permanent)' };
}

async function uploadPomf(buffer, filename, mime) {
  const form = new FormData();
  form.append('files[]', buffer, {
    filename: sanitizeFilename(filename),
    contentType: mime,
    knownLength: buffer.length,
  });
  const { data, status } = await http.post('https://pomf.lain.la/upload.php', form, {
    headers: { ...form.getHeaders(), Accept: 'application/json' },
    validateStatus: () => true,
  });
  const url = publicUrl(data?.files?.[0]?.url);
  if (status < 200 || status >= 300 || !url) throw new Error(`Pomf: HTTP ${status}`);
  return { url, host: 'Pomf (Permanent)' };
}

async function uploadZukox(buffer, filename, mime) {
  const endpoint = new URL('https://api.zukoxmd.my.id/api/v1/upload');
  endpoint.searchParams.set('filename', sanitizeFilename(filename));
  const { data, status } = await http.post(endpoint.href, buffer, {
    headers: { 'Content-Type': mime || 'application/octet-stream', Accept: 'application/json' },
    validateStatus: () => true,
  });
  const url = publicUrl(data?.url || data?.data?.url || data?.result?.url || data?.link || data?.data?.link);
  if (status < 200 || status >= 300 || !url) throw new Error(data?.error || `Zukox: HTTP ${status}`);
  return { url, host: 'Zukox API' };
}

async function uploadFileIo(buffer, filename, mime) {
  const form = new FormData();
  form.append('file', buffer, {
    filename: sanitizeFilename(filename),
    contentType: mime,
    knownLength: buffer.length,
  });
  const { data, status } = await http.post('https://file.io', form, {
    headers: { ...form.getHeaders(), Accept: 'application/json' },
    validateStatus: () => true,
  });
  const url = publicUrl(data?.link);
  if (status < 200 || status >= 300 || !url) throw new Error(`file.io: HTTP ${status}`);
  return { url, host: 'file.io (3 days)' };
}

// ---------- Upload orchestration ----------

async function uploadMedia(buffer, filename, mime) {
  if (!Buffer.isBuffer(buffer) || !buffer.length) throw new Error('Media download was empty.');
  if (buffer.length > MAX_SIZE_BYTES) throw new Error('File exceeds 100MB limit.');

  const errors = [];
  const providers = [
    ['Catbox', uploadCatbox],
    ['Pone.rs', uploadPone],
    ['Pomf', uploadPomf],
    ['Zukox', uploadZukox],
    ['file.io', uploadFileIo],
  ];

  for (const [name, fn] of providers) {
    try {
      const result = await fn(buffer, filename, mime);
      const u = new URL(result.url);
      if (!u.pathname || u.pathname === '/' || u.pathname === '/index.php') {
        throw new Error('provider returned homepage, not a file link');
      }
      return result;
    } catch (error) {
      errors.push(`${name}: ${String(error.message || error).slice(0, 100)}`);
    }
  }
  throw new Error(`All upload providers failed. ${errors.join(' | ')}`.slice(0, 450));
}

async function uploadQuotedMedia(mek, m) {
  const mediaInfo = getQuotedOrCurrentMedia(mek, m);
  if (!mediaInfo) throw new Error('Reply to an image, video, audio, sticker, or document first.');
  const stream = await downloadContentFromMessage(mediaInfo.node, mediaInfo.type);
  const buffer = await streamToBuffer(stream);
  const fileName = mediaInfo.fileName || `${mediaInfo.kind}_${Date.now()}.${mediaInfo.ext}`;
  const uploaded = await uploadMedia(buffer, fileName, mediaInfo.mime);
  return { ...uploaded, mediaInfo, sizeBytes: buffer.length };
}

// ---------- Commands ----------

cmd({
  pattern: 'url',
  alias: ['tourl', 'catbox', 'img2url', 'video2url', 'audio2url'],
  desc: 'Reply to media/file to get a public link',
  category: 'tools',
  filename: __filename,
}, async (conn, mek, m, ctx) => {
  try {
    const uploaded = await uploadQuotedMedia(mek, m);
    await ctx.reply(`*Media Link Ready*\n\n• *Host:* ${uploaded.host}\n• *Type:* ${uploaded.mediaInfo.kind}\n• *Size:* ${(uploaded.sizeBytes / 1024).toFixed(1)} KB\n• *URL:* ${uploaded.url}\n\n${FOOTER_TEXT}`);
  } catch (err) {
    console.error('[URL UPLOAD ERROR]', err.message);
    await ctx.reply(`Link nahi ban saka: ${String(err.message || err).slice(0, 350)}`);
  }
});

module.exports = { uploadMedia, uploadQuotedMedia, getQuotedOrCurrentMedia, detectMediaNode, extractUrl, MAX_SIZE_BYTES };
