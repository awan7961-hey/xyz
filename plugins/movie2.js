/* ─────────────────────────────────────────────────────────────────────────────
 * plugins/movie2.js — Movies via XCASPER FIRST (search → details → download as DOCUMENT)
 * API: XCASPER https://movieapi.xcasper.tech — /api/search, /api/play,
 *      /api/bff/stream (Range OK, 206, exact sizes, 480p free cap), /api/captions.
 *      ALL XCASPER calls need browser headers (plain requests get 403
 *      "Automated requests are not allowed").
 * Why a second movie command: .movie searches MovieBox first and only uses
 * XCASPER as a download fallback, so its language menu never sees XCASPER's
 * audio tracks — Hindi dubs never appear. .movie2 goes to XCASPER FIRST:
 * search, language menu AND download all start at XCASPER, so a Hindi-dubbed
 * version shows up as a language option whenever XCASPER lists one.
 * The catalogue ROTATES — a subjectId that worked yesterday can 404 today
 * ("This subject is not available in the current catalogue"), so every
 * XCASPER step has a fallback to the .movie chain (MovieBox → OmegaTech →
 * LUMINA → XCASPER → CINE via lib/movieApi.js). The user still gets the
 * file when any source has it.
 * Reply menus: global reply system (lib/replySession.js) — reply to any menu with a number.
 * Download NEVER sends a link — the file arrives as a document, or an
 * honest error with no link. Qualities over 3 GB are never listed.
 *   ≤700 MB → one document (direct download, parallel Range, disk-based).
 *   700 MB–3 GB → compress (bounded ffmpeg re-encode, quality kept, only up
 *   to 1.5 GB) if it finishes in time, then split into ~500 MB parts
 *   (~1 GB parts for files over 1.5 GB — a 3 GB file goes as 3 parts) —
 *   every part is a playable mp4 of its own. If compression times out, split only.
 * Language menu is always shown (Original first, Hindi/Urdu dubs next,
 * then other audio dubs); "sub" tracks are subtitle tracks, NOT audio —
 * they are never listed as language options. Subtitles are never auto-sent
 * — the user picks one from a menu after the movie.
 *
 *   .movie2 <name>   (.mv2)                    movies only (XCASPER first)
 *
 *   Flow (all by REPLYING to the bot's message):
 *     results list → number → details card (info + languages)
 *       1 Download (language → quality → file as DOCUMENT)
 *       2 Trailer (only when MovieBox has one) · 3 Poster · 4 Cast
 *
 * Env (optional, same names as plugins/movie.js):
 *   MOVIE_SHOW_MAX_MB      largest quality listed (default 3072 MB = 3 GB)
 *   MOVIE_DIRECT_MAX_MB    largest file sent as ONE document (default 700 MB)
 *   MOVIE_PART_MB          split-part size (default 500 MB)
 *   MOVIE_BIG_PART_MB      split-part size for files over 1.5 GB (default 1024 MB)
 *   MOVIE_BIG_SPLIT_MB     files over this size use big parts and skip compress (default 1536 MB)
 *   MOVIE_COMPRESS_TIMEOUT_SEC  max seconds a compress may run (default 600)
 *   MOVIE_MAX_PARALLEL     simultaneous movie2 downloads (default 2)
 *   MOVIE_SEND_SUBS        send subtitles automatically (default off)
 *   MOVIE_XCASPER_API      XCASPER base (default https://movieapi.xcasper.tech)
 *
 * Branding : 𝐀ꪝ𝛂͜η̽ 𝐌ᴅ࿐🌹 | Zahid Tech
 * ──────────────────────────────────────────────────────────────────────────── */

'use strict';

const axios = require('axios');
const fs = require('fs');
const path = require('path');
const { cmd, onReply } = require('../cmd');
const api = require('../lib/movieApi');
const { refreshDownloadFile, getDuration, compressFile, splitFile, refine, cleanTitle } = require('./movie.js');

const CAT = 'movies';
const FOOTER = () => process.env.BOT_FOOTER || '𝐏σєωяє∂ 𝐁у 𝐀ꪝ𝛂͜η̽ 𝐌ᴅ࿐🌷';
const MAX_DOC_BYTES = (Number(process.env.MOVIE_MAX_DOC_MB) || 2048) * 1024 * 1024;
const SHOW_MAX_BYTES = (Number(process.env.MOVIE_SHOW_MAX_MB) || 3072) * 1024 * 1024;
const DIRECT_MAX_BYTES = (Number(process.env.MOVIE_DIRECT_MAX_MB) || 700) * 1024 * 1024;
const PART_BYTES = (Number(process.env.MOVIE_PART_MB) || 500) * 1024 * 1024;
const BIG_PART_BYTES = (Number(process.env.MOVIE_BIG_PART_MB) || 1024) * 1024 * 1024;
const BIG_SPLIT_BYTES = (Number(process.env.MOVIE_BIG_SPLIT_MB) || 1536) * 1024 * 1024;
const COMPRESS_TIMEOUT_MS = (Number(process.env.MOVIE_COMPRESS_TIMEOUT_SEC) || 600) * 1000;
const SPLIT_TIMEOUT_MS = 300_000;
const SEND_SUBS = /^(1|true|yes|on)$/i.test(String(process.env.MOVIE_SEND_SUBS || 'false'));
const MAX_PARALLEL = Math.max(1, Number(process.env.MOVIE_MAX_PARALLEL) || 2);
const MAX_TRAILER_BYTES = 60 * 1024 * 1024;

