// plugins/fzmovie.js — FZ Movies (search -> poster -> download as DOCUMENT)
// API: OmegaTech FZ Movie — https://api.omegatech.app/api/movie/Fzmovie
//   Search (live-verified 2026-12-05 by Zahid, re-checked 2026-12-15):
//     GET ?action=search&q=<name>&quality=hd&searchby=Name&category=All
//     -> { success, data: { query, count, results: [{ title, path, url, poster }] } }
//   NOTE (2026-12-15 17:47 PKT): the whole api.omegatech.app host returns
//   HTTP 503 "This service has been suspended by its owner" — the download
//   / info actions could NOT be probed live. They are implemented from the
//   search shape + tolerant parsing (action=download / action=info with
//   url=<movie page>), and the code degrades gracefully to the movie page
//   link when the API gives no file. Re-test live once the host is back.
//   Trailer uses yt-search (repo dependency) — independent of the API.
// Flow (same reply system as plugins/movie.js — lib reply sessions):
//   .fzmovie <name> [--quality hd|480p|720p|1080p] [--category <name>]
//     results list -> number -> details (poster + info)
//       1 Download (choose quality) -> file sent as a DOCUMENT
//       2 Trailer (YouTube)         3 Poster (full size)
// Category: 'movie' (Zahid asked for movie category).
'use strict';

const axios = require('axios');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { cmd, onReply } = require('../cmd');
const yts = require('yt-search');

const CAT = 'movies';
const FOOTER = '> 𝐏σєωяє∂ 𝐁у 𝐀ꪝ𝛂͜η̽ 𝐌ᴅ࿐🌹';
const FZ_API = 'https://api.omegatech.app/api/movie/Fzmovie';
const MAX_DOC_BYTES = 2 * 1024 * 1024 * 1024; // WhatsApp 2 GB document limit
const MAX_TRAILER_BYTES = 60 * 1024 * 1024;

