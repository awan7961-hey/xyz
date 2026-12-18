// plugins/fzmovie.js — FZ Movies (search -> poster -> download as DOCUMENT)
// API: OmegaTech FZ Movie — https://api.omegatech.app/api/movie/Fzmovie
//   Search (live-verified 2026-12-05 by Zahid, re-checked 2026-12-15):
//     GET ?action=search&q=<name>&quality=hd&searchby=Name&category=All
//     -> { success, data: { query, count, results: [{ title, path, url, poster }] } }
//   STATUS 2026-12-18: fzmovies.live is BACK (HTTP 200 — it was Cloudflare
//   502 on 2026-12-16/17). Movie search WORKS again (live-verified: hulk 9,
//   avengers Hollywood 18, Pathaan Bollywood 1). BUT the OmegaTech download
//   action is DEAD: action=download -> HTTP 500 "no direct links", and
//   action=info -> HTTP 400 "unknown action" (verified live 2026-12-18).
//   So downloading goes through the SITE ITSELF (scrape, one session — the
//   keys expire in seconds, so no delay between steps):
//     movie page -> download1.php?downloadoptionskey=..&pt=.. (per quality:
//       [HD Quality] / [Standard Quality]) -> download.php?downloadkey=..
//       -> dlink.php?id=..&sn=<host> -> direct file URL on the sn host.
//   LIVE-VERIFIED 2026-12-18: Hulk 720p .mkv, 812 MB, real EBML bytes
//   (HTTP 206, video/x-matroska), ~1.6 MB/s. Files are .mkv (not mp4) —
//   the document keeps the real extension + mimetype.
//   REAL SEARCH PARAMS (from the live site, 2026-12-18):
//     category: All | Bollywood | Hollywood | DHollywood (DHollywood =
//       dubbed Hollywood). searchby: Name | Director | Starcast.
//     (The API also accepts searchby=Producer, but the site has no such
//     filter — its results are loose name matches.)
//   SERIES — full episode download, LIVE-VERIFIED 2026-12-18 (Breaking Bad):
//     search ?action=search&q=<name>&ftype=2
//       -> results [{ title, path }] — NO url field, only path.
//     detail ?action=detail&path=<series path>  (url= FAILS with 500)
//       -> { title, path, poster, seasons: [{ title, path, season }] }
//     season ?action=season&path=<season path>
//       -> { count, episodes: [{ fileid, episode: "S01E01", title,
//          ftypes: { mp4: "2", webm: "3" } }], base: "https://fztvseries.live" }
//     resolve ?action=resolve&fileid=<id>&ftype=2
//       -> { title, size: "153 MB", filename, downloadUrl, mirrors: [4] }
//     The .cyou mirror hosts drop connections from THIS VM (HTTP 000) —
//     that does not prove the bot on Heroku cannot fetch them; the bot
//     tries the mirrors in order. FALLBACK: OmegaTech Seriesloaded —
//     search ?action=search&q=<name> -> posts [{ id, title, slug, link }];
//     resolve ?action=resolve&url=<post link> -> episodes with direct
//     Waffi .mkv files (verified live: Breaking Bad S05E01, 192.2 MB).
//   Flow: .fzseries <name> -> results -> seasons -> episodes -> document.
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
const FZ_SERIES_API = 'https://api.omegatech.app/api/movie/Fzmovie-series';
const FZ_SERIES_SITE = 'https://fztvseries.live';
const SL_API = 'https://api.omegatech.app/api/movie/Seriesloaded';
const FZ_SITE = 'https://fzmovies.live';
const FZ_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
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
async function fzSearch(query, { quality = 'hd', category = 'All', searchby = 'Name' } = {}) {
  let data;
  try {
    ({ data } = await axios.get(FZ_API, {
      params: { action: 'search', q: query, quality, searchby, category },
      timeout: 30000,
    }));
  } catch (e) {
    if (e.response?.status === 503) throw new Error('FZ Movie service is currently suspended. Please try again later.');
    if (e.response?.status === 500) throw new Error('FZ Movies site is down right now (fzmovies.live is not loading), so movie search is unavailable. Try .fzseries for TV series instead.');
    throw new Error(`FZ Movie search failed (${e.response?.status || e.message})`);
  }
  if (typeof data === 'string' || !data) throw new Error('FZ Movie service returned an invalid response. Please try again later.');
  if (!data.success) {
    if (data?.error === 'search failed') throw new Error('FZ Movies site is down right now (fzmovies.live is not loading), so movie search is unavailable. Try .fzseries for TV series instead.');
    throw new Error(data?.error || data?.message || 'FZ Movie search failed');
  }
  const results = data?.data?.results || data?.results || [];
  return results.map((r) => ({
    title: r.title || 'Unknown',
    path: r.path || '',
    url: r.url || '',
    poster: r.poster || '',
  })).filter((r) => r.url);
}

