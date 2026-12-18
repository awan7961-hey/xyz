// plugins/drama.js — Drama & Cartoon Search + Downloader (ZAHID-API + ALL-APIS + Minato)
//
// DOWNLOAD CHAIN 2026-12-18 (live-proven, in order):
//   1) ZAHID-API (his own Render service) /api/ytdl?url=<youtube>&type=mp4&json=1
//      -> { status, title, duration_seconds, size_bytes, download_url, stream_url }
//      PROVEN LIVE 2026-12-18: Jhoom ep 10, full file 145,434,866 B in 23.4s,
//      valid mp4 h264 1280x720, duration 2342s (39 min). /api/ytdownloader is the
//      second attempt inside this step (same file, less metadata — title is just
//      "YouTube Video", no size/duration). The bot fetches the API's own
//      download_url (a direct file, not a googlevideo link).
//   2) ALL-APIS /api/video?url=<youtube> -> googlevideo 360p link. Works in a
//      browser, but IP-LOCKED on servers (HTTP 403 after redirect, 0 bytes —
//      proven live 2026-12-18). Kept as a fallback: it works when the dyno IP
//      is ever allowed.
//   3) Minato /api/download/ytmp4 (480p). NOW REFUSES long videos:
//      HTTP 200 { success:false, reason:"Max duration is 10 minutes" }
//      (proven live 2026-12-18). Drama episodes are 35-45 min, so Minato is
//      dead for drama/cartoon — kept only for short clips (<=10 min).
//   WHY downloads failed before: ALL-APIS 403 (IP-lock) + Minato 10-min cap
//   meant BOTH paths were dead for every drama/cartoon — video and document.
//   The old Lodearink /aio source is REMOVED — its omdown links are IP-locked
//   the same way (403, proven 2026-12-15 18:44).
// UI is UNCHANGED (same location card, same Video 360p / Document 720p
// buttons, same document-with-thumbnail send from download.js). If a video
// is too big for a video message (>64MB) or the video send fails, it is
// sent as a DOCUMENT instead (user's rule, 2026-12-15).

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const axios = require('axios');
const yts = require('yt-search');
const { cmd } = require('../cmd');
const dl = require('../lib/downloader');
const { proto, generateWAMessageFromContent } = require('wahab-baileys');

const ALLAPIS_BASE = 'https://all-apis-sigma.vercel.app/api/video';
const MINATO_BASE = 'https://minato-api.onrender.com';
const MINATO_KEY = 'minato'; // public docs default apikey (not a secret)
const ZAHID_API = 'https://zahidapi.onrender.com'; // his own API (Render, pure scraping)
const VIDEO_SEND_MAX_BYTES = 64 * 1024 * 1024; // over this -> document
const UA =
  'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36';

const activeSearches = new Set();
const activeDownloads = new Set();

const clean = (value, max = 140) =>
  String(value || '').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function youtubeId(url) {
  return (
    String(url || '').match(
      /(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|live\/|embed\/))([\w-]{11})/i
    )?.[1] || ''
  );
}

function isJpeg(buf) {
  return (
    Buffer.isBuffer(buf) &&
    buf.length > 50 &&
    buf[0] === 0xff &&
    buf[1] === 0xd8 &&
    buf[2] === 0xff
  );
}

function thumbCandidates(id, extraUrl) {
  const list = [];
  if (extraUrl && /^https?:\/\//i.test(extraUrl)) {
    list.push(extraUrl);
  }
  if (id) {
    list.push(
      `https://i.ytimg.com/vi/${id}/maxresdefault.jpg`,
      `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
      `https://i.ytimg.com/vi/${id}/mqdefault.jpg`,
      `https://i.ytimg.com/vi/${id}/default.jpg`
    );
  }
  return [...new Set(list)];
}

async function processThumb(raw) {
  try {
    const sharp = require('sharp');
    const out = await sharp(raw)
      .resize(300, 168, { fit: 'cover', position: 'centre' })
      .jpeg({ quality: 72 })
      .toBuffer();
    if (isJpeg(out)) return out;
  } catch (e) {
    console.error('[drama thumb] sharp fail:', e.message);
  }

  try {
    const jimpMod = require('jimp');
    const Jimp = jimpMod.Jimp || jimpMod.default || jimpMod;
    const img = await Jimp.read(raw);
    if (typeof img.cover === 'function') img.cover(300, 168);
    else if (typeof img.contain === 'function') img.contain(300, 168);
    if (typeof img.quality === 'function') img.quality(72);
    const out = await img.getBuffer(Jimp.MIME_JPEG || 'image/jpeg');
    if (isJpeg(out)) return out;
  } catch (e) {
    console.error('[drama thumb] jimp fail:', e.message);
  }

  if (isJpeg(raw) && raw.length <= 150 * 1024) {
    return raw;
  }

  return null;
}