const trim = (s) => String(s || '').trim().replace(/\/+$/, '');
const XCASPER_URL = trim(process.env.MOVIE_XCASPER_API || 'https://movieapi.xcasper.tech');
const XC_UA = process.env.MOVIE_USER_AGENT || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const XC_HEADERS = { Accept: 'application/json', 'User-Agent': XC_UA, Referer: 'https://movieapi.xcasper.tech/', 'Sec-Fetch-Site': 'same-origin' };

// ═══════════════════════════════════════════════════════════════════════════
//  Helpers
// ═══════════════════════════════════════════════════════════════════════════
const foot = () => `\n\n> *${FOOTER()}*`;

function fmtBytes(b) {
  if (!b) return '';
  if (b >= 1024 ** 3) return `${(b / 1024 ** 3).toFixed(2)} GB`;
  return `${(b / 1024 ** 2).toFixed(0)} MB`;
}
function fmtDuration(sec) {
  if (!sec) return '';
  if (sec < 60) return `${Math.max(1, Math.round(sec))}s`;
  const h = Math.floor(sec / 3600), m = Math.round((sec % 3600) / 60);
  return h ? `${h}h ${m}m` : `${m}m`;
}
const react = (conn, m, e) => conn.sendMessage(m.chat || m.key.remoteJid, { react: { text: e, key: m.key } }).catch(() => {});

async function thumbFrom(url) {
  if (!url) return null;
  try {
    const { data } = await axios.get(url, { responseType: 'arraybuffer', timeout: 15_000 });
    try {
      const sharp = require('sharp');
      return await sharp(Buffer.from(data)).resize(320, 320, { fit: 'inside' }).jpeg({ quality: 70 }).toBuffer();
    } catch { return Buffer.from(data).length < 200 * 1024 ? Buffer.from(data) : null; }
  } catch { return null; }
}

