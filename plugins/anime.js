// plugins/anime.js — Anime search + episode watch links (AWAN MD v2, 2026-12-16)
//   API: OmegaTech AnimeDL (api.omegatech.app, no key, FREE)
//     GET /api/ai/AnimeDL?action=search&q=<query>
//         → { success, data: { query, results: [{ title, url, slug, type: 'episode', episode }], page } }
//     GET /api/ai/AnimeDL?action=stream&url=<episode-url>
//         → { success, data: { title, animeTitle, episode, url,
//             qualities: ['240p','360p','480p','720p','HD'],
//             subtitles: ['id','Sub Indo'],
//             servers: [{ name, stream }],           // watch-player links (play.xtwap.top)
//             navigation: { prev, next, allEpisodes } } }
//     action=info&slug=<slug> returns the SAME data as stream (fallback).
//   Probed live 2026-12-16: search (Naruto → 16 results), stream + info (ep 24,
//   5 qualities, 2 servers) all 200 with real content. There is NO download
//   action (download / watch / details / episode → 400 "Unknown action"), so
//   the API itself has no direct mp4. DOWNLOAD works one level deeper:
//   the CEPAT server's player page embeds an HLS master m3u8
//   (hls.xtwap.top, variants 480p/720p/1080p). The B-TUBE server's page
//   embeds a direct googlevideo mp4, but it is IP-LOCKED to the xtwap
//   server (HTTP 403 from any other machine) — unusable. The CEPAT HLS
//   links are SHORT-LIVED and ffmpeg's own network stack is unreliable
//   here (variant playlist 404s at random; a full-episode ffmpeg pull
//   died at 600s of 1370s with a TLS session error), so the bot does NOT
//   use ffmpeg for the network part: it downloads the init + every .m4s
//   segment itself with axios (browser UA + Referer, 4 concurrent, 3
//   retries each) and concatenates them in order (fMP4: init + segments
//   appended = valid mp4, no re-encode). Proven live 2026-12-16: full
//   episode Sora ep 24, 480p, 138 segments, 52 MB in 44s, output valid
//   mp4 h264 854x480 + aac, duration 1370s (22.8 min). The file is then
//   sent as a DOCUMENT (user's ask: download karke document mein send
//   karo, not a link).
//   Commands: .anime <query | episode-url>  (aliases: animes, animedl)
//   Flow (reply system, lib/replySession.js): search list → number → episode
//   card (qualities, subtitles, server watch links) → next / prev / all episodes.
//   Moved OUT of plugins/movie.js (2026-12-16): .anime lived there under
//   MovieBox; it now lives here on AnimeDL. movie.js no longer registers .anime.
//   All replies in English (new-command rule, 2026-12-15).
'use strict';

const axios = require('axios');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { cmd, onReply } = require('../cmd');

const CAT = 'anime';
const API = 'https://api.omegatech.app/api/ai/AnimeDL';
const PAGE_SIZE = 10;
const FOOTER = () => process.env.BOT_FOOTER || '𝐏σєωяє∂ 𝐁у 𝐀ꪝ𝛂͜η̽ 𝐌ᴅ࿐🌷';
const foot = () => `\n\n> *${FOOTER()}*`;

const isUrl = (s) => /^https?:\/\/\S+$/i.test(String(s || '').trim());
const shortTitle = (t, n = 60) => {
  const s = String(t || '').replace(/\s+/g, ' ').trim();
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
};

/** Search AnimeDL. Returns { query, results: [{ title, url, slug, episode }], page }. */
async function searchAnime(q) {
  const { data } = await axios.get(API, { params: { action: 'search', q }, timeout: 30_000 });
  if (!data?.success || !Array.isArray(data?.data?.results)) {
    throw new Error(data?.error || data?.message || 'Anime search failed.');
  }
  const results = data.data.results
    .filter((r) => r && r.url)
    .map((r) => ({ title: String(r.title || 'Unknown'), url: String(r.url), slug: String(r.slug || ''), episode: Number(r.episode) || null }));
  return { query: String(data.data.query || q), results, page: String(data.data.page || '') };
}

/** Episode details (qualities, subtitles, server watch links, navigation).
 *  Primary: stream by URL. Fallback: info by slug (same data, other param). */
