// plugins/youtube.js — YouTube Downloader  (Ominisave Direct API: play & video)
'use strict';

const { cmd } = require('../cmd');
const yts = require('yt-search');
const axios = require('axios');
const btch = require('btch-downloader');

// ─── Style ──────────────────────────────────────────────────────────
const FOOTER = '> 𝐏σєωяє∂ 𝐁у 𝐀ꪝ𝛂͜η̽ 𝐌ᴅ࿐🌹';

const OMINISAVE_MP4_API = 'https://www.ominisave.store/api/ytmp4';
const OMINISAVE_MP3_API = 'https://www.ominisave.store/api/ytmp3_v2';

// Minato fallback (live-tested 2026-12-15 — chaaron endpoints chal rahe hain):
//   MP3 (URL):      /api/download/ytaudio?apikey=minato&url=<yt>  -> result.download (.mp3, 128kbps)
//   MP3 (query):    /api/ytmp3?apikey=minato&query=<song>         -> download (.mp3)
//   MP4 (URL):      /api/download/ytmp4?apikey=minato&url=<yt>   -> result.download (.mp4, 480p)
//   MP4 (query):    /api/ytmp4?apikey=minato&query=<video>       -> download (.mp4)
// apikey=minato Minato ki docs wali public default value hai (koi secret nahi).
// Chain: Ominisave -> Minato -> btch. yt-search fail ho to Minato query se
// seedha download (search + download aik call me).
const MINATO_KEY = 'minato';
const MINATO_MP3_URL = 'https://minato-api.onrender.com/api/download/ytaudio';
const MINATO_MP4_URL = 'https://minato-api.onrender.com/api/download/ytmp4';
const MINATO_MP3_QUERY = 'https://minato-api.onrender.com/api/ytmp3';
const MINATO_MP4_QUERY = 'https://minato-api.onrender.com/api/ytmp4';

const views = (n) =>
  !n ? '0' : n >= 1e9 ? (n / 1e9).toFixed(1) + 'B' : n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'K' : String(n);

const clean = (v, m = 90) =>
  String(v || '').replace(/[\\/:*?"<>|\r\n]/g, '').replace(/\s+/g, ' ').trim().slice(0, m) || 'media';

const captionMusic = (v) =>
  `♡ ꯭꯭༑ࠫࠫ‌‌꯭‌༑‌‌🍃🎵 *${v.title || 'YouTube'}* ༑ࠫࠫ‌‌꯭‌༑🍃\n` +
  `*ꗝؖؖؖؖ➥👤 Channel: ᥫ᭡* ${v.author || 'Unknown'}\n` +
  `*ꗝؖؖؖؖ➥⏱️ Duration: ᥫ᭡* ${v.timestamp || 'N/A'}\n` +
  `*ꗝؖؖؖؖ➥👁️ Views: ᥫ᭡* ${views(v.views)}\n` +
  `*ꗝؖؖؖؖ➥📅 Uploaded: ᥫ᭡* ${v.ago || 'N/A'}\n\n` +
  FOOTER;

const captionVideo = (v) =>
  `♡ ꯭꯭༑ࠫࠫ‌‌꯭‌༑‌‌🍃🎬 *${v.title || 'YouTube'}* ༑ࠫࠫ‌‌꯭‌༑🍃\n` +
  `*ꗝؖؖؖؖ➥👤 Channel: ᥫ᭡* ${v.author || 'Unknown'}\n` +
  `*ꗝؖؖؖؖ➥⏱️ Duration: ᥫ᭡* ${v.timestamp || 'N/A'}\n` +
  `*ꗝؖؖؖؖ➥👁️ Views: ᥫ᭡* ${views(v.views)}\n` +
  `*ꗝؖؖؖؖ➥📅 Uploaded: ᥫ᭡* ${v.ago || 'N/A'}\n\n` +
  FOOTER;

// ─── Helpers ────────────────────────────────────────────────────────
const YT_ID = /(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|live\/|embed\/|v\/|e\/)|music\.youtube\.com\/watch\?(?:.*&)?v=)([\w-]{11})/i;
const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);

const HTTP_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  'Accept': '*/*',
  'Connection': 'keep-alive',
};

