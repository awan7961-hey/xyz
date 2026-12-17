/* ─────────────────────────────────────────────────────────────────────────────
 * lib/movieApi.js — MovieBox client + fast, RAM-safe downloader (used by plugins/movie.js)
 *
 * Metadata API : https://movieboxapi.vercel.app/api/*            (MOVIE_API_URL)
 *   /search?query&subjectType=ALL|MOVIES|TV_SERIES&page&perPage
 *   /search-suggestions?query&perPage      /popular-searches      /trending?page&perPage
 *   /homepage                              /item-details?subjectId
 *   /media?subjectId&detailPath&season&episode        ← downloads + captions (main source)
 *   /stream?subjectId&detailPath&season&episode&quality
 *   /subtitles?subjectId&detailPath&season&episode
 * Fallback API : https://api.omegatech.app/api/movie/MovieBox-pro?action=download&subjectId&detailPath&se&ep
 * Media proxy  : https://proxy.cinemind.name.ng  (MEDIA_PROXY_BASE_URL / PUBLIC_BASE_URL)
 *   /api/proxy?url=ENC          (stream, Range OK)     alias /movieapi/proxy
 *   /api/proxy-download?url=ENC&name=Movie&quality=720p (attachment, Range OK) alias /movieapi/proxy-download
 *
 * Download chain for every file (first one that answers 206/200 with video wins):
 *   1. direct CDN url (bcdnw.hakunaymatata.com) with Referer header   → fastest, no middle-man
 *   2. proxy-download url  (cinemind)                                  → works from any server/IP
 *   3. proxy stream url    (cinemind)
 *   4. same chain re-built from a fresh /media (signed links expire) and from OmegaTech
 *   5. XCASPER /api/play → /api/bff/stream (Range OK, exact sizes, 480p free cap)
 *   6. CINE /api/download (TMDB-style, no key, no Range — single connection, size estimated)
 * Files are written straight to disk with N parallel HTTP Range connections (positional writes,
 * ~64 KB buffers each) — a 1–2 GB movie never sits in RAM. Broken connections resume where they
 * stopped. XCASPER and CINE serve the bytes themselves, so the bot downloads from them
 * directly — no Omega/cinemind proxy is involved on those paths. The MovieBox CDN blocks
 * datacenter IPs (426/429), so a plain direct download from the bot's server is impossible;
 * that is why the chain needs these independent sources instead of one proxy.
 * ──────────────────────────────────────────────────────────────────────────── */

'use strict';

try { require('dotenv').config({ quiet: true }); } catch { /* dotenv is optional */ }

const fs = require('fs');
const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const http = require('http');
const https = require('https');
const axios = require('axios');

// ── Config (all overridable from .env) ───────────────────────────────────────
const trim = (s) => String(s || '').trim().replace(/\/+$/, '');
const API_BASES = String(process.env.MOVIE_API_URL || 'https://movieboxapi.vercel.app')
  .split(',').map(trim).filter(Boolean).map((b) => (/\/api$/.test(b) ? b : `${b}/api`));
const OMEGA_URL = trim(process.env.MOVIE_FALLBACK_API || 'https://api.omegatech.app/api/movie/MovieBox-pro');
/** [MOVIE-FIX 2026-12-17] LUMINA (Zukox) — no key needed, free key optional at /keys */
const LUMINA_URL = trim(process.env.MOVIE_LUMINA_API || 'https://api.zukoxmd.my.id/api/v1/moviebox/download');
/** [MOVIE-FIX 2026-12-17] XCASPER + CINE — independent byte paths, no Omega/cinemind proxy needed.
 *  XCASPER: /api/play → /api/bff/stream (Range OK, exact sizes, free tier capped 480p).
 *  CINE: /api/download/<tmdbId> (TMDB-style, no key, NO Range — single connection, size is
 *  estimated as bitrate × runtime, so the exact-size check is skipped for its files). */
const XCASPER_URL = trim(process.env.MOVIE_XCASPER_API || 'https://movieapi.xcasper.tech');
const CINE_URL = trim(process.env.MOVIE_CINE_API || 'https://cine.xcasper.tech');
const XCASPER_REFERER = 'https://movieapi.xcasper.tech/';
const PROXY_BASE = trim(process.env.MEDIA_PROXY_BASE_URL || process.env.PUBLIC_BASE_URL || 'https://proxy.cinemind.name.ng');
const PROXY_CLIENT_IP = String(process.env.PROXY_CLIENT_IP || '').trim();
const CDN_REFERER = String(process.env.MOVIE_CDN_REFERER || 'https://videodownloader.site/').trim();
const UA = process.env.MOVIE_USER_AGENT || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const TIMEOUT_MS = Number(process.env.MOVIE_API_TIMEOUT_MS) || 25_000;
const DL_CONNECTIONS = Math.min(16, Math.max(1, Number(process.env.MOVIE_DL_CONNECTIONS) || 6));
const DL_IDLE_MS = Number(process.env.MOVIE_DL_IDLE_MS) || 45_000;      // no bytes for this long → reconnect
const DL_PART_RETRIES = Number(process.env.MOVIE_DL_RETRIES) || 6;
/** URL order: "direct,download,stream" (default) — e.g. MOVIE_URL_ORDER=download,stream,direct */
const URL_ORDER = String(process.env.MOVIE_URL_ORDER || 'direct,download,stream').split(',').map((s) => s.trim()).filter(Boolean);

