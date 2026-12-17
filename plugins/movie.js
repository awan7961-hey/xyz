/* ─────────────────────────────────────────────────────────────────────────────
 * plugins/movie.js — Movies & Series (search → details → download as DOCUMENT)
 * API: MovieBox (lib/movieApi.js) — movieboxapi.vercel.app + OmegaTech fallback
 *      + LUMINA/Zukox (no key) — media through direct CDN (Referer) →
 *      proxy.cinemind.name.ng → proxy.omegatech.app (Omega proxy) →
 *      XCASPER bff/stream (Range OK, 480p free cap) → CINE download
 *      (no key, no Range, size estimated). XCASPER and CINE serve the bytes
 *      themselves, so the bot downloads from them directly — no Omega or
 *      cinemind proxy is involved on those paths. The MovieBox CDN blocks
 *      datacenter IPs (426/429), so a plain direct download from the bot's
 *      server is impossible — that is why the chain needs these independent
 *      sources instead of one proxy.
 * Reply menus: global reply system (lib/replySession.js) — reply to any menu with a number.
 * Download (reply 1) NEVER sends a link — the file arrives as a document, or an
 * honest error with no link. Qualities over 3 GB are never listed.
 *   ≤700 MB → one document (direct download, parallel Range, disk-based).
 *   700 MB–3 GB → compress (bounded ffmpeg re-encode, quality kept, only up
 *   to 1.5 GB) if it finishes in time, then split into ~500 MB parts
 *   (~1 GB parts for files over 1.5 GB — a 3 GB file goes as 3 parts) —
 *   every part is a playable mp4 of its own. If compression times out, split only.
 * Language menu is always shown (all available languages, Hindi/Urdu first);
 * subtitles are never auto-sent — the user picks one from a menu instead.
 *
 *   .movie  <name>   (.mv .film)                 movies only
 *   .series <name>   (.tv .tvshow .webseries)    series only
 *   .trending [movies|series]  (.popular)        what is hot right now
 *   .mvinfo <subjectId>                          open a title by its id
 *   .movieapi                                    (owner) API / proxy / disk health check
 *
 *   Flow (all by REPLYING to the bot's message):
 *     results list → number → details card (poster + info)
 *       Movie : 1 Download · 2 Trailer · 3 Poster · 4 Cast
 *       Series: 1 Episodes · 2 Trailer · 3 Poster · 4 Cast
 *     Episodes: season → episode → quality → file is sent as a DOCUMENT
 *     After an episode: reply 1 for the next episode (same quality)
 *
 *   Download: the bot downloads the file to a temp file on DISK with several parallel Range
 *   connections (fast, ~100 MB RAM even for 2 GB files), uploads it to WhatsApp as a document
 *   from that file, then deletes it. Big files are compressed and/or split into
 *   ~500 MB parts on disk first (see header). Nothing is ever held in RAM.
 *   At most 2 downloads run at once, every ffmpeg call has a kill timeout,
 *   and every temp file is deleted in a finally block — a failed download,
 *   a failed compress or a failed split can never crash the bot.
 *
 * Env (optional):
 *   MOVIE_MAX_DOC_MB       largest file sent as a document (default 2048 MB = WhatsApp's 2 GB limit; bigger → link)
 *   MOVIE_SHOW_MAX_MB      largest quality listed in the menu (default 3072 MB = 3 GB; bigger → hidden)
 *   MOVIE_DIRECT_MAX_MB    largest file sent as ONE document (default 700 MB; bigger → compress / split)
 *   MOVIE_PART_MB          split-part size (default 500 MB)
 *   MOVIE_BIG_PART_MB      split-part size for files over 1.5 GB (default 1024 MB — a 3 GB file → 3 parts)
 *   MOVIE_BIG_SPLIT_MB     files over this size use big parts and skip compress (default 1536 MB)
 *   MOVIE_COMPRESS_TIMEOUT_SEC  max seconds a compress may run (default 600; on timeout → split only)
 *   MOVIE_MAX_PARALLEL     simultaneous movie downloads per process (default 2)
 *   MOVIE_DL_CONNECTIONS   parallel connections per download (default 6)
 *   MOVIE_SEND_SUBS        send subtitles automatically (default off — the user picks one from a menu instead; "true" = old behaviour)
 *   MOVIE_TMP_DIR          temp folder for downloads (default OS temp /awan-movie)
 *   MEDIA_PROXY_BASE_URL / PUBLIC_BASE_URL   media proxy (default https://proxy.cinemind.name.ng)
 *   MOVIE_URL_ORDER        e.g. "download,stream,direct" to prefer the proxy over the CDN
 *
 * Branding : 𝐀ꪝ𝛂͜η̽ 𝐌ᴅ࿐🌹 | Zahid Tech
 * ──────────────────────────────────────────────────────────────────────────── */

'use strict';

const axios = require('axios');
const { cmd } = require('../cmd');
const api = require('../lib/movieApi');
const { onReply } = require('../cmd');
const path = require('path');
const { spawn } = require('child_process');
let FFMPEG = 'ffmpeg';
try { ({ FFMPEG } = require('../lib/downloader')); } catch { /* system ffmpeg */ }