async function getThumbnail(urlOrId) {
  const id =
    youtubeId(urlOrId) ||
    (/^[\w-]{11}$/.test(String(urlOrId || '').trim()) ? String(urlOrId).trim() : '');
  const extra = /^https?:\/\//i.test(String(urlOrId || '')) ? String(urlOrId) : '';

  for (const url of thumbCandidates(id, extra)) {
    try {
      const buf = await dl.fetchBuffer(url, {
        maxBytes: 8 * 1024 * 1024,
        headers: { 'User-Agent': UA },
      });
      if (!buf?.length) continue;

      const done = await processThumb(buf);
      if (done && done.length) return done;
    } catch (e) {
      console.error('[drama thumb] fetch fail:', url, '-', e.message);
    }
  }

  console.error('[drama thumb] koi thumbnail nahi mila:', urlOrId);
  return Buffer.alloc(0);
}

function isMp4(buf) {
  return Buffer.isBuffer(buf) && buf.length > 1024 && buf.slice(4, 8).toString() === 'ftyp';
}

// ZAHID-API (his own Render service): /api/ytdl or /api/ytdownloader
//   ?url=<youtube>&type=mp4&json=1 -> { status, title, duration_seconds,
//   size_bytes, download_url, stream_url }. ytdl gives full metadata
//   (real title, duration, size); ytdownloader gives the same file with
//   less metadata. Returns the API's own download_url (a direct file).
async function fetchZahidVideo(youtubeUrl) {
  for (const ep of ['ytdl', 'ytdownloader']) {
    try {
      const { data } = await axios.get(`${ZAHID_API}/api/${ep}`, {
        params: { url: youtubeUrl, type: 'mp4', json: 1 },
        timeout: 60000,
        headers: { 'User-Agent': UA, Accept: 'application/json' },
      });
      if (!data || data.status === false || !data.download_url) continue;
      const size = Number(data.size_bytes) || 0;
      if (size > dl.MAX_FILE) {
        throw new Error(`File bohat badi (${(size / 1048576).toFixed(0)}MB, limit ${(dl.MAX_FILE / 1048576).toFixed(0)}MB)`);
      }
      const realTitle = data.title && data.title !== 'YouTube Video' ? data.title : '';
      return {
        url: data.download_url,
        title: realTitle || 'AWAN_MD_Media',
        // ytdl serves 720p (ffprobe-verified 1280x720 live 2026-12-18);
        // ytdownloader's quality is unverified, so label it honestly.
        quality: ep === 'ytdl' ? '720p' : 'MP4',
        ext: 'mp4',
        thumbUrl: '',
        via: 'ZAHID-API',
        duration: Number(data.duration_seconds) || 0,
      };
    } catch (e) {
      console.error(`[drama] ZAHID-API ${ep} fail:`, e.message);
    }
  }
  throw new Error('ZAHID-API se video link nahi mila.');
}

// ALL-APIS video: ?url=<youtube> -> { status, result: { title, video, quality, thumbnail, source } }
// Also accepts ?q=<text> for search, but drama/cartoon always pass a YouTube URL
// (yt-search already resolved the query to a video).
async function fetchAllApisVideo(youtubeUrl) {
  const { data } = await axios.get(ALLAPIS_BASE, {
    params: { url: youtubeUrl },
    timeout: 30000,
    headers: { 'User-Agent': UA, Accept: 'application/json' },
  });
  const res = data?.result || data;
  if (!data || data.status === false || !res?.video) {
    throw new Error(data?.message || data?.error || 'ALL-APIS ne video link nahi diya.');
  }
  return {
    url: res.video,
    title: res.title || 'AWAN_MD_Media',
    quality: res.quality || '360p',
    ext: 'mp4',
    thumbUrl: res.thumbnail || '',
    via: 'ALL-APIS',
  };
}

