'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const axios = require('axios');
const yts = require('yt-search');
const { pipeline } = require('stream/promises');
const { cmd } = require('../cmd');
const { sendCarousel } = require('../lib/ui');
const { onReply, register } = require('../lib/replySession');

const API_BASE = 'https://api.zukoxmd.my.id/api/v1';
const BEARER_TOKEN = 'lumina_f633914fb1a1b7602f034ebee9c1bf81';

const MAX_RESULTS = 5;
const clean = (value, max = 220) => String(value || '').replace(/\s+/g, ' ').trim().slice(0, max);
const safeFileName = (value, max = 70) =>
  String(value || 'YouTube_Media')
    .replace(/[\\/:*?"<>|\r\n\t]+/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max) || 'YouTube_Media';

// Store card metadata by URL so button clicks preserve exact title & thumbnail
const metaStore = new Map();
function rememberMeta(url, info) {
  if (!url || !info) return;
  metaStore.set(url, { ...info, at: Date.now() });
  if (metaStore.size > 300) {
    const oldest = metaStore.keys().next().value;
    metaStore.delete(oldest);
  }
}

async function resolveVideoMetadata(url, fallbackTitle = '') {
  const cached = metaStore.get(url);
  if (cached && Date.now() - cached.at < 60 * 60 * 1000) {
    return {
      title: fallbackTitle || cached.title || '',
      thumb: cached.thumb || '',
    };
  }

  try {
    const idMatch = url.match(/(?:v=|youtu\.be\/|shorts\/)([a-zA-Z0-9_-]{6,})/);
    const search = idMatch ? await yts({ videoId: idMatch[1] }) : await yts(url);
    const vid = search?.videoId ? search : search?.videos?.[0];
    if (vid) {
      const info = {
        title: clean(vid.title || fallbackTitle, 140),
        thumb: vid.thumbnail || (vid.videoId ? `https://img.youtube.com/vi/${vid.videoId}/hqdefault.jpg` : ''),
      };
      rememberMeta(url, info);
      return info;
    }
  } catch {}

  return { title: clean(fallbackTitle, 140), thumb: '' };
}

async function getThumbnailBuffer(thumbUrl) {
  if (!thumbUrl) return null;
  try {
    const res = await axios.get(thumbUrl, {
      responseType: 'arraybuffer',
      timeout: 15000,
      maxContentLength: 5 * 1024 * 1024,
      headers: { 'User-Agent': 'Mozilla/5.0' },
    });
    const raw = Buffer.from(res.data);
    if (!raw.length) return null;

    try {
      const sharp = require('sharp');
      return await sharp(raw).resize(320, 180, { fit: 'cover' }).jpeg({ quality: 75 }).toBuffer();
    } catch {
      return raw;
    }
  } catch {
    return null;
  }
}

// Convert/normalize long or large audio to WhatsApp-compatible OGG Opus voice note
async function transcodeToVoiceOgg(inputPath) {
  const outPath = path.join(
    os.tmpdir(),
    `awan_voice_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.ogg`
  );

  await new Promise((resolve, reject) => {
    const ff = spawn('ffmpeg', [
      '-y',
      '-i', inputPath,
      '-vn',
      '-c:a', 'libopus',
      '-b:a', '48k',
      '-ar', '48000',
      '-ac', '1',
      '-application', 'voip',
      outPath,
    ], { stdio: ['ignore', 'ignore', 'pipe'] });

    let stderr = '';
    ff.stderr.on('data', (d) => { stderr += d.toString(); });
    ff.on('error', (err) => reject(err));
    ff.on('close', (code) => {
      if (code === 0 && fs.existsSync(outPath) && fs.statSync(outPath).size > 512) {
        resolve(outPath);
      } else {
        reject(new Error(stderr.slice(-200) || `ffmpeg exit ${code}`));
      }
    });
  });

  return outPath;
}

async function downloadMediaSmart(endpointUrl, headers, ext, fallbackTitle = '') {
  const tempFile = path.join(
    os.tmpdir(),
    `awan_yts_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.${ext}`
  );

  const response = await axios({
    method: 'GET',
    url: endpointUrl,
    headers,
    responseType: 'stream',
    timeout: 900000, // 15 min timeout for 2-3+ hour media
    maxContentLength: Infinity,
    maxBodyLength: Infinity,
  });

  const contentType = String(response.headers['content-type'] || '').toLowerCase();

  // Case 1: Direct binary/file stream
  if (!contentType.includes('application/json') && !contentType.includes('text/plain')) {
    await pipeline(response.data, fs.createWriteStream(tempFile));
    const stats = fs.statSync(tempFile);
    if (stats.size > 1024) {
      return { filePath: tempFile, title: fallbackTitle || '' };
    }
    try { fs.unlinkSync(tempFile); } catch {}
    throw new Error('Direct stream file khali mili hai.');
  }

  // Case 2: JSON response containing direct media URL
  const chunks = [];
  for await (const chunk of response.data) {
    chunks.push(chunk);
  }
  const jsonText = Buffer.concat(chunks).toString('utf8');

  let data;
  try {
    data = JSON.parse(jsonText);
  } catch {
    throw new Error('API se invalid JSON response mila hai.');
  }

  const directUrl = ext === 'mp3'
    ? (
        data?.audio_url ||
        data?.mp3 ||
        data?.download_url ||
        data?.url ||
        data?.result?.audio_url ||
        data?.result?.mp3 ||
        data?.result?.download_url ||
        data?.result?.download ||
        data?.data?.audio_url ||
        data?.data?.download_url
      )
    : (
        data?.download_url ||
        data?.mp4 ||
        data?.video_url ||
        data?.url ||
        data?.result?.download_url ||
        data?.result?.mp4 ||
        data?.result?.video_url ||
        data?.result?.download ||
        data?.data?.video_url ||
        data?.data?.download_url
      );

  const title =
    data?.title ||
    data?.result?.title ||
    data?.data?.title ||
    fallbackTitle ||
    '';

  if (!directUrl || typeof directUrl !== 'string') {
    throw new Error(data?.message || data?.error || 'JSON response mein download link nahi mila.');
  }

  const fileRes = await axios({
    method: 'GET',
    url: directUrl,
    responseType: 'stream',
    timeout: 900000,
    maxContentLength: Infinity,
    maxBodyLength: Infinity,
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
    },
  });

  await pipeline(fileRes.data, fs.createWriteStream(tempFile));
  const stats = fs.statSync(tempFile);
  if (!stats.size || stats.size < 1024) {
    try { fs.unlinkSync(tempFile); } catch {}
    throw new Error('Downloaded file corrupt ya khali hai.');
  }

  return { filePath: tempFile, title };
}

onReply('yts:select', async (conn, mek, m, ctx, sel) => {
  const item = sel.data.results?.[sel.num - 1];
  if (!/^\s*\d+\s*(audio|mp3)?\s*$/i.test(sel.text) || !item) return false;
  const mode = /\b(audio|mp3)\b/i.test(sel.text) ? 'audio' : 'video';
  const downloader = ctx.commands.find((entry) => entry.pattern === 'ytsdl');
  if (!downloader) throw new Error('YouTube downloader command not loaded.');
  await downloader.function(conn, mek, m, { ...ctx, text: `${mode} ${item.url}` });
});

cmd({
  pattern: 'yts',
  alias: ['ytsearch', 'youtubesearch'],
  desc: 'YouTube search carousel',
  category: 'downloader',
  filename: __filename,
}, async (conn, mek, m, ctx) => {
  const query = String(ctx.text || '').trim();
  if (!query) return ctx.usage('yts Atif Aslam songs');

  try {
    await ctx.react('🔎');

    const search = await yts(query);
    const results = (search?.videos || []).slice(0, MAX_RESULTS);

    if (!results.length) {
      await ctx.reply(`❌ YouTube par "${query}" ke results nahi mile.`);
      return false;
    }

    const items = results.map((video) => {
      const videoUrl = video.url || (video.videoId
        ? `https://www.youtube.com/watch?v=${video.videoId}`
        : '');
      if (!videoUrl) return null;
      return {
        url: videoUrl,
        title: clean(video.title, 180) || 'YouTube Video',
        creator: clean(video.author?.name, 70) || 'Unknown Creator',
        duration: clean(video.timestamp, 20) || 'N/A',
        views: Number(video.views || 0),
        thumb: video.thumbnail || (video.videoId ? `https://img.youtube.com/vi/${video.videoId}/hqdefault.jpg` : ''),
      };
    }).filter(Boolean);

    if (!items.length) throw new Error('YouTube results mein valid video links nahi mile.');
    items.forEach((item) => rememberMeta(item.url, { title: clean(item.title, 140), thumb: item.thumb }));

    if (!ctx.isGroup) {
      const list = items.map((item, index) =>
        `${index + 1}. *${item.title}*\n   👤 ${item.creator} · ⏱️ ${item.duration}\n   ${item.url}`
      ).join('\n\n');
      await ctx.sendMenu({
        text: `🎵 *YouTube Search Results*\n🔎 ${query}\n\n${list}\n\nReply to this message with a number to download that video. Add “audio” after the number for audio (example: “2 audio”).`,
      }, 'yts:select', { results: items });
      await ctx.react('✅');
      return;
    }

    const cards = items.map((video, index) => {
      const title = video.title;
      const views = video.views;
      const viewText = views >= 1e9
        ? `${(views / 1e9).toFixed(1)}B`
        : views >= 1e6
          ? `${(views / 1e6).toFixed(1)}M`
          : views >= 1e3
            ? `${(views / 1e3).toFixed(1)}K`
            : String(views);

      return {
        title: `${index + 1}. ${title}`,
        image: video.thumb,
        text:
          `🎵 *${title}*\n` +
          `👤 *Creator:* ${video.creator}\n` +
          `⏱️ *Duration:* ${video.duration}\n` +
          `👁️ *Views:* ${viewText}`,
        buttons: [
          { text: '🎬 Video (MP4)', id: `.ytsdl video ${video.url}` },
          { text: '🎵 Audio (MP3)', id: `.ytsdl audio ${video.url}` },
        ],
      };
    });

    const sent = await sendCarousel(conn, ctx.jid, cards, {
      title: 'YouTube Search Results',
      body: `🎵 *YouTube Search Results*\n\n🔎 ${query}\nSwipe or reply to this message with a number to download that video. ➡️`,
      quoted: ctx.msg,
    });
    register(ctx.sock || conn, sent, {
      handler: 'yts:select',
      data: { results: items },
      owner: ctx.sender,
      chat: ctx.jid,
    });

    await ctx.react('✅');
  } catch (error) {
    console.error('[YTS CAROUSEL ERROR]', error);
    await ctx.react('❌').catch(() => {});
    await ctx.reply(`🩸 *YouTube Search Error:* ${String(error.message || error).slice(0, 180)}`);
  }
});

cmd({
  pattern: 'ytsdl',
  alias: ['ytsdownload'],
  desc: 'Direct download from YTS carousel via ZukoXMD API',
  category: 'downloader',
  filename: __filename,
}, async (conn, mek, m, ctx) => {
  const match = String(ctx.text || '').trim().match(/^(video|audio|mp4|mp3)\s+(https?:\/\/\S+)$/i);
  if (!match) return ctx.usage('ytsdl video https://youtu.be/...');

  const rawMode = match[1].toLowerCase();
  const isAudio = rawMode === 'audio' || rawMode === 'mp3';
  const ext = isAudio ? 'mp3' : 'mp4';
  const url = match[2].replace(/[),.!?]+$/, '');
  const sock = ctx.sock || conn;

  await sock.sendMessage(ctx.jid, { react: { text: '⬇️', key: ctx.msg.key } }).catch(() => {});
  const headers = { Authorization: `Bearer ${BEARER_TOKEN}` };
  const resolvedMeta = await resolveVideoMetadata(url);

  const endpoints = isAudio
    ? [
        `${API_BASE}/ytmp3?url=${encodeURIComponent(url)}`,
        `${API_BASE}/play?q=${encodeURIComponent(url)}`,
        `${API_BASE}/aio?url=${encodeURIComponent(url)}`,
      ]
    : [
        `${API_BASE}/ytmp4?url=${encodeURIComponent(url)}`,
        `${API_BASE}/aio/file?url=${encodeURIComponent(url)}`,
        `${API_BASE}/aio?url=${encodeURIComponent(url)}`,
      ];

  let downloaded = null;
  let transcodedVoicePath = null;
  let lastError = null;

  for (const ep of endpoints) {
    try {
      downloaded = await downloadMediaSmart(ep, headers, ext, resolvedMeta.title);
      if (downloaded?.filePath) break;
    } catch (err) {
      lastError = err;
    }
  }

  if (!downloaded?.filePath) {
    await sock.sendMessage(ctx.jid, { react: { text: '❌', key: ctx.msg.key } }).catch(() => {});
    return ctx.reply(`❌ Download failed: ${String(lastError?.message || 'Tamam endpoints busy hain').slice(0, 180)}`);
  }

  try {
    const finalTitle = clean(resolvedMeta.title || downloaded.title, 120) || 'YouTube_Media';
    const docBaseName = safeFileName(finalTitle, 80);
    const caption = `🎬 *${finalTitle}*\n\n> 𝐏σєωяє∂ 𝐁у 𝐀ꪝ𝛂͜η̽ 𝐌ᴅ࿐🌷`;
    const stats = fs.statSync(downloaded.filePath);
    const sizeMB = stats.size / (1024 * 1024);

    if (isAudio) {
      // Long or large audio (> 20MB) goes directly as voice note (ptt: true), never as document
      const useVoiceNote = sizeMB > 20;
      const sourcePath = useVoiceNote
        ? await transcodeToVoiceOgg(downloaded.filePath).catch(() => downloaded.filePath)
        : downloaded.filePath;
      if (sourcePath !== downloaded.filePath) transcodedVoicePath = sourcePath;

      try {
        await sock.sendMessage(ctx.jid, {
          audio: { url: sourcePath },
          mimetype: useVoiceNote ? 'audio/ogg; codecs=opus' : 'audio/mpeg',
          ptt: useVoiceNote,
        }, { quoted: ctx.msg });
      } catch {
        // Fallback: transcode to OGG Opus voice note if WhatsApp host rejects raw/long audio upload
        if (!transcodedVoicePath) {
          transcodedVoicePath = await transcodeToVoiceOgg(downloaded.filePath);
        }
        await sock.sendMessage(ctx.jid, {
          audio: { url: transcodedVoicePath },
          mimetype: 'audio/ogg; codecs=opus',
          ptt: true,
        }, { quoted: ctx.msg });
      }
    } else if (sizeMB > 95) {
      // Large video (e.g. 2-3 hour video) goes as document with original title & thumbnail
      const jpegThumbnail = await getThumbnailBuffer(resolvedMeta.thumb);
      await sock.sendMessage(ctx.jid, {
        document: { url: downloaded.filePath },
        mimetype: 'video/mp4',
        fileName: `${docBaseName}.mp4`,
        caption,
        ...(jpegThumbnail?.length ? { jpegThumbnail } : {}),
      }, { quoted: ctx.msg });
    } else {
      await sock.sendMessage(ctx.jid, {
        video: { url: downloaded.filePath },
        mimetype: 'video/mp4',
        caption,
      }, { quoted: ctx.msg });
    }

    await sock.sendMessage(ctx.jid, { react: { text: '✅', key: ctx.msg.key } }).catch(() => {});
  } catch (sendErr) {
    console.error('[YTSDL SEND ERROR]', sendErr);
    await sock.sendMessage(ctx.jid, { react: { text: '❌', key: ctx.msg.key } }).catch(() => {});
    await ctx.reply(`❌ File send karne mein error aaya: ${String(sendErr.message || sendErr).slice(0, 180)}`);
  } finally {
    for (const p of [downloaded?.filePath, transcodedVoicePath]) {
      if (p && fs.existsSync(p)) {
        try { fs.unlinkSync(p); } catch {}
      }
    }
  }
});