const CAT = 'movies';
const FOOTER = () => process.env.BOT_FOOTER || '𝐏σєωяє∂ 𝐁у 𝐀ꪝ𝛂͜η̽ 𝐌ᴅ࿐🌷';
const fs = require('fs');
console.log('[MOVIE-DL-FIX] movie.js loaded — refresh tries OmegaTech first (2026-12-16)');
const MAX_DOC_BYTES = (Number(process.env.MOVIE_MAX_DOC_MB) || 2048) * 1024 * 1024;
/** [MOVIE-FIX 2026-12-17] Zahid's rules: menu shows up to 3 GB, ≤700 MB direct, parts of 500 MB (1 GB parts for files over 1.5 GB). */
const SHOW_MAX_BYTES = (Number(process.env.MOVIE_SHOW_MAX_MB) || 3072) * 1024 * 1024;
const DIRECT_MAX_BYTES = (Number(process.env.MOVIE_DIRECT_MAX_MB) || 700) * 1024 * 1024;
const PART_BYTES = (Number(process.env.MOVIE_PART_MB) || 500) * 1024 * 1024;
const BIG_PART_BYTES = (Number(process.env.MOVIE_BIG_PART_MB) || 1024) * 1024 * 1024;
const BIG_SPLIT_BYTES = (Number(process.env.MOVIE_BIG_SPLIT_MB) || 1536) * 1024 * 1024;
const COMPRESS_TIMEOUT_MS = (Number(process.env.MOVIE_COMPRESS_TIMEOUT_SEC) || 600) * 1000;
const SPLIT_TIMEOUT_MS = 300_000;
/** Subtitles are NEVER auto-sent now — the user picks one from a menu. Env can restore the old way. */
const SEND_SUBS = /^(1|true|yes|on)$/i.test(String(process.env.MOVIE_SEND_SUBS || 'false'));
const MAX_PARALLEL = Math.max(1, Number(process.env.MOVIE_MAX_PARALLEL) || 2);
const MAX_TRAILER_BYTES = 60 * 1024 * 1024;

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
const LANG_FIX = { esla: 'Spanish (Latin America)', ptbr: 'Portuguese (Brazil)', es: 'Spanish', pt: 'Portuguese', zh: 'Chinese', ur: 'Urdu' };
/** "esla dub" → "Spanish (Latin America) dub" */
function langName(l) {
  const raw = String(l.name || '').trim();
  const head = raw.replace(/\s+(dub|sub)$/i, '');
  const fixed = LANG_FIX[head.toLowerCase()];
  return fixed ? `${fixed}${/sub$/i.test(raw) ? ' sub' : / dub$/i.test(raw) ? ' dub' : ''}` : raw;
}
const pad2 = (n) => String(n).padStart(2, '0');
const epTag = (s, e) => (s || e ? `S${pad2(s)}E${pad2(e)}` : '');
const isAnime = (it) => it.genres.some((g) => /anime/i.test(g));
const kindLabel = (it) => (it.type === api.TYPE.SERIES ? (isAnime(it) ? 'Anime Series' : 'Series') : (isAnime(it) ? 'Anime Movie' : 'Movie'));
const kindEmoji = (it) => (it.type === api.TYPE.SERIES ? '📺' : '🎬');

/** Comparable form: lower-case, no accents/punctuation, repeated letters collapsed ("Pathaan" → "pathan") */
function norm(s) {
  return String(s || '')
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\[[^\]]*\]|\([^)]*\)/g, ' ')
    .replace(/\bs\d+(\s*-\s*s?\d+)?\b/g, ' ')         // "S1-S5", "S2"
    .replace(/[^a-z0-9\u0600-\u06ff\u0900-\u097f]+/g, ' ')
    .replace(/(.)\1+/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}
/** "Breaking Bad S5" / "Naruto: Shippuden [English] S1-S4" → display title without season suffix */
function cleanTitle(t) {
  return String(t || '').replace(/\s+S\d+(\s*-\s*S?\d+)?\s*$/i, '').trim();
}
function lev(a, b) {
  if (a === b) return 0;
  const dp = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0]; dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j];
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[b.length];
}
/** 0..100 — how well a title matches the user's query */
function relevance(title, query) {
  const t = norm(title), q = norm(query);
  if (!t || !q) return 0;
  if (t === q) return 100;
  if (t.startsWith(q + ' ')) return 90 - Math.min(10, t.length - q.length);
  if (t.startsWith(q)) return 80;
  if (` ${t} `.includes(` ${q} `)) return 75;
  if (t.includes(q)) return 65;
  const tt = t.split(' '), qt = q.split(' ');
  const hit = qt.filter((w) => tt.some((x) => x === w || (w.length >= 4 && x.length >= 4 && lev(w, x) <= 1) || (w.length >= 3 && x.startsWith(w)))).length;
  return Math.round((hit / qt.length) * 60);
}

