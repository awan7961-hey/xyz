// plugins/aio.js — AIO Downloader with Apple Music NativeFlow Menu (Query + Link)
//
// FIX 2026-12-15: the old code only used the Zahid aio2 API, whose download
// links come from omdown.site and are IP-LOCKED to omdown's own server
// ("Media stream is strictly locked to the original requester IP" — live
// test 2026-12-15 18:44 PKT: HTTP 403 from any other IP). That is why the
// menu showed but the download failed. Now:
//   - URL input -> Lodearink /aio for METADATA (title/author/duration/
//     qualities/thumbnail — live-tested on YouTube, TikTok, Instagram,
//     Facebook, Spotify, all HTTP 200) -> reply-number format menu ->
//     the actual file comes from MINATO (verified working downloaders).
//   - Search query -> the old aio2 NativeFlow flow, but its download step
//     also tries Minato first for known platforms, omdown URLs last.
//   - Lodearink /aio download URLs are NOT used (same IP-lock).

'use strict';

const axios = require('axios');
const { cmd, onReply } = require('../cmd');
const dl = require('../lib/downloader');
const { prepareWAMessageMedia } = require('wahab-baileys');

const API_BASE = 'https://zahid-api.vercel.app/api/aio2';
const LODEARINK_AIO = 'https://api.lodearink.name.ng/aio';
const MINATO_BASE = 'https://minato-api.onrender.com';
const MINATO_KEY = 'minato'; // public docs default apikey (not a secret)
const API_KEY = 'ZAHID788';
const DEFAULT_VIDEO_FORMAT = 'yt_135_480p';
const DEFAULT_AUDIO_FORMAT = 'mp3';
const FOOTER_TEXT = '𝐏σєωяє∂ 𝐁у 𝐀ꪝ𝛂͜η̽ 𝐌ᴅ࿐🌷';
const UA =
  'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36';

const QUALITY_TO_FORMAT = {
  '2160p': 'yt_313_2160p',
  '1440p': 'yt_271_1440p',
  '1080p': 'yt_137_1080p',
  '720p': 'yt_136_720p',
  '480p': 'yt_135_480p',
  '360p': 'yt_134_360p',
  '240p': 'yt_133_240p',
  '144p': 'yt_160_144p',
};

const activeDownloads = new Set();