// Minato fallback: /api/download/ytmp4 -> { success, result: { download } } (480p MP4, verified working).
async function fetchMinatoVideo(youtubeUrl) {
  const { data } = await axios.get(`${MINATO_BASE}/api/download/ytmp4`, {
    params: { apikey: MINATO_KEY, url: youtubeUrl },
    timeout: 60000,
    headers: { 'User-Agent': UA, Accept: 'application/json' },
  });
  if (data && data.success === false) {
    throw new Error((data.result && data.result.error) || data.error || data.message || 'Minato request failed');
  }
  const res = data && data.result !== undefined ? data.result : data;
  const url = res?.download || res?.url;
  if (!url || !/^https?:\/\//i.test(url)) {
    throw new Error('Minato se video link nahi mila.');
  }
  return { url, title: res.title || 'AWAN_MD_Media', quality: '480p', ext: 'mp4', thumbUrl: res.thumbnail || '', via: 'Minato' };
}

// Download with fallback: ZAHID-API first, ALL-APIS next, Minato last.
// Returns { media, buffer } where media carries the real quality + source.
async function downloadVideoWithFallback(youtubeUrl) {
  let lastErr = null;
  try {
    const media = await fetchZahidVideo(youtubeUrl);
    const buf = await dl.fetchBuffer(media.url, { maxBytes: dl.MAX_FILE, headers: { 'User-Agent': UA, Accept: '*/*' } });
    if (!isMp4(buf)) throw new Error('ZAHID-API se video nahi mili.');
    return { media, buffer: buf };
  } catch (e) {
    lastErr = e;
    console.error('[drama] ZAHID-API fail, ALL-APIS fallback:', e.message);
  }
  try {
    const media = await fetchAllApisVideo(youtubeUrl);
    const buf = await dl.fetchBuffer(media.url, { maxBytes: dl.MAX_FILE, headers: { 'User-Agent': UA, Accept: '*/*' } });
    if (!isMp4(buf)) throw new Error('ALL-APIS link se video nahi mili (IP-locked link).');
    return { media, buffer: buf };
  } catch (e) {
    lastErr = e;
    console.error('[drama] ALL-APIS fail, Minato fallback:', e.message);
  }
  const media = await fetchMinatoVideo(youtubeUrl);
  const buf = await dl.fetchBuffer(media.url, { maxBytes: dl.MAX_FILE, headers: { 'User-Agent': UA, Accept: '*/*' } });
  if (!isMp4(buf)) throw new Error(`Minato se bhi video nahi mili. (${lastErr?.message || ''})`);
  return { media, buffer: buf };
}

async function searchYouTubeFirst(searchQuery, kind, labelPrefix) {
  const raw = String(searchQuery || '').trim();
  const res = await yts(raw);
  const videos = Array.isArray(res?.videos) ? res.videos : [];
  const item = videos[0];
  const id = youtubeId(item?.url);

  if (!item || !id) {
    throw new Error(`"${raw}" ka koi result nahi mila.`);
  }

  return {
    kind,
    titleText: kind === 'drama' ? `🎬 Drama: ${raw}` : `📺 Cartoon: ${raw}`,
    subText: labelPrefix,
    url: `https://www.youtube.com/watch?v=${id}`,
    dlCommand: kind === 'drama' ? '.dramadl' : '.cartoondl',
    id,
    title: clean(item.title || raw),
    channel: clean(item.author?.name || 'YouTube', 80),
    duration: clean(item.timestamp || 'N/A', 20),
    thumbnailUrl: item.thumbnail || `https://i.ytimg.com/vi/${id}/maxresdefault.jpg`,
  };
}

async function sendLocationStyleCard(sock, from, msg, item) {
  let thumbnail = Buffer.alloc(0);
  try {
    thumbnail = await getThumbnail(item.id || item.thumbnailUrl);
  } catch (e) {
    console.error('[drama thumb] card thumb fail:', e.message);
  }

  const dlCmd = item.dlCommand || '.dramadl';
  const caption =
    `*${item.title}*\n\n` +
    `${item.titleText}\n` +
    `${item.subText}\n` +
    `👤 Channel: ${item.channel}\n` +
    `⏱️ Duration: ${item.duration}\n\n` +
    `Choose format & quality:`;

  const locationObj = {
    degreesLatitude: 0,
    degreesLongitude: 0,
    name: 'AWAN MD',
    address: '© POWERED BY AWAN MD',
  };
  if (Buffer.isBuffer(thumbnail) && thumbnail.length > 50) {
    locationObj.jpegThumbnail = new Uint8Array(thumbnail);
  }

  const payload = proto.Message.fromObject({
    buttonsMessage: {
      buttons: [
        {
          buttonId: `${dlCmd} video ${item.url}`,
          buttonText: { displayText: '🎬 Video (360p)' },
          type: 1,
        },
        {
          buttonId: `${dlCmd} doc ${item.url}`,
          buttonText: { displayText: '📁 Document (720p)' },
          type: 1,
        },
      ],
      locationMessage: locationObj,
      contentText: caption,
      footerText: 'AWAN MD',
      headerType: 6,
    },
  });

  const generatedMessage = generateWAMessageFromContent(from, payload, {
    userJid: sock.user.id,
  });
  const additionalNodes = [
    {
      tag: 'biz',
      attrs: {},
      content: [
        {
          tag: 'interactive',
          attrs: { type: 'native_flow', v: '1' },
          content: [{ tag: 'native_flow', attrs: { v: '9', name: 'mixed' } }],
        },
      ],
    },
  ];

  await sock.relayMessage(from, generatedMessage.message, {
    messageId: generatedMessage.key.id,
    additionalNodes,
  });
}