async function findVideo(query) {
  const m = query.match(YT_ID);
  if (m) {
    const id = m[1];
    const watchUrl = `https://www.youtube.com/watch?v=${id}`;
    const meta = await withTimeout(yts({ videoId: id }), 6000).catch(() => null);
    return {
      id,
      url: watchUrl,
      title: meta?.title || 'YouTube Media',
      author: meta?.author?.name || 'Unknown',
      timestamp: meta?.timestamp || 'N/A',
      seconds: meta?.seconds || 0,
      views: meta?.views || 0,
      ago: meta?.ago || 'N/A',
      thumb: meta?.thumbnail || `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
    };
  }
  if (/^https?:\/\//i.test(query)) {
    throw new Error('Sahi YouTube link do (watch / share / shorts / live / youtu.be).');
  }
  const res = await withTimeout(yts(query), 8000);
  const v = res?.videos?.[0];
  if (!v) throw new Error('Kuch nahi mila! Naam ya link check karo.');
  const extractedId = v.videoId || v.url?.match(YT_ID)?.[1] || '';
  return {
    id: extractedId,
    url: extractedId ? `https://www.youtube.com/watch?v=${extractedId}` : v.url,
    title: v.title,
    author: v.author?.name || 'Unknown',
    timestamp: v.timestamp || 'N/A',
    seconds: v.seconds || 0,
    views: v.views || 0,
    ago: v.ago || 'N/A',
    thumb: v.thumbnail,
  };
}

// ─── Ominisave API Hitters ──────────────────────────────────────────
async function fetchOminisaveVideo(youtubeUrl) {
  const endpoint = `${OMINISAVE_MP4_API}?url=${encodeURIComponent(youtubeUrl)}`;
  const { data } = await withTimeout(
    axios.get(endpoint, { timeout: 25000, headers: HTTP_HEADERS }),
    26000
  );
  const resObj = data?.result || data?.data || data;
  const dlUrl = resObj?.downloadUrl || resObj?.downloadLink || resObj?.url;

  if (!data?.status && !dlUrl) {
    throw new Error(data?.message || 'Ominisave MP4 API ne download URL nahi diya');
  }
  if (!dlUrl || typeof dlUrl !== 'string') {
    throw new Error('Ominisave MP4 downloadUrl missing hai');
  }

  return {
    downloadUrl: dlUrl.trim(),
    title: resObj?.title || '',
    quality: resObj?.quality || 'mp4',
    duration: Number(resObj?.duration) || 0,
  };
}

async function fetchOminisaveAudio(youtubeUrl) {
  const endpoint = `${OMINISAVE_MP3_API}?url=${encodeURIComponent(youtubeUrl)}`;
  const { data } = await withTimeout(
    axios.get(endpoint, { timeout: 25000, headers: HTTP_HEADERS }),
    26000
  );
  const resObj = data?.result || data?.data || data;
  const dlUrl = resObj?.downloadLink || resObj?.downloadUrl || resObj?.url;

  if (!data?.status && !dlUrl) {
    throw new Error(data?.message || 'Ominisave MP3 API ne download link nahi diya');
  }
  if (!dlUrl || typeof dlUrl !== 'string') {
    throw new Error('Ominisave MP3 downloadLink missing hai');
  }

  return {
    downloadUrl: dlUrl.trim(),
    title: resObj?.title || '',
    format: resObj?.format || 'mp3',
  };
}

// ─── Minato fallback hitters ──────────────────────────────────────────────
async function fetchMinatoVideo(youtubeUrl) {
  const { data } = await withTimeout(
    axios.get(MINATO_MP4_URL, { params: { apikey: MINATO_KEY, url: youtubeUrl }, timeout: 60000 }),
    65000
  );
  const r = data?.result || data;
  const dl = r?.download || r?.dl_url;
  if (!dl || typeof dl !== 'string') throw new Error('Minato MP4 ne download link nahi diya');
  return { downloadUrl: dl.trim(), title: r?.title || '' };
}

async function fetchMinatoAudio(youtubeUrl) {
  const { data } = await withTimeout(
    axios.get(MINATO_MP3_URL, { params: { apikey: MINATO_KEY, url: youtubeUrl }, timeout: 60000 }),
    65000
  );
  const r = data?.result || data;
  const dl = r?.download || r?.dl_url;
  if (!dl || typeof dl !== 'string') throw new Error('Minato MP3 ne download link nahi diya');
  return { downloadUrl: dl.trim(), title: r?.title || '' };
}

async function fetchMinatoVideoByQuery(query) {
  const { data } = await withTimeout(
    axios.get(MINATO_MP4_QUERY, { params: { apikey: MINATO_KEY, query }, timeout: 60000 }),
    65000
  );
  const dl = data?.download;
  if (!data?.success || !dl || typeof dl !== 'string') throw new Error('Minato MP4 query ne download link nahi diya');
  return { downloadUrl: dl.trim(), title: data?.title || '', thumb: data?.thumbnail || '' };
}

async function fetchMinatoAudioByQuery(query) {
  const { data } = await withTimeout(
    axios.get(MINATO_MP3_QUERY, { params: { apikey: MINATO_KEY, query }, timeout: 60000 }),
    65000
  );
  const dl = data?.download;
  if (!data?.success || !dl || typeof dl !== 'string') throw new Error('Minato MP3 query ne download link nahi diya');
  return { downloadUrl: dl.trim(), title: data?.title || '', thumb: data?.thumbnail || '' };
}

// ─── Direct Download URL -> Buffer (fast + safe) ────────────────────
async function downloadDirectBuffer(downloadUrl, maxBytes) {
  const tryFetch = async (targetUrl) => {
    const res = await axios.get(targetUrl, {
      responseType: 'arraybuffer',
      timeout: 90000,
      maxContentLength: maxBytes,
      maxBodyLength: maxBytes,
      maxRedirects: 8,
      headers: {
        ...HTTP_HEADERS,
        Referer: 'https://www.ominisave.store/',
      },
    });
    const buf = Buffer.from(res.data);
    if (!buf.length) throw new Error('Empty file received from download URL');
    return buf;
  };

  try {
    return await tryFetch(downloadUrl);
  } catch (err) {
    // Agar http:// link par TLS/redirect masla aaye to https:// try karo
    if (/^http:\/\//i.test(downloadUrl)) {
      const httpsUrl = downloadUrl.replace(/^http:\/\//i, 'https://');
      return await tryFetch(httpsUrl);
    }
    throw err;
  }
}

// ─── Optional btch fallback (sirf agar Ominisave fail ho) ──────────
async function btchFallback(youtubeUrl, type) {
  const fns = type === 'video'
    ? [btch.ytmp4, btch.youtube, btch.aio]
    : [btch.ytmp3, btch.youtube, btch.aio];

  for (const fn of fns.filter((x) => typeof x === 'function')) {
    try {
      const d = await withTimeout(fn(youtubeUrl), 15000);
      const u = type === 'video'
        ? (d?.mp4 || d?.video || d?.url || d?.result?.mp4 || d?.result?.video)
        : (d?.mp3 || d?.audio || d?.url || d?.result?.mp3 || d?.result?.audio);
      if (u && typeof u === 'string') return { downloadUrl: u, title: d?.title || d?.result?.title || '' };
    } catch {}
  }
  return null;
}

// ═══════════════════════════════════════════════════════════════════
//  1. VIDEO COMMAND
// ═══════════════════════════════════════════════════════════════════
cmd(
  {
    pattern: 'video',
    desc: 'YouTube video downloader (Ominisave direct)',
    category: 'youtube',
    filename: __filename,
  },
  async (conn, mek, m, ctx) => {
    const { sock, jid, msg, text, reply, usage } = ctx;
    if (!text) return usage('video2 Alone Alan Walker');

    const t0 = Date.now();
    try {
      const q = text.trim();
      let video = null;
      let directMinato = null;
      try {
        video = await findVideo(q);
      } catch (findErr) {
        // yt-search fail ho to Minato query se seedha download lo
        directMinato = await fetchMinatoVideoByQuery(q).catch(() => null);
        if (!directMinato?.downloadUrl) throw findErr;
        video = { id: '', url: '', title: directMinato.title || 'YouTube Media', author: 'Unknown', timestamp: 'N/A', seconds: 0, views: 0, ago: 'N/A', thumb: directMinato.thumb || '' };
      }

      if (video.seconds && video.seconds > 2 * 3600) {
        return reply('❌ Video 2 ghante se lambi hai — support nahi.');
      }

      // Pehle user ko video info card bhejo
      await (
        video.thumb
          ? sock.sendMessage(jid, { image: { url: video.thumb }, caption: captionVideo(video) }, { quoted: msg })
          : reply(captionVideo(video))
      ).catch(() => {});

      // Chain: Ominisave -> Minato -> btch (koi aik chale to video mil jaye)
      let apiRes;
      if (directMinato) {
        apiRes = directMinato;
      } else {
        try {
          apiRes = await fetchOminisaveVideo(video.url);
        } catch (apiErr) {
          console.warn('[video2] Ominisave error, trying Minato fallback:', apiErr.message);
          try {
            apiRes = await fetchMinatoVideo(video.url);
          } catch (minatoErr) {
            console.warn('[video2] Minato error, trying btch fallback:', minatoErr.message);
            apiRes = await btchFallback(video.url, 'video');
            if (!apiRes?.downloadUrl) throw apiErr;
          }
        }
      }

      const buf = await downloadDirectBuffer(apiRes.downloadUrl, 750 * 1024 * 1024);
      const title = apiRes.title || video.title || 'video';
      const safeTitle = clean(title, 80);

      await sock.sendMessage(
        jid,
        {
          video: buf,
          mimetype: 'video/mp4',
          fileName: `${safeTitle}.mp4`,
          caption: `♡ ꯭꯭༑ࠫࠫ‌‌꯭‌༑‌‌🍃🎬 *${title}* ༑ࠫࠫ‌‌꯭‌༑🍃\n\n${FOOTER}`,
        },
        { quoted: msg }
      );

      console.log(`[video2] Sent in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    } catch (err) {
      console.error('[video2] Error:', err);
      return reply(`❌ Video download failed: ${err.message}`);
    }
  }
);

// ═══════════════════════════════════════════════════════════════════
//  2. PLAY COMMAND
// ═══════════════════════════════════════════════════════════════════
cmd(
  {
    pattern: 'play',
    desc: 'YouTube audio downloader (Ominisave direct)',
    category: 'youtube',
    filename: __filename,
  },
  async (conn, mek, m, ctx) => {
    const { sock, jid, msg, text, reply, usage } = ctx;
    if (!text) return usage('play2 Maa Dihaa');

    const t0 = Date.now();
    try {
      const q = text.trim();
      let video = null;
      let directMinato = null;
      try {
        video = await findVideo(q);
      } catch (findErr) {
        // yt-search fail ho to Minato query se seedha download lo
        directMinato = await fetchMinatoAudioByQuery(q).catch(() => null);
        if (!directMinato?.downloadUrl) throw findErr;
        video = { id: '', url: '', title: directMinato.title || 'YouTube Media', author: 'Unknown', timestamp: 'N/A', seconds: 0, views: 0, ago: 'N/A', thumb: directMinato.thumb || '' };
      }

      if (video.seconds && video.seconds > 3600) {
        return reply('❌ Audio 1 ghante se lamba hai — support nahi.');
      }

      // Pehle user ko audio/song info card bhejo
      await (
        video.thumb
          ? sock.sendMessage(jid, { image: { url: video.thumb }, caption: captionMusic(video) }, { quoted: msg })
          : reply(captionMusic(video))
      ).catch(() => {});

      // Chain: Ominisave -> Minato -> btch (koi aik chale to audio mil jaye)
      let apiRes;
      if (directMinato) {
        apiRes = directMinato;
      } else {
        try {
          apiRes = await fetchOminisaveAudio(video.url);
        } catch (apiErr) {
          console.warn('[play2] Ominisave error, trying Minato fallback:', apiErr.message);
          try {
            apiRes = await fetchMinatoAudio(video.url);
          } catch (minatoErr) {
            console.warn('[play2] Minato error, trying btch fallback:', minatoErr.message);
            apiRes = await btchFallback(video.url, 'audio');
            if (!apiRes?.downloadUrl) throw apiErr;
          }
        }
      }

      const buf = await downloadDirectBuffer(apiRes.downloadUrl, 200 * 1024 * 1024);
      const title = apiRes.title || video.title || 'audio';
      const safeTitle = clean(title, 80);

      await sock.sendMessage(
        jid,
        {
          audio: buf,
          mimetype: 'audio/mpeg',
          fileName: `${safeTitle}.mp3`,
          ptt: false,
        },
        { quoted: msg }
      );

      console.log(`[play2] Sent in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    } catch (err) {
      console.error('[play2] Error:', err);
      return reply(`❌ Audio download failed: ${err.message}`);
    }
  }
);

module.exports = { fetchMinatoAudio, fetchMinatoVideo, fetchMinatoAudioByQuery, fetchMinatoVideoByQuery, findVideo };