async function streamEpisode(url, slug) {
  let data = null;
  try {
    const res = await axios.get(API, { params: { action: 'stream', url }, timeout: 30_000 });
    if (res?.data?.success && res.data.data) data = res.data.data;
  } catch { /* fall through to info */ }
  if (!data && slug) {
    const res = await axios.get(API, { params: { action: 'info', slug }, timeout: 30_000 });
    if (!res?.data?.success || !res.data.data) throw new Error(res?.data?.error || 'Episode not found.');
    data = res.data.data;
  }
  if (!data) throw new Error('Episode not found.');
  return {
    title: String(data.title || ''),
    animeTitle: String(data.animeTitle || ''),
    episode: Number(data.episode) || null,
    url: String(data.url || url),
    qualities: Array.isArray(data.qualities) ? data.qualities.map(String) : [],
    subtitles: Array.isArray(data.subtitles) ? data.subtitles.map(String) : [],
    servers: Array.isArray(data.servers) ? data.servers.filter((s) => s && s.stream).map((s) => ({ name: String(s.name || 'Server'), stream: String(s.stream) })) : [],
    nav: data.navigation || {},
  };
}

const MAX_DOC_BYTES = 2 * 1024 * 1024 * 1024; // WhatsApp 2 GB document limit
const UA = 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36';
const LUMINA_ANIME = 'https://api.zukoxmd.my.id/api/v1/anime/search';
// DOCUMENT THUMBNAIL (2026-12-18): the episode document had no thumbnail.
// AnimeDL carries NO thumbnail field — verified live: search + stream
// responses have only title/url/slug/episode/qualities/subtitles/servers/
// navigation, and the anime-indo episode + series pages carry no poster
// (og:image is empty). AniList GraphQL is 403 and Jikan is unreachable
// from here, but LUMINA's anime search returns the same AniList cover
// (s4.anilist.co) — verified live 2026-12-18. So the series poster comes
// from LUMINA by anime title: the "original thumbnail" when no per-episode
// thumbnail exists (per-episode posters do not exist for these episodes).

function isJpeg(buf) {
  return Buffer.isBuffer(buf) && buf.length > 50 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
}

/** Resize raw image bytes to a small JPEG thumbnail (poster: fit inside 300x300). */
async function processThumb(raw) {
  try {
    const sharp = require('sharp');
    const out = await sharp(raw).resize(300, 300, { fit: 'inside' }).jpeg({ quality: 72 }).toBuffer();
    if (isJpeg(out)) return out;
  } catch (e) { console.error('[anime thumb] sharp fail:', e.message); }
  try {
    const jimpMod = require('jimp');
    const Jimp = jimpMod.Jimp || jimpMod.default || jimpMod;
    const img = await Jimp.read(raw);
    if (typeof img.contain === 'function') img.contain(300, 300);
    else if (typeof img.cover === 'function') img.cover(300, 300);
    if (typeof img.quality === 'function') img.quality(72);
    const out = await img.getBuffer(Jimp.MIME_JPEG || 'image/jpeg');
    if (isJpeg(out)) return out;
  } catch (e) { console.error('[anime thumb] jimp fail:', e.message); }
  if (isJpeg(raw) && raw.length <= 150 * 1024) return raw;
  return null;
}

/** Series poster URL for an anime title (LUMINA anime search, AniList cover). */
async function getAnimeCover(animeTitle) {
  try {
    const { data } = await axios.get(LUMINA_ANIME, { params: { q: animeTitle }, timeout: 15000 });
    const results = Array.isArray(data?.results) ? data.results : [];
    if (!results.length) return '';
    const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const want = norm(animeTitle);
    const pick = results.find((r) => {
      const t = norm(r.title), e = norm(r.english);
      return (t && (t.includes(want) || want.includes(t))) || (e && (e.includes(want) || want.includes(e)));
    }) || results[0];
    return pick?.cover || '';
  } catch (e) {
    console.error('[anime] cover lookup fail:', e.message);
    return '';
  }
}

