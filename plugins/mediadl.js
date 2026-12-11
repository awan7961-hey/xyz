'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const axios = require('axios');
const yts = require('yt-search');
const { cmd } = require('../cmd');
const { proto, generateWAMessageFromContent } = require('wahab-baileys');
const { pipeline } = require('stream/promises');

const API_BASE = 'https://api.zukoxmd.my.id/api/v1';
const BEARER_TOKEN = 'lumina_f633914fb1a1b7602f034ebee9c1bf81';

const clean = (value, max = 140) =>
  String(value || '').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

async function getThumbnail(url) {
  if (!url) return Buffer.alloc(0);
  try {
    const response = await axios.get(url, { responseType: 'arraybuffer', timeout: 15000, maxContentLength: 5 * 1024 * 1024 });
    const buffer = Buffer.from(response.data);
    if (!buffer.length) return Buffer.alloc(0);
    try {
      const sharp = require('sharp');
      return await sharp(buffer).resize(300, 300, { fit: 'cover' }).jpeg({ quality: 70 }).toBuffer();
    } catch { return buffer; }
  } catch { return Buffer.alloc(0); }
}

// ── Location Card with Thumbnail & Buttons ──
async function sendMediaLocationCard(sock, from, item) {
  let thumbnail = Buffer.alloc(0);
  try { thumbnail = await getThumbnail(item.thumbnailUrl); } catch {}
  
  const caption = 
    `🎬 *MEDIA DOWNLOADER*\n\n` +
    `📌 *Title:* ${item.title}\n` +
    `👤 *Channel:* ${item.channel}\n` +
    `⏱️ *Duration:* ${item.duration}\n` +
    `👁️ *Views:* ${item.views}\n\n` +
    `Select format to download:`;

  const payload = proto.Message.fromObject({
    buttonsMessage: {
      buttons: [
        { buttonId: `.mediadl video ${item.url}`, buttonText: { displayText: '📥 Video (MP4)' }, type: 1 },
        { buttonId: `.mediadl audio ${item.url}`, buttonText: { displayText: '🎵 Audio (MP3)' }, type: 1 }
      ],
      locationMessage: {
        degreesLatitude: 0,
        degreesLongitude: 0,
        name: '𝐀ꪝ𝛂͜η̽ 𝐌ᴅ࿐🌹',
        address: '𝐏σєωяє∂ 𝐁у 𝐀ꪝ𝛂͜η̽ 𝐌ᴅ࿐🌷',
        ...(thumbnail.length ? { jpegThumbnail: thumbnail } : {})
      },
      contentText: caption,
      footerText: '𝐀ꪝ𝛂͜η̽ 𝐌ᴅ࿐🌹',
      headerType: 6
    }
  });

  const generatedMessage = generateWAMessageFromContent(from, payload, { userJid: sock.user.id });
  const additionalNodes = [
    {
      tag: 'biz',
      attrs: {},
      content: [
        {
          tag: 'interactive',
          attrs: { type: 'native_flow', v: '1' },
          content: [{ tag: 'native_flow', attrs: { v: '9', name: 'mixed' } }]
        }
      ]
    }
  ];

  await sock.relayMessage(from, generatedMessage.message, {
    messageId: generatedMessage.key.id,
    additionalNodes
  });
}