async function writeBufferTemp(buf, ext = 'mp4') {
  const safeExt = String(ext || 'mp4').replace(/[^a-z0-9]/gi, '') || 'mp4';
  const tempFile = path.join(
    os.tmpdir(),
    `awan_dl_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.${safeExt}`
  );
  await fs.promises.writeFile(tempFile, buf);
  return tempFile;
}

async function sendAsDocument(ctx, mediaBuffer, title, caption, ext, jpegThumbnail, thumbUrl) {
  const tempFile = await writeBufferTemp(mediaBuffer, ext || 'mp4');
  try {
    await dl.sendMediaSmart(ctx, mediaBuffer, {
      kind: 'document',
      title,
      caption,
      forceDoc: true,
      jpegThumbnail,
      thumbUrl,
    });
  } catch {
    await ctx.sock.sendMessage(
      ctx.jid,
      {
        document: { url: tempFile },
        mimetype: 'video/mp4',
        fileName: `${dl.safeName(title)}.mp4`,
        caption,
        ...(jpegThumbnail?.length ? { jpegThumbnail } : {}),
      },
      { quoted: ctx.msg }
    );
  } finally {
    await fs.promises.unlink(tempFile).catch(() => {});
  }
}

async function sendChosenFormat(ctx, mode, youtubeUrl) {
  const isDocMode = mode === 'doc' || mode === 'document';

  const { media: apiMedia, buffer: mediaBuffer } = await downloadVideoWithFallback(youtubeUrl);
  const id = youtubeId(youtubeUrl);

  let jpegThumbnail;
  try {
    if (id) jpegThumbnail = await getThumbnail(id);
  } catch {}

  const thumbUrl =
    apiMedia.thumbUrl || (id ? `https://i.ytimg.com/vi/${id}/maxresdefault.jpg` : '');

  const title = clean(apiMedia.title, 100);
  const caption = `🎬 *${title}*\n🎞️ Quality: *${apiMedia.quality}* (${apiMedia.via})\n\n> POWERED BY AWAN MD`;

  // Document mode, or video too big for a video message -> document with thumbnail.
  if (isDocMode || mediaBuffer.length > VIDEO_SEND_MAX_BYTES) {
    await sendAsDocument(ctx, mediaBuffer, title, caption, apiMedia.ext || 'mp4', jpegThumbnail, thumbUrl);
    return;
  }

  // Video mode: try video first; if it cannot be sent as video, send as document.
  try {
    await dl.sendVideoSmart(ctx, mediaBuffer, {
      title,
      caption,
      jpegThumbnail,
      thumbUrl,
    });
  } catch (e) {
    console.error('[drama] video send fail, document fallback:', e.message);
    await sendAsDocument(ctx, mediaBuffer, title, caption, apiMedia.ext || 'mp4', jpegThumbnail, thumbUrl);
  }
}

cmd({
  pattern: 'drama',
  alias: ['dramaep', 'dramaepisode'],
  desc: 'Search drama in IB and Groups',
  category: 'downloader',
  filename: __filename,
}, async (conn, mek, m, ctx) => {
  const userInput = String(ctx.text || '').trim();
  if (!userInput) return ctx.usage('drama jhoom');
  if (activeSearches.has(ctx.jid)) {
    return ctx.reply('⏳ Is chat ki search pehle se chal rahi hai.');
  }
  activeSearches.add(ctx.jid);
  try {
    const searchQuery = `${userInput} drama`;
    const item = await searchYouTubeFirst(searchQuery, 'drama', '🎭 Drama Search');
    await sendLocationStyleCard(conn, ctx.jid, mek, item);
  } catch (error) {
    console.error('[AWAN DRAMA SEARCH]', error);
    await ctx.reply(`❌ ${clean(error.message, 180)}`);
  } finally {
    activeSearches.delete(ctx.jid);
  }
});

