// plugins/drama.js — Drama & Cartoon Search + Downloader (AIO API + Downloader.js)

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const axios = require('axios');
const yts = require('yt-search');
const { cmd } = require('../cmd');
const dl = require('../lib/downloader');
const { proto, generateWAMessageFromContent } = require('wahab-baileys');

const AIO_API_BASE = 'https://api.lodearink.name.ng/aio';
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

function buildApiRequestHeaders(payload) {
  const headers = {
    'User-Agent': UA,
    Accept: '*/*',
  };
  if (payload?.referer && /^https?:\/\//i.test(payload.referer)) {
    headers.Referer = payload.referer;
  }
  return headers;
}

function pickQualityFormat(payload, targetQuality = '360p') {
  if (!payload || typeof payload !== 'object') return null;

  const qNum = String(targetQuality).replace(/\D+/g, '') || '360';
  const pool = [];

  if (Array.isArray(payload.items)) pool.push(...payload.items);
  if (Array.isArray(payload.formats)) pool.push(...payload.formats);
  if (Array.isArray(payload.alternatives)) pool.push(...payload.alternatives);
  if (payload.video?.primary) pool.push(payload.video.primary);
  if (payload.download?.recommended) pool.push(payload.download.recommended);

  const videoList = pool.filter((item) => {
    const u = item?.download_url || item?.url;
    if (!u || typeof u !== 'string' || !/^https?:\/\//i.test(u)) return false;
    const kind = String(item?.kind || '').toLowerCase();
    const mime = String(item?.mime_type || '').toLowerCase();
    const id = String(item?.id || '').toLowerCase();
    return (
      kind === 'video' ||
      mime.startsWith('video/') ||
      id.startsWith('yt_') ||
      /\.mp4(\?|$)/i.test(u)
    );
  });

  if (!videoList.length) return null;

  const exactMatch = videoList.find((item) => {
    const q = String(item?.quality || '').toLowerCase();
    const resLabel = String(item?.resolution?.label || '').toLowerCase();
    const label = String(item?.label || '').toLowerCase();
    return (
      q === `${qNum}p` ||
      resLabel === `${qNum}p` ||
      new RegExp(`\\b${qNum}p\\b`, 'i').test(label)
    );
  });

  if (exactMatch) {
    return {
      url: exactMatch.download_url || exactMatch.url,
      title:
        payload?.content?.title ||
        payload?.attribution?.title ||
        payload?.title ||
        'AWAN_MD_Media',
      quality: exactMatch.quality || `${qNum}p`,
      ext: exactMatch.ext || 'mp4',
      headers: buildApiRequestHeaders(payload),
    };
  }

  // Fallback to mp4 format if exact quality not available
  const mp4Fallback =
    videoList.find((item) => String(item?.ext || '').toLowerCase() === 'mp4') || videoList[0];

  return {
    url: mp4Fallback.download_url || mp4Fallback.url,
    title:
      payload?.content?.title ||
      payload?.attribution?.title ||
      payload?.title ||
      'AWAN_MD_Media',
    quality: mp4Fallback.quality || `${qNum}p`,
    ext: mp4Fallback.ext || 'mp4',
    headers: buildApiRequestHeaders(payload),
  };
}

async function fetchAioVideo(youtubeUrl, targetQuality = '360p') {
  const apiUrl = `${AIO_API_BASE}?url=${encodeURIComponent(youtubeUrl)}`;
  const res = await axios.get(apiUrl, {
    timeout: 30000,
    headers: {
      'User-Agent': UA,
      Accept: 'application/json, text/plain, */*',
    },
  });

  const data = typeof res.data === 'string' ? JSON.parse(res.data) : res.data;
  if (!data || data.status === 'error' || data.ok === false) {
    throw new Error(data?.error || data?.message || 'AIO API ne video link nahi diya.');
  }

  const picked = pickQualityFormat(data, targetQuality);
  if (!picked?.url) {
    throw new Error(`AIO API se ${targetQuality} video link nahi mila.`);
  }

  const thumbItem =
    (Array.isArray(data.images) &&
      data.images.find((img) => img?.role === 'thumbnail' || img?.role === 'image')) ||
    null;

  return {
    ...picked,
    thumbUrl:
      thumbItem?.url ||
      thumbItem?.thumbnail_url ||
      data?.thumbnail?.url ||
      '',
  };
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

async function sendChosenFormat(ctx, mode, youtubeUrl) {
  const isDocMode = mode === 'doc' || mode === 'document';
  const targetQuality = isDocMode ? '720p' : '360p';

  const apiMedia = await fetchAioVideo(youtubeUrl, targetQuality);
  const id = youtubeId(youtubeUrl);

  let jpegThumbnail;
  try {
    if (id) jpegThumbnail = await getThumbnail(id);
  } catch {}

  const thumbUrl =
    apiMedia.thumbUrl || (id ? `https://i.ytimg.com/vi/${id}/maxresdefault.jpg` : '');

  const mediaBuffer = await dl.fetchBuffer(apiMedia.url, {
    maxBytes: dl.MAX_FILE,
    headers: apiMedia.headers,
  });

  const title = clean(apiMedia.title, 100);
  const caption = `🎬 *${title}*\n🎞️ Quality: *${apiMedia.quality}*\n\n> POWERED BY AWAN MD`;

  if (isDocMode) {
    const tempFile = await writeBufferTemp(mediaBuffer, apiMedia.ext || 'mp4');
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
    return;
  }

  // Video (360p) mode
  try {
    await dl.sendVideoSmart(ctx, mediaBuffer, {
      title,
      caption,
      jpegThumbnail,
      thumbUrl,
    });
  } catch {
    await dl.sendMediaSmart(ctx, mediaBuffer, {
      kind: 'video',
      title,
      caption,
      jpegThumbnail,
      thumbUrl,
    });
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
