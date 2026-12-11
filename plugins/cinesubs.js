/* ─────────────────────────────────────────────────────────────────────────────
 * plugins/cinesubz.js — CineSubz Movies (search → details → download as DOCUMENT)
 * API: https://api.omegatech.app/api/movie/CineSubz
 * Reply menus: global reply system (lib/replySession.js) — reply with a number.
 *
 *   .cinesubz <name>   (.movie2 <name>)
 * ──────────────────────────────────────────────────────────────────────────── */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const axios = require('axios');
const { pipeline } = require('stream/promises');
const { cmd } = require('../cmd');
const { onReply } = require('../lib/replySession');

const CAT = 'movies';
const CINESUBZ_API = 'https://api.omegatech.app/api/movie/CineSubz';
const FOOTER = () => process.env.BOT_FOOTER || '𝐏σєωяє∂ 𝐁у 𝐀ꪝ𝛂͜η̽ 𝐌ᴅ࿐🌷';
const MAX_DOC_BYTES = (Number(process.env.MOVIE_MAX_DOC_MB) || 2048) * 1024 * 1024;
const TMP_DIR = process.env.MOVIE_TMP_DIR || path.join(os.tmpdir(), 'awan-cinesubz');

const foot = () => `\n\n> *${FOOTER()}*`;