// ── Smart Stream or JSON Downloader Helper ──
async function downloadMediaSmart(endpointUrl, headers, ext) {
  const tempFile = path.join(os.tmpdir(), `awan_media_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.${ext}`);

  const response = await axios({
    method: 'GET',
    url: endpointUrl,
    headers,
    responseType: 'stream',
    timeout: 300000,
    maxContentLength: Infinity,
    maxBodyLength: Infinity,
  });

  const contentType = String(response.headers['content-type'] || '').toLowerCase();

  // Case 1: Agar endpoint direct file/bytes stream kar raha hai (ytmp4, ytmp3, aio/file, play)
  if (!contentType.includes('application/json') && !contentType.includes('text/plain')) {
    await pipeline(response.data, fs.createWriteStream(tempFile));
    const stats = fs.statSync(tempFile);
    if (stats.size > 5120) {
      return { filePath: tempFile, title: 'Media_File' };
    }
    try { fs.unlinkSync(tempFile); } catch {}
    throw new Error('Direct stream file khali mili hai.');
  }

  // Case 2: Agar endpoint JSON response return kar raha hai (aio, play/info, etc.)
  const chunks = [];
  for await (const chunk of response.data) {
    chunks.push(chunk);
  }
  const jsonText = Buffer.concat(chunks).toString('utf8');
  let data;
  try {
    data = JSON.parse(jsonText);
  } catch {
    throw new Error('API se invalid response mila hai.');
  }

  const directUrl = ext === 'mp3'
    ? (data?.audio_url || data?.mp3 || data?.download_url || data?.url || data?.result?.audio_url || data?.result?.download)
    : (data?.download_url || data?.mp4 || data?.video_url || data?.url || data?.result?.download_url || data?.result?.download);

  const title = data?.title || data?.result?.title || 'Media_File';

  if (!directUrl || typeof directUrl !== 'string') {
    throw new Error(data?.message || data?.error || 'JSON response mein download link nahi mila.');
  }

  // Ab JSON se mile hue direct link ko download karna
  const fileRes = await axios({
    method: 'GET',
    url: directUrl,
    responseType: 'stream',
    timeout: 300000,
    maxContentLength: Infinity,
    maxBodyLength: Infinity,
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'
    }
  });

  await pipeline(fileRes.data, fs.createWriteStream(tempFile));
  const stats = fs.statSync(tempFile);
  if (!stats.size || stats.size < 5120) {
    try { fs.unlinkSync(tempFile); } catch {}
    throw new Error('Downloaded file corrupt ya khali hai.');
  }

  return { filePath: tempFile, title };
}

// ── Search Command (.medias <query>) ──
cmd({
  pattern: 'medias',
  alias: ['mediasearch', 'ms'],
  desc: 'Search media via private API and show Location Card',
  category: 'downloader',
  filename: __filename,
}, async (conn, mek, m, ctx) => {
  try {
    const query = String(ctx.text || '').trim();
    if (!query) {
      return ctx.usage('medias KGF Full Movie ya Song Name');
    }

    await ctx.react('🔎');
    const headers = { 'Authorization': `Bearer ${BEARER_TOKEN}` };

    let video = null;
    try {
      const searchUrl = `${API_BASE}/yt/search?q=${encodeURIComponent(query)}`;
      const searchRes = await axios.get(searchUrl, { headers, timeout: 15000 });
      const searchData = searchRes.data;
      
      if (Array.isArray(searchData) && searchData.length > 0) {
        video = searchData[0];
      } else if (searchData?.results && searchData.results.length > 0) {
        video = searchData.results[0];
      } else if (searchData?.url || searchData?.link) {
        video = searchData;
      }
    } catch (e) {
      console.warn('[API Search Error, using yt-search fallback]', e.message);
    }

    if (!video || (!video.url && !video.link)) {
      const ytResult = await yts(query);
      const videos = ytResult?.videos || [];
      if (!videos.length) {
        return ctx.reply('❌ Is naam se koi media nahi mila. Sahi naam likh kar dobara try karo.');
      }
      video = videos[0];
    }

    const videoUrl = video.url || video.link;
    const views = video.views >= 1e6 ? `${(video.views / 1e6).toFixed(1)}M` : video.views >= 1e3 ? `${(video.views / 1e3).toFixed(1)}K` : (video.views || 'N/A');

    const item = {
      title: clean(video.title || query, 120),
      channel: clean(video.author?.name || video.channel || 'YouTube', 70),
      duration: clean(video.timestamp || video.duration || 'N/A', 20),
      views: views,
      url: videoUrl,
      thumbnailUrl: video.thumbnail || video.thumb || `https://img.youtube.com/vi/${video.videoId || ''}/hqdefault.jpg`
    };

    await ctx.react('✅');
    await sendMediaLocationCard(conn, ctx.jid, item);

  } catch (error) {
    console.error('[medias error]', error);
    await ctx.react('❌').catch(() => {});
    return ctx.reply(`❌ Search failed: ${String(error.message || error).slice(0, 180)}`);
  }
});