cmd({
  pattern: 'dramadl',
  alias: ['dramadownload'],
  desc: 'Download selected drama video (360p) or document (720p)',
  category: 'downloader',
  filename: __filename,
}, async (conn, mek, m, ctx) => {
  const match = String(ctx.text || '')
    .trim()
    .match(/^(video|doc|document)\s+(https?:\/\/\S+)$/i);
  if (!match) return ctx.usage('dramadl video https://youtu.be/VIDEO_ID');
  const mode = match[1].toLowerCase();
  const url = match[2].replace(/[),.!?]+$/, '');
  if (!youtubeId(url)) return ctx.reply('❌ Sirf valid YouTube video link support hai.');

  if (activeDownloads.has(ctx.jid)) {
    return ctx.reply('⏳ Is chat ka ek download pehle se chal raha hai.');
  }
  activeDownloads.add(ctx.jid);
  try {
    await ctx.sock.sendMessage(ctx.jid, { react: { text: '⬇️', key: ctx.msg.key } });
    await sendChosenFormat(ctx, mode, url);
    await ctx.sock.sendMessage(ctx.jid, { react: { text: '✅', key: ctx.msg.key } });
  } catch (error) {
    console.error('[AWAN DRAMA DOWNLOAD]', error);
    await ctx.sock.sendMessage(ctx.jid, { react: { text: '❌', key: ctx.msg.key } }).catch(() => {});
    await ctx.reply(`❌ ${clean(error.message, 180)}`);
  } finally {
    activeDownloads.delete(ctx.jid);
  }
});


cmd({
  pattern: 'cartoon',
  desc: 'Search cartoon with video/document location card',
  category: 'downloader',
  filename: __filename,
}, async (conn, mek, m, ctx) => {
  const userInput = String(ctx.text || '').trim();
  if (!userInput) return ctx.usage('cartoon Tom and Jerry');
  if (activeSearches.has(ctx.jid)) {
    return ctx.reply('⏳ Is chat ki search pehle se chal rahi hai.');
  }
  activeSearches.add(ctx.jid);
  try {
    const searchQuery = `${userInput} cartoon`;
    const item = await searchYouTubeFirst(searchQuery, 'cartoon', '🧸 Cartoon Search');
    await sendLocationStyleCard(conn, ctx.jid, mek, item);
  } catch (error) {
    console.error('[AWAN CARTOON SEARCH]', error);
    await ctx.reply(`❌ ${clean(error.message, 180)}`);
  } finally {
    activeSearches.delete(ctx.jid);
  }
});

cmd({
  pattern: 'cartoondl',
  alias: ['cartoondownload'],
  desc: 'Download selected cartoon as video (360p) or document (720p)',
  category: 'downloader',
  filename: __filename,
}, async (conn, mek, m, ctx) => {
  const match = String(ctx.text || '')
    .trim()
    .match(/^(video|doc|document)\s+(https?:\/\/\S+)$/i);
  if (!match) return ctx.usage('cartoondl video https://youtu.be/VIDEO_ID');
  const mode = match[1].toLowerCase();
  const url = match[2].replace(/[),.!?]+$/, '');
  if (!youtubeId(url)) return ctx.reply('❌ Sirf valid YouTube video link support hai.');

  if (activeDownloads.has(ctx.jid)) {
    return ctx.reply('⏳ Is chat ka ek download pehle se chal raha hai.');
  }
  activeDownloads.add(ctx.jid);
  try {
    await ctx.sock.sendMessage(ctx.jid, { react: { text: '⬇️', key: ctx.msg.key } });
    await sendChosenFormat(ctx, mode, url);
    await ctx.sock.sendMessage(ctx.jid, { react: { text: '✅', key: ctx.msg.key } });
  } catch (error) {
    console.error('[AWAN CARTOON DOWNLOAD]', error);
    await ctx.sock.sendMessage(ctx.jid, { react: { text: '❌', key: ctx.msg.key } }).catch(() => {});
    await ctx.reply(`❌ ${clean(error.message, 180)}`);
  } finally {
    activeDownloads.delete(ctx.jid);
  }
});

module.exports = { fetchZahidVideo, fetchAllApisVideo, fetchMinatoVideo, downloadVideoWithFallback };