// ─── FZ Series API (WORKING, probed live 2026-12-18) ─────────────────────
// Chain (all verified live 2026-12-18, Breaking Bad):
//   search ?action=search&q=<name>&ftype=2
//     -> results [{ title, path }] — NOTE: NO url field anymore, only path
//        (e.g. "subfolder-Breaking%20Bad.htm"). The page URL is built as
//        FZ_SERIES_SITE + '/' + path. The old code filtered on r.url, so
//        it dropped EVERY result — that is why .fzseries found nothing.
//   detail ?action=detail&path=<series path>
//     -> { title, path, poster, seasons: [{ title, path, season }] }
//     NOTE: detail with url=<full page URL> FAILS (HTTP 500 "ng detail
//     failed (404)") — the API wants path=, not url=. The Dec-16 note
//     that detail returns seasons: [] was wrong for the same reason.
//   season ?action=season&path=<season path>
//     -> { count, episodes: [{ fileid, episode: "S01E01", title,
//        ftypes: { mp4: "2", webm: "3" } }], base: "https://fztvseries.live" }
//   resolve ?action=resolve&fileid=<id>&ftype=2
//     -> { title, size: "153 MB", filename, downloadUrl, mirrors: [4 urls] }
//   The mirror hosts (.cyou) drop connections from THIS VM (HTTP 000) —
//   that does NOT prove the bot on Heroku cannot fetch them (datacenter
//   IPs are blocked here, not there). The bot tries the mirrors in order.
//   Fallback when FZ fails: OmegaTech Seriesloaded (see below).
/** Search TV series. Returns [{ title, path, url }] (no poster in search). */
async function fzSeriesSearch(query) {
  let data;
  try {
    ({ data } = await axios.get(FZ_SERIES_API, {
      params: { action: 'search', q: query, ftype: 2 },
      timeout: 30000,
    }));
  } catch (e) {
    throw new Error(`FZ Series search failed (${e.response?.status || e.message})`);
  }
  if (typeof data === 'string' || !data) throw new Error('FZ Series service returned an invalid response. Please try again later.');
  if (!data.success) throw new Error(data?.error || data?.message || 'FZ Series search failed');
  const results = data?.data?.results || data?.results || [];
  return results.map((r) => ({
    title: r.title || 'Unknown',
    path: r.path || '',
    url: r.url || (r.path ? `${FZ_SERIES_SITE}/${r.path}` : ''),
    poster: r.poster || '',
  })).filter((r) => r.path || r.url);
}

/** Series details (title, poster, seasons). Takes the series PATH, not a URL. */
async function fzSeriesDetail(seriesPath) {
  let data;
  try {
    ({ data } = await axios.get(FZ_SERIES_API, {
      params: { action: 'detail', path: seriesPath },
      timeout: 30000,
    }));
  } catch (e) {
    throw new Error(`FZ Series details failed (${e.response?.status || e.message})`);
  }
  if (typeof data === 'string' || !data?.success || !data.data) throw new Error(data?.error || 'FZ Series details failed');
  const d = data.data;
  return {
    title: d.title || 'Unknown',
    path: d.path || seriesPath,
    url: d.url || `${FZ_SERIES_SITE}/${d.path || seriesPath}`,
    poster: d.poster || '',
    seasons: (d.seasons || []).map((s) => ({ title: s.title || `Season ${s.season || ''}`, path: s.path || '', season: s.season || '' })),
  };
}