const clean = (v, max = 140) =>
  String(v || '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);

const errMsg = (err) => {
  if (!err) return 'Unknown error';
  if (typeof err === 'string') return err;
  const d = err?.response?.data;
  if (d) {
    if (typeof d === 'string') return d;
    if (d.message) return typeof d.message === 'object' ? JSON.stringify(d.message) : String(d.message);
    if (d.error) return typeof d.error === 'object' ? JSON.stringify(d.error) : String(d.error);
  }
  if (err?.message) {
    return typeof err.message === 'object' ? JSON.stringify(err.message) : String(err.message);
  }
  return 'Request failed';
};

function getBestImageUrl(resData) {
  const imgs = Array.isArray(resData?.images) ? resData.images : [];
  const preferred =
    imgs.find((i) => i?.role === 'primary_thumbnail' && i?.url) ||
    imgs.find((i) => i?.role === 'thumbnail' && i?.url) ||
    imgs.find((i) => i?.role === 'image' && i?.url) ||
    imgs.find((i) => i?.url);
  return preferred?.url || resData?.search_info?.thumbnail || '';
}

async function getCleanThumbnail(coverUrl) {
  if (!coverUrl) return Buffer.alloc(0);
  try {
    const buf = await dl.fetchBuffer(coverUrl, {
      maxBytes: 5 * 1024 * 1024,
      headers: { 'User-Agent': UA, Accept: 'image/*,*/*;q=0.8' },
    });
    if (!Buffer.isBuffer(buf) || !buf.length) return Buffer.alloc(0);

    try {
      const sharp = require('sharp');
      return await sharp(buf)
        .resize(400, 225, { fit: 'cover' })
        .jpeg({ quality: 85 })
        .toBuffer();
    } catch {
      return buf;
    }
  } catch {
    return Buffer.alloc(0);
  }
}

async function buildCoverImageMessage(sock, coverUrl) {
  const thumbBuffer = await getCleanThumbnail(coverUrl);
  if (!thumbBuffer.length) return null;

  try {
    const media = await prepareWAMessageMedia(
      { image: thumbBuffer },
      { upload: sock.waUploadToServer }
    );
    return media?.imageMessage || null;
  } catch {
    return null;
  }
}

async function callAioApi({ query, type, videoFormat, audioFormat = DEFAULT_AUDIO_FORMAT }) {
  const apiUrl =
    `${API_BASE}?query=${encodeURIComponent(query)}` +
    `&type=${encodeURIComponent(type)}` +
    `&video_format=${encodeURIComponent(videoFormat)}` +
    `&audio_format=${encodeURIComponent(audioFormat)}` +
    `&key=${encodeURIComponent(API_KEY)}`;

  const { data } = await axios.get(apiUrl, {
    timeout: 35000,
    headers: { 'User-Agent': UA, Accept: 'application/json' },
  });

  const resData = data?.result || data;
  if (!resData || data?.status === false || resData?.status === 'error') {
    throw new Error(errMsg(data?.message || data?.error || resData?.error || 'API error'));
  }

  return resData;
}


// ─── Lodearink /aio — metadata only (its download URLs are IP-locked) ───
async function callLodearinkAio(mediaUrl) {
  const { data } = await axios.get(LODEARINK_AIO, {
    params: { url: mediaUrl },
    timeout: 90000,
    headers: { 'User-Agent': UA, Accept: 'application/json' },
  });
  if (!data || data.status !== 'success' || data.error) {
    throw new Error(data?.error || data?.message || 'Could not read that link');
  }
  return data;
}

// ─── Minato — the working file source ────────────────────────────────────
const MINATO_DL = {
  youtube: { audio: '/api/download/ytaudio', video: '/api/download/ytmp4' },
  spotify: { audio: '/api/spotify' },
  tiktok: { video: '/api/download/tiktok', audio: '/api/download/tiktok' },
  instagram: { video: '/api/download/instagram' },
  facebook: { video: '/api/download/facebook' },
  twitter: { video: '/api/download/twitter' },
};

function minatoPickUrl(obj) {
  if (!obj || typeof obj !== 'object') return null;
  for (const k of ['download', 'dl_url', 'url', 'image', 'image_url']) {
    if (typeof obj[k] === 'string' && /^https?:\/\//i.test(obj[k])) return obj[k];
  }
  return null;
}

function sniffKind(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'image';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image';
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) return 'gif';
  if (buf.slice(4, 8).toString() === 'ftyp') return 'video';
  if ((buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0)) return 'audio';
  if (buf[0] === 0x4f && buf[1] === 0x67 && buf[2] === 0x67 && buf[3] === 0x53) return 'audio';
  return null;
}

// Returns { buf, kind } for a platform + kind ('audio' | 'video' | 'image').
// YouTube video is 480p via Minato (that is what its downloader gives).
async function minatoDownload(platform, mediaUrl, kind) {
  const plat = String(platform || '').toLowerCase();
  const map = MINATO_DL[plat];
  if (!map) throw new Error(`No downloader for ${platform || 'this platform'}`);
  const path = map[kind] || map.video || map.audio;
  if (!path) throw new Error(`No ${kind} download for ${platform}`);
  const { data } = await axios.get(MINATO_BASE + path, {
    params: { apikey: MINATO_KEY, url: mediaUrl },
    timeout: 60000,
  });
  if (data && data.success === false) {
    throw new Error((data.result && data.result.error) || data.error || data.message || 'Minato request failed');
  }
  const res = data && data.result !== undefined ? data.result : data;
  const fileUrl = minatoPickUrl(res);
  if (!fileUrl) throw new Error('Minato gave no download link');
  const buf = await dl.fetchBuffer(fileUrl, { maxBytes: dl.MAX_FILE, headers: { 'User-Agent': UA, Accept: '*/*' } });
  if (!Buffer.isBuffer(buf) || buf.length < 1024) throw new Error('Empty file received');
  return { buf, kind: sniffKind(buf) || kind };
}

function platformOf(url) {
  const u = String(url || '').toLowerCase();
  if (u.includes('youtu')) return 'youtube';
  if (u.includes('tiktok')) return 'tiktok';
  if (u.includes('instagram')) return 'instagram';
  if (u.includes('facebook') || u.includes('fb.watch')) return 'facebook';
  if (u.includes('twitter') || u.includes('x.com')) return 'twitter';
  if (u.includes('spotify')) return 'spotify';
  return '';
}

// ─── Lodearink URL flow: metadata -> format menu -> Minato download ──────
function lodeFormats(meta) {
  const opts = [];
  const videoCount = Number(meta?.video?.count) || 0;
  const audioCount = Number(meta?.audio?.count) || 0;
  const images = Array.isArray(meta?.images) ? meta.images : [];
  const isSlide = Boolean(meta?.carousel?.is_carousel || Number(meta?.media?.slide_count) > 0);
  if (audioCount > 0) opts.push({ key: 'audio', label: '🎧 Audio MP3', kind: 'audio' });
  if (videoCount > 0) opts.push({ key: 'video', label: '🎬 Video MP4', kind: 'video' });
  if (images.length > 0 && (isSlide || videoCount === 0)) {
    opts.push({ key: 'photos', label: `🖼️ Photos (${images.length})`, kind: 'image' });
  }
  if (!opts.length && images.length > 0) opts.push({ key: 'photos', label: `🖼️ Photos (${images.length})`, kind: 'image' });
  return opts;
}

async function deliverMinato(conn, ctx, meta, mediaUrl, kind, title, author, seconds) {
  const { buf, kind: realKind } = await minatoDownload(meta.platform, mediaUrl, kind);
  const thumbUrl = meta?.thumbnail?.url || '';
  let thumbBuf = null;
  if (thumbUrl) {
    try {
      const rawThumb = await getCleanThumbnail(thumbUrl);
      if (rawThumb.length > 50) thumbBuf = rawThumb;
    } catch { thumbBuf = null; }
  }
  if (realKind === 'video') {
    await dl.sendVideoSmart(ctx, buf, {
      title, seconds,
      caption: `🎬 *${title}*\n👤 *${author}*\n🌐 *${clean(meta.platform_name || meta.platform || 'Media', 30)}*\n\n${FOOTER_TEXT}`,
      jpegThumbnail: thumbBuf, thumbUrl,
    });
  } else if (realKind === 'audio') {
    await dl.sendAudioSmart(ctx, buf, { seconds });
  } else if (realKind === 'image' || realKind === 'gif') {
    await conn.sendMessage(ctx.jid, { image: buf, caption: `🖼️ *${title}*` }, { quoted: ctx.msg });
  } else {
    await conn.sendMessage(ctx.jid, { document: buf, mimetype: 'application/octet-stream', fileName: `${clean(title, 60)}.bin` }, { quoted: ctx.msg });
  }
}

async function handleLodearinkUrl(conn, ctx, mediaUrl, directReq) {
  try {
    await conn.sendMessage(ctx.jid, { react: { text: '⏳', key: ctx.msg.key } }).catch(() => {});
    const meta = await callLodearinkAio(mediaUrl);
    const content = meta.content || {};
    const title = clean(content.title || meta.attribution?.title || mediaUrl, 110);
    const author = clean(meta.author?.name || meta.attribution?.author || 'Unknown', 80);
    const seconds = Number(content.duration_seconds) || 0;
    const platform = clean(meta.platform_name || meta.platform || 'Media', 30);
    const qualities = Array.isArray(meta.available_qualities) && meta.available_qualities.length
      ? clean(meta.available_qualities.slice(0, 8).join(', '), 110)
      : '';
    const opts = lodeFormats(meta);

    // Direct mode: ".aio <url> audio" / ".aio <url> 720p" — no menu.
    if (directReq) {
      const kind = directReq.type === 'audio' ? 'audio' : 'video';
      if (!opts.some((o) => o.kind === kind)) {
        throw new Error(`No ${kind} available for this link`);
      }
      await deliverMinato(conn, ctx, meta, mediaUrl, kind, title, author, seconds);
      await conn.sendMessage(ctx.jid, { react: { text: '✅', key: ctx.msg.key } }).catch(() => {});
      return;
    }

    if (!opts.length) throw new Error('No downloadable media found for this link');
    const lines = [
      `📌 *Title:* ${title}`,
      `👤 *Author:* ${author}`,
      `🌐 *Platform:* ${platform}`,
      `⏱️ *Duration:* ${clean(content.duration_label || 'N/A', 25)}`,
    ];
    if (qualities) lines.push(`🎞️ *Qualities found:* ${qualities}`);
    lines.push('', '*Reply with a number:*', ...opts.map((o, i) => `${i + 1}. ${o.label}`));
    await ctx.sendMenu({ text: lines.join('\n') }, 'aio:formats', { meta, mediaUrl, title, author, seconds, opts });
    await conn.sendMessage(ctx.jid, { react: { text: '✅', key: ctx.msg.key } }).catch(() => {});
  } catch (error) {
    console.error('[AIO LODEARINK ERROR]', error);
    await conn.sendMessage(ctx.jid, { react: { text: '❌', key: ctx.msg.key } }).catch(() => {});
    await ctx.reply(`❌ ${clean(errMsg(error), 180)}`);
  }
}

onReply('aio:formats', async (conn, mek, m, ctx, sel) => {
  const { meta, mediaUrl, title, author, seconds, opts } = sel.data;
  const opt = sel.num && opts[sel.num - 1];
  if (!opt) {
    await ctx.reply(`⚠️ Reply with a number from 1 to ${opts.length}.`);
    return false;
  }
  try {
    if (opt.key === 'photos') {
      const images = (meta.images || []).map((i) => i.url).filter(Boolean);
      for (const imgUrl of images.slice(0, 10)) {
        try {
          const buf = await dl.fetchBuffer(imgUrl, { maxBytes: 20 * 1024 * 1024, headers: { 'User-Agent': UA, Accept: 'image/*,*/*;q=0.8' } });
          if (buf?.length > 1024) {
            await conn.sendMessage(ctx.jid, { image: buf, caption: `🖼️ *${title}*` }, { quoted: m });
          }
        } catch { /* skip one bad photo */ }
      }
      return;
    }
    await deliverMinato(conn, ctx, meta, mediaUrl, opt.kind, title, author, seconds);
  } catch (error) {
    console.error('[AIO FORMAT ERROR]', error);
    await ctx.reply(`❌ ${clean(errMsg(error), 180)}`);
  }
});

function parseDirectDownloadRequest(rawText) {
  const input = String(rawText || '').trim();
  if (!input) return null;

  // Check explicit action/format at end of input:
  // e.g. "<query or url> audio" | "<query or url> video 720p" | "<query or url> yt_135_480p"
  const fmtMatch = input.match(/\s+(yt_\d+_\d+p)(?:\s+(video|audio))?$/i);
  if (fmtMatch) {
    const fmt = fmtMatch[1].toLowerCase();
    const target = input.slice(0, fmtMatch.index).trim();
    if (target) {
      return { query: target, type: 'video', videoFormat: fmt, isDirect: true };
    }
  }

  const resMatch = input.match(/\s+(?:video\s+)?(2160p|1440p|1080p|720p|480p|360p|240p|144p)$/i);
  if (resMatch) {
    const resKey = resMatch[1].toLowerCase();
    const target = input.slice(0, resMatch.index).trim();
    if (target) {
      return {
        query: target,
        type: 'video',
        videoFormat: QUALITY_TO_FORMAT[resKey] || DEFAULT_VIDEO_FORMAT,
        isDirect: true,
      };
    }
  }

  const trailingMode = input.match(/\s+(audio|mp3|video|vid|mp4)$/i);
  if (trailingMode) {
    const flag = trailingMode[1].toLowerCase();
    const target = input.slice(0, trailingMode.index).trim();
    if (target) {
      const type = ['audio', 'mp3'].includes(flag) ? 'audio' : 'video';
      return {
        query: target,
        type,
        videoFormat: DEFAULT_VIDEO_FORMAT,
        isDirect: true,
      };
    }
  }

  return null;
}

function buildFormatRows(resData, targetQuery, primaryCmd) {
  const details = resData.video_details || {};
  const availFormats = Array.isArray(details.available_video_formats)
    ? details.available_video_formats
    : [];
  const availQualities = Array.isArray(details.available_qualities)
    ? details.available_qualities
    : [];

  const videoFormats = availFormats.filter((f) => /^yt_\d+_\d+p$/i.test(String(f)));
  const rows = [
    {
      header: '🎧 Audio',
      id: `${primaryCmd} ${targetQuery} audio`.slice(0, 200),
      title: 'Audio MP3 (High Quality)',
      description: 'Download audio track in MP3 format',
    },
  ];

  const preferredOrder = [
    'yt_134_360p',
    'yt_135_480p',
    'yt_136_720p',
    'yt_137_1080p',
    'yt_133_240p',
    'yt_160_144p',
  ];

  const orderedVidFmts = [
    ...preferredOrder.filter((f) => videoFormats.includes(f)),
    ...videoFormats.filter((f) => !preferredOrder.includes(f)),
  ];

  for (const fmt of orderedVidFmts.slice(0, 6)) {
    const qMatch = fmt.match(/_(\d+p)$/i);
    const qLabel = qMatch ? qMatch[1] : fmt;
    const hasQuality = availQualities.some((q) => String(q).toLowerCase() === qLabel.toLowerCase());

    rows.push({
      header: `🎬 Video (${qLabel})`.slice(0, 40),
      id: `${primaryCmd} ${targetQuery} video ${fmt}`.slice(0, 200),
      title: `Video MP4 · ${qLabel}`.slice(0, 72),
      description: hasQuality ? `Format: ${fmt} (${qLabel})` : `Format: ${fmt}`,
    });
  }

  if (rows.length === 1) {
    rows.push({
      header: '🎬 Video',
      id: `${primaryCmd} ${targetQuery} video ${DEFAULT_VIDEO_FORMAT}`.slice(0, 200),
      title: 'Video MP4 (Default Quality)',
      description: `Format: ${DEFAULT_VIDEO_FORMAT}`,
    });
  }

  return rows;
}

function buildDetailBody(resData, targetQuery, primaryCmd) {
  const details = resData.video_details || {};
  const searchInfo = resData.search_info || {};

  const title = clean(
    details.title || searchInfo.matched_title || resData.attribution?.title || targetQuery,
    120
  );
  const channel = clean(
    resData.author?.name || searchInfo.author?.name || resData.attribution?.author || 'Unknown',
    80
  );
  const handle = clean(resData.author?.handle || '', 50);
  const duration = clean(details.duration_label || searchInfo.duration_timestamp || 'N/A', 25);
  const views = clean(
    resData.statistics?.formatted?.views ||
      (searchInfo.views ? Number(searchInfo.views).toLocaleString() : ''),
    30
  );
  const likes = clean(resData.statistics?.formatted?.likes || '', 30);
  const ago = clean(searchInfo.ago || '', 30);
  const platform = clean(resData.platform_name || resData.platform || 'Media', 30);
  const mediaUrl = clean(resData.url || searchInfo.matched_url || '', 140);
  const qualities = Array.isArray(details.available_qualities) && details.available_qualities.length
    ? clean(details.available_qualities.slice(0, 6).join(', '), 110)
    : 'MP3, 360p, 480p, 720p';

  const lines = [
    `📌 *Title:* ${title}`,
    `👤 *Channel:* ${channel}${handle ? ` (${handle})` : ''}`,
    `🌐 *Platform:* ${platform}`,
    `⏱️ *Duration:* ${duration}`,
  ];

  if (views) lines.push(`👁️ *Views:* ${views}${ago ? ` • ${ago}` : ''}`);
  if (likes) lines.push(`👍 *Likes:* ${likes}`);
  lines.push(`🎞️ *Available:* ${qualities}`);
  if (mediaUrl) lines.push(`🔗 *URL:* ${mediaUrl}`);

  lines.push('');
  lines.push(`💡 *Select format below* ya likhein: *${primaryCmd} ${clean(targetQuery, 45)} audio*`);

  return { title, bodyText: lines.join('\n') };
}

async function sendDetailCardWithMenu(conn, ctx, resData, targetQuery, primaryCmd) {
  const thumbUrl = getBestImageUrl(resData);
  const imageMessage = await buildCoverImageMessage(conn, thumbUrl);
  const { title, bodyText } = buildDetailBody(resData, targetQuery, primaryCmd);
  const rows = buildFormatRows(resData, targetQuery, primaryCmd);

  const buttons = [
    {
      name: 'single_select',
      buttonParamsJson: JSON.stringify({
        title: '📥 Select Audio / Video Format',
        sections: [
          {
            title: 'Available Download Formats',
            highlight_label: clean(resData.platform_name || 'AIO', 20),
            rows,
          },
        ],
      }),
    },
  ];

  const interactiveMsg = {
    interactiveMessage: {
      header: {
        title: clean(title, 60),
        subtitle: `${clean(resData.platform_name || 'AIO Media', 30)} Details`,
        hasMediaAttachment: Boolean(imageMessage),
        ...(imageMessage ? { imageMessage } : {}),
      },
      body: {
        text: bodyText,
      },
      footer: {
        text: FOOTER_TEXT,
      },
      nativeFlowMessage: {
        buttons,
      },
    },
  };

  await conn.relayMessage(ctx.jid, interactiveMsg, {
    additionalNodes: [
      {
        tag: 'biz',
        attrs: {},
        content: [
          {
            tag: 'interactive',
            attrs: {
              type: 'native_flow',
              v: '1',
            },
            content: [
              {
                tag: 'native_flow',
                attrs: {
                  v: '9',
                  name: 'mixed',
                },
              },
            ],
          },
        ],
      },
    ],
  });
}

function getMediaUrls(selectedFmt) {
  if (!selectedFmt || typeof selectedFmt !== 'object') return [];
  return [...new Set([selectedFmt.download_url, selectedFmt.stream_url].filter(Boolean))];
}

async function downloadFirstValid(urls, maxBytes) {
  let lastErr = null;
  for (const mediaUrl of urls) {
    try {
      const buf = await dl.fetchBuffer(mediaUrl, {
        maxBytes,
        headers: { 'User-Agent': UA, Accept: '*/*' },
      });
      if (Buffer.isBuffer(buf) && buf.length > 1024) {
        return buf;
      }
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error('Download/Stream URL se media file nahi mil saki.');
}

async function handleAioDownload(conn, ctx, { query, type, videoFormat }) {
  const lockKey = `${ctx.jid}::${query.toLowerCase()}::${type}::${videoFormat}`;
  if (activeDownloads.has(lockKey)) {
    return ctx.reply('⏳ Is file ka download pehle se chal raha hai.');
  }

  activeDownloads.add(lockKey);
  try {
    await conn.sendMessage(ctx.jid, { react: { text: '⬇️', key: ctx.msg.key } }).catch(() => {});

    const resData = await callAioApi({
      query,
      type,
      videoFormat,
      audioFormat: DEFAULT_AUDIO_FORMAT,
    });

    const details = resData.video_details || {};
    const searchInfo = resData.search_info || {};
    const title = clean(
      details.title || searchInfo.matched_title || resData.attribution?.title || query,
      110
    );
    const author = clean(
      resData.author?.name || searchInfo.author?.name || resData.attribution?.author || 'Unknown',
      80
    );
    const seconds = Number(details.duration_seconds || searchInfo.duration_seconds) || 0;

    const selectedList = Array.isArray(resData.selected_formats) ? resData.selected_formats : [];
    const selectedFmt = selectedList[0] || {};

    // Minato first: aio2's omdown links are IP-locked and fail from the bot.
    const srcUrl = resData.url || searchInfo.matched_url || query;
    const plat = platformOf(srcUrl) || String(resData.platform || '').toLowerCase();
    if (plat && MINATO_DL[plat]) {
      try {
        const kind = type === 'audio' || selectedFmt.kind === 'audio' ? 'audio' : 'video';
        await deliverMinato(conn, ctx, { platform: plat, platform_name: resData.platform_name }, srcUrl, kind, title, author, seconds);
        await conn.sendMessage(ctx.jid, { react: { text: '✅', key: ctx.msg.key } }).catch(() => {});
        return;
      } catch (minatoErr) {
        console.error('[AIO MINATO FALLBACK]', minatoErr.message);
        // fall through to the omdown URLs below
      }
    }

    const mediaUrls = getMediaUrls(selectedFmt);

    if (!mediaUrls.length) {
      throw new Error('Response mein download/stream URL nahi mila.');
    }

    const thumbUrl = getBestImageUrl(resData);
    let thumbBuf = null;
    if (thumbUrl) {
      try {
        const rawThumb = await getCleanThumbnail(thumbUrl);
        if (rawThumb.length > 50) thumbBuf = rawThumb;
      } catch {
        thumbBuf = null;
      }
    }

    const mediaBuf = await downloadFirstValid(mediaUrls, dl.MAX_FILE);

    if (type === 'video' || selectedFmt.kind === 'video') {
      const qLabel = clean(selectedFmt.quality || videoFormat || 'Video', 25);
      await dl.sendVideoSmart(ctx, mediaBuf, {
        title,
        seconds,
        caption: `🎬 *${title}*\n👤 *Channel:* ${author}\n🎞️ *Quality:* ${qLabel}\n\n${FOOTER_TEXT}`,
        jpegThumbnail: thumbBuf,
        thumbUrl,
      });
    } else {
      await dl.sendAudioSmart(ctx, mediaBuf, { seconds });
    }

    await conn.sendMessage(ctx.jid, { react: { text: '✅', key: ctx.msg.key } }).catch(() => {});
  } catch (error) {
    console.error('[AIO DOWNLOAD ERROR]', error);
    await conn.sendMessage(ctx.jid, { react: { text: '❌', key: ctx.msg.key } }).catch(() => {});
    await ctx.reply(`❌ ${clean(errMsg(error), 180)}`);
  } finally {
    activeDownloads.delete(lockKey);
  }
}

cmd(
  {
    pattern: 'aio',
    alias: ['ytdl', 'ytaio'],
    desc: 'Search or download audio/video via AIO API with NativeFlow menu',
    category: 'downloader',
    filename: __filename,
  },
  async (conn, mek, m, ctx) => {
    const usedPrefix = ctx.prefix || '.';
    const rawCmd = String(ctx.command || 'aio').toLowerCase();
    const primaryCmd = ['ytdl', 'ytaio'].includes(rawCmd) ? `${usedPrefix}${rawCmd}` : `${usedPrefix}aio`;

    const input = String(ctx.text || '').trim();
    if (!input) {
      return ctx.usage(`${primaryCmd.slice(1)} kgf movie\n${primaryCmd.slice(1)} https://youtu.be/VIDEO_ID`);
    }

    // A link -> Lodearink metadata + Minato download (aio2's links are IP-locked).
    if (/^https?:\/\//i.test(input)) {
      const directReq = parseDirectDownloadRequest(input);
      return handleLodearinkUrl(conn, ctx, input.split(/\s+/)[0], directReq);
    }

    const directReq = parseDirectDownloadRequest(input);
    if (directReq) {
      return handleAioDownload(conn, ctx, directReq);
    }

    try {
      await conn.sendMessage(ctx.jid, { react: { text: '⏳', key: ctx.msg.key } }).catch(() => {});

      const resData = await callAioApi({
        query: input,
        type: 'audio',
        videoFormat: DEFAULT_VIDEO_FORMAT,
        audioFormat: DEFAULT_AUDIO_FORMAT,
      });

      await sendDetailCardWithMenu(conn, ctx, resData, input, primaryCmd);
      await conn.sendMessage(ctx.jid, { react: { text: '✅', key: ctx.msg.key } }).catch(() => {});
    } catch (error) {
      console.error('[AIO SEARCH ERROR]', error);
      await conn.sendMessage(ctx.jid, { react: { text: '❌', key: ctx.msg.key } }).catch(() => {});
      await ctx.reply(`❌ ${clean(errMsg(error), 180)}`);
    }
  }
);