const clean = (s, max = 140) =>
  String(s || '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);

const safeName = (s) =>
  String(s || '')
    .replace(/[\\/:*?"<>|]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);

const react = (conn, m, e) =>
  conn.sendMessage(m?.chat || m?.key?.remoteJid, { react: { text: e, key: m?.key } }).catch(() => {});

function fmtBytes(b) {
  const n = Number(b) || 0;
  if (!n) return '';
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(2)} GB`;
  return `${(n / 1024 ** 2).toFixed(0)} MB`;
}

// ── API Fetch & Normalize (exact JSON structure ke hisaab se) ───────────────
async function fetchCineSubzAll(query) {
  const url = `${CINESUBZ_API}?action=all&query=${encodeURIComponent(query)}&type=movies&resolveAll=true`;
  const { data } = await axios.get(url, {
    timeout: 45000,
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      Accept: 'application/json, text/plain, */*',
    },
  });

  if (!data?.success || !data?.data) {
    throw new Error('CineSubz API se valid data nahi mila.');
  }

  const rawResults = Array.isArray(data.data.search?.results) ? data.data.search.results : [];
  const items = rawResults.map((r) => ({
    id: r?.id || '',
    title: clean(r?.title || 'Untitled', 130),
    url: r?.url || '',
    thumbnail: r?.thumbnail || '',
    genres: clean(r?.genres || '', 100),
    year: clean(r?.year || '', 12),
    imdb: clean(r?.imdb || '', 12),
    runtime: clean(r?.runtime || '', 30),
    slug: r?.slug || '',
  }));

  const resolvedMovie = data.data.movie || null;
  return {
    query: data.data.searchQuery || data.data.search?.query || query,
    total: Number(data.data.search?.total) || items.length,
    items,
    resolvedMovie,
  };
}

async function resolveMovieDetails(item, preResolvedMovie) {
  // Pehle check karo ke preResolvedMovie isi item ka hai ya nahi
  if (
    preResolvedMovie &&
    ((item?.url && preResolvedMovie.url === item.url) ||
      (item?.id && String(preResolvedMovie.postId) === String(item.id)) ||
      (item?.title && preResolvedMovie.title === item.title))
  ) {
    return preResolvedMovie;
  }

  // Agar kisi aur result ka link resolve karna ho to API se mangwao
  if (item?.url) {
    try {
      const url = `${CINESUBZ_API}?action=all&query=${encodeURIComponent(item.url)}&type=movies&resolveAll=true`;
      const { data } = await axios.get(url, { timeout: 45000 });
      if (data?.success && data?.data?.movie) {
        return data.data.movie;
      }
    } catch {}
  }

  return {
    title: item?.title || 'CineSubz Movie',
    url: item?.url || '',
    poster: item?.thumbnail || '',
    description: '',
    imdb: item?.imdb || '',
    postId: item?.id || '',
    download_url: '',
    downloads: [],
  };
}

function getDownloadOptions(movie) {
  const list = Array.isArray(movie?.downloads) ? movie.downloads : [];
  const valid = list
    .map((d) => ({
      label: clean(d?.label || d?.quality || 'Download', 100),
      quality: clean(d?.quality || 'HD', 30),
      size: clean(d?.size || '', 25),
      audio: clean(d?.audio || '', 25),
      url: d?.download_url || d?.original_url || d?.zt_url || '',
      originalUrl: d?.original_url || '',
      ztUrl: d?.zt_url || '',
    }))
    .filter((d) => Boolean(d.url));

  if (valid.length) return valid;

  if (movie?.download_url) {
    return [
      {
        label: `${clean(movie.title || 'Movie', 50)} • Direct`,
        quality: 'Direct',
        size: '',
        audio: '',
        url: movie.download_url,
      },
    ];
  }

  return [];
}

// ── Disk Download & Document Send ─────────────────────────────────────────────
async function downloadToTemp(dlUrl, refererUrl, onProgress) {
  fs.mkdirSync(TMP_DIR, { recursive: true });
  const tempPath = path.join(TMP_DIR, `cs_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.mp4`);

  let lastErr;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const response = await axios({
        method: 'GET',
        url: dlUrl,
        responseType: 'stream',
        timeout: 300000,
        maxContentLength: Infinity,
        maxBodyLength: Infinity,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          Accept: '*/*',
          ...(refererUrl ? { Referer: refererUrl } : {}),
        },
      });

      const total = Number(response.headers['content-length']) || 0;
      let done = 0;
      const startTime = Date.now();
      let lastTick = 0;

      response.data.on('data', (chunk) => {
        done += chunk.length;
        const now = Date.now();
        if (onProgress && now - lastTick > 3500) {
          lastTick = now;
          const elapsed = Math.max(0.2, (now - startTime) / 1000);
          onProgress({ done, total, speed: done / elapsed });
        }
      });

      await pipeline(response.data, fs.createWriteStream(tempPath));
      lastErr = null;
      break;
    } catch (err) {
      lastErr = err;
      try {
        if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
      } catch {}
      if (attempt < 2) await new Promise((r) => setTimeout(r, 1500));
    }
  }

  if (lastErr) throw lastErr;

  const stats = fs.statSync(tempPath);
  if (!stats.size || stats.size < 10240) {
    try {
      fs.unlinkSync(tempPath);
    } catch {}
    throw new Error('Downloaded file khali ya corrupt hai.');
  }

  return { filePath: tempPath, sizeBytes: stats.size };
}

async function deliverMovieDocument(conn, m, ctx, movie, chosen) {
  await react(conn, m, '⬇️');
  const title = clean(movie?.title || 'CineSubz Movie', 110);
  const fileName = `${safeName(`${title} [${chosen.quality}]`)}.mp4`;
  const head = `🎬 *${title}*\n🎞 *Quality:* ${chosen.label}`;

  const statusMsg = await ctx.reply(`📥 *Downloading…*\n${head}\n⏳ Please wait...${foot()}`);
  const editStatus = async (txt) => {
    if (!statusMsg?.key) return;
    await conn.sendMessage(ctx.jid, { text: txt + foot(), edit: statusMsg.key }).catch(() => {});
  };

  let temp = null;
  try {
    temp = await downloadToTemp(chosen.url, movie?.url, async (p) => {
      const pct = p.total ? Math.min(100, Math.floor((p.done / p.total) * 100)) : 0;
      const speedMb = (p.speed / 1048576).toFixed(1);
      await editStatus(
        `📥 *Downloading…*\n${head}\n📊 *Progress:* ${pct}% (${fmtBytes(p.done)}${p.total ? ` / ${fmtBytes(p.total)}` : ''}) · ⚡ ${speedMb} MB/s`
      );
    });

    if (temp.sizeBytes > MAX_DOC_BYTES) {
      await ctx.reply(
        `📦 File size (${fmtBytes(temp.sizeBytes)}) WhatsApp document limit (${fmtBytes(MAX_DOC_BYTES)}) se zyada hai.\n\n🔗 *Direct Link:* ${chosen.url}${foot()}`
      );
      await react(conn, m, '✅');
      return;
    }

    await editStatus(`📤 *Uploading as Document…*\n${head}\n📦 *Size:* ${fmtBytes(temp.sizeBytes)}`);

    const caption =
      `🎬 *${title}*\n` +
      `🎞 *Quality:* ${chosen.label}\n` +
      `📦 *Size:* ${fmtBytes(temp.sizeBytes)}` +
      foot();

    await conn.sendMessage(
      ctx.jid,
      {
        document: { url: temp.filePath },
        mimetype: 'video/mp4',
        fileName,
        caption,
      },
      { quoted: m }
    );

    await react(conn, m, '✅');
  } finally {
    if (temp?.filePath && fs.existsSync(temp.filePath)) {
      try {
        fs.unlinkSync(temp.filePath);
      } catch {}
    }
  }
}

// ── Screens ──────────────────────────────────────────────────────────────────
async function showSearchMenu(conn, m, ctx, query) {
  await react(conn, m, '🔎');
  const data = await fetchCineSubzAll(query);

  if (!Array.isArray(data.items) || !data.items.length) {
    return ctx.reply(`❌ *"${clean(query, 60)}"* ke liye CineSubz par koi movie nahi mili.${foot()}`);
  }

  const rows = data.items.map((it, i) => {
    const meta = [it.year, it.imdb ? `⭐ ${it.imdb}` : '', it.runtime].filter(Boolean).join(' · ');
    return `*${i + 1}.* 🎬 ${it.title}${meta ? `\n     ${meta}` : ''}${it.genres ? `\n     🏷 ${it.genres}` : ''}`;
  });

  const text =
    `🎬 *CineSubz — "${clean(data.query, 60)}"*\n` +
    `📊 *Total Results:* ${data.total}\n\n` +
    `${rows.join('\n\n')}\n\n` +
    `💬 *Reply with a number* (1–${data.items.length}) movie open karne ke liye.${foot()}`;

  await ctx.sendMenu({ text }, 'cinesubz:list', {
    query: data.query,
    items: data.items,
    resolvedMovie: data.resolvedMovie,
  });
  await react(conn, m, '✅');
}

async function showMovieDetails(conn, m, ctx, item, preResolvedMovie) {
  await react(conn, m, '📄');
  const movie = await resolveMovieDetails(item, preResolvedMovie);
  const downloads = getDownloadOptions(movie);

  const displayTitle = clean(movie?.title || item?.title || 'CineSubz Movie', 120);
  const year = item?.year || '';
  const imdb = movie?.imdb || item?.imdb || '';
  const runtime = item?.runtime || '';
  const genres = item?.genres || '';
  const posterUrl = movie?.poster || item?.thumbnail || '';

  const lines = [`🎬 *${displayTitle}*${year ? ` (${year})` : ''}`, ''];
  if (imdb) lines.push(`⭐ *IMDb:* ${imdb}/10`);
  if (runtime) lines.push(`⏱ *Duration:* ${runtime}`);
  if (genres) lines.push(`🏷 *Genre:* ${genres}`);
  if (movie?.description) {
    lines.push('', `📖 ${clean(movie.description, 420)}`);
  }
  lines.push(
    '',
    '*Reply with a number:*',
    downloads.length
      ? `*1.* 📥 Download (${downloads.length} qualities — sent as document)`
      : '*1.* 📥 Download',
    ...(posterUrl ? ['*2.* 🖼 Poster'] : []),
    `\n🆔 ${movie?.postId || item?.id || 'N/A'}`
  );

  const caption = lines.join('\n') + foot();
  const menuData = { movie, item, downloads };

  try {
    if (!posterUrl) throw new Error('no poster');
    await ctx.sendMenu({ image: { url: posterUrl }, caption }, 'cinesubz:detail', menuData);
  } catch {
    await ctx.sendMenu({ text: caption }, 'cinesubz:detail', menuData);
  }

  await react(conn, m, '✅');
}

async function showQualityMenu(conn, m, ctx, movie, downloads) {
  const safeDownloads = Array.isArray(downloads) ? downloads : [];
  if (!safeDownloads.length) {
    return ctx.reply(`❌ Is movie ke liye koi download link available nahi hai.${foot()}`);
  }

  if (safeDownloads.length === 1) {
    return deliverMovieDocument(conn, m, ctx, movie, safeDownloads[0]);
  }

  const rows = safeDownloads.map((d, i) => `*${i + 1}.* 🎞 *${d.label}*`);
  const text =
    `📥 *Choose Quality*\n` +
    `🎬 ${clean(movie?.title || 'Movie', 100)}\n\n` +
    `${rows.join('\n')}\n\n` +
    `💬 *Reply with a number* (1–${safeDownloads.length}) document download karne ke liye.${foot()}`;

  await ctx.sendMenu({ text }, 'cinesubz:quality', { movie, downloads: safeDownloads });
}

// ── Reply Handlers (safe checks taake kabhi undefined.length na ho) ────────
onReply('cinesubz:list', async (conn, m, ctx, sessionData = {}) => {
  try {
    let items = Array.isArray(sessionData?.items) ? sessionData.items : [];
    let resolvedMovie = sessionData?.resolvedMovie || null;

    if (!items.length && sessionData?.query) {
      const fresh = await fetchCineSubzAll(sessionData.query);
      items = fresh.items;
      resolvedMovie = fresh.resolvedMovie;
    }

    if (!items.length) {
      return ctx.reply(`❌ List session expire ho gaya hai. Dobara search karein.${foot()}`);
    }

    const num = Number(String(ctx?.text || '').trim());
    if (!Number.isInteger(num) || num < 1 || num > items.length) {
      return ctx.reply(`ℹ️ 1 se ${items.length} ke darmiyan number reply karein.${foot()}`);
    }

    await showMovieDetails(conn, m, ctx, items[num - 1], resolvedMovie);
  } catch (err) {
    console.error('[CINESUBZ LIST REPLY]', err);
    await ctx.reply(`❌ ${clean(err.message || 'Details load nahi ho sakin.', 180)}${foot()}`);
  }
});

onReply('cinesubz:detail', async (conn, m, ctx, sessionData = {}) => {
  try {
    const movie = sessionData?.movie || {};
    const item = sessionData?.item || {};
    const downloads = Array.isArray(sessionData?.downloads) ? sessionData.downloads : getDownloadOptions(movie);
    const posterUrl = movie?.poster || item?.thumbnail || '';
    const choice = String(ctx?.text || '').trim();

    if (choice === '1') {
      await showQualityMenu(conn, m, ctx, movie, downloads);
    } else if (choice === '2' && posterUrl) {
      await conn.sendMessage(
        ctx.jid,
        {
          image: { url: posterUrl },
          caption: `🖼 *${clean(movie?.title || item?.title || 'Poster', 110)}*${foot()}`,
        },
        { quoted: m }
      );
    } else {
      await ctx.reply(`ℹ️ Sahi option number reply karein.${foot()}`);
    }
  } catch (err) {
    console.error('[CINESUBZ DETAIL REPLY]', err);
    await ctx.reply(`❌ ${clean(err.message || 'Option process nahi ho saka.', 180)}${foot()}`);
  }
});

onReply('cinesubz:quality', async (conn, m, ctx, sessionData = {}) => {
  try {
    const movie = sessionData?.movie || {};
    const downloads = Array.isArray(sessionData?.downloads) ? sessionData.downloads : getDownloadOptions(movie);

    if (!downloads.length) {
      return ctx.reply(`❌ Quality options available nahi hain. Dobara search karein.${foot()}`);
    }

    const num = Number(String(ctx?.text || '').trim());
    if (!Number.isInteger(num) || num < 1 || num > downloads.length) {
      return ctx.reply(`ℹ️ 1 se ${downloads.length} ke darmiyan quality number reply karein.${foot()}`);
    }

    await deliverMovieDocument(conn, m, ctx, movie, downloads[num - 1]);
  } catch (err) {
    console.error('[CINESUBZ QUALITY REPLY]', err);
    await ctx.reply(`❌ ${clean(err.message || 'Download fail ho gaya.', 180)}${foot()}`);
  }
});

// ── Command Registration ───────────────────────────────────────────────────────
cmd(
  {
    pattern: 'cinesubz',
    alias: ['movie2'],
    desc: 'Search and download movies from CineSubz as document',
    category: CAT,
    filename: __filename,
  },
  async (conn, mek, m, ctx) => {
    const query = String(ctx?.text || '').trim();
    if (!query) {
      return ctx.usage('cinesubz Hulk  OR  movie2 Hulk');
    }

    try {
      await showSearchMenu(conn, m || mek, ctx, query);
    } catch (err) {
      console.error('[CINESUBZ ERROR]', err);
      await react(conn, m || mek, '❌');
      await ctx.reply(`❌ ${clean(err.message || 'CineSubz search fail ho gaya.', 180)}${foot()}`);
    }
  }
);