/** One season's episodes. Returns [{ fileid, episode, title, ftypes }]. */
async function fzSeriesSeason(seasonPath) {
  let data;
  try {
    ({ data } = await axios.get(FZ_SERIES_API, {
      params: { action: 'season', path: seasonPath },
      timeout: 30000,
    }));
  } catch (e) {
    throw new Error(`FZ Series season failed (${e.response?.status || e.message})`);
  }
  if (typeof data === 'string' || !data?.success || !data.data) throw new Error(data?.error || 'FZ Series season failed');
  const eps = data.data.episodes || [];
  return eps.map((e) => ({
    fileid: String(e.fileid || ''),
    episode: e.episode || '',
    title: e.title || e.label || '',
    ftypes: e.ftypes || { mp4: '2' },
  })).filter((e) => e.fileid);
}

/** Resolve one episode to its direct file URL + mirrors. */
async function fzSeriesResolve(fileid, ftype = 2) {
  let data;
  try {
    ({ data } = await axios.get(FZ_SERIES_API, {
      params: { action: 'resolve', fileid, ftype },
      timeout: 45000,
    }));
  } catch (e) {
    throw new Error(`FZ Series download failed (${e.response?.status || e.message})`);
  }
  if (typeof data === 'string' || !data?.success || !data.data) throw new Error(data?.error || 'FZ Series download failed');
  const d = data.data;
  const urls = [d.downloadUrl, ...(d.mirrors || [])].filter(Boolean);
  if (!urls.length) throw new Error('FZ Series gave no download link for this episode.');
  return { title: d.title || '', size: parseSizeText(d.size || ''), sizeText: d.size || '', filename: d.filename || '', urls };
}

/** Parse "153 MB" / "1.2 GB" / "192.2 MB" (anywhere in a string) to bytes. */
function parseSizeText(s) {
  const m = String(s || '').match(/([\d.]+)\s*(MB|GB)/i);
  if (!m) return 0;
  const n = parseFloat(m[1]) || 0;
  return Math.round(n * (m[2].toUpperCase() === 'GB' ? 1024 ** 3 : 1024 ** 2));
}

// ─── Seriesloaded fallback (OmegaTech) ────────────────────────────────────
// Used when the FZ chain fails. Verified live 2026-12-18 (Breaking Bad):
//   search ?action=search&q=<name> -> { data: { posts: [{ id, title, slug, link }] } }
//   resolve ?action=resolve&url=<post link> (or &id=<id>)
//     -> { data: { episodeCount, primary, episodes: [{ index, label:
//        "Download EPISODE 1 192.2 MB", token, downloadPage,
//        files: [waffi .mkv URL], primary }] } }
//   Files are direct Waffi links (.mkv) — no proxy, no token needed.
async function seriesloadedSearch(query) {
  let data;
  try {
    ({ data } = await axios.get(SL_API, { params: { action: 'search', q: query }, timeout: 30000 }));
  } catch (e) {
    throw new Error(`Seriesloaded search failed (${e.response?.status || e.message})`);
  }
  if (typeof data === 'string' || !data?.success) throw new Error(data?.error || 'Seriesloaded search failed');
  const posts = data?.data?.posts || [];
  return posts.map((p) => ({ title: p.title || 'Unknown', id: p.id, slug: p.slug || '', url: p.link || '', source: 'sl' }));
}

/** Resolve one Seriesloaded post to its episodes (direct .mkv files). */
async function seriesloadedResolve(post) {
  let data;
  try {
    ({ data } = await axios.get(SL_API, {
      params: { action: 'resolve', ...(post.url ? { url: post.url } : { id: post.id }) },
      timeout: 45000,
    }));
  } catch (e) {
    throw new Error(`Seriesloaded resolve failed (${e.response?.status || e.message})`);
  }
  if (typeof data === 'string' || !data?.success || !data.data) throw new Error(data?.error || 'Seriesloaded resolve failed');
  const eps = data.data.episodes || [];
  return eps.map((e, i) => {
    const url = (e.files && e.files[0]) || e.primary || '';
    return { fileid: String(e.token || i), episode: `E${i + 1}`, title: e.label || `Episode ${i + 1}`, urls: url ? [url] : [], size: parseSizeText(e.label || ''), sizeText: '' };
  }).filter((e) => e.urls.length);
}