const keepAlive = { http: new http.Agent({ keepAlive: true, maxSockets: 32 }), https: new https.Agent({ keepAlive: true, maxSockets: 32 }) };
const client = axios.create({ httpAgent: keepAlive.http, httpsAgent: keepAlive.https, maxRedirects: 5, validateStatus: () => true });
console.log('[MOVIE-DL-FIX] movieApi.js loaded — OmegaTech download fallback (2026-12-16)');

class MovieApiError extends Error {
  constructor(message, code, status) { super(message); this.code = code; this.status = status; }
}

// ── Small TTL cache (search / info / media) ──────────────────────────────────
const cache = new Map();
const CACHE_MAX = 600;
const TTL = { search: 20 * 60_000, info: 60 * 60_000, media: 20 * 60_000, list: 15 * 60_000 };
function cacheGet(k) {
  const e = cache.get(k);
  if (!e) return undefined;
  if (Date.now() - e.at > e.ttl) { cache.delete(k); return undefined; }
  return e.value;
}
function cacheSet(k, value, ttl) {
  cache.set(k, { at: Date.now(), ttl, value });
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const qs = (o) => Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');

/** GET JSON from the metadata API (tries every base, retries network/5xx). */
async function get(route, params = {}, { ttl = 0, retries = 2 } = {}) {
  const query = qs(params);
  const ck = `${route}?${query}`;
  if (ttl) { const hit = cacheGet(ck); if (hit !== undefined) return hit; }
  const run = (async () => {
    let lastErr;
    for (let attempt = 0; attempt <= retries; attempt++) {
      for (const base of API_BASES) {
        try {
          const res = await client.get(`${base}${route}${query ? `?${query}` : ''}`, {
            timeout: TIMEOUT_MS, headers: { Accept: 'application/json', 'User-Agent': UA },
          });
          const body = res.data;
          if (res.status >= 200 && res.status < 300 && body && typeof body === 'object' && body.status !== 'error') return body;
          lastErr = new MovieApiError(body?.message || body?.error || `Movie API error (HTTP ${res.status})`, 'API', res.status);
          if (res.status === 404 || res.status === 400) throw lastErr;
        } catch (e) {
          if (e instanceof MovieApiError && (e.status === 404 || e.status === 400)) throw e;
          lastErr = e instanceof MovieApiError ? e
            : new MovieApiError(e.code === 'ECONNABORTED' ? 'Movie server timed out.' : `Network error: ${e.message}`, 'NETWORK');
        }
      }
      if (attempt < retries) await sleep(800 * (attempt + 1));
    }
    throw lastErr || new MovieApiError('Movie server is unavailable.', 'UPSTREAM');
  })();
  if (ttl) {
    cacheSet(ck, run, ttl);
    run.then((v) => cacheSet(ck, v, ttl), () => cache.delete(ck));
  }
  return run;
}

// ── Normalizers ──────────────────────────────────────────────────────────────
/** subjectType: 1 = movie, 2 = series/TV/anime series, 6 = music video, others = misc */
const TYPE = { MOVIE: 1, SERIES: 2, MUSIC: 6 };

function normalizeDub(d = {}) {
  return {
    id: String(d.subjectId || ''),
    name: d.lanName || d.lanCode || 'Unknown',
    code: d.lanCode || '',
    original: !!d.original,
    kind: Number(d.type) === 1 ? 'sub' : 'audio',
    detailPath: d.detailPath || '',
  };
}

function normalizeItem(it = {}, extra = {}) {
  const id = String(it.subjectId || it.id || '');
  const genres = Array.isArray(it.genres) ? it.genres : String(it.genre || '').split(',').map((g) => g.trim()).filter(Boolean);
  const res = extra.resource || it.resource;
  return {
    id,
    type: Number(it.subjectType) || 0,
    title: String(it.title || '').trim(),
    year: it.releaseDate ? String(it.releaseDate).slice(0, 4) : '',
    releaseDate: it.releaseDate || '',
    duration: Number(it.duration) || 0,
    genres,
    country: it.countryName || '',
    rating: it.imdbRatingValue || '',
    ratingCount: Number(it.imdbRatingCount) || 0,
    description: it.description || extra.metadata?.description || '',
    cover: (typeof it.cover === 'object' ? it.cover?.url : it.cover) || '',
    still: it.stills?.url || '',
    trailer: it.trailer?.videoAddress?.url ? {
      url: it.trailer.videoAddress.url,
      size: Number(it.trailer.videoAddress.size) || 0,
      duration: Number(it.trailer.videoAddress.duration) || 0,
    } : null,
    subtitles: String(it.subtitles || '').split(',').map((s) => s.trim()).filter(Boolean),
    dubs: Array.isArray(it.dubs) ? it.dubs.map(normalizeDub) : [],
    season: Number(it.season) || 0,
    detailPath: it.detailPath || '',
    hasResource: it.hasResource !== false,
    isAdult: !!it.isPornographic || !!it.webHighRisk || genres.some((g) => /adult|erotic|porn/i.test(g)),
    stars: Array.isArray(extra.stars) ? extra.stars.map((s) => ({ name: s.name, role: s.character || '' })) : [],
    seasons: Array.isArray(res?.seasons)
      ? res.seasons.filter((s) => Number(s.se) > 0).map((s) => ({
        season: Number(s.se), episodes: Number(s.maxEp) || 0,
        qualities: [...new Set((s.resolutions || []).map((r) => Number(r.resolution)).filter(Boolean))],
      }))
      : [],
    qualities: Array.isArray(res?.seasons)
      ? [...new Set(res.seasons.flatMap((s) => (s.resolutions || []).map((r) => Number(r.resolution))).filter(Boolean))].sort((a, b) => b - a)
      : [],
  };
}

function readPager(p = {}, page = 1) {
  const cur = Number(p.page) || page;
  return {
    page: cur,
    perPage: Number(p.perPage) || 0,
    hasMore: !!p.hasMore,
    nextPage: p.nextPage != null && p.nextPage !== '' ? Number(p.nextPage) : (p.hasMore ? cur + 1 : null),
    total: Number(p.totalCount) || 0,
  };
}

// ── Discovery endpoints ──────────────────────────────────────────────────────
const SUBJECT = { 0: 'ALL', 1: 'MOVIES', 2: 'TV_SERIES', all: 'ALL', movie: 'MOVIES', series: 'TV_SERIES' };

/** type: 'ALL' | 'MOVIES' | 'TV_SERIES' (or 0/1/2) */
async function search(query, page = 1, perPage = 20, type = 'ALL') {
  const subjectType = SUBJECT[type] || type || 'ALL';
  const body = await get('/search', { query, subjectType, page, perPage }, { ttl: TTL.search });
  const d = body?.data || {};
  return { items: (d.items || []).map((x) => normalizeItem(x)), pager: readPager(d.pager, page) };
}
async function suggestions(query, perPage = 10) {
  const body = await get('/search-suggestions', { query, perPage }, { ttl: TTL.search });
  return (body?.data?.items || []).map((x) => x.word).filter(Boolean);
}
async function popularSearches() {
  const body = await get('/popular-searches', {}, { ttl: TTL.list });
  return (body?.data?.everyoneSearch || []).map((x) => x.title).filter(Boolean);
}
/** trending pages start at 0 on this API; we expose them 1-based */
async function trending(page = 1, perPage = 20) {
  const body = await get('/trending', { page: page - 1, perPage }, { ttl: TTL.list });
  const d = body?.data || {};
  return { items: (d.subjectList || []).map((x) => normalizeItem(x)), pager: { ...readPager(d.pager, page), page } };
}
async function homepage() {
  return (await get('/homepage', {}, { ttl: TTL.list }))?.data;
}
async function info(id) {
  const body = await get('/item-details', { subjectId: id }, { ttl: TTL.info });
  const d = body?.data || {};
  if (!d.subject) throw new MovieApiError('Title not found.', 'NOT_FOUND', 404);
  return normalizeItem(d.subject, d);
}

// ── Media links ──────────────────────────────────────────────────────────────
/** Pull the real CDN url out of a proxy url (…/proxy?url=ENC) */
function unwrapProxy(u) {
  try {
    const x = new URL(u);
    if (/\/proxy(-download)?$/.test(x.pathname) && x.searchParams.get('url')) return x.searchParams.get('url');
  } catch { /* ignore */ }
  return '';
}
const proxyStreamUrl = (direct) => `${PROXY_BASE}/api/proxy?url=${encodeURIComponent(direct)}`;
const proxyDownloadUrl = (direct, name = 'Movie', quality = '') =>
  `${PROXY_BASE}/api/proxy-download?url=${encodeURIComponent(direct)}&name=${encodeURIComponent(name)}${quality ? `&quality=${encodeURIComponent(quality)}` : ''}`;

/** Re-point any proxy link to the configured proxy host (in case the API returns another one) */
function rehost(u) {
  try {
    const x = new URL(u);
    const p = new URL(PROXY_BASE);
    if (/\/proxy(-download)?$/.test(x.pathname) && x.host !== p.host) { x.protocol = p.protocol; x.host = p.host; }
    return x.toString();
  } catch { return u; }
}

function makeFile({ height, size, duration, codec, vipLocked, id, direct, stream, download, source }) {
  direct = direct || unwrapProxy(stream) || unwrapProxy(download);
  const quality = `${height}p`;
  if (direct) {
    stream = stream ? rehost(stream) : proxyStreamUrl(direct);
    download = download ? rehost(download) : proxyDownloadUrl(direct, 'Movie', quality);
  }
  return {
    id: String(id || ''), quality, height: Number(height) || 0, format: 'MP4',
    size: Number(size) || 0, duration: Number(duration) || 0, codec: codec || '', vipLocked: !!vipLocked,
    directUrl: direct || '', streamUrl: stream || '', downloadUrl: download || '', source,
  };
}

function pickSubs(list = []) {
  return list.map((c) => ({
    id: String(c.id || ''), lang: c.lan || c.lang || '', name: c.lanName || c.langName || c.label || c.lan || '',
    url: c.url || '', size: Number(c.size) || 0,
  })).filter((c) => c.url);
}

async function mediaFromMoviebox(id, detailPath, season, episode, fresh) {
  const params = { subjectId: id, detailPath, season, episode };
  const body = await get('/media', params, { ttl: fresh ? 0 : TTL.media });
  const dl = body?.data?.downloads?.data || {};
  let files = (dl.downloads || []).map((r) => makeFile({
    height: r.resolution, size: r.size, duration: r.duration, codec: r.codecName, vipLocked: r.vipLocked, id: r.id,
    direct: r.url, stream: r.streamUrl, download: r.downloadUrl || r.download_url, source: 'moviebox',
  }));
  // Some titles only fill the "stream" block — use it when downloads are empty/locked
  const streams = body?.data?.stream?.data?.streams || [];
  for (const s of streams) {
    const h = Number(s.resolutions) || 0;
    if (!h || files.some((f) => f.height === h && (f.directUrl || f.downloadUrl))) continue;
    files = files.filter((f) => f.height !== h);
    files.push(makeFile({ height: h, size: s.size, duration: s.duration, codec: s.codecName, id: s.id, stream: s.url, source: 'moviebox-stream' }));
  }
  const subs = pickSubs(dl.captions || body?.data?.subtitles?.data?.captions || []);
  return { files, subtitles: subs };
}

async function mediaFromOmega(id, detailPath, season, episode) {
  const url = `${OMEGA_URL}?${qs({ action: 'download', subjectId: id, detailPath, se: season, ep: episode })}`;
  const res = await client.get(url, { timeout: TIMEOUT_MS + 10_000, headers: { Accept: 'application/json', 'User-Agent': UA } });
  const b = res.data;
  if (res.status !== 200 || !b?.success) throw new MovieApiError(`Fallback API failed (HTTP ${res.status})`, 'API', res.status);
  const files = (b.qualities || []).map((q) => makeFile({
    height: parseInt(q.quality || q.resolution, 10), size: q.size, duration: q.duration, codec: q.codec, vipLocked: q.vipLocked, id: q.id,
    direct: q.directUrl, stream: q.streamUrl, download: q.downloadUrl, source: 'omegatech',
  }));
  return { files, subtitles: pickSubs(b.subtitles || []) };
}

/**
 * [MOVIE-DL-FIX 2026-12-16] OmegaTech files on their own — same shape as sources().
 * Used by plugins/movie.js refreshDownloadFile: when every MovieBox url fails to
 * probe (direct CDN 426, cinemind proxy 502), the download switches to the
 * OmegaTech proxy (proxy.omegatech.app), which answers 206 with real mp4 bytes.
 */
async function omegaSources(id, detailPath, season = 0, episode = 0) {
  const out = await mediaFromOmega(id, detailPath, season, episode);
  if (!out.files.length) throw new MovieApiError('No sources found.', 'NOT_FOUND', 404);
  const files = out.files.sort((a, b) => b.height - a.height);
  return {
    files,
    mp4: files.filter((f) => !f.vipLocked && (f.directUrl || f.downloadUrl || f.streamUrl)),
    subtitles: out.subtitles,
  };
}

/**
 * [MOVIE-FIX 2026-12-17] LUMINA (Zukox) — https://api.zukoxmd.my.id
 * GET /api/v1/moviebox/download?q=<title>&id=<subjectId> — NO key needed
 * (verified live 2026-12-17: no key, a fake key, and id-only all answer 200
 * with 1080p/720p/480p/360p). A free key can be created at /keys (name only)
 * but the bot never sends one. Returns fresh proxy.omegatech.app stream
 * links (the same Omega proxy the bot already uses). Movies only — the
 * endpoint has no season/episode params.
 */
async function mediaFromLumina(id, title) {
  const params = {};
  if (title) params.q = title;
  if (id) params.id = id;
  if (!params.q && !params.id) throw new MovieApiError('LUMINA needs a title or id', 'SKIP', 0);
  const res = await client.get(LUMINA_URL, { params, timeout: TIMEOUT_MS + 10_000, headers: { Accept: 'application/json', 'User-Agent': UA } });
  const b = res.data;
  if (res.status !== 200 || !b?.ok || !Array.isArray(b.qualities)) throw new MovieApiError(`LUMINA failed (HTTP ${res.status})`, 'API', res.status);
  const files = (b.qualities || []).map((q) => makeFile({
    height: parseInt(q.quality, 10), size: q.sizeBytes, duration: null, codec: null, vipLocked: false, id: b.id || id,
    direct: null, stream: q.url, download: q.url, source: 'lumina',
  }));
  return { files, subtitles: [] };
}

/** LUMINA files on their own — same shape as sources(). Movies only. */
async function luminaSources(id, title) {
  const out = await mediaFromLumina(id, title);
  if (!out.files.length) throw new MovieApiError('No sources found.', 'NOT_FOUND', 404);
  const files = out.files.sort((a, b) => b.height - a.height);
  return {
    files,
    mp4: files.filter((f) => !f.vipLocked && (f.directUrl || f.downloadUrl || f.streamUrl)),
    subtitles: out.subtitles,
  };
}

/**
 * [MOVIE-FIX 2026-12-17] XCASPER — https://movieapi.xcasper.tech
 * GET /api/play?subjectId&detailPath&se&ep with Chrome UA + Referer (plain curl
 * gets 403 "Automated requests are not allowed"). data.streams[] carries the
 * exact size + a proxyUrl/downloadUrl to /api/bff/stream (Range OK, 206).
 * The signed direct CDN url in `url` is NOT used — it 426s from datacenter IPs.
 * Free tier serves 360p/480p only. Movies and episodes (se/ep) both work.
 */
async function mediaFromXcasper(id, detailPath, season = 0, episode = 0) {
  const params = { subjectId: id };
  if (detailPath) params.detailPath = detailPath;
  if (season) params.se = season;
  if (episode) params.ep = episode;
  const res = await client.get(`${XCASPER_URL}/api/play`, {
    params, timeout: TIMEOUT_MS + 10_000,
    headers: { Accept: 'application/json', 'User-Agent': UA, Referer: XCASPER_REFERER },
  });
  const b = res.data;
  const streams = b?.data?.streams || [];
  if (res.status !== 200 || !b?.success || !streams.length) throw new MovieApiError(`XCASPER failed (HTTP ${res.status})`, 'API', res.status);
  const files = streams.map((s) => makeFile({
    height: parseInt(s.resolutions, 10), size: Number(s.size) || 0, duration: Number(s.duration) || 0,
    codec: s.codecName, vipLocked: s.vipLocked, id: s.id || id,
    direct: null, stream: s.proxyUrl, download: s.downloadUrl, source: 'xcasper',
  }));
  const subtitles = (b?.data?.subtitles || []).map((s) => ({
    id: String(s.id || ''), lang: s.languageCode || '', name: s.language || s.languageCode || '',
    url: s.url || '', size: 0,
  })).filter((s) => s.url);
  return { files, subtitles };
}

/** XCASPER files on their own — same shape as sources(). Movies and episodes. */
async function xcasperSources(id, detailPath, season = 0, episode = 0) {
  const out = await mediaFromXcasper(id, detailPath, season, episode);
  if (!out.files.length) throw new MovieApiError('No sources found.', 'NOT_FOUND', 404);
  const files = out.files.sort((a, b) => b.height - a.height);
  return {
    files,
    mp4: files.filter((f) => !f.vipLocked && (f.directUrl || f.downloadUrl || f.streamUrl)),
    subtitles: out.subtitles,
  };
}

/**
 * [MOVIE-FIX 2026-12-17] CINE — https://cine.xcasper.tech (TMDB-style, no key)
 * /api/search?q=<title> → TMDB id, /api/movie/<id> (runtime minutes) or
 * /api/tv/<id>/season/<se> (episode runtime), /api/stream/movie|tv (bitrate of
 * the default rendition). The file comes from /api/download/<id> (or
 * /api/download/tv/<id>/<se>/<ep>) with NO quality param — the default
 * rendition only; explicit quality labels trigger a slow server re-encode.
 * No Range (single connection, no resume) and no Content-Length, so the size
 * is an estimate (bitrate × runtime) and the file is marked estimatedSize —
 * downloadToFile skips its exact-size check for such files.
 */
async function mediaFromCine(title, season = 0, episode = 0) {
  if (!title) throw new MovieApiError('CINE needs a title', 'SKIP', 0);
  const wantTv = !!(season || episode);
  const sRes = await client.get(`${CINE_URL}/api/search`, {
    params: { q: title }, timeout: TIMEOUT_MS + 10_000,
    headers: { Accept: 'application/json', 'User-Agent': UA },
  });
  const items = sRes.data?.result?.moviesTv || [];
  if (sRes.status !== 200 || !items.length) throw new MovieApiError(`CINE search failed (HTTP ${sRes.status})`, 'API', sRes.status);
  const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const typed = items.filter((x) => (wantTv ? x.type === 'tv' : x.type === 'movie'));
  const hit = typed.find((x) => norm(x.title) === norm(title)) || typed[0];
  if (!hit) throw new MovieApiError('CINE: no matching title', 'NOT_FOUND', 404);
  let runtimeSec = 0;
  if (!wantTv) {
    const dRes = await client.get(`${CINE_URL}/api/movie/${hit.id}`, { timeout: TIMEOUT_MS, headers: { Accept: 'application/json', 'User-Agent': UA } });
    runtimeSec = (Number(dRes.data?.result?.runtime) || 0) * 60;
  } else {
    const dRes = await client.get(`${CINE_URL}/api/tv/${hit.id}/season/${season}`, { timeout: TIMEOUT_MS, headers: { Accept: 'application/json', 'User-Agent': UA } });
    const ep = (dRes.data?.result?.episodes || []).find((e) => Number(e.episode) === Number(episode));
    runtimeSec = (Number(ep?.runtime) || 0) * 60;
  }
  const stUrl = wantTv ? `${CINE_URL}/api/stream/tv/${hit.id}/${season}/${episode}` : `${CINE_URL}/api/stream/movie/${hit.id}`;
  const stRes = await client.get(stUrl, { timeout: TIMEOUT_MS, headers: { Accept: 'application/json', 'User-Agent': UA } });
  const q0 = (stRes.data?.result?.qualities || [])[0];
  if (stRes.status !== 200 || !q0) throw new MovieApiError(`CINE stream failed (HTTP ${stRes.status})`, 'API', stRes.status);
  const dlUrl = wantTv ? `${CINE_URL}/api/download/tv/${hit.id}/${season}/${episode}` : `${CINE_URL}/api/download/${hit.id}`;
  const height = parseInt(String(q0.label || ''), 10) || 0;
  const estSize = runtimeSec > 0 && Number(q0.bitrate) > 0 ? Math.round((Number(q0.bitrate) * runtimeSec) / 8) : 0;
  const f = makeFile({
    height, size: estSize, duration: runtimeSec, codec: 'h264', id: String(hit.id),
    direct: null, stream: dlUrl, download: dlUrl, source: 'cine',
  });
  f.estimatedSize = true;
  return { files: [f], subtitles: [] };
}

/** CINE files on their own — same shape as sources(). Movies and episodes. */
async function cineSources(title, season = 0, episode = 0) {
  const out = await mediaFromCine(title, season, episode);
  if (!out.files.length) throw new MovieApiError('No sources found.', 'NOT_FOUND', 404);
  const files = out.files.sort((a, b) => b.height - a.height);
  return {
    files,
    mp4: files.filter((f) => !f.vipLocked && (f.directUrl || f.downloadUrl || f.streamUrl)),
    subtitles: out.subtitles,
  };
}

/**
 * Downloadable files for a movie (season/episode 0) or an episode.
 * → { files:[{quality,height,size,directUrl,downloadUrl,streamUrl,vipLocked,...}], mp4:[usable, best first], subtitles:[...] }
 */
async function sources(id, detailPath, season = 0, episode = 0, { fresh = false, title = '' } = {}) {
  let out = null; let lastErr;
  try { out = await mediaFromMoviebox(id, detailPath, season, episode, fresh); } catch (e) { lastErr = e; }
  if (!out || !out.files.some((f) => !f.vipLocked && (f.directUrl || f.downloadUrl))) {
    try {
      const o = await mediaFromOmega(id, detailPath, season, episode);
      if (o.files.length) out = { files: o.files, subtitles: out?.subtitles?.length ? out.subtitles : o.subtitles };
    } catch (e) { lastErr = lastErr || e; }
  }
  if ((!out || !out.files.some((f) => !f.vipLocked && (f.directUrl || f.downloadUrl))) && title && !season && !episode) {
    try {
      const l = await mediaFromLumina(id, title);
      if (l.files.length) out = { files: l.files, subtitles: out?.subtitles?.length ? out.subtitles : l.subtitles };
    } catch (e) { lastErr = lastErr || e; }
  }
  if (!out || !out.files.some((f) => !f.vipLocked && (f.directUrl || f.downloadUrl))) {
    try {
      const x = await mediaFromXcasper(id, detailPath, season, episode);
      if (x.files.length) out = { files: x.files, subtitles: out?.subtitles?.length ? out.subtitles : x.subtitles };
    } catch (e) { lastErr = lastErr || e; }
  }
  if ((!out || !out.files.some((f) => !f.vipLocked && (f.directUrl || f.downloadUrl || f.streamUrl))) && title) {
    try {
      const c = await mediaFromCine(title, season, episode);
      if (c.files.length) out = { files: c.files, subtitles: out?.subtitles?.length ? out.subtitles : c.subtitles };
    } catch (e) { lastErr = lastErr || e; }
  }
  if (!out) throw lastErr || new MovieApiError('No sources found.', 'NOT_FOUND', 404);
  const files = out.files.sort((a, b) => b.height - a.height);
  return {
    files,
    mp4: files.filter((f) => !f.vipLocked && (f.directUrl || f.downloadUrl || f.streamUrl)),
    subtitles: out.subtitles,
  };
}

async function subtitles(id, detailPath, season = 0, episode = 0) {
  const body = await get('/subtitles', { subjectId: id, detailPath, season, episode }, { ttl: TTL.media });
  return pickSubs(body?.data?.data?.captions || []);
}

// ── Probing & downloading ────────────────────────────────────────────────────
function headersFor(kind) {
  const h = { 'User-Agent': UA, Accept: '*/*', 'Accept-Encoding': 'identity' };
  if (kind === 'direct') { h.Referer = CDN_REFERER; h.Origin = CDN_REFERER.replace(/\/+$/, ''); }
  else if (PROXY_CLIENT_IP) { h['X-Forwarded-For'] = PROXY_CLIENT_IP; h['X-Real-IP'] = PROXY_CLIENT_IP; }
  return h;
}

/** Candidate urls for a file, in the configured order. */
function candidates(file) {
  const map = { direct: file.directUrl, download: file.downloadUrl, stream: file.streamUrl };
  const seen = new Set();
  return URL_ORDER.map((kind) => ({ kind, url: map[kind] })).filter((c) => c.url && !seen.has(c.url) && seen.add(c.url));
}

/** 1-byte Range request → { ok, size, ranges, type, status, error } */
async function probe(url, kind = 'download') {
  try {
    const res = await client.get(url, { timeout: 20_000, responseType: 'stream', headers: { ...headersFor(kind), Range: 'bytes=0-0' } });
    const type = String(res.headers['content-type'] || '');
    const cr = String(res.headers['content-range'] || '');
    const size = Number(cr.split('/')[1]) || (res.status === 200 ? Number(res.headers['content-length']) : 0) || 0;
    res.data.destroy();
    const ok = (res.status === 206 || res.status === 200) && !/json|html|text\//i.test(type);
    return { ok, size, ranges: res.status === 206 && !!cr, type, status: res.status, error: ok ? '' : `HTTP ${res.status}` };
  } catch (e) {
    return { ok: false, size: 0, ranges: false, type: '', status: 0, error: e.message };
  }
}

/** Download one byte range [start,end] into fd at the same offset, resuming on errors. */
async function fetchPart(url, kind, fd, start, end, state, signal) {
  let pos = start;
  let tries = 0;
  while (pos <= end) {
    if (signal?.aborted) throw new Error('aborted');
    try {
      const res = await client.get(url, {
        responseType: 'stream', timeout: 30_000, signal,
        headers: { ...headersFor(kind), Range: `bytes=${pos}-${end}` },
      });
      if (res.status !== 206) { res.data.destroy(); throw new Error(`HTTP ${res.status} on range request`); }
      await new Promise((resolve, reject) => {
        let idle = setTimeout(() => res.data.destroy(new Error('stalled')), DL_IDLE_MS);
        let writing = Promise.resolve();
        res.data.on('data', (chunk) => {
          clearTimeout(idle);
          idle = setTimeout(() => res.data.destroy(new Error('stalled')), DL_IDLE_MS);
          const at = pos; pos += chunk.length; state.done += chunk.length;
          res.data.pause();
          writing = writing.then(() => new Promise((ok, ko) => fs.write(fd, chunk, 0, chunk.length, at, (err) => (err ? ko(err) : ok()))))
            .then(() => res.data.resume(), (err) => res.data.destroy(err));
        });
        res.data.on('end', () => { clearTimeout(idle); writing.then(resolve, reject); });
        res.data.on('error', (err) => { clearTimeout(idle); writing.finally(() => reject(err)); });
      });
      if (pos <= end) throw new Error('connection closed early');
    } catch (e) {
      if (signal?.aborted) throw e;
      if (++tries > DL_PART_RETRIES) throw e;
      await sleep(Math.min(8000, 700 * tries));
    }
  }
}

/** Single-connection download (server without Range support). */
async function fetchWhole(url, kind, dest, state, signal) {
  const res = await client.get(url, { responseType: 'stream', timeout: 30_000, signal, headers: headersFor(kind) });
  if (res.status !== 200) { res.data.destroy(); throw new Error(`HTTP ${res.status}`); }
  await new Promise((resolve, reject) => {
    const out = fs.createWriteStream(dest);
    let idle = setTimeout(() => res.data.destroy(new Error('stalled')), DL_IDLE_MS);
    res.data.on('data', (c) => { state.done += c.length; clearTimeout(idle); idle = setTimeout(() => res.data.destroy(new Error('stalled')), DL_IDLE_MS); });
    res.data.on('error', (e) => { clearTimeout(idle); out.destroy(); reject(e); });
    out.on('error', reject);
    out.on('finish', () => { clearTimeout(idle); resolve(); });
    res.data.pipe(out);
  });
}

async function freeDiskBytes(dir) {
  try { const s = await fsp.statfs(dir); return Number(s.bavail) * Number(s.bsize); } catch { return Infinity; }
}

const TMP_DIR = process.env.MOVIE_TMP_DIR || path.join(os.tmpdir(), 'awan-movie');

/**
 * Download a file (from sources().mp4) to disk using the fastest working url.
 * opts: { dest, connections, onProgress({done,total,speed,kind}), refresh: async () => file|null, signal }
 * → { path, size, kind, url, ms, speed }
 */
async function downloadToFile(file, opts = {}) {
  await fsp.mkdir(TMP_DIR, { recursive: true });
  const dest = opts.dest || path.join(TMP_DIR, `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.mp4`);
  const conns = Math.max(1, opts.connections || DL_CONNECTIONS);
  const errors = [];
  let current = file;

  for (let round = 0; round < 2; round++) {
    for (const { kind, url } of candidates(current)) {
      const p = await probe(url, kind);
      if (!p.ok) { errors.push(`${kind}: ${p.error}`); continue; }
      const total = p.size || current.size || 0;
      const free = await freeDiskBytes(path.dirname(dest));
      if (total && free < total * 2.1) throw new MovieApiError(`Not enough disk space (need ~${Math.ceil((total * 2.1) / 1048576)} MB free, have ${Math.floor(free / 1048576)} MB).`, 'DISK');

      const state = { done: 0 };
      const t0 = Date.now();
      let timer = null;
      if (opts.onProgress) {
        let last = { t: t0, d: 0 };
        timer = setInterval(() => {
          const now = Date.now();
          const speed = ((state.done - last.d) * 1000) / Math.max(1, now - last.t);
          last = { t: now, d: state.done };
          try { opts.onProgress({ done: state.done, total, speed, kind }); } catch { /* ignore */ }
        }, Number(process.env.MOVIE_PROGRESS_MS) || 10_000);
      }
      try {
        if (p.ranges && total > 0) {
          const fd = fs.openSync(dest, 'w');
          try {
            fs.ftruncateSync(fd, total);
            // split into chunks (≥ 8 MB) and let `conns` workers pull them — fast links get more work
            const chunk = Math.max(8 * 1048576, Math.ceil(total / (conns * 4)));
            const parts = [];
            for (let s = 0; s < total; s += chunk) parts.push([s, Math.min(total - 1, s + chunk - 1)]);
            let next = 0;
            const ac = new AbortController();
            const signal = opts.signal ? AbortSignal.any([opts.signal, ac.signal]) : ac.signal;
            const worker = async () => {
              while (next < parts.length) {
                const [a, b] = parts[next++];
                await fetchPart(url, kind, fd, a, b, state, signal);
              }
            };
            try { await Promise.all(Array.from({ length: Math.min(conns, parts.length) }, worker)); }
            catch (e) { ac.abort(); throw e; }
          } finally { fs.closeSync(fd); }
        } else {
          await fetchWhole(url, kind, dest, state, opts.signal);
        }
        const size = (await fsp.stat(dest)).size;
        // Enforce the size only when the probe gave a real one (Content-Length
        // or Content-Range). Estimated sizes (CINE: bitrate × runtime) are
        // approximate by nature — a mismatch there is not a corrupt file.
        if (p.size && size !== p.size) throw new Error(`size mismatch ${size}/${p.size}`);
        if (size < 1024) throw new Error('file too small');
        const ms = Date.now() - t0;
        return { path: dest, size, kind, url, ms, speed: (size * 1000) / Math.max(1, ms) };
      } catch (e) {
        if (e instanceof MovieApiError) throw e;
        errors.push(`${kind}: ${e.message}`);
        await fsp.rm(dest, { force: true });
        if (opts.signal?.aborted) break;
      } finally { if (timer) clearInterval(timer); }
    }
    // signed links may have expired → ask the API again once
    if (round === 0 && typeof opts.refresh === 'function') {
      const f = await opts.refresh().catch(() => null);
      if (!f) break;
      current = f;
    } else break;
  }
  throw new MovieApiError(`Download failed (${errors.join(' | ') || 'no working link'})`, 'DOWNLOAD');
}

/** Small files (subtitles, posters) → Buffer */
async function fetchBuffer(url, max = 5 * 1048576) {
  const res = await client.get(url, { responseType: 'arraybuffer', timeout: 20_000, maxContentLength: max, headers: { 'User-Agent': UA } });
  if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
  return Buffer.from(res.data);
}

async function cleanupTmp(maxAgeMs = 6 * 3600_000) {
  try {
    for (const f of await fsp.readdir(TMP_DIR)) {
      const p = path.join(TMP_DIR, f);
      const st = await fsp.stat(p).catch(() => null);
      if (st && Date.now() - st.mtimeMs > maxAgeMs) await fsp.rm(p, { force: true });
    }
  } catch { /* dir missing */ }
}

module.exports = {
  API_BASES, PROXY_BASE, TMP_DIR, TYPE, MovieApiError,
  get, search, suggestions, popularSearches, trending, homepage, info, sources, subtitles,
  omegaSources, luminaSources, xcasperSources, cineSources,
  probe, candidates, downloadToFile, fetchBuffer, cleanupTmp, freeDiskBytes,
  proxyStreamUrl, proxyDownloadUrl, unwrapProxy, normalizeItem, normalizeDub,
  _cache: cache,
};