const clean = (v, m = 100) =>
  String(v || '').replace(/[\\/:*?"<>|\r\n]/g, '').replace(/\s+/g, ' ').trim().slice(0, m) || 'movie';

const fmtBytes = (b) => {
  if (!b) return '';
  if (b >= 1024 ** 3) return `${(b / 1024 ** 3).toFixed(2)} GB`;
  return `${(b / 1024 ** 2).toFixed(0)} MB`;
};

// ─── FZ API ────────────────────────────────────────────────────────────────
async function fzSearch(query, { quality = 'hd', category = 'All' } = {}) {
  let data;
  try {
    ({ data } = await axios.get(FZ_API, {
      params: { action: 'search', q: query, quality, searchby: 'Name', category },
      timeout: 30000,
    }));
  } catch (e) {
    if (e.response?.status === 503) throw new Error('FZ Movie service is currently suspended. Please try again later.');
    throw new Error(`FZ Movie search failed (${e.response?.status || e.message})`);
  }
  if (typeof data === 'string' || !data) throw new Error('FZ Movie service returned an invalid response. Please try again later.');
  if (!data.success) throw new Error(data?.error || data?.message || 'FZ Movie search failed');
  const results = data?.data?.results || data?.results || [];
  return results.map((r) => ({
    title: r.title || 'Unknown',
    path: r.path || '',
    url: r.url || '',
    poster: r.poster || '',
  })).filter((r) => r.url);
}

// Download links for one movie page. Tolerant parse — the action/shape
// could not be verified live (host suspended). Tries info, then download.
async function fzFiles(pageUrl) {
  for (const action of ['download', 'info']) {
    try {
      const { data } = await axios.get(FZ_API, {
        params: { action, url: pageUrl },
        timeout: 30000,
      });
      if (typeof data === 'string' || !data?.success) continue;
      const d = data.data || data.result || data;
      const arr = d.files || d.links || d.downloads || d.qualities || (Array.isArray(d) ? d : []);
      const files = (Array.isArray(arr) ? arr : []).map((f) => ({
        quality: String(f.quality || f.resolution || f.format || f.label || 'HD'),
        size: Number(f.size || f.bytes || 0) || 0,
        url: f.url || f.downloadUrl || f.link || f.download || '',
      })).filter((f) => f.url);
      if (files.length) return { files, info: d };
      if (typeof d.url === 'string' && d.url) return { files: [{ quality: 'HD', size: 0, url: d.url }], info: d };
    } catch { /* try next action */ }
  }
  return { files: [], info: null };
}

// Stream a file to disk (no big RAM buffer), like plugins/movie.js deliver.
async function downloadToFile(fileUrl, destPath) {
  const res = await axios.get(fileUrl, {
    responseType: 'stream', timeout: 0, maxRedirects: 8,
    headers: { 'User-Agent': 'Mozilla/5.0', Referer: 'https://fzmovies.live/' },
  });
  if (res.status < 200 || res.status >= 300) throw new Error(`Download failed (HTTP ${res.status})`);
  const total = Number(res.headers['content-length']) || 0;
  if (total > MAX_DOC_BYTES) throw new Error(`File is ${fmtBytes(total)} — larger than the WhatsApp limit.`);
  await new Promise((resolve, reject) => {
    const w = fs.createWriteStream(destPath);
    let done = 0;
    res.data.on('data', (c) => { done += c.length; if (done > MAX_DOC_BYTES) { res.data.destroy(); reject(new Error('File is larger than the WhatsApp limit.')); } });
    res.data.on('error', reject);
    w.on('error', reject);
    w.on('finish', resolve);
    res.data.pipe(w);
  });
  return { path: destPath, size: fs.statSync(destPath).size };
}

// ─── Screens ───────────────────────────────────────────────────────────────
async function showResults(conn, m, ctx, { query, quality, category }) {
  const results = await fzSearch(query, { quality, category });
  if (!results.length) return ctx.reply(`❌ No movies found for *"${query}"*. Try another name.`);
  const rows = results.map((r, i) => `*${i + 1}.* 🎬 ${r.title}`);
  const text = `🎬 *FZ Movies — "${query}"*\n📄 ${results.length} result${results.length > 1 ? 's' : ''} · Quality: ${quality} · Category: ${category}\n\n${rows.join('\n')}\n\n💬 *Reply with a number* to open it.\n\n${FOOTER}`;
  await ctx.sendMenu({ text }, 'fzmovie:list', { results, query });
}

async function showDetails(conn, m, ctx, item) {
  const L = [`🎬 *${item.title}*`, '', `🔗 *Page:* ${item.url}`, '', '*Reply with a number:*', '*1.* 📥 Download (choose quality)', '*2.* 🎞 Trailer', '*3.* 🖼 Poster'];
  const caption = L.join('\n') + `\n\n${FOOTER}`;
  try {
    if (!item.poster) throw new Error('no poster');
    await ctx.sendMenu({ image: { url: item.poster }, caption }, 'fzmovie:detail', { item });
  } catch {
    await ctx.sendMenu({ text: caption }, 'fzmovie:detail', { item });
  }
}

async function chooseQuality(conn, m, ctx, item) {
  await ctx.reply(`🔎 *Finding download links for ${item.title}...*`);
  const { files } = await fzFiles(item.url);
  if (!files.length) {
    return ctx.reply(`📭 *No direct download file found for ${item.title}.*\n\n📥 Download it from the movie page:\n${item.url}\n\n${FOOTER}`);
  }
  if (files.length === 1) return deliver(conn, m, ctx, item, files[0]);
  const rows = files.map((f, i) => `*${i + 1}.* 🎞 *${f.quality}*${f.size ? ` · 📦 ${fmtBytes(f.size)}` : ''}${f.size > MAX_DOC_BYTES ? ' _(link only — too large)_' : ''}`);
  const text = `📥 *Choose quality*\n🎬 ${item.title}\n\n${rows.join('\n')}\n\n💬 Reply with a number. The file is sent as a document.\n\n${FOOTER}`;
  await ctx.sendMenu({ text }, 'fzmovie:quality', { item, files });
}

async function deliver(conn, m, ctx, item, file) {
  const fileName = `${clean(item.title, 80)} ${file.quality}.mp4`;
  const head = `🎬 *${item.title}*\n🎞 ${file.quality}${file.size ? ` · 📦 ${fmtBytes(file.size)}` : ''}`;
  if (file.size && file.size > MAX_DOC_BYTES) {
    return ctx.reply(`${head}\n\n⚠️ This file is too large for WhatsApp. Use the link:\n📥 ${file.url}\n\n${FOOTER}`);
  }
  const tmp = path.join(os.tmpdir(), `fzmovie_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.mp4`);
  const status = await conn.sendMessage(ctx.from, { text: `📥 *Downloading…*\n${head}\n\n⏳ Starting download…` }, { quoted: m }).catch(() => null);
  const edit = (t) => (status?.key ? conn.sendMessage(ctx.from, { text: t, edit: status.key }).catch(() => {}) : Promise.resolve());
  try {
    const dl = await downloadToFile(file.url, tmp);
    await edit(`📤 *Uploading to WhatsApp…*\n${head}\n\n✅ Downloaded ${fmtBytes(dl.size)} — uploading the document…`);
    await conn.sendMessage(ctx.from, {
      document: { url: dl.path }, mimetype: 'video/mp4', fileName,
      caption: `✅ ${head}\n\n${FOOTER}`,
    }, { quoted: m, mediaUploadTimeoutMs: 60 * 60_000 });
    await edit(`✅ *Sent!*\n${head}`);
  } catch (err) {
    console.error('[fzmovie] deliver failed:', err?.message || err);
    await edit(`${head}\n\n⚠️ Download failed (${String(err?.message || 'unknown error').slice(0, 150)}). Use the link:\n📥 ${file.url}\n\n${FOOTER}`);
  } finally {
    fs.promises.rm(tmp, { force: true }).catch(() => {});
  }
}

async function sendTrailer(conn, m, ctx, item) {
  let v = null;
  try {
    const res = await yts(`${item.title} official trailer`);
    v = res?.videos?.[0];
  } catch { /* fall through */ }
  if (!v?.url) return ctx.reply(`🎞 No trailer found for *${item.title}*.`);
  try {
    await conn.sendMessage(ctx.from, { video: { url: v.url }, mimetype: 'video/mp4', caption: `🎞 *${item.title}* — Trailer\n\n${FOOTER}` }, { quoted: m });
  } catch {
    await ctx.reply(`🎞 *${item.title}* — Trailer:\n${v.url}`);
  }
}

// ─── Reply handlers ────────────────────────────────────────────────────────
onReply('fzmovie:list', async (conn, mek, m, ctx, sel) => {
  const item = sel.num && sel.data.results[sel.num - 1];
  if (!item) { await ctx.reply(`⚠️ Reply with a number from 1 to ${sel.data.results.length}.`); return false; }
  return showDetails(conn, m, ctx, item);
});

onReply('fzmovie:detail', async (conn, mek, m, ctx, sel) => {
  const { item } = sel.data;
  if (sel.num === 1) return chooseQuality(conn, m, ctx, item);
  if (sel.num === 2) return sendTrailer(conn, m, ctx, item);
  if (sel.num === 3) {
    if (!item.poster) return ctx.reply('🖼 No poster available.');
    await conn.sendMessage(ctx.from, { image: { url: item.poster }, caption: `🖼 *${item.title}* — Poster` }, { quoted: m }).catch(() => ctx.reply(item.poster));
    return;
  }
  await ctx.reply('⚠️ Reply 1, 2 or 3.');
  return false;
});

onReply('fzmovie:quality', async (conn, mek, m, ctx, sel) => {
  const file = sel.num && sel.data.files[sel.num - 1];
  if (!file) { await ctx.reply(`⚠️ Reply with a number from 1 to ${sel.data.files.length}.`); return false; }
  return deliver(conn, m, ctx, sel.data.item, file);
});

// ─── Commands ────────────────────────────────────────────────────────────
function parseFlags(q) {
  const quality = (q.match(/--quality\s+(\S+)/i)?.[1] || 'hd').toLowerCase();
  const category = q.match(/--category\s+(\S+)/i)?.[1] || 'All';
  const query = q.replace(/--quality\s+\S+/gi, '').replace(/--category\s+\S+/gi, '').trim();
  return { query, quality, category };
}

cmd(
  {
    pattern: 'fzmovie',
    desc: 'Search & download movies from FZ Movies',
    category: CAT,
    filename: __filename,
  },
  async (conn, mek, m, ctx) => {
    const q = (ctx.q || '').trim();
    if (!q) {
      return ctx.reply(`🎬 *FZ Movies*\n\n• *.fzmovie <name>* — search a movie\n• *.fzmovie <name> --quality 720p* — filter quality (hd / 480p / 720p / 1080p)\n• *.fzmovie <name> --category Bollywood* — filter category\n• *.fzinfo <movie page url>* — open details directly\n\n*How it works:* reply to the bot's message with a number.\nResults → details (poster) → 1 Download · 2 Trailer · 3 Poster.\n\n${FOOTER}`);
    }
    const { query, quality, category } = parseFlags(q);
    if (!query) return ctx.reply('❌ Please give a movie name. Example: .fzmovie Hulk');
    try {
      await showResults(conn, m, ctx, { query: query.slice(0, 80), quality, category });
    } catch (e) {
      await ctx.reply(`❌ ${e.message}`);
      return false;
    }
  }
);

cmd(
  {
    pattern: 'fzinfo',
    desc: 'Open an FZ movie by its page URL',
    category: CAT,
    filename: __filename,
  },
  async (conn, mek, m, ctx) => {
    const url = (ctx.q || '').match(/https?:\/\/\S+/i)?.[0] || '';
    if (!url) return ctx.usage('fzinfo https://fzmovies.live/movie-Hulk--hmp4.htm');
    try {
      await showDetails(conn, m, ctx, { title: url.split('/').pop().replace(/movie-|\.htm/gi, '').replace(/--/g, ' ').replace(/-/g, ' ').trim() || 'FZ Movie', url, poster: '' });
    } catch (e) {
      await ctx.reply(`❌ ${e.message}`);
      return false;
    }
  }
);

module.exports = { fzSearch, fzFiles, parseFlags };
