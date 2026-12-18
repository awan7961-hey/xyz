// plugins/mf.js — MediaFire downloader (ONE file, whole system inside).
//
// Commands: .mf / .mediafire <MediaFire link>  →  any public file → document
//           .doomsday / .avenger               →  Avengers: Doomsday (2026) Hindi
//                                                Dubbed (HDTS 720p) from MediaFire → document
//
// Resolver chain (live-probed 2026-12-18):
//   1. OmegaTech /api/download/MediaFire?url=      → 200 + real downloadUrl (ready file)
//   2. OmegaTech /api/download/Mediafire?action=get&url=
//   3. Direct page scrape — the file page HTML carries a download*.mediafire.com link
//   + MediaFire API get_info (no key) for filename/size/ready state.
// NO key is needed anywhere here (OmegaTech, MediaFire API and the scrape are
// all keyless), so no key is stored in this file.
// NO links are ever sent to the user — the file itself is delivered as a document.
// A file MediaFire reports ready:"no" (still uploading/processing) fails honestly.

'use strict';

const axios = require('axios');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { cmd } = require('../cmd');
const api = require('../lib/movieApi');

let movieTools = null;
function getMovieTools() {
  if (!movieTools) {
    try { movieTools = require('./movie'); } catch (_) { movieTools = {}; }
  }
  return movieTools;
}

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';
const OMEGA1 = 'https://api.omegatech.app/api/download/MediaFire';
const OMEGA2 = 'https://api.omegatech.app/api/download/Mediafire';
const MF_API = 'https://www.mediafire.com/api/1.5/file/get_info.php';

const DIRECT_MAX_BYTES = 700 * 1048576; // ≤700 MB → one document, fastest path
const BIG_SPLIT_BYTES = 1536 * 1048576; // ≤1.5 GB → try compress first, then split
const WA_MAX_BYTES = 2 * 1024 * 1048576; // WhatsApp document limit

// Doomsday link (Zahid ne diya, 2026-12-18).
const DOOMSDAY_URL =
  'https://www.mediafire.com/file/hk6xvj5d0r8t1xg/Avengers_Doomsday_(2026)_Hindi_Dubbed_Movie_[Avengers_Doomsday_(2026)_Hindi_Dubbed_Movie_HDTS_Full_PC_HD_720p.mp4].mp4/file';
const DOOMSDAY_TITLE = 'Avengers: Doomsday (2026) — Hindi Dubbed (HDTS 720p)';

function fmtBytes(n) {
  if (!n) return '';
  const u = ['B', 'KB', 'MB', 'GB'];
  let v = Number(n);
  let i = 0;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i += 1; }
  return `${v.toFixed(v >= 100 ? 0 : 1)} ${u[i]}`;
}

function fmtDuration(s) {
  const m = Math.floor(s / 60);
  const sec = s % 60;
  return m > 0 ? `${m}m ${sec}s` : `${sec}s`;
}