// ── Download Command (.mediadl video/audio <url>) ──
cmd({
  pattern: 'mediadl',
  alias: ['mediadownload', 'dl'],
  desc: 'Download media (MP4/MP3) from direct stream or JSON endpoints',
  category: 'downloader',
  filename: __filename,
}, async (conn, mek, m, ctx) => {
  const match = String(ctx.text || '').trim().match(/^(video|audio|mp4|mp3)\s+(https?:\/\/\S+)$/i);
  if (!match) return ctx.usage('mediadl video https://youtu.be/...');
  
  const rawMode = match[1].toLowerCase();
  const isAudio = rawMode === 'audio' || rawMode === 'mp3';
  const ext = isAudio ? 'mp3' : 'mp4';
  const url = match[2].replace(/[),.!?]+$/, '');

  await ctx.sock.sendMessage(ctx.jid, { react: { text: '⬇️', key: ctx.msg.key } });
  const headers = { 'Authorization': `Bearer ${BEARER_TOKEN}` };

  // Endpoints priority list: Direct Stream + JSON Endpoints
  const endpoints = isAudio
    ? [
        `${API_BASE}/ytmp3?url=${encodeURIComponent(url)}`,
        `${API_BASE}/play?q=${encodeURIComponent(url)}`,
        `${API_BASE}/aio?url=${encodeURIComponent(url)}`
      ]
    : [
        `${API_BASE}/ytmp4?url=${encodeURIComponent(url)}`,
        `${API_BASE}/aio/file?url=${encodeURIComponent(url)}`,
        `${API_BASE}/aio?url=${encodeURIComponent(url)}`
      ];

  let downloaded = null;
  let lastError = null;

  for (const ep of endpoints) {
    try {
      downloaded = await downloadMediaSmart(ep, headers, ext);
      if (downloaded?.filePath) break;
    } catch (err) {
      lastError = err;
    }
  }

  if (!downloaded?.filePath) {
    await ctx.sock.sendMessage(ctx.jid, { react: { text: '❌', key: ctx.msg.key } }).catch(() => {});
    return ctx.reply(`❌ Download failed: ${String(lastError?.message || 'Tamam endpoints busy hain').slice(0, 180)}`);
  }

  try {
    const caption = `🎬 *${clean(downloaded.title, 100)}*\n\n> 𝐏σєωяє∂ 𝐁у 𝐀ꪝ𝛂͜η̽ 𝐌ᴅ࿐🌷`;

    if (isAudio) {
      await ctx.sock.sendMessage(ctx.jid, {
        audio: { url: downloaded.filePath },
        mimetype: 'audio/mpeg',
        fileName: `${clean(downloaded.title, 60)}.mp3`,
        ptt: false
      }, { quoted: ctx.msg });
    } else {
      const stats = fs.statSync(downloaded.filePath);
      // Agar video 95MB se bari ho toh document ban kar jayegi taake WhatsApp fail na kare
      if (stats.size > 95 * 1024 * 1024) {
        await ctx.sock.sendMessage(ctx.jid, {
          document: { url: downloaded.filePath },
          mimetype: 'video/mp4',
          fileName: `${clean(downloaded.title, 60)}.mp4`,
          caption
        }, { quoted: ctx.msg });
      } else {
        await ctx.sock.sendMessage(ctx.jid, {
          video: { url: downloaded.filePath },
          mimetype: 'video/mp4',
          caption
        }, { quoted: ctx.msg });
      }
    }

    await ctx.sock.sendMessage(ctx.jid, { react: { text: '✅', key: ctx.msg.key } });
  } catch (sendErr) {
    console.error('[mediadl send error]', sendErr);
    await ctx.reply(`❌ File send karne mein error aaya: ${sendErr.message}`);
  } finally {
    if (downloaded?.filePath && fs.existsSync(downloaded.filePath)) {
      try { fs.unlinkSync(downloaded.filePath); } catch {}
    }
  }
});