// ─── FZ download via the site itself (scrape) ───────────────────────────
// The OmegaTech download action is dead (HTTP 500 "no direct links").
// Chain — one session, no delay between steps (keys expire in seconds):
//   movie page -> download1.php?downloadoptionskey=..&pt=.. (per quality)
//   -> download.php?downloadkey=.. -> dlink.php?id=..&sn=<host>
//   -> direct file URL on the sn host (https://<host>/res/...mkv?fromwebsite).
function parseFzSize(text) {
  // The page writes "File Size: <textcolor2>812 MB</textcolor2>" — strip
  // tags before matching, or the number is never found.
  const plain = String(text || '').replace(/<[^>]*>/g, ' ');
  const m = plain.match(/File Size:\s*([\d.]+)\s*(MB|GB)/i);
  if (!m) return { size: 0, text: '' };
  const n = parseFloat(m[1]) || 0;
  return { size: Math.round(n * (m[2].toUpperCase() === 'GB' ? 1024 ** 3 : 1024 ** 2)), text: `${m[1]} ${m[2]}` };
}

function fzExtMime(url) {
  const ext = String(url || '').split('?')[0].split('.').pop().toLowerCase();
  if (ext === 'mkv') return { ext: 'mkv', mime: 'video/x-matroska' };
  if (ext === 'mp4') return { ext: 'mp4', mime: 'video/mp4' };
  if (ext === '3gp') return { ext: '3gp', mime: 'video/3gpp' };
  if (ext === 'avi') return { ext: 'avi', mime: 'video/x-msvideo' };
  return { ext: ext || 'mp4', mime: 'video/mp4' };
}

/** GET a page, carrying cookies forward (returns { html, cookie }). */
async function fzGet(url, cookie, referer) {
  const res = await axios.get(url, {
    timeout: 30000, maxRedirects: 5,
    headers: { 'User-Agent': FZ_UA, Referer: referer || `${FZ_SITE}/`, ...(cookie ? { Cookie: cookie } : {}) },
  });
  let next = cookie || '';
  const set = res.headers?.['set-cookie'];
  if (Array.isArray(set) && set.length) {
    const jar = new Map();
    for (const part of next.split(';')) { const p = part.trim(); if (p) jar.set(p.split('=')[0], p); }
    for (const c of set) { const p = String(c).split(';')[0].trim(); if (p) jar.set(p.split('=')[0], p); }
    next = [...jar.values()].join('; ');
  }
  return { html: String(res.data || ''), cookie: next };
}