/** Remove adult/music/no-resource, keep wanted types, merge duplicate series seasons, rank by match */
function refine(items, query, { types } = {}) {
  const seen = new Map();
  for (const it of items) {
    if (!it.id || it.isAdult || !it.hasResource) continue;
    if (it.type !== api.TYPE.MOVIE && it.type !== api.TYPE.SERIES) continue;   // music videos, shorts, etc.
    if (types && !types.includes(it.type)) continue;
    const prev = seen.get(it.id);
    if (prev) {
      if (it.season) prev._seasons.add(it.season);
      if (it.year && (!prev.year || it.year < prev.year)) prev.year = it.year;   // merged series → first-season year
      continue;
    }
    const lean = {
      id: it.id, detailPath: it.detailPath, dubs: it.dubs, type: it.type, title: cleanTitle(it.title), year: it.year, rating: it.rating,
      ratingCount: it.ratingCount, genres: it.genres, country: it.country,
      _seasons: new Set(it.season ? [it.season] : []),
    };
    lean.score = query ? relevance(it.title, query) : 50;
    seen.set(it.id, lean);
  }
  const list = [...seen.values()].map((x) => ({ ...x, seasons: [...x._seasons].sort((a, b) => a - b), _seasons: undefined }));
  return list.sort((a, b) => b.score - a.score || b.ratingCount - a.ratingCount);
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

// ═══════════════════════════════════════════════════════════════════════════
//  Upload queue (big files: keep memory/disk sane on small servers)
// ═══════════════════════════════════════════════════════════════════════════
let running = 0;
const waiting = [];
function slot() {
  if (running < MAX_PARALLEL) { running++; return Promise.resolve(0); }
  return new Promise((resolve) => waiting.push(resolve)).then(() => waiting.length + 1);
}
function release() {
  const next = waiting.shift();
  if (next) next(); else running = Math.max(0, running - 1);
}

// ═══════════════════════════════════════════════════════════════════════════
//  Screens
// ═══════════════════════════════════════════════════════════════════════════
const MODES = {
  movie:  { label: 'Movies', emoji: '🎬', types: [api.TYPE.MOVIE], other: api.TYPE.SERIES, otherCmd: 'series' },
  series: { label: 'Series', emoji: '📺', types: [api.TYPE.SERIES], other: api.TYPE.MOVIE, otherCmd: 'movie' },
  all:    { label: 'Titles', emoji: '🔎', types: null },
};

/** Fetch a page, refine and send the numbered results menu */
async function showResults(conn, m, ctx, { mode, query, page = 1, trendingType }) {
  const M = MODES[mode] || MODES.all;
  await react(conn, m, '🔎');

  let res;
  if (trendingType !== undefined) res = await api.trending(page, 20);
  else res = await api.search(query, page, 20, 'ALL');

  let all = refine(res.items, trendingType !== undefined ? '' : query);
  if (trendingType) all = all.filter((x) => x.type === trendingType);
  let items = M.types ? all.filter((x) => M.types.includes(x.type)) : all;
  const others = M.other ? all.filter((x) => x.type === M.other && x.score >= 40) : [];

  // Relevance: keep only real matches; if nothing matches, show the closest ones
  let closest = false;
  if (query && trendingType === undefined) {
    const good = items.filter((x) => x.score >= 40);
    if (good.length) items = good; else closest = items.length > 0;
  }

  const prefix = ctx.prefix || '.';
  if (!items.length) {
    const lines = [`❌ No ${M.label.toLowerCase()} found for *"${query}"*${page > 1 ? ` on page ${page}` : ''}.`];
    if (others.length) lines.push(`\n${M.other === api.TYPE.SERIES ? '📺' : '🎬'} But I found ${others.length} matching ${M.other === api.TYPE.SERIES ? 'series' : 'movie(s)'}: *${prefix}${M.otherCmd} ${query}*`);
    if (res.pager.hasMore) {
      lines.push(`\n➡️ Reply *next* to check page ${page + 1}.`);
      await ctx.sendMenu({ text: lines.join('\n') + foot() }, 'movie:list', { mode, query, page, trendingType, items: [], hasMore: true });
    } else await ctx.reply(lines.join('\n'));
    return;
  }

  const title = trendingType !== undefined
    ? `🔥 *Trending ${trendingType === 1 ? 'Movies' : trendingType === 2 ? 'Series' : 'Now'}*`
    : `${M.emoji} *${M.label} — "${query}"*`;
  const rows = items.map((it, i) => {
    const meta = [it.year, it.rating ? `⭐ ${it.rating}` : '', it.country].filter(Boolean).join(' · ');
    const seasons = it.type === api.TYPE.SERIES && it.seasons.length > 1 ? ` (S${it.seasons[0]}–S${it.seasons[it.seasons.length - 1]})` : '';
    return `*${i + 1}.* ${kindEmoji(it)} ${it.title}${seasons}\n     ${meta}${it.genres.length ? `\n     🏷 ${it.genres.slice(0, 3).join(', ')}` : ''}`;
  });

  let text = `${title}\n📄 Page ${res.pager.page}${res.pager.total ? ` · ${res.pager.total} raw results` : ''}\n`;
  if (closest) text += `_No exact match — closest results:_\n`;
  text += `\n${rows.join('\n\n')}\n\n💬 *Reply with a number* to open it.`;
  if (res.pager.hasMore) text += `\n➡️ Reply *next* for more results.`;
  if (page > 1) text += `\n⬅️ Reply *prev* for the previous page.`;
  if (others.length) text += `\n${M.other === api.TYPE.SERIES ? '📺' : '🎬'} Also ${others.length} matching ${M.other === api.TYPE.SERIES ? 'series' : 'movie(s)'}: *${prefix}${M.otherCmd} ${query}*`;
  text += foot();

  await ctx.sendMenu({ text }, 'movie:list', { mode, query, page, trendingType, items, hasMore: res.pager.hasMore });
  await react(conn, m, '✅');
}

/** Details card with poster + action menu */
async function showDetails(conn, m, ctx, id, listItem) {
  await react(conn, m, '📄');
  const d = await api.info(id);
  if (!d.id) throw new Error('Title not found.');
  if (!d.dubs.length && listItem?.dubs?.length) d.dubs = listItem.dubs;
  if (!d.detailPath && listItem?.detailPath) d.detailPath = listItem.detailPath;
  d.title = cleanTitle(d.title) || d.title;
  d.dubs = d.dubs.map((x) => ({ ...x, name: langName(x) }));
  if (d.isAdult) return ctx.reply('🔞 This title is restricted and cannot be shown.');

  const isSeries = d.type === api.TYPE.SERIES;
  const audio = d.dubs.filter((x) => x.kind === 'audio').map((x) => x.name.replace(/ dub$/i, '') + (x.original ? ` (${x.code || 'original'})` : ''));
  const subbed = d.dubs.filter((x) => x.kind === 'sub').map((x) => x.name.replace(/ sub$/i, ''));
  const seasonsLine = isSeries && d.seasons.length
    ? d.seasons.map((s) => `S${s.season} (${s.episodes} ep)`).join(', ')
    : '';
  const quals = d.qualities.map((q) => `${q}p`).join(', ');

  const L = [`${kindEmoji(d)} *${d.title}*${d.year ? ` (${d.year})` : ''}`, ''];
  L.push(`🎭 *Type:* ${kindLabel(d)}`);
  if (d.genres.length) L.push(`🏷 *Genre:* ${d.genres.join(', ')}`);
  if (d.rating) L.push(`⭐ *IMDb:* ${d.rating}/10${d.ratingCount ? ` (${d.ratingCount.toLocaleString('en-US')} votes)` : ''}`);
  if (d.releaseDate) L.push(`📅 *Released:* ${d.releaseDate}`);
  if (!isSeries && d.duration) L.push(`⏱ *Duration:* ${fmtDuration(d.duration)}`);
  if (d.country) L.push(`🌍 *Country:* ${d.country}`);
  if (seasonsLine) L.push(`📺 *Seasons:* ${seasonsLine}`);
  if (quals) L.push(`🎞 *Qualities:* ${quals}`);
  if (audio.length) L.push(`🔊 *Audio:* ${audio.join(', ')}`);
  if (subbed.length) L.push(`💬 *Hard-subbed versions:* ${subbed.join(', ')}`);
  if (d.subtitles.length) L.push(`📝 *Subtitles:* ${d.subtitles.slice(0, 12).join(', ')}${d.subtitles.length > 12 ? ` +${d.subtitles.length - 12}` : ''}`);
  if (d.description) L.push('', `📖 ${d.description.length > 450 ? d.description.slice(0, 450) + '…' : d.description}`);

  const options = isSeries
    ? [['episodes', '📺 Seasons & episodes (download)'], ['trailer', '🎞 Trailer'], ['poster', '🖼 Poster'], ['cast', '👥 Cast & crew']]
    : [['download', '📥 Download (choose quality) — sent as document'], ['trailer', '🎞 Trailer'], ['poster', '🖼 Poster'], ['cast', '👥 Cast & crew']];
  if (!d.trailer) options.splice(options.findIndex((o) => o[0] === 'trailer'), 1);
  L.push('', '*Reply with a number:*', ...options.map(([, label], i) => `*${i + 1}.* ${label}`));
  L.push(`\n🆔 ${d.id}`);
  const caption = L.join('\n') + foot();

  const data = { id: d.id, options: options.map((o) => o[0]), detail: d };
  try {
    if (!d.cover) throw new Error('no cover');
    await ctx.sendMenu({ image: { url: d.cover }, caption }, 'movie:detail', data);
  } catch {
    await ctx.sendMenu({ text: caption }, 'movie:detail', data);
  }
  await react(conn, m, '✅');
}

/** Languages menu — ALWAYS shown (Zahid: users are mostly from Pakistan, Hollywood movies are wanted in Hindi dub). Lists EVERY available language: Original first, then Hindi/Urdu dubs, then other audio dubs, then subtitled versions. When the metadata API lists no dub at all, one quick search looks for a separate Hindi-dubbed title (fail-soft). */
async function chooseLanguage(conn, m, ctx, job) {
  const orig = { id: job.detail.id, detailPath: job.detail.detailPath, name: 'Original Audio', kind: 'audio', original: true, code: '' };
  const langs = job.detail.dubs.length ? job.detail.dubs.map((l) => ({ ...l, detailPath: l.detailPath || (l.id === job.detail.id ? job.detail.detailPath : '') })) : [orig];
  if (job.detail.dubs.length && !langs.some((l) => l.id === job.detail.id)) langs.unshift(orig);
  if (!job.detail.dubs.length) {
    try {
      const r = await api.search(`${job.detail.title} hindi dubbed`, 1, 5, job.detail.type === api.TYPE.SERIES ? 'TV_SERIES' : 'MOVIES');
      const hindi = (r.items || []).find((x) => x.id !== job.detail.id && /hindi/i.test(x.title || ''));
      if (hindi) langs.push({ id: hindi.id, detailPath: hindi.detailPath || '', name: 'Hindi Dubbed', kind: 'audio', original: false, code: 'hi' });
    } catch { /* no Hindi version found — menu still shows */ }
  }
  const isHiUr = (l) => /hindi|urdu|\bhi\b|\bur\b/i.test(`${l.name || ''} ${l.code || ''}`);
  const ordered = [...langs].sort((a, b) => (b.original - a.original) || (isHiUr(b) - isHiUr(a)) || (a.kind === b.kind ? 0 : a.kind === 'audio' ? -1 : 1));
  const rows = ordered.map((l, i) => `*${i + 1}.* ${l.kind === 'audio' ? '🔊' : '💬'} ${l.name}${l.original ? ' ⭐' : ''}${l.kind === 'sub' ? ' _(subtitled video)_' : ''}`);
  const what = job.season ? `${job.detail.title} — ${epTag(job.season, job.episode)}` : job.detail.title;
  const note = ordered.length === 1 ? '\n_No dubbed version found for this title._' : '';
  const text = `🌐 *Choose language*\n🎬 ${what}\n\n${rows.join('\n')}${note}\n\n💬 Reply with a number.${foot()}`;
  await ctx.sendMenu({ text }, 'movie:lang', { ...job, langs: ordered });
}

/** Qualities menu for one language (and one episode for series) */
async function chooseQuality(conn, m, ctx, job) {
  await react(conn, m, '⏳');
  const src = await api.sources(job.lang.id, job.lang.detailPath || job.detail.detailPath, job.season || 0, job.episode || 0, { title: job.detail.title });
  if (!src.files.length) {
    const alt = job.lang.id !== job.detail.id ? ' Try another language.' : '';
    return ctx.reply(`📭 No files available for *${job.detail.title}*${job.season ? ` ${epTag(job.season, job.episode)}` : ''} in *${job.lang.name}*.${alt}`);
  }
  const what = `${job.detail.title}${job.season ? ` — ${epTag(job.season, job.episode)}` : ''}`;

  // [MOVIE-FIX 2026-12-17] Only qualities up to 3 GB are ever listed — bigger
  // ones are hidden, never offered, never linked.
  const allFiles = src.mp4.map((f) => ({ ...f, subtitles: undefined }));
  const files = allFiles.filter((f) => !f.size || f.size <= SHOW_MAX_BYTES);
  const hidden = allFiles.length - files.length;
  const subtitle = pickSubtitle(src.subtitles);
  if (!files.length) {
    return ctx.reply(`📭 No quality up to ${fmtBytes(SHOW_MAX_BYTES)} is available for *${what}* in *${job.lang.name}* — larger qualities are hidden because the bot cannot download them. Try another title.`);
  }
  // Remembered quality (next-episode flow): skip the menu
  if (job.preferHeight) {
    const pick = files.find((f) => f.height === job.preferHeight) || files.find((f) => f.height < job.preferHeight) || files[files.length - 1];
    return deliver(conn, m, ctx, { ...job, file: pick, subtitle, subtitles: src.subtitles });
  }
  if (files.length === 1) return deliver(conn, m, ctx, { ...job, file: files[0], subtitle, subtitles: src.subtitles });

  const rows = files.map((f, i) => `*${i + 1}.* 🎞 *${f.quality}*${f.size ? ` · ${fmtBytes(f.size)}` : ''}${f.codec === 'hevc' ? ' · HEVC' : ''}`);
  const hiddenNote = hidden ? `\n_(${hidden} larger ${hidden > 1 ? 'qualities are' : 'quality is'} hidden — the bot only downloads up to ${fmtBytes(SHOW_MAX_BYTES)}.)_` : '';
  const text = `📥 *Choose quality*\n🎬 ${what}\n🔊 ${job.lang.name}\n\n${rows.join('\n')}${hiddenNote}\n\n💬 Reply with a number. The file is sent as a document.${foot()}`;
  await ctx.sendMenu({ text }, 'movie:quality', { ...job, files, subtitle, subtitles: src.subtitles });
  await react(conn, m, '✅');
}

/** English subtitle first, then Urdu/Hindi, else none */
function pickSubtitle(subs = []) {
  const by = (re) => subs.find((s) => re.test(s.lang) || re.test(s.name));
  return by(/^en$|english/i) || null;
}

/** Progress line for the status message */
function progressText(head, p) {
  const pct = p.total ? Math.min(100, Math.floor((p.done / p.total) * 100)) : 0;
  const bar = '█'.repeat(Math.round(pct / 10)) + '░'.repeat(10 - Math.round(pct / 10));
  const eta = p.speed > 0 && p.total ? fmtDuration(Math.round((p.total - p.done) / p.speed)) : '';
  return `📥 *Downloading…*\n${head}\n\n${bar} ${pct}%\n${fmtBytes(p.done) || '0 MB'} / ${fmtBytes(p.total) || '?'} · ⚡ ${(p.speed / 1048576).toFixed(1)} MB/s${eta ? ` · ⏳ ${eta}` : ''}`;
}

/**
 * [MOVIE-FIX 2026-12-17] ffmpeg helpers — disk only, never RAM; every call has
 * a kill timeout and -nostdin, so a stuck ffmpeg can never hang or crash the bot.
 * All failures return ok:false instead of throwing.
 */
function runFfmpeg(args, timeoutMs) {
  return new Promise((resolve) => {
    let timer = null;
    let stderr = '';
    let done = false;
    const finish = (ok) => { if (done) return; done = true; if (timer) clearTimeout(timer); resolve({ ok, stderr: stderr.slice(-2000) }); };
    let child;
    try {
      child = spawn(FFMPEG, ['-hide_banner', '-nostdin', ...args], { stdio: ['ignore', 'ignore', 'pipe'] });
    } catch { return finish(false); }
    timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* already dead */ } finish(false); }, timeoutMs);
    child.stderr.on('data', (c) => { stderr += String(c); if (stderr.length > 8192) stderr = stderr.slice(-4096); });
    child.on('error', () => finish(false));
    child.on('close', (code) => finish(code === 0));
  });
}