/** Download the series poster and return it as a JPEG thumbnail Buffer (or null). */
async function fetchCoverThumb(animeTitle) {
  const url = await getAnimeCover(animeTitle);
  if (!url || !/^https?:\/\//i.test(url)) return null;
  try {
    const { data } = await axios.get(url, { responseType: 'arraybuffer', timeout: 20000, headers: { 'User-Agent': UA } });
    const raw = Buffer.from(data || []);
    if (!raw.length) return null;
    return await processThumb(raw);
  } catch (e) {
    console.error('[anime] cover fetch fail:', e.message);
    return null;
  }
}

/** Pull the HLS master m3u8 URL out of a CEPAT player page. */
function extractHlsUrl(html) {
  const m = String(html || '').match(/"file"\s*:\s*"(https:\/\/[^"]+\.m3u8[^"]*)"/);
  return m ? m[1] : '';
}

/** Run one axios download with retries. Returns a Buffer. */
async function fetchBuffer(url, referer, tries = 3) {
  let lastErr = null;
  for (let i = 1; i <= tries; i++) {
    try {
      const res = await axios.get(url, { headers: { 'User-Agent': UA, Referer: referer }, timeout: 30_000, responseType: 'arraybuffer' });
      if (res.status === 200 && res.data && res.data.length > 100) return Buffer.from(res.data);
      throw new Error(`HTTP ${res.status} (${res.data ? res.data.length : 0}B)`);
    } catch (e) { lastErr = e; await new Promise((r) => setTimeout(r, 1500 * i)); }
  }
  throw lastErr || new Error('download failed');
}

/** Download one episode as a local .mp4 via the CEPAT HLS stream.
 *  [ANIME-DL-DOWNLOAD] Tight sequence — player page → master → variant →
 *  segments, no delay between steps, or the short-lived links 404.
 *  Segments are fetched with axios (4 concurrent, retries) and appended
 *  in order (init first) — plain file concat, no ffmpeg, no re-encode.
 *  Returns { path, size, quality, duration }. Caller deletes the file. */
async function downloadEpisode(ep, quality = '480p') {
  const q = quality === '720p' ? '720p' : '480p';
  const cepat = (ep.servers || []).find((s) => /cepat/i.test(s.name || ''));
  if (!cepat) throw new Error('No CEPAT download server available for this episode.');
  const referer = ep.url;
  const axText = { headers: { 'User-Agent': UA, Referer: referer }, timeout: 30_000, responseType: 'text' };
  // 1) player page → master m3u8
  const { data: playerHtml } = await axios.get(cepat.stream, axText);
  const masterUrl = extractHlsUrl(playerHtml);
  if (!masterUrl) throw new Error('Could not find the video stream for this episode.');
  // 2) master playlist (generates the variants) → variant URL
  const { data: master } = await axios.get(masterUrl, axText);
  if (!String(master).includes(`${q}/index.m3u8`)) throw new Error(`Quality ${q} is not available for this episode.`);
  const variantUrl = masterUrl.replace(/index\.m3u8[^/]*$/, '') + `${q}/index.m3u8`;
  const base = variantUrl.replace(/index\.m3u8[^/]*$/, '');
  // 3) variant playlist → init + segment list + expected duration
  const { data: variant } = await axios.get(variantUrl, axText);
  const initM = String(variant).match(/#EXT-X-MAP:URI="([^"]+)"/);
  const segs = String(variant).split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  const duration = [...String(variant).matchAll(/#EXTINF:([\d.]+),/g)].reduce((a, m) => a + parseFloat(m[1]), 0);
  if (!segs.length) throw new Error('No video segments found for this episode.');
  console.log(`[anime] download ${ep.animeTitle || ep.title} ep ${ep.episode} ${q} via CEPAT HLS (${segs.length} segments, ~${Math.round(duration)}s)`);
  // 4) download init + segments (4 concurrent, retries), concat in order
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'anime-dl-'));
  const outPath = path.join(os.tmpdir(), `anime_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.mp4`);
  const queue = [];
  if (initM) queue.push({ url: base + initM[1], name: 'init.mp4' });
  segs.forEach((s, i) => queue.push({ url: base + s, name: `seg_${String(i).padStart(4, '0')}.m4s` }));
  try {
    let idx = 0;
    const worker = async () => {
      while (idx < queue.length) {
        const item = queue[idx++];
        const buf = await fetchBuffer(item.url, referer);
        fs.writeFileSync(path.join(workDir, item.name), buf);
      }
    };
    await Promise.race([
      Promise.all([worker(), worker(), worker(), worker()]),
      new Promise((_, reject) => setTimeout(() => reject(new Error('Download timed out after 8 minutes.')), 8 * 60_000)),
    ]);
    const ordered = [];
    if (initM) ordered.push('init.mp4');
    segs.forEach((s, i) => ordered.push(`seg_${String(i).padStart(4, '0')}.m4s`));
    const out = fs.createWriteStream(outPath);
    for (const name of ordered) {
      const f = path.join(workDir, name);
      if (!fs.existsSync(f)) throw new Error(`Segment missing after download: ${name}`);
      out.write(fs.readFileSync(f));
    }
    await new Promise((resolve, reject) => { out.end(() => resolve()); out.on('error', reject); });
    const size = fs.statSync(outPath).size;
    if (size < 1024 * 1024) { fs.promises.rm(outPath, { force: true }).catch(() => {}); throw new Error('Downloaded file is too small — the stream probably expired. Try again.'); }
    if (size > MAX_DOC_BYTES) { fs.promises.rm(outPath, { force: true }).catch(() => {}); throw new Error('Episode file is larger than the WhatsApp document limit.'); }
    return { path: outPath, size, quality: q, duration: Math.round(duration) };
  } finally {
    fs.promises.rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}

const help = (p) => `🎌 *AWAN-MD Anime*

• *${p}anime <name>* — search anime episodes
• *${p}anime <episode link>* — open an episode directly

*How it works:* reply to the bot's message with a number.
Search → episode → watch links, or reply *Download* to get the
episode file as a document (480p / 720p).
Reply *next* / *prev* for more episodes, or a number to open one.${foot()}`;

/** Numbered search results (PAGE_SIZE per page, reply-number via 'anime:list'). */
async function showResults(conn, m, ctx, { query, page = 1, items }) {
  const start = (page - 1) * PAGE_SIZE;
  const slice = items.slice(start, start + PAGE_SIZE);
  const hasMore = start + PAGE_SIZE < items.length;
  const rows = slice.map((it, i) => {
    const n = start + i + 1;
    return `*${n}.* 🎌 ${shortTitle(it.title)}${it.episode != null ? `\n     📺 Episode ${it.episode}` : ''}`;
  });
  let text = `🎌 *Anime — "${query}"*\n📄 Page ${page} · ${items.length} episode${items.length === 1 ? '' : 's'} found\n\n${rows.join('\n\n')}\n\n💬 *Reply with a number* to open it.`;
  if (hasMore) text += `\n➡️ Reply *next* for more results.`;
  if (page > 1) text += `\n⬅️ Reply *prev* for the previous page.`;
  text += foot();
  await ctx.sendMenu({ text }, 'anime:list', { query, page, items, hasMore });
}

/** Episode card: qualities, subtitles, server watch links, navigation options. */
async function showEpisode(conn, m, ctx, item) {
  const ep = await streamEpisode(item.url, item.slug);
  const L = [`🎌 *${shortTitle(ep.animeTitle || ep.title, 80)}*${ep.episode != null ? ` — Episode ${ep.episode}` : ''}`, ''];
  if (ep.qualities.length) L.push(`🎞 *Qualities:* ${ep.qualities.join(', ')}`);
  if (ep.subtitles.length) L.push(`💬 *Subtitles:* ${ep.subtitles.join(', ')}`);
  L.push('', `▶️ *Watch links:*`);
  if (ep.servers.length) {
    ep.servers.forEach((s, i) => L.push(`*${i + 1}.* ${s.name}\n     ${s.stream}`));
  } else {
    L.push(`▶️ ${ep.url}`);
  }
  const options = [];
  options.push(['download480', '📥 Download episode (480p)']);
  options.push(['download720', '📥 Download episode (720p)']);
  if (ep.nav.next) options.push(['next', '⏭ Next episode']);
  if (ep.nav.prev) options.push(['prev', '⏮ Previous episode']);
  if (ep.nav.allEpisodes) options.push(['all', '📺 All episodes']);
  if (options.length) {
    L.push('', '*Reply with a number:*', ...options.map(([o, label], i) => `*${i + 1}.* ${label}`));
  }
  L.push(`\n🔗 Episode page: ${ep.url}`);
  await ctx.sendMenu({ text: L.join('\n') + foot() }, 'anime:episode', { item, ep, options: options.map((o) => o[0]) });
}

onReply('anime:list', async (conn, mek, m, ctx, sel) => {
  const d = sel.data;
  if (/^(n|next|more|>)$/.test(sel.lower)) {
    if (!d.hasMore) { await ctx.reply('📄 No more pages.'); return false; }
    return showResults(conn, m, ctx, { query: d.query, page: d.page + 1, items: d.items });
  }
  if (/^(p|prev|previous|back|<)$/.test(sel.lower)) {
    if (d.page <= 1) { await ctx.reply('📄 You are already on the first page.'); return false; }
    return showResults(conn, m, ctx, { query: d.query, page: d.page - 1, items: d.items });
  }
  const item = sel.num && d.items[sel.num - 1];
  if (!item) { await ctx.reply(`⚠️ Reply with a number from 1 to ${d.items.length}${d.hasMore ? ', or *next*' : ''}.`); return false; }
  return showEpisode(conn, m, ctx, item);
});

onReply('anime:episode', async (conn, mek, m, ctx, sel) => {
  const { item, ep, options } = sel.data;
  const action = sel.num ? options[sel.num - 1] : options.find((o) => o.startsWith(sel.lower) || (sel.lower === 'download' && o === 'download480'));
  if (!action) { await ctx.reply(`⚠️ Reply with a number from 1 to ${options.length}.`); return false; }
  if (action === 'all') return ctx.reply(`📺 *All episodes — ${shortTitle(ep.animeTitle || ep.title, 80)}*\n${ep.nav.allEpisodes}${foot()}`);
  if (action === 'download480' || action === 'download720') {
    const quality = action === 'download720' ? '720p' : '480p';
    const title = shortTitle(ep.animeTitle || ep.title, 80);
    const head = `🎌 *${title}*${ep.episode != null ? ` — Episode ${ep.episode}` : ''}\n🎞 ${quality}`;
    await ctx.reply(`📥 *Downloading episode…*\n${head}\n\n⏳ This takes a minute or two — the full episode is being fetched, then sent as a document.`);
    let dl = null;
    try {
      dl = await downloadEpisode(ep, quality);
      const fileName = `${String(ep.animeTitle || ep.title).replace(/[\\/:*?"<>|\r\n]/g, '').replace(/\s+/g, ' ').trim().slice(0, 60) || 'anime'} Ep${ep.episode || ''} ${quality}.mp4`;
      // Series poster as the document thumbnail (fail-soft: the file is
      // still sent even if the cover cannot be fetched).
      let jpegThumbnail = null;
      try { jpegThumbnail = await fetchCoverThumb(ep.animeTitle || ep.title); } catch {}
      await conn.sendMessage(ctx.from, {
        document: { url: dl.path }, mimetype: 'video/mp4', fileName,
        caption: `✅ ${head}\n📦 ${(dl.size / 1024 / 1024).toFixed(1)} MB · sent as a document${foot()}`,
        ...(jpegThumbnail?.length ? { jpegThumbnail } : {}),
      }, { quoted: m, mediaUploadTimeoutMs: 60 * 60_000 });
    } catch (e) {
      console.error('[anime] download failed:', e?.message || e);
      await ctx.reply(`❌ Download failed: ${String(e?.message || 'unknown error').slice(0, 200)}\n\n▶️ You can still watch it here:\n${(ep.servers || []).map((s) => `${s.name}: ${s.stream}`).join('\n') || ep.url}`);
      return false;
    } finally {
      if (dl) fs.promises.rm(dl.path, { force: true }).catch(() => {});
    }
    return true;
  }
  const url = action === 'next' ? ep.nav.next : ep.nav.prev;
  if (!url) return ctx.reply('📭 No episode in that direction.');
  const slug = String(url).split('/').filter(Boolean).pop() || '';
  return showEpisode(conn, m, ctx, { title: ep.animeTitle || ep.title, url, slug, episode: null });
});

cmd({ pattern: 'anime', alias: ['animes', 'animedl'], desc: 'Search anime episodes & watch links', category: CAT, react: '🎌', filename: __filename }, async (conn, mek, m, ctx) => {
  const q = (ctx.q || '').trim();
  if (!q) return ctx.reply(help(ctx.prefix));
  try {
    if (isUrl(q)) {
      const slug = q.split('/').filter(Boolean).pop() || '';
      return showEpisode(conn, m, ctx, { title: q, url: q, slug, episode: null });
    }
    const { query, results } = await searchAnime(q.slice(0, 80));
    if (!results.length) return ctx.reply(`❌ No anime found for *"${q}"*. Try another name.`);
    return showResults(conn, m, ctx, { query, page: 1, items: results });
  } catch (e) {
    await ctx.reply(`❌ ${e.message}`);
    return false;
  }
});

module.exports = { searchAnime, streamEpisode, isUrl, shortTitle, extractHlsUrl, downloadEpisode, getAnimeCover, fetchCoverThumb, processThumb };