/** [HD Quality] / [Standard Quality] -> their download1.php links. */
function fzQualityLinks(html) {
  const out = [];
  const re = /\[([A-Za-z ]+Quality)\][\s\S]{0,900}?download1\.php\?downloadoptionskey=([0-9A-Za-z\-]+)(&pt=[^"'&]*)?/g;
  let m;
  while ((m = re.exec(html))) {
    const label = m[1].trim();
    if (out.some((o) => o.label === label)) continue;
    out.push({ label, url: `download1.php?downloadoptionskey=${m[2]}${m[3] || ''}` });
  }
  return out;
}

/** Resolve ONE quality label to its direct file URL (uses the live session). */
async function fzResolveQuality(pageUrl, cookie, link) {
  let ck = cookie;
  const dl1 = await fzGet(`${FZ_SITE}/${link.url}`, ck, pageUrl);
  ck = dl1.cookie;
  const keyM = dl1.html.match(/download\.php\?downloadkey=([0-9A-Za-z\-]+)/);
  if (!keyM) throw new Error('Download key not found (the link may have expired).');
  const dlpUrl = `${FZ_SITE}/download.php?downloadkey=${keyM[1]}`;
  const dlp = await fzGet(dlpUrl, ck, `${FZ_SITE}/${link.url}`);
  ck = dlp.cookie;
  const { size, text: sizeText } = parseFzSize(dlp.html);
  const dlinkM = dlp.html.match(/dlink\.php\?id=([^"'\s&]+)[^"']*?sn=([^"'\s&]+)/);
  if (!dlinkM) throw new Error('File link not found on the download page.');
  const dlinkUrl = encodeURI(`${FZ_SITE}/dlink.php?id=${dlinkM[1]}&sn=${dlinkM[2]}`);
  const dlink = await fzGet(dlinkUrl, ck, dlpUrl);
  // NOTE: the page also has an "alternate link" with an EMPTY host
  // (https:///res/...mkv) — require a real host before /res/, or the bot
  // would try to download from a broken URL.
  const fileM = dlink.html.match(/https:\/\/[A-Za-z0-9.-]+\/res\/[^"']+?\.(mkv|mp4|avi|3gp)\?fromwebsite/);
  if (!fileM) throw new Error('Direct file link not found.');
  const url = encodeURI(fileM[0]);
  const { ext, mime } = fzExtMime(url);
  return { url, size, sizeText, ext, mime };
}

// Download links for one movie page (scraped from the site, per quality).
async function fzFiles(pageUrl) {
  let cookie = '';
  const page = await fzGet(pageUrl, cookie, `${FZ_SITE}/`);
  cookie = page.cookie;
  const links = fzQualityLinks(page.html);
  if (!links.length) return { files: [], info: null };
  const files = [];
  for (const link of links) {
    try {
      const one = await fzResolveQuality(pageUrl, cookie, link);
      files.push({ quality: link.label, size: one.size, sizeText: one.sizeText, url: one.url, ext: one.ext, mime: one.mime });
    } catch (e) {
      console.error('[fzmovie] quality resolve fail:', link.label, '-', e.message);
    }
  }
  return { files, info: null };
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
async function showResults(conn, m, ctx, { query, quality, category, searchby }) {
  const results = await fzSearch(query, { quality, category, searchby });
  if (!results.length) return ctx.reply(`❌ No movies found for *"${query}"*. Try another name.`);
  const rows = results.map((r, i) => `*${i + 1}.* 🎬 ${r.title}`);
  const text = `🎬 *FZ Movies — "${query}"*\n📄 ${results.length} result${results.length > 1 ? 's' : ''} · Quality: ${quality} · Category: ${category} · By: ${searchby}\n\n${rows.join('\n')}\n\n💬 *Reply with a number* to open it.\n\n${FOOTER}`;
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
  const rows = files.map((f, i) => `*${i + 1}.* 🎞 *${f.quality}*${f.sizeText ? ` · 📦 ${f.sizeText}` : f.size ? ` · 📦 ${fmtBytes(f.size)}` : ''}${f.ext && f.ext !== 'mp4' ? ` · ${f.ext.toUpperCase()}` : ''}${f.size > MAX_DOC_BYTES ? ' _(link only — too large)_' : ''}`);
  const text = `📥 *Choose quality*\n🎬 ${item.title}\n\n${rows.join('\n')}\n\n💬 Reply with a number. The file is sent as a document.\n\n${FOOTER}`;
  await ctx.sendMenu({ text }, 'fzmovie:quality', { item, files });
}

async function deliver(conn, m, ctx, item, file) {
  const ext = file.ext || 'mp4';
  const mime = file.mime || 'video/mp4';
  const fileName = `${clean(item.title, 80)} ${file.quality}.${ext}`;
  const head = `🎬 *${item.title}*\n🎞 ${file.quality}${file.sizeText ? ` · 📦 ${file.sizeText}` : file.size ? ` · 📦 ${fmtBytes(file.size)}` : ''}`;
  if (file.size && file.size > MAX_DOC_BYTES) {
    return ctx.reply(`${head}\n\n⚠️ This file is too large for WhatsApp. Use the link:\n📥 ${file.url}\n\n${FOOTER}`);
  }
  const tmp = path.join(os.tmpdir(), `fzmovie_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`);
  const status = await conn.sendMessage(ctx.from, { text: `📥 *Downloading…*\n${head}\n\n⏳ Starting download…` }, { quoted: m }).catch(() => null);
  const edit = (t) => (status?.key ? conn.sendMessage(ctx.from, { text: t, edit: status.key }).catch(() => {}) : Promise.resolve());
  // Try each mirror in order (file.urls, else the single file.url).
  const urls = file.urls?.length ? file.urls : [file.url];
  try {
    let dl = null;
    let lastErr = null;
    for (let i = 0; i < urls.length; i++) {
      try {
        if (i > 0) { await fs.promises.rm(tmp, { force: true }).catch(() => {}); await edit(`📥 *Downloading…*\n${head}\n\n⏳ Mirror ${i + 1} of ${urls.length}…`); }
        dl = await downloadToFile(urls[i], tmp);
        break;
      } catch (e) { lastErr = e; console.error('[fzmovie] mirror failed:', urls[i]?.slice(0, 60), '-', e.message); }
    }
    if (!dl) throw lastErr || new Error('Download failed');
    await edit(`📤 *Uploading to WhatsApp…*\n${head}\n\n✅ Downloaded ${fmtBytes(dl.size)} — uploading the document…`);
    await conn.sendMessage(ctx.from, {
      document: { url: dl.path }, mimetype: mime, fileName,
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

// ─── Series screens ──────────────────────────────────────────────────────
async function showSeriesResults(conn, m, ctx, { query }) {
  let results = [];
  let source = 'fz';
  try { results = await fzSeriesSearch(query); } catch (e) { console.error('[fzseries] FZ search failed, trying Seriesloaded:', e.message); }
  if (!results.length) {
    try { results = await seriesloadedSearch(query); source = 'sl'; } catch (e) { console.error('[fzseries] Seriesloaded search failed:', e.message); }
  }
  if (!results.length) return ctx.reply(`❌ No series found for *"${query}"*. Try another name.`);
  const rows = results.map((r, i) => `*${i + 1}.* 📺 ${r.title}`);
  const text = `📺 *FZ TV Series — "${query}"*\n📄 ${results.length} result${results.length > 1 ? 's' : ''} · ${source === 'sl' ? 'Seriesloaded' : 'fztvseries.live'}\n\n${rows.join('\n')}\n\n💬 *Reply with a number* to open it.\n\n${FOOTER}`;
  await ctx.sendMenu({ text }, 'fzseries:list', { results, query });
}

async function showSeriesDetails(conn, m, ctx, item) {
  // Seriesloaded result: no seasons step — the post resolves straight to episodes.
  if (item.source === 'sl') {
    let eps = [];
    try { eps = await seriesloadedResolve(item); } catch (e) { return ctx.reply(`❌ ${e.message}`); }
    if (!eps.length) return ctx.reply(`❌ No episodes found for *${item.title}*.`);
    return showSeriesEpisodes(conn, m, ctx, item, null, eps);
  }
  let detail = item;
  try { detail = await fzSeriesDetail(item.path || item.url); } catch (e) {
    // FZ detail failed — try Seriesloaded for the same title.
    console.error('[fzseries] FZ detail failed, trying Seriesloaded:', e.message);
    try {
      const sl = await seriesloadedSearch(item.title);
      if (!sl.length) throw new Error('No series found');
      return showSeriesDetails(conn, m, ctx, sl[0]);
    } catch { return ctx.reply(`❌ Could not open *${item.title}*. Try another series.`); }
  }
  detail.source = 'fz';
  const seasons = detail.seasons || [];
  if (!seasons.length) return ctx.reply(`❌ No seasons listed for *${detail.title}*.`);
  const L = [`📺 *${detail.title}*`, '', '*Reply with a number to pick a season:*', ...seasons.map((s, i) => `*${i + 1}.* 📺 ${s.title}`), `*${seasons.length + 1}.* 🖼 Poster`];
  const caption = L.join('\n') + `\n\n${FOOTER}`;
  try {
    if (!detail.poster) throw new Error('no poster');
    await ctx.sendMenu({ image: { url: detail.poster }, caption }, 'fzseries:detail', { item: detail });
  } catch {
    await ctx.sendMenu({ text: caption }, 'fzseries:detail', { item: detail });
  }
}

async function showSeasonEpisodes(conn, m, ctx, item, season) {
  let eps = [];
  try { eps = await fzSeriesSeason(season.path); } catch (e) { return ctx.reply(`❌ ${e.message}`); }
  if (!eps.length) return ctx.reply(`❌ No episodes found for *${item.title}* — ${season.title}.`);
  return showSeriesEpisodes(conn, m, ctx, item, season, eps);
}

async function showSeriesEpisodes(conn, m, ctx, item, season, episodes) {
  const head = season ? `📺 *${item.title}* — ${season.title}` : `📺 *${item.title}*`;
  const rows = episodes.map((e, i) => `*${i + 1}.* 🎬 ${e.episode ? `${e.episode} — ` : ''}${e.title}${e.sizeText ? ` · 📦 ${e.sizeText}` : e.size ? ` · 📦 ${fmtBytes(e.size)}` : ''}`);
  const text = `${head}\n📄 ${episodes.length} episode${episodes.length > 1 ? 's' : ''}\n\n${rows.join('\n')}\n\n💬 *Reply with a number* to download that episode as a document.\n\n${FOOTER}`;
  await ctx.sendMenu({ text }, 'fzseries:episodes', { item, season, episodes });
}

/** Download one episode as a document. FZ resolve first, Seriesloaded fallback. */
async function deliverSeriesEpisode(conn, m, ctx, item, season, ep) {
  const epNum = Number(String(ep.episode || '').match(/E(\d+)/i)?.[1] || 0) || 0;
  const title = `${item.title}${ep.episode ? ` ${ep.episode}` : ''}${ep.title && ep.title !== ep.episode ? ` — ${ep.title}` : ''}`;
  // FZ path (episodes came from the FZ season call).
  if (item.source !== 'sl' && ep.fileid) {
    try {
      const r = await fzSeriesResolve(ep.fileid, 2);
      const { ext, mime } = fzExtMime(r.filename || r.urls[0] || '');
      return deliver(conn, m, ctx, { title }, { quality: 'MP4', size: r.size, sizeText: r.sizeText, urls: r.urls, ext, mime });
    } catch (e) { console.error('[fzseries] FZ resolve failed, trying Seriesloaded:', e.message); }
  }
  // Seriesloaded fallback (also the path for SL-sourced episodes).
  try {
    const posts = await seriesloadedSearch(item.title);
    const seasonNum = Number(String(season?.season || season?.title || '').match(/(\d+)/)?.[1] || 0);
    const post = posts.find((p) => seasonNum && new RegExp(`Season\\s*${seasonNum}\\b`, 'i').test(p.title)) || posts[0];
    if (!post) throw new Error('Series not found on Seriesloaded.');
    const eps = await seriesloadedResolve(post);
    const pick = (epNum && eps[epNum - 1]) || eps[0];
    if (!pick) throw new Error('Episode not found on Seriesloaded.');
    const { ext, mime } = fzExtMime(pick.urls[0] || '');
    return deliver(conn, m, ctx, { title }, { quality: 'MKV', size: pick.size, sizeText: pick.sizeText, urls: pick.urls, ext, mime });
  } catch (e) {
    return ctx.reply(`❌ Could not download *${title}*. (${String(e.message || 'download failed').slice(0, 120)})`);
  }
}

onReply('fzseries:list', async (conn, mek, m, ctx, sel) => {
  const item = sel.num && sel.data.results[sel.num - 1];
  if (!item) { await ctx.reply(`⚠️ Reply with a number from 1 to ${sel.data.results.length}.`); return false; }
  return showSeriesDetails(conn, m, ctx, item);
});

onReply('fzseries:detail', async (conn, mek, m, ctx, sel) => {
  const { item } = sel.data;
  const seasons = item.seasons || [];
  if (sel.num >= 1 && sel.num <= seasons.length) {
    return showSeasonEpisodes(conn, m, ctx, item, seasons[sel.num - 1]);
  }
  if (sel.num === seasons.length + 1) {
    if (!item.poster) return ctx.reply('🖼 No poster available.');
    await conn.sendMessage(ctx.from, { image: { url: item.poster }, caption: `🖼 *${item.title}* — Poster` }, { quoted: m }).catch(() => ctx.reply(item.poster));
    return;
  }
  await ctx.reply(`⚠️ Reply with a number from 1 to ${seasons.length + 1}.`);
  return false;
});

onReply('fzseries:episodes', async (conn, mek, m, ctx, sel) => {
  const ep = sel.num && sel.data.episodes[sel.num - 1];
  if (!ep) { await ctx.reply(`⚠️ Reply with a number from 1 to ${sel.data.episodes.length}.`); return false; }
  return deliverSeriesEpisode(conn, m, ctx, sel.data.item, sel.data.season, ep);
});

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
  const searchbyRaw = (q.match(/--by\s+(\S+)/i)?.[1] || 'Name').toLowerCase();
  // Real site options: Name | Director | Starcast (Producer is accepted by
  // the API but the site has no such filter — its results are loose matches).
  const searchby = searchbyRaw === 'director' ? 'Director'
    : searchbyRaw === 'starcast' || searchbyRaw === 'actor' || searchbyRaw === 'cast' ? 'Starcast'
    : searchbyRaw === 'producer' ? 'Producer' : 'Name';
  const query = q.replace(/--quality\s+\S+/gi, '').replace(/--category\s+\S+/gi, '').replace(/--by\s+\S+/gi, '').trim();
  return { query, quality, category, searchby };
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
      return ctx.reply(`🎬 *FZ Movies*\n\n• *.fzmovie <name>* — search a movie\n• *.fzmovie <name> --quality 720p* — filter quality (hd / 480p / 720p / 1080p)\n• *.fzmovie <name> --category Bollywood* — filter category (All / Bollywood / Hollywood / DHollywood — DHollywood is dubbed Hollywood)\n• *.fzmovie <name> --by Director* — search by Name / Director / Starcast\n• *.fzinfo <movie page url>* — open details directly\n• *.fzseries <name>* — search TV series and download episodes (FZ, Seriesloaded fallback)\n\n*How it works:* reply to the bot's message with a number.\nResults → details (poster) → 1 Download · 2 Trailer · 3 Poster.\n\n${FOOTER}`);
    }
    const { query, quality, category, searchby } = parseFlags(q);
    if (!query) return ctx.reply('❌ Please give a movie name. Example: .fzmovie Hulk');
    try {
      await showResults(conn, m, ctx, { query: query.slice(0, 80), quality, category, searchby });
    } catch (e) {
      await ctx.reply(`❌ ${e.message}`);
      return false;
    }
  }
);

cmd(
  {
    pattern: 'fzseries',
    desc: 'Search TV series from FZ TV Series',
    category: CAT,
    filename: __filename,
  },
  async (conn, mek, m, ctx) => {
    const q = (ctx.q || '').trim();
    if (!q) {
      return ctx.reply(`📺 *FZ TV Series*\n\n• *.fzseries <name>* — search a TV series\n\n*How it works:* reply to the bot's message with a number.\nResults → seasons → episodes → the episode as a document.\nFZ first (direct mp4), Seriesloaded (.mkv) if FZ fails.\n\n${FOOTER}`);
    }
    try {
      await showSeriesResults(conn, m, ctx, { query: q.slice(0, 80) });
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

module.exports = { fzSearch, fzFiles, parseFlags, fzSeriesSearch, fzSeriesDetail, fzSeriesSeason, fzSeriesResolve, parseSizeText, seriesloadedSearch, seriesloadedResolve, fzQualityLinks, parseFzSize, fzExtMime, fzResolveQuality };