/** Duration in seconds via `ffmpeg -i` (no ffprobe binary in the repo). 0 when unknown. */
async function getDuration(file) {
  const { stderr } = await runFfmpeg(['-i', file], 30_000);
  const m = /Duration:\s*(\d+):(\d+):([\d.]+)/.exec(stderr || '');
  if (!m) return 0;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

/**
 * Compress a movie in place on disk (re-encode, same resolution, CRF 26,
 * veryfast, audio 128k AAC) — size drops ~30–50% with the picture looking
 * the same. Returns { ok, size } — ok:false on timeout/failure (caller falls
 * back to splitting the original, never crashes).
 */
async function compressFile(input, output) {
  const r = await runFfmpeg(['-y', '-i', input, '-map', '0', '-c:v', 'libx264', '-crf', '26', '-preset', 'veryfast', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', output], COMPRESS_TIMEOUT_MS);
  if (!r.ok) return { ok: false, size: 0 };
  try {
    const size = (await fs.promises.stat(output)).size;
    if (size < 1024) return { ok: false, size: 0 };
    return { ok: true, size };
  } catch { return { ok: false, size: 0 }; }
}

/**
 * Split a downloaded mp4 into playable parts (ffmpeg -c copy, one
 * run per part, sequential). Parts are ~PART_BYTES (500 MB), or ~BIG_PART_BYTES
 * (1 GB) for files over BIG_SPLIT_BYTES — so a 3 GB file becomes 3 parts.
 * Every part gets its own moov, so Part 2, Part 3… play on their own — a raw
 * byte-cut would not. Returns [{ path, size }] or null when any part fails
 * (caller deletes the partial parts).
 */
async function splitFile(input, totalSize, duration) {
  if (!duration || duration <= 0) return null;
  const partSize = totalSize > BIG_SPLIT_BYTES ? BIG_PART_BYTES : PART_BYTES;
  const n = Math.max(2, Math.ceil(totalSize / partSize));
  const partDur = duration / n;
  const parts = [];
  for (let i = 0; i < n; i++) {
    const out = path.join(api.TMP_DIR, `${Date.now()}-${Math.random().toString(36).slice(2, 8)}-part${i + 1}.mp4`);
    const start = i * partDur;
    const len = i === n - 1 ? duration - start : partDur;
    const r = await runFfmpeg(['-ss', String(start.toFixed(3)), '-t', String(len.toFixed(3)), '-i', input, '-map', '0', '-c', 'copy', '-avoid_negative_ts', 'make_zero', '-y', out], SPLIT_TIMEOUT_MS);
    if (!r.ok) {
      for (const p of parts) await fs.promises.rm(p.path, { force: true }).catch(() => {});
      return null;
    }
    try {
      const size = (await fs.promises.stat(out)).size;
      if (size < 1024) throw new Error('empty part');
      parts.push({ path: out, size });
    } catch {
      for (const p of parts) await fs.promises.rm(p.path, { force: true }).catch(() => {});
      await fs.promises.rm(out, { force: true }).catch(() => {});
      return null;
    }
  }
  return parts;
}

/**
 * [MOVIE-DL-FIX 2026-12-16] Refresh for downloadToFile: called when every url of the
 * chosen MovieBox file failed to probe (direct CDN 426, cinemind proxy 502).
 * Tries OmegaTech's proxy first (proxy.omegatech.app — different host, proven 206
 * with real mp4 bytes), same quality preferred; only then fresh MovieBox links.
 * Returns the replacement file, or null when neither source has one.
 */
async function refreshDownloadFile(file, detail, lang, season = 0, episode = 0) {
  const id = lang?.id || detail.id;
  const detailPath = lang?.detailPath || detail.detailPath;
  try {
    const o = await api.omegaSources(id, detailPath, season, episode);
    const f = o.mp4.find((x) => x.height === file.height) || o.mp4[o.mp4.length - 1];
    if (f) { console.log('[MOVIE-DL-FIX] refresh → OmegaTech file', f.quality, f.source); return f; }
  } catch (e) { console.log('[MOVIE-DL-FIX] refresh: OmegaTech failed:', e.message); }
  if (!season && !episode) {
    try {
      const l = await api.luminaSources(id, detail?.title || '');
      const f = l.mp4.find((x) => x.height === file.height) || l.mp4[l.mp4.length - 1];
      if (f) { console.log('[MOVIE-FIX] refresh → LUMINA file', f.quality, f.source); return f; }
    } catch (e) { console.log('[MOVIE-FIX] refresh: LUMINA failed:', e.message); }
  }
  try {
    const x = await api.xcasperSources(id, detailPath, season, episode);
    const f = x.mp4.find((y) => y.height === file.height) || x.mp4[x.mp4.length - 1];
    if (f && (!f.size || f.size <= SHOW_MAX_BYTES)) { console.log('[MOVIE-FIX] refresh → XCASPER file', f.quality, f.source); return f; }
  } catch (e) { console.log('[MOVIE-FIX] refresh: XCASPER failed:', e.message); }
  if (detail?.title) {
    try {
      const c = await api.cineSources(detail.title, season, episode);
      const f = c.mp4.find((y) => y.height === file.height) || c.mp4[c.mp4.length - 1];
      if (f && (!f.size || f.size <= SHOW_MAX_BYTES)) { console.log('[MOVIE-FIX] refresh → CINE file', f.quality, f.source); return f; }
    } catch (e) { console.log('[MOVIE-FIX] refresh: CINE failed:', e.message); }
  }
  const src = await api.sources(id, detailPath, season, episode, { fresh: true, title: detail?.title || '' });
  return src.mp4.find((f) => f.height === file.height) || null;
}

/** Download to disk → upload as a WhatsApp document → delete. NEVER sends a link. */
async function deliver(conn, m, ctx, job) {
  const { file, detail, lang } = job;
  const tag = epTag(job.season, job.episode);
  const langTag = lang && !lang.original ? ` [${lang.name}]` : '';
  const baseName = safeName(`${detail.title}${detail.year && !tag ? ` (${detail.year})` : ''}${tag ? ` ${tag}` : ''}${langTag} ${file.quality}`);
  const head = `🎬 *${detail.title}*${detail.year && !tag ? ` (${detail.year})` : ''}${tag ? ` — ${tag}` : ''}\n🎞 ${file.quality}${file.size ? ` · 📦 ${fmtBytes(file.size)}` : ''}${langTag ? ` · 🔊 ${lang.name}` : ''}`;
  // [MOVIE-FIX 2026-12-17] Download failures carry NO link — only an honest reason.
  const failMsg = (why) => `${head}\n\n${why}${foot()}`;
  const docCaption = (extra = '') => `✅ ${head}${extra}${detail.genres?.length ? `\n🏷 ${detail.genres.slice(0, 3).join(', ')}` : ''}${detail.rating ? ` · ⭐ ${detail.rating}` : ''}${foot()}`;

  if (file.size && file.size > SHOW_MAX_BYTES) {
    await ctx.reply(failMsg(`⚠️ This quality is larger than ${fmtBytes(SHOW_MAX_BYTES)} — the bot does not offer it. Pick a lower quality.`));
    return afterEpisode(conn, m, ctx, job);
  }

  const queued = running >= MAX_PARALLEL;
  const status = await conn.sendMessage(ctx.from, { text: `📥 *Downloading…*\n${head}\n\n⏳ ${queued ? 'Queued — another download is running, yours starts next.' : 'Starting fast download…'}` }, { quoted: m }).catch(() => null);
  const edit = (text) => (status?.key ? conn.sendMessage(ctx.from, { text, edit: status.key }).catch(() => {}) : Promise.resolve());
  await react(conn, m, '⬇️');
  await slot();

  let dl = null;
  let sendPath = null;    // file actually uploaded (downloaded, or compressed)
  let compPath = null;    // compressed file, while it exists
  let partPaths = [];     // split parts still on disk
  let sent = false;
  try {
    let lastEdit = 0;
    dl = await api.downloadToFile(file, {
      onProgress: (p) => {
        if (Date.now() - lastEdit < 9_000) return;
        lastEdit = Date.now();
        edit(progressText(head, p));
      },
      // signed links expire / MovieBox urls dead → refreshDownloadFile tries
      // OmegaTech's proxy, then LUMINA, then fresh MovieBox links (see above)
      refresh: () => refreshDownloadFile(file, detail, lang, job.season || 0, job.episode || 0),
    });
    if (dl.size > SHOW_MAX_BYTES) {
      await edit(failMsg(`⚠️ This file is ${fmtBytes(dl.size)} — larger than ${fmtBytes(SHOW_MAX_BYTES)}. Pick a lower quality.`));
      return afterEpisode(conn, m, ctx, job);
    }
    sendPath = dl.path;

    const jpegThumbnail = await thumbFrom(detail.cover);
    const sendDoc = async (docPath, name, caption) => {
      await conn.sendMessage(ctx.from, {
        document: { url: docPath },               // Baileys streams it from disk (no RAM buffer)
        mimetype: 'video/mp4',
        fileName: name,
        caption,
        ...(jpegThumbnail ? { jpegThumbnail } : {}),
      }, { quoted: m, mediaUploadTimeoutMs: 60 * 60_000 });
    };

    if (dl.size <= DIRECT_MAX_BYTES) {
      // Small file — direct download, one document, fastest path.
      await edit(`📤 *Uploading to WhatsApp…*\n${head}\n\n✅ Downloaded ${fmtBytes(dl.size)} in ${fmtDuration(Math.max(1, Math.round(dl.ms / 1000)))} (⚡ ${(dl.speed / 1048576).toFixed(1)} MB/s)\n⏳ Uploading the document, please wait…`);
      await react(conn, m, '📤');
      await sendDoc(sendPath, `${baseName}.mp4`, docCaption());
      sent = true;
    } else {
      // Big file: up to 1.5 GB → first try to compress it inside the bot
      // (same picture, fewer MBs). Over 1.5 GB compression is skipped — a
      // full re-encode would never finish in its time budget, so the bot
      // splits straight away. A failed/timeout compress also falls back
      // to splitting, never keeping the user waiting.
      if (dl.size <= BIG_SPLIT_BYTES) {
        await edit(`🗜️ *Compressing…*\n${head}\n\nThe file is ${fmtBytes(dl.size)} — the bot is compressing it to fewer MBs (quality stays the same).`);
        compPath = path.join(api.TMP_DIR, `${Date.now()}-${Math.random().toString(36).slice(2, 8)}-compressed.mp4`);
        const comp = await compressFile(dl.path, compPath).catch(() => ({ ok: false, size: 0 }));
        if (comp.ok && comp.size > 0 && comp.size < dl.size) {
          await fs.promises.rm(dl.path, { force: true }).catch(() => {});
          sendPath = compPath; compPath = null; // compressed file is now the send file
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
        // Still big — split into playable parts (~500 MB, or ~1 GB for files
        // over 1.5 GB, e.g. a 3 GB file → 3 parts), send one by one.
        const partSize = dl.size > BIG_SPLIT_BYTES ? BIG_PART_BYTES : PART_BYTES;
        await edit(`✂️ *Splitting into parts…*\n${head}\n\n${fmtBytes(dl.size)} is too big for one document — splitting into ~${fmtBytes(partSize)} parts…`);
        const duration = await getDuration(sendPath);
        const parts = duration > 0 ? await splitFile(sendPath, dl.size, duration) : null;
        if (!parts) {
          // Split needs the duration; without it, try the whole file as one
          // document (WhatsApp allows up to 2 GB) instead of failing.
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
      const subs = (job.subtitles || []).filter((s) => s.url);
      if (subs.length && !SEND_SUBS) {
        const rows = subs.map((s, i) => `*${i + 1}.* 📝 ${s.name || s.lang || 'Subtitle'}`);
        await ctx.sendMenu({ text: `📝 *Subtitles — ${detail.title}*\n\n${rows.join('\n')}\n\n💬 Reply with a number to get that subtitle, or ignore this message.${foot()}` }, 'movie:subs', { title: detail.title, subtitles: subs });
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
    console.error('[movie] download/upload failed:', err?.message || err);
    await edit(failMsg(`⚠️ ${dl ? 'Upload to WhatsApp failed' : 'Download failed'} (${String(err?.message || 'unknown error').slice(0, 200)}). Please try again later — the movie service is not responding right now.`));
    await react(conn, m, '⚠️');
  } finally {
    // Crash-safe cleanup: every temp file is removed even on failure.
    await Promise.all([dl?.path, compPath, sendPath, ...partPaths].filter(Boolean).map((p) => fs.promises.rm(p, { force: true }).catch(() => {})));
    release();
  }
  return afterEpisode(conn, m, ctx, job);
}

/** Series: offer the next episode with the same language & quality */
async function afterEpisode(conn, m, ctx, job) {
  if (!job.season) return;
  const seasons = job.detail.seasons || [];
  const cur = seasons.find((s) => s.season === job.season);
  let next = null;
  if (cur && job.episode < cur.episodes) next = { season: job.season, episode: job.episode + 1 };
  else {
    const ns = seasons.filter((s) => s.season > job.season && s.episodes > 0).sort((a, b) => a.season - b.season)[0];
    if (ns) next = { season: ns.season, episode: 1 };
  }
  if (!next) return ctx.reply(`🏁 That was the last available episode of *${job.detail.title}*.`);
  const text = `⏭ *Next:* ${job.detail.title} — ${epTag(next.season, next.episode)}\n\n*1.* 📥 Download next episode (${job.lang?.name || 'same language'}, ${job.file?.quality || 'same quality'})\n*2.* 🎞 Next episode — choose quality\n*3.* 📺 Back to episode list\n\n💬 Reply with a number.${foot()}`;
  await ctx.sendMenu({ text }, 'movie:next', { ...job, next, file: undefined, files: undefined, preferHeight: job.file?.height });
}

function seasonsMenu(ctx, detail) {
  const seasons = detail.seasons.filter((s) => s.episodes > 0);
  if (!seasons.length) return ctx.reply('📭 No episodes are available for this series yet.');
  if (seasons.length === 1) return episodesMenu(ctx, detail, seasons[0].season);
  const rows = seasons.map((s, i) => `*${i + 1}.* Season ${s.season} — ${s.episodes} episode${s.episodes > 1 ? 's' : ''}${s.qualities.length ? ` · up to ${Math.max(...s.qualities)}p` : ''}`);
  return ctx.sendMenu({ text: `📺 *${detail.title}*\n*Choose a season:*\n\n${rows.join('\n')}\n\n💬 Reply with a number (or *1.3* = season 1, episode 3).${foot()}` }, 'movie:seasons', { detail, seasons: seasons.map((s) => s.season) });
}

function episodesMenu(ctx, detail, season) {
  const s = detail.seasons.find((x) => x.season === season);
  if (!s || !s.episodes) return ctx.reply(`📭 Season ${season} has no episodes available.`);
  const nums = Array.from({ length: s.episodes }, (_, i) => i + 1);
  const grid = [];
  for (let i = 0; i < nums.length; i += 5) grid.push(nums.slice(i, i + 5).map((n) => `E${pad2(n)}`).join('  '));
  const text = `📺 *${detail.title}* — Season ${season}\n🎞 ${s.episodes} episodes${s.qualities.length ? ` · ${s.qualities.sort((a, b) => b - a).map((q) => q + 'p').join('/')}` : ''}\n\n${grid.join('\n')}\n\n💬 *Reply with an episode number* (e.g. 1). Reply again with another number for the next one — one by one.${foot()}`;
  return ctx.sendMenu({ text }, 'movie:episodes', { detail, season, max: s.episodes });
}

// ═══════════════════════════════════════════════════════════════════════════
//  Reply handlers (lib/replySession.js)
// ═══════════════════════════════════════════════════════════════════════════
onReply('movie:list', async (conn, mek, m, ctx, sel) => {
  const d = sel.data;
  if (/^(n|next|more|>)$/.test(sel.lower)) {
    if (!d.hasMore) return ctx.reply('📄 No more pages.').then(() => false);
    return showResults(conn, m, ctx, { mode: d.mode, query: d.query, page: d.page + 1, trendingType: d.trendingType });
  }
  if (/^(p|prev|previous|back|<)$/.test(sel.lower)) {
    if (d.page <= 1) return ctx.reply('📄 You are already on the first page.').then(() => false);
    return showResults(conn, m, ctx, { mode: d.mode, query: d.query, page: d.page - 1, trendingType: d.trendingType });
  }
  const item = sel.num && d.items[sel.num - 1];
  if (!item) { await ctx.reply(`⚠️ Reply with a number from 1 to ${d.items.length}${d.hasMore ? ', or *next*' : ''}.`); return false; }
  return showDetails(conn, m, ctx, item.id, item);
});

onReply('movie:detail', async (conn, mek, m, ctx, sel) => {
  const { detail, options } = sel.data;
  const action = sel.num ? options[sel.num - 1] : options.find((o) => o.startsWith(sel.lower));
  if (!action) { await ctx.reply(`⚠️ Reply with a number from 1 to ${options.length}.`); return false; }

  switch (action) {
    case 'download': return chooseLanguage(conn, m, ctx, { action: 'download', detail });
    case 'episodes': return seasonsMenu(ctx, detail);
    case 'trailer': {
      const t = detail.trailer;
      if (!t) return ctx.reply('🎞 No trailer available.');
      await react(conn, m, '🎞');
      // [MOVIE-FIX 2026-12-17] No links are ever sent — if the trailer video
      // cannot be sent, say so plainly instead of dropping a URL.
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
        await conn.sendMessage(ctx.from, { image: { url }, caption: `🖼 *${detail.title}* — ${i ? 'Still (HD)' : 'Poster'}` }, { quoted: m }).catch(() => ctx.reply(url));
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

onReply('movie:seasons', async (conn, mek, m, ctx, sel) => {
  const { detail, seasons } = sel.data;
  // "1.3" → season #1 in the list, episode 3
  const season = seasons[(sel.nums[0] || 0) - 1];
  if (!season) { await ctx.reply(`⚠️ Reply with a number from 1 to ${seasons.length}.`); return false; }
  if (sel.nums.length > 1) {
    const s = detail.seasons.find((x) => x.season === season);
    const ep = sel.nums[1];
    if (!ep || ep > s.episodes) { await ctx.reply(`⚠️ Season ${season} has ${s.episodes} episodes.`); return false; }
    return chooseLanguage(conn, m, ctx, { action: 'download', detail, season, episode: ep });
  }
  return episodesMenu(ctx, detail, season);
});

onReply('movie:episodes', async (conn, mek, m, ctx, sel) => {
  const { detail, season, max } = sel.data;
  const ep = sel.num;
  if (!ep || ep < 1 || ep > max) { await ctx.reply(`⚠️ Reply with an episode number from 1 to ${max}.`); return false; }
  return chooseLanguage(conn, m, ctx, { action: 'download', detail, season, episode: ep });
});

onReply('movie:lang', async (conn, mek, m, ctx, sel) => {
  const lang = sel.num && sel.data.langs[sel.num - 1];
  if (!lang) { await ctx.reply(`⚠️ Reply with a number from 1 to ${sel.data.langs.length}.`); return false; }
  return chooseQuality(conn, m, ctx, { ...sel.data, langs: undefined, lang });
});

onReply('movie:quality', async (conn, mek, m, ctx, sel) => {
  const file = sel.num && sel.data.files[sel.num - 1];
  if (!file) { await ctx.reply(`⚠️ Reply with a number from 1 to ${sel.data.files.length}.`); return false; }
  return deliver(conn, m, ctx, { ...sel.data, files: undefined, file });
});

/** Subtitle menu (sent after the movie) — the user picks a language, the bot sends that .srt. */
onReply('movie:subs', async (conn, mek, m, ctx, sel) => {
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

onReply('movie:next', async (conn, mek, m, ctx, sel) => {
  const d = sel.data;
  if (sel.num === 1) { sel.close(); return chooseQuality(conn, m, ctx, { ...d, ...d.next, next: undefined }); }
  if (sel.num === 2) { sel.close(); return chooseQuality(conn, m, ctx, { ...d, ...d.next, next: undefined, preferHeight: undefined }); }
  if (sel.num === 3) return episodesMenu(ctx, d.detail, d.next.season);
  await ctx.reply('⚠️ Reply 1, 2 or 3.');
  return false;
});

// ═══════════════════════════════════════════════════════════════════════════
//  Commands
// ═══════════════════════════════════════════════════════════════════════════
const help = (p) => `🎬 *AWAN-MD Movie Hub*

• *${p}movie <name>* — search movies
• *${p}series <name>* — search TV / web series
• *${p}trending* [movies | series] — trending now
• *${p}mvinfo <id>* — open a title by its id

*How it works:* reply to the bot's message with a number.
Results → details (poster, rating, languages) → download / trailer / poster.
Series → season → episode → language → quality → file arrives as a document.${foot()}`;

function searchCmd(pattern, alias, mode, desc) {
  cmd({ pattern, alias, desc, category: CAT, react: MODES[mode].emoji, filename: __filename }, async (conn, mek, m, ctx) => {
    const q = (ctx.q || '').trim();
    if (!q) return ctx.reply(help(ctx.prefix));
    try {
      await showResults(conn, m, ctx, { mode, query: q.slice(0, 80) });
    } catch (e) {
      await ctx.reply(`❌ ${e.message}`);
      return false;
    }
  });
}

searchCmd('movie', ['mv', 'film', 'movies'], 'movie', 'Search & download movies (reply with numbers)');
searchCmd('series', ['tv', 'tvshow', 'webseries', 'season'], 'series', 'Search & download TV / web series episode by episode');

cmd({ pattern: 'trending', alias: ['popular', 'trendingmovie'], desc: 'Trending movies & series', category: CAT, react: '🔥', filename: __filename }, async (conn, mek, m, ctx) => {
  const a = (ctx.q || '').toLowerCase();
  const type = /movie|film/.test(a) ? 1 : /series|tv|show/.test(a) ? 2 : 0;
  try { await showResults(conn, m, ctx, { mode: 'all', query: '', trendingType: type }); }
  catch (e) { await ctx.reply(`❌ ${e.message}`); return false; }
});

cmd({ pattern: 'mvinfo', alias: ['movieinfo', 'mvid'], desc: 'Open a movie/series by its subjectId', category: CAT, filename: __filename }, async (conn, mek, m, ctx) => {
  const id = (ctx.q || '').replace(/\D/g, '');
  if (!id) return ctx.usage('mvinfo 3992515881552203432');
  try { await showDetails(conn, m, ctx, id); }
  catch (e) { await ctx.reply(`❌ ${e.message}`); return false; }
});

cmd({ pattern: 'movieapi', alias: ['mvkey', 'moviehealth'], desc: 'Movie API / proxy / disk health check', category: CAT, ownerOnly: true, filename: __filename }, async (conn, mek, m, ctx) => {
  const L = ['🩺 *Movie system check*', ''];
  try {
    const t = Date.now();
    const r = await api.search('Titanic', 1, 4, 'MOVIES');
    L.push(`✅ API ${api.API_BASES[0]} — ${r.items.length} results (${Date.now() - t} ms)`);
    const it = r.items.find((x) => x.type === api.TYPE.MOVIE) || r.items[0];
    const src = await api.sources(it.id, it.detailPath, 0, 0, { fresh: true });
    const f = src.mp4[src.mp4.length - 1];
    L.push(`✅ Media — ${src.mp4.map((x) => x.quality).join(', ')} · ${src.subtitles.length} subtitles`);
    for (const c of api.candidates(f)) {
      const p = await api.probe(c.url, c.kind);
      L.push(`${p.ok ? '✅' : '❌'} ${c.kind} link — ${p.ok ? `HTTP ${p.status}, ${fmtBytes(p.size)}, range ${p.ranges ? 'yes' : 'no'}` : p.error}`);
    }
  } catch (e) { L.push(`❌ ${e.message}`); }
  const free = await api.freeDiskBytes(require('os').tmpdir());
  L.push('', `💾 Free disk: ${Number.isFinite(free) ? fmtBytes(free) : 'unknown'} · Proxy: ${api.PROXY_BASE}`);
  L.push(`📦 Show up to ${fmtBytes(SHOW_MAX_BYTES)} · Direct up to ${fmtBytes(DIRECT_MAX_BYTES)} · Parts ${fmtBytes(PART_BYTES)} (big files: ${fmtBytes(BIG_PART_BYTES)}) · Parallel downloads: ${MAX_PARALLEL}`);
  L.push(`🔗 Sources: MovieBox · OmegaTech · LUMINA · XCASPER · CINE`);
  await ctx.reply(L.join('\n'));
});

// remove leftovers from crashes/restarts (files older than 6 h)
api.cleanupTmp().catch(() => {});

module.exports = { relevance, refine, norm, cleanTitle, refreshDownloadFile, getDuration, compressFile, splitFile };