function safeName(s) {
  return String(s || '').replace(/[\\/:*?"<>|]+/g, '').replace(/\s+/g, ' ').trim().slice(0, 120);
}

// Upload queue (big files: keep memory/disk sane on small servers)
let running = 0;
const waiting = [];
function slot() {
  if (running < MAX_PARALLEL) { running++; return Promise.resolve(); }
  return new Promise((resolve) => waiting.push(resolve));
}
function release() {
  const next = waiting.shift();
  if (next) next(); else running = Math.max(0, running - 1);
}

/** English subtitle first, then Urdu/Hindi, else none */
function pickSubtitle(subs = []) {
  const by = (re) => subs.find((s) => re.test(s.lang) || re.test(s.name));
  return by(/^en$|english/i) || null;
}

function progressText(head, p) {
  const pct = p.total ? Math.min(100, Math.floor((p.done / p.total) * 100)) : 0;
  const bar = '█'.repeat(Math.round(pct / 10)) + '░'.repeat(10 - Math.round(pct / 10));
  const eta = p.speed > 0 && p.total ? fmtDuration(Math.round((p.total - p.done) / p.speed)) : '';
  return `📥 *Downloading…*\n${head}\n\n${bar} ${pct}%\n${fmtBytes(p.done) || '0 MB'} / ${fmtBytes(p.total) || '?'} · ⚡ ${(p.speed / 1048576).toFixed(1)} MB/s${eta ? ` · ⏳ ${eta}` : ''}`;
}

// ═══════════════════════════════════════════════════════════════════════════
//  XCASPER client — browser headers are REQUIRED (plain requests get 403)
// ═══════════════════════════════════════════════════════════════════════════
const LANG_FIX = {
  hi: 'Hindi', ur: 'Urdu', esla: 'Spanish (Latin America)', ptbr: 'Portuguese (Brazil)',
  es: 'Spanish', pt: 'Portuguese', en: 'English', ar: 'Arabic', id: 'Indonesian',
  fr: 'French', de: 'German', ru: 'Russian', bn: 'Bengali', fil: 'Filipino', ms: 'Malay', in_id: 'Indonesian',
};

/** "esla dub" → "Spanish (Latin America) dub"; "Original Audio" stays as-is */
function langDisplay(t) {
  const raw = String(t.name || '').trim();
  if (/^original/i.test(raw)) return 'Original Audio';
  const isDub = /dub$/i.test(raw);
  const base = raw.replace(/\s+(dub|sub)$/i, '').trim();
  const fixed = LANG_FIX[(t.code || '').toLowerCase()] || LANG_FIX[base.toLowerCase()] || base;
  return `${fixed}${isDub ? ' dub' : ''}`;
}

/** GET /api/search?keyword= — movies only (subjectType 1). */
async function xcSearch(query, page = 1) {
  const res = await axios.get(`${XCASPER_URL}/api/search`, {
    params: { keyword: query, page }, timeout: 35_000, headers: XC_HEADERS, validateStatus: () => true,
  });
  const d = res.data?.data || {};
  if (res.status !== 200 || res.data?.success === false) throw new Error(`XCASPER search failed (HTTP ${res.status}).`);
  const items = (d.items || []).map((x) => ({
    id: String(x.subjectId || ''), type: Number(x.subjectType) || 0,
    title: cleanTitle(x.title || ''),
    year: x.releaseDate ? Number(String(x.releaseDate).slice(0, 4)) || 0 : (Number(x.year) || 0),
    rating: 0, ratingCount: 0, genres: [], country: '', detailPath: x.detailPath || '', dubs: [],
    hasResource: true, isAdult: false, season: 0,
  })).filter((x) => x.id && x.type === api.TYPE.MOVIE);
  return { items, pager: { page, total: Number(d.pager?.totalCount) || 0, hasMore: !!d.pager?.hasMore } };
}

/**
 * GET /api/play?subjectId&detailPath — audioTracks (dubs are separate
 * subjectIds) + streams (exact sizes) + subtitles. Throws with .status set;
 * 404 means the title rotated out of the catalogue — the caller falls back
 * to the .movie chain instead of failing.
 */
async function xcPlay(id, detailPath) {
  const params = { subjectId: id };
  if (detailPath) params.detailPath = detailPath;
  const res = await axios.get(`${XCASPER_URL}/api/play`, {
    params, timeout: 40_000, headers: XC_HEADERS, validateStatus: () => true,
  });
  const b = res.data || {};
  if (res.status !== 200 || b?.success === false || !b?.data) {
    const err = new Error(b?.error || `XCASPER failed (HTTP ${res.status}).`);
    err.status = res.status;
    throw err;
  }
  const d = b.data;
  const audioTracks = (d.audioTracks || []).map((a) => ({
    id: String(a.subjectId || id), detailPath: a.detailPath || '',
    name: String(a.language || ''), code: String(a.languageCode || ''), original: !!a.isOriginal,
  }));
  const streams = (d.streams || []).map((s) => ({
    height: parseInt(s.resolutions, 10) || 0, size: Number(s.size) || 0, duration: Number(s.duration) || 0,
    id: String(s.id || ''), codec: s.codecName || '', vipLocked: !!s.vipLocked,
  })).filter((s) => s.height > 0).sort((a, b) => b.height - a.height);
  const subtitles = (d.subtitles || []).map((s) => ({
    id: String(s.id || ''), lang: s.languageCode || '', name: s.language || s.languageCode || '',
    url: s.url || '', size: 0,
  })).filter((s) => s.url);
  return { audioTracks, streams, subtitles };
}

/** GET /api/captions?subjectId&streamId — both params required (else 400). */
async function xcCaptions(id, streamId) {
  if (!id || !streamId) return [];
  try {
    const res = await axios.get(`${XCASPER_URL}/api/captions`, {
      params: { subjectId: id, streamId }, timeout: 30_000, headers: XC_HEADERS, validateStatus: () => true,
    });
    const caps = res.data?.data?.captions || [];
    return caps.map((c) => ({
      id: String(c.id || ''), lang: c.lan || c.languageCode || '', name: c.lanName || c.language || c.lan || '',
      url: c.url || '', size: 0,
    })).filter((c) => c.url);
  } catch { return []; }
}

/**
 * Language options from XCASPER audioTracks: Original first, then dubs.
 * "sub" tracks are subtitle tracks, NOT audio — never listed as languages.
 * Each dub is its own subjectId; picking it switches the download to it.
 */
function buildLangs(play, detailId, detailPath) {
  const origTrack = (play.audioTracks || []).find((t) => t.original);
  const orig = {
    id: detailId, detailPath: origTrack?.detailPath || detailPath || '',
    name: 'Original Audio', kind: 'audio', original: true, code: origTrack?.code || '',
  };
  const seen = new Set([orig.id]);
  const dubs = (play.audioTracks || [])
    .filter((t) => !t.original && /dub$/i.test(t.name || ''))
    .map((t) => ({
      id: t.id, detailPath: t.detailPath || '', name: langDisplay(t),
      kind: 'audio', original: false, code: t.code,
    }))
    .filter((l) => l.id && !seen.has(l.id) && seen.add(l.id));
  const langs = [orig, ...dubs];
  const isHiUr = (l) => /hindi|urdu|\bhi\b|\bur\b/i.test(`${l.name || ''} ${l.code || ''}`);
  return [...langs].sort((a, b) => (b.original - a.original) || (isHiUr(b) - isHiUr(a)));
}

// ═══════════════════════════════════════════════════════════════════════════
//  Screens
// ═══════════════════════════════════════════════════════════════════════════
/** Results menu — XCASPER first; MovieBox search when XCASPER finds nothing. */
async function showResults(conn, m, ctx, { query, page = 1 }) {
  await react(conn, m, '🔎');
  let items = [];
  let pager = { page, total: 0, hasMore: false };
  let source = 'xcasper';
  try {
    const r = await xcSearch(query, page);
    const good = refine(r.items, query);
    items = good.length ? good : r.items;
    pager = r.pager;
  } catch (e) { console.log('[movie2] XCASPER search failed:', e.message); }
  if (!items.length) {
    try {
      const r = await api.search(query, page, 20, 'MOVIES');
      items = refine(r.items, query).filter((x) => x.type === api.TYPE.MOVIE);
      pager = r.pager;
      source = 'moviebox';
    } catch (e) { console.log('[movie2] MovieBox search failed:', e.message); }
  }
  if (!items.length) {
    await ctx.reply(`❌ No movies found for *"${query}"* on XCASPER or MovieBox. Try another name, or try *.movie ${query}*.`);
    return;
  }
  const rows = items.map((it, i) => `*${i + 1}.* 🎬 ${it.title}${it.year ? ` (${it.year})` : ''}`);
  let text = `🎬 *Movie2 — "${query}"*\n📄 Page ${pager.page}${pager.total ? ` · ${pager.total} raw results` : ''}${source === 'moviebox' ? ' · _via MovieBox (XCASPER had no match)_' : ''}\n\n${rows.join('\n')}\n\n💬 *Reply with a number* to open it.`;
  if (pager.hasMore) text += `\n➡️ Reply *next* for more results.`;
  if (page > 1) text += `\n⬅️ Reply *prev* for the previous page.`;
  text += foot();
  await ctx.sendMenu({ text }, 'movie2:list', { query, page, items, hasMore: pager.hasMore, source });
  await react(conn, m, '✅');
}

/** Details card — XCASPER play for languages/qualities, MovieBox info for poster/genres/rating (fail-soft). */
async function showDetails(conn, m, ctx, id, listItem) {
  await react(conn, m, '📄');
  let play = null;
  let playErr = null;
  try { play = await xcPlay(id, listItem?.detailPath); } catch (e) { playErr = e; }
  let info = null;
  try { info = await api.info(id); } catch { /* title may not be in MovieBox */ }

  // XCASPER gone AND MovieBox has nothing → honest error, no link.
  if (!play && !info) {
    await ctx.reply(`📭 *${listItem?.title || 'This title'}* is not available on XCASPER right now (the catalogue changes often) and MovieBox has no details for it either. Please try again later, or try *.movie ${listItem?.title || ''}*.`);
    return;
  }
  // XCASPER play empty (no streams) → the .movie chain decides if it is downloadable.
  if (play && !play.streams.length && !info) {
    await ctx.reply(`📭 *${listItem?.title || 'This title'}* has no playable file on XCASPER right now. Please try again later, or try *.movie ${listItem?.title || ''}*.`);
    return;
  }
  const fallback = !play; // play failed → whole flow runs on the .movie chain
  if (playErr) console.log('[movie2] XCASPER play failed, using .movie chain:', playErr.message);

  const detail = {
    id, detailPath: info?.detailPath || listItem?.detailPath || play?.audioTracks?.find((t) => t.original)?.detailPath || '',
    title: cleanTitle(info?.title || listItem?.title || 'Unknown'),
    year: info?.year ? Number(info.year) || 0 : (listItem?.year || 0),
    type: api.TYPE.MOVIE,
    genres: info?.genres || [], rating: info?.rating || '', ratingCount: info?.ratingCount || 0,
    releaseDate: info?.releaseDate || '', country: info?.country || '',
    description: info?.description || '',
    cover: info?.cover || '', still: info?.still || '', trailer: info?.trailer || null, stars: info?.stars || [],
    duration: play?.streams?.[0]?.duration || info?.duration || 0,
    qualities: (play?.streams || []).map((s) => s.height),
    subtitles: (play?.subtitles || []).map((s) => s.name).filter(Boolean),
    dubs: [],
  };
  // Languages: XCASPER audioTracks first; MovieBox dubs when XCASPER is gone.
  if (play) {
    detail.dubs = buildLangs(play, id, detail.detailPath);
  } else if (info?.dubs?.length) {
    detail.dubs = info.dubs
      .filter((x) => x.kind === 'audio')
      .map((x) => ({ ...x, name: x.name }));
    if (!detail.dubs.some((l) => l.id === id)) {
      detail.dubs.unshift({ id, detailPath: detail.detailPath, name: 'Original Audio', kind: 'audio', original: true, code: '' });
    }
  }

  const audio = detail.dubs.map((x) => x.name.replace(/ dub$/i, '') + (x.original ? ' (original)' : ''));
  const L = [`🎬 *${detail.title}*${detail.year ? ` (${detail.year})` : ''}`, ''];
  L.push('🎭 *Type:* Movie');
  if (detail.genres.length) L.push(`🏷 *Genre:* ${detail.genres.join(', ')}`);
  if (detail.rating) L.push(`⭐ *IMDb:* ${detail.rating}/10${detail.ratingCount ? ` (${detail.ratingCount.toLocaleString('en-US')} votes)` : ''}`);
  if (detail.releaseDate) L.push(`📅 *Released:* ${detail.releaseDate}`);
  if (detail.duration) L.push(`⏱ *Duration:* ${fmtDuration(detail.duration)}`);
  if (detail.country) L.push(`🌍 *Country:* ${detail.country}`);
  if (detail.qualities.length) L.push(`🎞 *Qualities:* ${detail.qualities.map((q) => `${q}p`).join(', ')}${fallback ? ' _(via MovieBox)_' : ''}`);
  if (audio.length) L.push(`🔊 *Audio:* ${audio.join(', ')}`);
  if (detail.subtitles.length) L.push(`📝 *Subtitles:* ${detail.subtitles.slice(0, 12).join(', ')}${detail.subtitles.length > 12 ? ` +${detail.subtitles.length - 12}` : ''}`);
  if (detail.description) L.push('', `📖 ${detail.description.length > 450 ? detail.description.slice(0, 450) + '…' : detail.description}`);

  const options = [['download', '📥 Download (choose language, then quality) — sent as document']];
  if (detail.trailer) options.push(['trailer', '🎞 Trailer']);
  if (detail.cover || detail.still) options.push(['poster', '🖼 Poster']);
  if (detail.stars.length) options.push(['cast', '👥 Cast & crew']);
  L.push('', '*Reply with a number:*', ...options.map(([, label], i) => `*${i + 1}.* ${label}`));
  L.push(`\n🆔 ${detail.id}${fallback ? ' · _via MovieBox_' : ''}`);
  const caption = L.join('\n') + foot();

  const data = { id: detail.id, options: options.map((o) => o[0]), detail, play, fallback };
  try {
    if (!detail.cover) throw new Error('no cover');
    await ctx.sendMenu({ image: { url: detail.cover }, caption }, 'movie2:detail', data);
  } catch {
    await ctx.sendMenu({ text: caption }, 'movie2:detail', data);
  }
  await react(conn, m, '✅');
}

/** Languages menu — ALWAYS shown. Original first, Hindi/Urdu dubs next, then other audio dubs. */
async function chooseLanguage(conn, m, ctx, job) {
  let langs = (job.detail.dubs || []).filter((l) => l.kind === 'audio');
  if (!langs.length) {
    // No dub at all in the metadata — one quick search for a separate Hindi-dubbed title (fail-soft).
    try {
      const r = await api.search(`${job.detail.title} hindi dubbed`, 1, 5, 'MOVIES');
      const hindi = (r.items || []).find((x) => x.id !== job.detail.id && /hindi/i.test(x.title || ''));
      if (hindi) langs.push({ id: hindi.id, detailPath: hindi.detailPath || '', name: 'Hindi Dubbed', kind: 'audio', original: false, code: 'hi' });
    } catch { /* no Hindi version found — menu still shows */ }
  }
  if (!langs.some((l) => l.id === job.detail.id)) {
    langs.unshift({ id: job.detail.id, detailPath: job.detail.detailPath, name: 'Original Audio', kind: 'audio', original: true, code: '' });
  }
  const isHiUr = (l) => /hindi|urdu|\bhi\b|\bur\b/i.test(`${l.name || ''} ${l.code || ''}`);
  const ordered = [...langs].sort((a, b) => (b.original - a.original) || (isHiUr(b) - isHiUr(a)));
  const rows = ordered.map((l, i) => `*${i + 1}.* 🔊 ${l.name}${l.original ? ' ⭐' : ''}`);
  const note = ordered.length === 1 ? '\n_No dubbed version found for this title._' : '';
  const text = `🌐 *Choose language*\n🎬 ${job.detail.title}\n\n${rows.join('\n')}${note}\n\n💬 Reply with a number.${foot()}`;
  await ctx.sendMenu({ text }, 'movie2:lang', { ...job, langs: ordered });
}

/** Qualities menu for one language — XCASPER files first, .movie chain as fallback. */
async function chooseQuality(conn, m, ctx, job) {
  await react(conn, m, '⏳');
  let src = null;
  let lastErr = null;
  if (!job.fallback) {
    try { src = await api.xcasperSources(job.lang.id, job.lang.detailPath); } catch (e) { lastErr = e; console.log('[movie2] xcasperSources failed:', e.message); }
  }
  if (!src || !src.mp4.length) {
    try { src = await api.sources(job.lang.id, job.lang.detailPath, 0, 0, { title: job.detail.title }); } catch (e) { lastErr = e; console.log('[movie2] .movie chain sources failed:', e.message); }
  }
  if (!src || !src.mp4.length) {
    return ctx.reply(`📭 No files available for *${job.detail.title}* in *${job.lang.name}*.${job.lang.id !== job.detail.id ? ' Try another language.' : ''}`);
  }
  const what = job.detail.title;
  const allFiles = src.mp4.map((f) => ({ ...f, subtitles: undefined }));
  const files = allFiles.filter((f) => !f.size || f.size <= SHOW_MAX_BYTES);
  const hidden = allFiles.length - files.length;
  const subtitle = pickSubtitle(src.subtitles);
  if (!files.length) {
    return ctx.reply(`📭 No quality up to ${fmtBytes(SHOW_MAX_BYTES)} is available for *${what}* in *${job.lang.name}* — larger qualities are hidden because the bot cannot download them. Try another title.`);
  }
  if (files.length === 1) return deliver(conn, m, ctx, { ...job, file: files[0], subtitle, subtitles: src.subtitles });
  const rows = files.map((f, i) => `*${i + 1}.* 🎞 *${f.quality}*${f.size ? ` · ${fmtBytes(f.size)}` : ''}${f.codec === 'hevc' ? ' · HEVC' : ''}`);
  const hiddenNote = hidden ? `\n_(${hidden} larger ${hidden > 1 ? 'qualities are' : 'quality is'} hidden — the bot only downloads up to ${fmtBytes(SHOW_MAX_BYTES)}.)_` : '';
  const text = `📥 *Choose quality*\n🎬 ${what}\n🔊 ${job.lang.name}\n\n${rows.join('\n')}${hiddenNote}\n\n💬 Reply with a number. The file is sent as a document.${foot()}`;
  await ctx.sendMenu({ text }, 'movie2:quality', { ...job, files, subtitle, subtitles: src.subtitles });
  await react(conn, m, '✅');
}

/** Download to disk → upload as a WhatsApp document → delete. NEVER sends a link. */
async function deliver(conn, m, ctx, job) {
  const { file, detail, lang } = job;
  const langTag = lang && !lang.original ? ` [${lang.name}]` : '';
  const baseName = safeName(`${detail.title}${detail.year ? ` (${detail.year})` : ''}${langTag} ${file.quality}`);
  const head = `🎬 *${detail.title}*${detail.year ? ` (${detail.year})` : ''}\n🎞 ${file.quality}${file.size ? ` · 📦 ${fmtBytes(file.size)}` : ''}${langTag ? ` · 🔊 ${lang.name}` : ''}`;
  const failMsg = (why) => `${head}\n\n${why}${foot()}`;
  const docCaption = (extra = '') => `✅ ${head}${extra}${detail.genres?.length ? `\n🏷 ${detail.genres.slice(0, 3).join(', ')}` : ''}${detail.rating ? ` · ⭐ ${detail.rating}` : ''}${foot()}`;

  if (file.size && file.size > SHOW_MAX_BYTES) {
    await ctx.reply(failMsg(`⚠️ This quality is larger than ${fmtBytes(SHOW_MAX_BYTES)} — the bot does not offer it. Pick a lower quality.`));
    return;
  }

  const queued = running >= MAX_PARALLEL;
  const status = await conn.sendMessage(ctx.from, { text: `📥 *Downloading…*\n${head}\n\n⏳ ${queued ? 'Queued — another download is running, yours starts next.' : 'Starting fast download…'}` }, { quoted: m }).catch(() => null);
  const edit = (text) => (status?.key ? conn.sendMessage(ctx.from, { text, edit: status.key }).catch(() => {}) : Promise.resolve());
  await react(conn, m, '⬇️');
  await slot();

  let dl = null;
  let sendPath = null;
  let compPath = null;
  let partPaths = [];
  let sent = false;
  try {
    let lastEdit = 0;
    dl = await api.downloadToFile(file, {
      onProgress: (p) => {
        if (Date.now() - lastEdit < 9_000) return;
        lastEdit = Date.now();
        edit(progressText(head, p));
      },
      // signed links expire / XCASPER catalogue rotates → refresh tries
      // OmegaTech, then LUMINA, then XCASPER, then CINE, then fresh links
      refresh: () => refreshDownloadFile(file, detail, lang, 0, 0),
    });
    if (dl.size > SHOW_MAX_BYTES) {
      await edit(failMsg(`⚠️ This file is ${fmtBytes(dl.size)} — larger than ${fmtBytes(SHOW_MAX_BYTES)}. Pick a lower quality.`));
      return;
    }
    sendPath = dl.path;

    const jpegThumbnail = await thumbFrom(detail.cover);
    const sendDoc = async (docPath, name, caption) => {
      await conn.sendMessage(ctx.from, {
        document: { url: docPath },
        mimetype: 'video/mp4',
        fileName: name,
        caption,
        ...(jpegThumbnail ? { jpegThumbnail } : {}),
      }, { quoted: m, mediaUploadTimeoutMs: 60 * 60_000 });
    };

    if (dl.size <= DIRECT_MAX_BYTES) {
      await edit(`📤 *Uploading to WhatsApp…*\n${head}\n\n✅ Downloaded ${fmtBytes(dl.size)} in ${fmtDuration(Math.max(1, Math.round(dl.ms / 1000)))} (⚡ ${(dl.speed / 1048576).toFixed(1)} MB/s)\n⏳ Uploading the document, please wait…`);
      await react(conn, m, '📤');
      await sendDoc(sendPath, `${baseName}.mp4`, docCaption());
      sent = true;
    } else {
      if (dl.size <= BIG_SPLIT_BYTES) {
        await edit(`🗜️ *Compressing…*\n${head}\n\nThe file is ${fmtBytes(dl.size)} — the bot is compressing it to fewer MBs (quality stays the same).`);
        compPath = path.join(api.TMP_DIR, `${Date.now()}-${Math.random().toString(36).slice(2, 8)}-compressed.mp4`);
        const comp = await compressFile(dl.path, compPath).catch(() => ({ ok: false, size: 0 }));
        if (comp.ok && comp.size > 0 && comp.size < dl.size) {
          await fs.promises.rm(dl.path, { force: true }).catch(() => {});
          sendPath = compPath; compPath = null;
          dl = { ...dl, size: comp.size };
        } else {
          await fs.promises.rm(compPath, { force: true }).catch(() => {});
          compPath = null;
        }
      }
      if (dl.size <= DIRECT_MAX_BYTES) {
        await edit(`📤 *Uploading to WhatsApp…*\n${head}\n\n✅ Compressed to ${fmtBytes(dl.size)} — sending as one document…`);
        await react(conn, m, '📤');
        await sendDoc(sendPath, `${baseName}.mp4`, docCaption());
        sent = true;
      } else {
        const partSize = dl.size > BIG_SPLIT_BYTES ? BIG_PART_BYTES : PART_BYTES;
        await edit(`✂️ *Splitting into parts…*\n${head}\n\n${fmtBytes(dl.size)} is too big for one document — splitting into ~${fmtBytes(partSize)} parts…`);
        const duration = await getDuration(sendPath);
        const parts = duration > 0 ? await splitFile(sendPath, dl.size, duration) : null;
        if (!parts) {
          await edit(`📤 *Uploading to WhatsApp…*\n${head}\n\n⚠️ Could not split this file — sending it as one document instead…`);
          await react(conn, m, '📤');
          await sendDoc(sendPath, `${baseName}.mp4`, docCaption());
          sent = true;
        } else {
          partPaths = parts.map((p) => p.path);
          await react(conn, m, '📤');
          for (let i = 0; i < parts.length; i++) {
            const p = parts[i];
            await edit(`📤 *Uploading Part ${i + 1} of ${parts.length}…*\n${head}\n\n📦 Part ${i + 1}: ${fmtBytes(p.size)}`);
            await sendDoc(p.path, `${baseName} Part ${i + 1}.mp4`, docCaption(`\n📦 Part ${i + 1} of ${parts.length} · ${fmtBytes(p.size)}`));
            await fs.promises.rm(p.path, { force: true }).catch(() => {});
            partPaths = partPaths.filter((x) => x !== p.path);
          }
          sent = true;
        }
      }
    }

    if (sent) {
      // Subtitles are offered, never auto-sent: the user picks a language.
      // Prefer the subtitles from the chosen source; XCASPER captions as backup.
      let subs = (job.subtitles || []).filter((s) => s.url);
      if (!subs.length && file.id) subs = await xcCaptions(job.lang.id, file.id);
      if (subs.length && !SEND_SUBS) {
        const rows = subs.map((s, i) => `*${i + 1}.* 📝 ${s.name || s.lang || 'Subtitle'}`);
        await ctx.sendMenu({ text: `📝 *Subtitles — ${detail.title}*\n\n${rows.join('\n')}\n\n💬 Reply with a number to get that subtitle, or ignore this message.${foot()}` }, 'movie2:subs', { title: detail.title, subtitles: subs });
      } else if (SEND_SUBS && job.subtitle?.url) {
        try {
          const srt = await api.fetchBuffer(job.subtitle.url);
          await conn.sendMessage(ctx.from, { document: srt, mimetype: 'application/x-subrip', fileName: `${baseName}.${job.subtitle.lang || 'en'}.srt`, caption: `📝 ${job.subtitle.name || 'English'} subtitle` }, { quoted: m });
        } catch { /* subtitle is optional */ }
      }
      await edit(`✅ *Sent!*\n${head}`);
      await react(conn, m, '✅');
    }
  } catch (err) {
    console.error('[movie2] download/upload failed:', err?.message || err);
    await edit(failMsg(`⚠️ ${dl ? 'Upload to WhatsApp failed' : 'Download failed'} (${String(err?.message || 'unknown error').slice(0, 200)}). Please try again later — the movie service is not responding right now.`));
    await react(conn, m, '⚠️');
  } finally {
    await Promise.all([dl?.path, compPath, sendPath, ...partPaths].filter(Boolean).map((p) => fs.promises.rm(p, { force: true }).catch(() => {})));
    release();
  }
}

// ═══════════════════════════════════════════════════════════════════════════
//  Reply handlers (lib/replySession.js)
// ═══════════════════════════════════════════════════════════════════════════
onReply('movie2:list', async (conn, mek, m, ctx, sel) => {
  const d = sel.data;
  if (/^(n|next|more|>)$/.test(sel.lower)) {
    if (!d.hasMore) return ctx.reply('📄 No more pages.').then(() => false);
    return showResults(conn, m, ctx, { query: d.query, page: d.page + 1 });
  }
  if (/^(p|prev|previous|back|<)$/.test(sel.lower)) {
    if (d.page <= 1) return ctx.reply('📄 You are already on the first page.').then(() => false);
    return showResults(conn, m, ctx, { query: d.query, page: d.page - 1 });
  }
  const item = sel.num && d.items[sel.num - 1];
  if (!item) { await ctx.reply(`⚠️ Reply with a number from 1 to ${d.items.length}${d.hasMore ? ', or *next*' : ''}.`); return false; }
  return showDetails(conn, m, ctx, item.id, item);
});

onReply('movie2:detail', async (conn, mek, m, ctx, sel) => {
  const { detail, options, play, fallback } = sel.data;
  const action = sel.num ? options[sel.num - 1] : options.find((o) => o.startsWith(sel.lower));
  if (!action) { await ctx.reply(`⚠️ Reply with a number from 1 to ${options.length}.`); return false; }

  switch (action) {
    case 'download': return chooseLanguage(conn, m, ctx, { action: 'download', detail, play, fallback });
    case 'trailer': {
      const t = detail.trailer;
      if (!t) return ctx.reply('🎞 No trailer available.');
      await react(conn, m, '🎞');
      // No links are ever sent — if the trailer video cannot be sent, say so plainly.
      if (t.size && t.size > MAX_TRAILER_BYTES) return ctx.reply(`🎞 The trailer for *${detail.title}* is too large to send on WhatsApp.`);
      try {
        await conn.sendMessage(ctx.from, { video: { url: t.url }, mimetype: 'video/mp4', caption: `🎞 *${detail.title}* — Official Trailer${t.duration ? ` (${fmtDuration(t.duration)})` : ''}${foot()}` }, { quoted: m });
      } catch {
        await ctx.reply(`🎞 Trailer for *${detail.title}* could not be sent.`);
      }
      return react(conn, m, '✅');
    }
    case 'poster': {
      const pics = [detail.cover, detail.still].filter(Boolean);
      if (!pics.length) return ctx.reply('🖼 No poster available.');
      for (const [i, url] of pics.entries()) {
        await conn.sendMessage(ctx.from, { image: { url }, caption: `🖼 *${detail.title}* — ${i ? 'Still (HD)' : 'Poster'}` }, { quoted: m }).catch(() => ctx.reply('🖼 Poster could not be sent.'));
      }
      return;
    }
    case 'cast': {
      if (!detail.stars.length) return ctx.reply('👥 No cast information available.');
      const rows = detail.stars.slice(0, 20).map((s) => `• *${s.name}*${s.role ? ` — ${s.role}` : ''}`);
      return ctx.reply(`👥 *${detail.title}* — Cast & crew\n\n${rows.join('\n')}${foot()}`);
    }
  }
  return false;
});

onReply('movie2:lang', async (conn, mek, m, ctx, sel) => {
  const lang = sel.num && sel.data.langs[sel.num - 1];
  if (!lang) { await ctx.reply(`⚠️ Reply with a number from 1 to ${sel.data.langs.length}.`); return false; }
  return chooseQuality(conn, m, ctx, { ...sel.data, langs: undefined, lang });
});

onReply('movie2:quality', async (conn, mek, m, ctx, sel) => {
  const file = sel.num && sel.data.files[sel.num - 1];
  if (!file) { await ctx.reply(`⚠️ Reply with a number from 1 to ${sel.data.files.length}.`); return false; }
  return deliver(conn, m, ctx, { ...sel.data, files: undefined, file });
});

/** Subtitle menu (sent after the movie) — the user picks a language, the bot sends that .srt. */
onReply('movie2:subs', async (conn, mek, m, ctx, sel) => {
  const sub = sel.num && sel.data.subtitles[sel.num - 1];
  if (!sub) { await ctx.reply(`⚠️ Reply with a number from 1 to ${sel.data.subtitles.length}.`); return false; }
  try {
    await react(conn, m, '📝');
    const srt = await api.fetchBuffer(sub.url);
    await conn.sendMessage(ctx.from, { document: srt, mimetype: 'application/x-subrip', fileName: `${safeName(sel.data.title || 'subtitle')}.${sub.lang || 'en'}.srt`, caption: `📝 ${sub.name || sub.lang || 'Subtitle'}` }, { quoted: m });
    return react(conn, m, '✅');
  } catch {
    await ctx.reply('❌ Could not download that subtitle. Please try again later.');
    return false;
  }
});

// ═══════════════════════════════════════════════════════════════════════════
//  Command
// ═══════════════════════════════════════════════════════════════════════════
const help = (p) => `🎬 *AWAN-MD Movie2 — XCASPER first*

• *${p}movie2 <name>* — search movies (XCASPER catalogue first, so Hindi-dubbed versions show up as language options)

*How it works:* reply to the bot's message with a number.
Results → details (languages, qualities) → language → quality → file arrives as a document.
If a title rotated out of the XCASPER catalogue, the bot falls back to the .movie chain automatically.${foot()}`;

cmd({ pattern: 'movie2', alias: ['mv2'], desc: 'Search & download movies via XCASPER first (Hindi dubs show up)', category: CAT, react: '🎬', filename: __filename }, async (conn, mek, m, ctx) => {
  const q = (ctx.q || '').trim();
  if (!q) return ctx.reply(help(ctx.prefix));
  try {
    await showResults(conn, m, ctx, { query: q.slice(0, 80) });
  } catch (e) {
    await ctx.reply(`❌ ${e.message}`);
    return false;
  }
});

// remove leftovers from crashes/restarts (files older than 6 h)
api.cleanupTmp().catch(() => {});

module.exports = { xcSearch, xcPlay, xcCaptions, buildLangs, langDisplay };