function safeName(s) {
  return String(s || 'file')
    .replace(/[\\/:*?"<>|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
}

function extOf(filename) {
  const m = String(filename || '').match(/\.([A-Za-z0-9]{2,5})$/);
  return m ? m[1].toLowerCase() : '';
}

function mimeFor(filename, fallback) {
  if (fallback && /^(video|audio|application|image|text)\//.test(fallback)) return fallback;
  const map = {
    mp4: 'video/mp4', mkv: 'video/x-matroska', webm: 'video/webm', avi: 'video/x-msvideo',
    mov: 'video/quicktime', mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav',
    zip: 'application/zip', rar: 'application/vnd.rar', '7z': 'application/x-7z-compressed',
    pdf: 'application/pdf', apk: 'application/vnd.android.package-archive',
    jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', srt: 'text/plain',
  };
  return map[extOf(filename)] || 'application/octet-stream';
}

function isVideo(filename, mimetype) {
  return /^video\//.test(String(mimetype || '')) || ['mp4', 'mkv', 'webm', 'avi', 'mov'].includes(extOf(filename));
}

/** mediafire.com/file/<quickkey>/... → quickkey (or a bare quickkey). */
function extractQuickKey(input) {
  const s = String(input || '').trim();
  const m = s.match(/mediafire\.com\/file\/([A-Za-z0-9]+)/i);
  if (m) return m[1];
  if (/^[A-Za-z0-9]{6,24}$/.test(s)) return s;
  return null;
}

/** MediaFire public API, no key. Throws an honest error when the file is gone. */
async function getInfo(quickKey) {
  let res;
  try {
    res = await axios.get(MF_API, {
      params: { quick_key: quickKey, response_format: 'json' },
      timeout: 20000,
      headers: { 'User-Agent': UA },
    });
  } catch (e) {
    throw new Error(`MediaFire info check failed (${e.message}). Try again in a bit.`);
  }
  const info = res?.data?.response?.file_info;
  if (!info || res?.data?.response?.result !== 'Success') {
    throw new Error('File not found on MediaFire. The link may be wrong or the file removed.');
  }
  return {
    quickKey: info.quickkey,
    filename: info.filename || 'file',
    size: Number(info.size) || 0,
    ready: String(info.ready || 'no'),
    privacy: String(info.privacy || 'public'),
    passwordProtected: String(info.password_protected || 'no'),
    mimetype: info.mimetype || '',
    filetype: info.filetype || '',
  };
}

function findDownloadUrl(data) {
  if (!data) return null;
  if (typeof data === 'string') {
    const m = data.match(/https:\/\/download\d*\.mediafire\.com\/[^\s"'<>]+/i);
    return m ? m[0] : null;
  }
  const keys = ['downloadUrl', 'download_url', 'directUrl', 'direct_url', 'url', 'link'];
  for (const k of keys) {
    if (typeof data[k] === 'string' && /download\d*\.mediafire\.com/i.test(data[k])) return data[k];
  }
  for (const v of Object.values(data)) {
    if (v && typeof v === 'object') {
      const hit = findDownloadUrl(v);
      if (hit) return hit;
    }
  }
  return null;
}

async function omegaResolve(pageUrl, variant) {
  const base = variant === 2 ? OMEGA2 : OMEGA1;
  const params = variant === 2 ? { action: 'get', url: pageUrl } : { url: pageUrl };
  const res = await axios.get(base, { params, timeout: 30000, headers: { 'User-Agent': UA } });
  const url = findDownloadUrl(res?.data?.data || res?.data);
  if (!url) throw new Error('no download url in response');
  return url;
}

async function scrapeResolve(pageUrl) {
  const res = await axios.get(pageUrl, {
    timeout: 25000,
    headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml' },
    maxRedirects: 5,
  });
  const html = typeof res?.data === 'string' ? res.data : '';
  const m = html.match(/https:\/\/download\d*\.mediafire\.com\/[^"'\\\s<>]+/i);
  if (!m) throw new Error('no download link on the file page (file may not be ready yet)');
  return m[0];
}

/** Resolve a MediaFire page URL to a direct download URL. */
async function resolveDirect(pageUrl) {
  const errors = [];
  for (const variant of [1, 2]) {
    try {
      const url = await omegaResolve(pageUrl, variant);
      return { url, source: variant === 1 ? 'omegatech' : 'omegatech2' };
    } catch (e) { errors.push(`omegatech${variant === 2 ? '2' : ''}: ${e.message}`); }
  }
  try {
    const url = await scrapeResolve(pageUrl);
    return { url, source: 'scrape' };
  } catch (e) { errors.push(`scrape: ${e.message}`); }
  throw new Error(`MediaFire download link could not be resolved (${errors.join(' | ')}).`);
}

/**
 * Download a resolved MediaFire file to disk (parallel ranges) and send it as
 * a WhatsApp document. NEVER sends a link. Big videos are compressed first
 * (≤1.5 GB) then split into playable parts; other big files go as one document
 * up to WhatsApp's 2 GB limit. Temp files are deleted after sending.
 */
async function deliverFile(conn, m, ctx, { pageUrl, filename, size, mimetype, title }) {
  const jid = ctx.jid || ctx.from || m?.chat || m?.key?.remoteJid;
  const displayTitle = title || filename;
  const head = `📥 *${displayTitle}*${size ? ` · 📦 ${fmtBytes(size)}` : ''}`;
  const failMsg = (why) => `${head}\n\n${why}`;
  const reply = (text) => conn.sendMessage(jid, { text }, { quoted: m });

  if (size && size > WA_MAX_BYTES) {
    await reply(failMsg(`⚠️ This file is ${fmtBytes(size)} — larger than WhatsApp's 2 GB document limit, so the bot cannot send it.`));
    return { ok: false, reason: 'too-large' };
  }

  const status = await conn
    .sendMessage(jid, { text: `📥 *Downloading…*\n${head}\n\n⏳ Starting fast download…` }, { quoted: m })
    .catch(() => null);
  const edit = (text) =>
    (status?.key
      ? conn.sendMessage(jid, { text, edit: status.key }).catch(() => {})
      : Promise.resolve());

  let dl = null;
  let sendPath = null;
  let compPath = null;
  let partPaths = [];
  let sent = false;
  try {
    let lastEdit = 0;
    const first = await resolveDirect(pageUrl);
    const file = { directUrl: first.url, downloadUrl: first.url, streamUrl: first.url, size: size || 0 };

    dl = await api.downloadToFile(file, {
      onProgress: (p) => {
        if (Date.now() - lastEdit < 9000) return;
        lastEdit = Date.now();
        const pct = p.total ? Math.round((p.done / p.total) * 100) : 0;
        edit(
          `📥 *Downloading…*\n${head}\n\n${pct}% · ${fmtBytes(p.done)}${p.total ? ` / ${fmtBytes(p.total)}` : ''} · ⚡ ${((p.speed || 0) / 1048576).toFixed(1)} MB/s`
        );
      },
      refresh: async () => {
        try {
          const r = await resolveDirect(pageUrl);
          return { directUrl: r.url, downloadUrl: r.url, streamUrl: r.url, size: size || 0 };
        } catch (_) {
          return null;
        }
      },
    });
    if (dl.size > WA_MAX_BYTES) {
      await edit(failMsg(`⚠️ This file is ${fmtBytes(dl.size)} — larger than WhatsApp's 2 GB document limit.`));
      return { ok: false, reason: 'too-large' };
    }
    sendPath = dl.path;
    const mime = mimeFor(filename, mimetype);
    const baseName = safeName(filename.replace(/\.[A-Za-z0-9]{2,5}$/, ''));
    const ext = extOf(filename);
    const caption = (extra = '') =>
      `✅ *${displayTitle}*${size ? ` · 📦 ${fmtBytes(dl.size)}` : ''}${extra}\n⏱ Downloaded in ${fmtDuration(Math.max(1, Math.round(dl.ms / 1000)))} (⚡ ${(dl.speed / 1048576).toFixed(1)} MB/s)`;

    const sendDoc = async (docPath, name, cap) => {
      await conn.sendMessage(
        jid,
        { document: { url: docPath }, mimetype: mime, fileName: name, caption: cap },
        { quoted: m, mediaUploadTimeoutMs: 60 * 60_000 }
      );
    };

    if (dl.size <= DIRECT_MAX_BYTES) {
      await edit(`📤 *Uploading to WhatsApp…*\n${head}\n\n✅ Downloaded ${fmtBytes(dl.size)} in ${fmtDuration(Math.max(1, Math.round(dl.ms / 1000)))} (⚡ ${(dl.speed / 1048576).toFixed(1)} MB/s)\n⏳ Uploading the document, please wait…`);
      await sendDoc(sendPath, filename, caption());
      sent = true;
    } else if (!isVideo(filename, mimetype)) {
      // Non-video big file — ffmpeg cannot split it, WhatsApp takes up to 2 GB.
      await edit(`📤 *Uploading to WhatsApp…*\n${head}\n\n✅ Downloaded ${fmtBytes(dl.size)} — uploading the document, please wait…`);
      await sendDoc(sendPath, filename, caption());
      sent = true;
    } else {
      // Big video: compress first (≤1.5 GB), then split into playable parts.
      const tools = getMovieTools();
      if (dl.size <= BIG_SPLIT_BYTES && typeof tools.compressFile === 'function') {
        await edit(`🗜️ *Compressing…*\n${head}\n\nThe file is ${fmtBytes(dl.size)} — the bot is compressing it to fewer MBs (quality stays the same).`);
        compPath = path.join(api.TMP_DIR, `${Date.now()}-${Math.random().toString(36).slice(2, 8)}-compressed.${ext || 'mp4'}`);
        const comp = await tools.compressFile(dl.path, compPath).catch(() => ({ ok: false, size: 0 }));
        if (comp.ok && comp.size > 0 && comp.size < dl.size) {
          await fsp.rm(dl.path, { force: true }).catch(() => {});
          sendPath = compPath;
          compPath = null;
          dl = { ...dl, size: comp.size };
        } else {
          await fsp.rm(compPath, { force: true }).catch(() => {});
          compPath = null;
        }
      }
      if (dl.size <= DIRECT_MAX_BYTES) {
        await edit(`📤 *Uploading to WhatsApp…*\n${head}\n\n✅ Compressed to ${fmtBytes(dl.size)} — uploading the document, please wait…`);
        await sendDoc(sendPath, filename, caption());
        sent = true;
      } else if (typeof tools.splitFile === 'function' && typeof tools.getDuration === 'function') {
        const duration = await tools.getDuration(sendPath).catch(() => 0);
        const parts = duration > 0 ? await tools.splitFile(sendPath, dl.size, duration).catch(() => null) : null;
        if (parts && parts.length > 1) {
          partPaths = parts.map((p) => p.path || p);
          for (let i = 0; i < partPaths.length; i += 1) {
            await edit(`📤 *Uploading Part ${i + 1} of ${partPaths.length}…*\n${head}`);
            await sendDoc(partPaths[i], `${baseName} Part ${i + 1}.${ext || 'mp4'}`, caption(`\n📦 Part ${i + 1} of ${partPaths.length}`));
            await fsp.rm(partPaths[i], { force: true }).catch(() => {});
          }
          partPaths = [];
          sent = true;
        } else if (parts && parts.length === 1) {
          await sendDoc(parts[0].path || parts[0], filename, caption());
          await fsp.rm(parts[0].path || parts[0], { force: true }).catch(() => {});
          sent = true;
        }
        if (!sent) {
          // Split failed — send the whole file if WhatsApp allows it.
          await sendDoc(sendPath, filename, caption());
          sent = true;
        }
      } else {
        await sendDoc(sendPath, filename, caption());
        sent = true;
      }
    }
    return { ok: sent, size: dl.size };
  } catch (e) {
    await edit(failMsg(`❌ Download failed (${e.message || 'unknown error'}). Try again in a bit.`));
    return { ok: false, reason: e.message || 'download-failed' };
  } finally {
    await fsp.rm(dl?.path, { force: true }).catch(() => {});
    if (compPath) await fsp.rm(compPath, { force: true }).catch(() => {});
    for (const p of partPaths) await fsp.rm(p, { force: true }).catch(() => {});
  }
}

/** Shared pre-checks: private / password-protected / not-ready-yet. Returns info or null (after replying). */
async function checkedInfo(conn, m, ctx, pageUrl, title) {
  const jid = ctx.jid || ctx.from || m?.chat || m?.key?.remoteJid;
  const reply = (text) => conn.sendMessage(jid, { text }, { quoted: m });
  const key = extractQuickKey(pageUrl);
  const info = await getInfo(key);
  if (info.privacy && info.privacy !== 'public') {
    await reply(`❌ This MediaFire file is private. Only public files can be downloaded.`);
    return null;
  }
  if (info.passwordProtected === 'yes') {
    await reply(`❌ This MediaFire file is password protected. It cannot be downloaded.`);
    return null;
  }
  if (info.ready !== 'yes') {
    await reply(
      `📥 *${title || info.filename}*\n\n` +
      `⏳ This file is not ready on MediaFire yet (still uploading / processing). Please try again in a few minutes.`
    );
    return null;
  }
  return info;
}

const USAGE =
  `📥 *MEDIAFIRE DOWNLOADER*\n\n` +
  `Usage: *.mf <MediaFire link>*\n` +
  `Example: *.mf https://www.mediafire.com/file/abc123/myfile.zip/file*\n\n` +
  `The file is downloaded and sent to you as a document.`;

cmd(
  {
    pattern: 'mf',
    alias: ['mediafire'],
    desc: 'Download any MediaFire file and send it as a document',
    category: 'downloader',
    react: '📥',
    filename: __filename,
  },
  async (conn, mek, m, ctx = {}) => {
    const jid = ctx.jid || ctx.from || m?.chat || m?.key?.remoteJid;
    const raw = String(ctx.text || (ctx.args && ctx.args.join(' ')) || '').trim();
    const reply = (text) => conn.sendMessage(jid, { text }, { quoted: m });

    const urlMatch = raw.match(/https?:\/\/[^\s]*mediafire\.com\/[^\s]+/i);
    const url = urlMatch ? urlMatch[0] : raw;
    if (!url || !/mediafire\.com/i.test(url)) {
      await reply(USAGE);
      return;
    }

    const key = extractQuickKey(url);
    if (!key) {
      await reply('❌ That does not look like a MediaFire file link. Send a link like:\n*.mf https://www.mediafire.com/file/abc123/myfile.zip/file*');
      return;
    }

    try {
      const info = await checkedInfo(conn, m, ctx, url);
      if (!info) return;
      await deliverFile(conn, m, ctx, {
        pageUrl: url,
        filename: info.filename,
        size: info.size,
        mimetype: info.mimetype,
        title: info.filename,
      });
    } catch (e) {
      await reply(`❌ ${e.message || 'MediaFire download failed. Try again in a bit.'}`);
    }
  }
);

cmd(
  {
    pattern: 'doomsday',
    alias: ['avenger'],
    desc: 'Download Avengers: Doomsday (2026) Hindi Dubbed from MediaFire as a document',
    category: 'movies',
    react: '🎬',
    filename: __filename,
  },
  async (conn, mek, m, ctx = {}) => {
    const jid = ctx.jid || ctx.from || m?.chat || m?.key?.remoteJid;
    const reply = (text) => conn.sendMessage(jid, { text }, { quoted: m });

    try {
      const info = await checkedInfo(conn, m, ctx, DOOMSDAY_URL, DOOMSDAY_TITLE);
      if (!info) return;
      await deliverFile(conn, m, ctx, {
        pageUrl: DOOMSDAY_URL,
        filename: info.filename,
        size: info.size,
        mimetype: info.mimetype,
        title: DOOMSDAY_TITLE,
      });
    } catch (e) {
      await reply(`❌ ${e.message || 'Doomsday download failed. Try again in a bit.'}`);
    }
  }
);

module.exports = { extractQuickKey, getInfo, resolveDirect, deliverFile };
