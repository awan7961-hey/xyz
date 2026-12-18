// plugins/threads.js — .threads (Threads video / caption downloader)
//   API: QasimDev /api/threads/download?url=<threads-url>&apiKey=<key>
//     → { success: true, result: { videos: [{ directUrl, ... }], description } }
//     (probed 2026-12-16 with a bad URL: structured 500 "Failed to process
//     Threads URL" — the endpoint is alive; a positive live test needs a real
//     threads.net link. The response shape is per the file Zahid sent.)
//   Key: env QASIM_API_KEY, else the API's public default 'qasim-dev' — the
//   same precedent as Minato's public default 'minato' in plugins/playvideo.js
//   (a documented public default, not a secret). Set QASIM_API_KEY in Heroku
//   Config Vars if the default ever stops working.
//   Flow: .threads <url> → info + GROUP: buttons [Video, Copy Caption]
//         → PRIVATE / SELF-DM: numbered options via reply system (threads:pick)
//   Hidden: .thgrab <token> — the URL never goes in the button id; a 10-min
//   token maps back to it (pendingThreads). The video is re-fetched on grab.
//   Category: downloader. All replies in English (new-command rule, 2026-12-15).
'use strict';

const axios = require('axios');
const { cmd, onReply } = require('../cmd');
const { sendBtns } = require('../lib/ui');

const CAT = 'downloader';
const THREADS_API_URL = 'https://api.qasimdev.dpdns.org/api/threads/download';
const THREADS_API_KEY = process.env.QASIM_API_KEY || 'qasim-dev'; // API's public default (cf. Minato 'minato' in playvideo.js)
const THREADS_HOST_PATTERN = /(?:threads\.net|threads\.com)/i;
const FOOTER = '> 𝐏σєωяє∂ 𝐁у 𝐀ꪝ𝛂͜η̽ 𝐌ᴅ࿐🌹';

const pendingThreads = new Map();
const PENDING_TTL_MS = 10 * 60 * 1000;

function createThreadToken(from, url) {
  const token = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  pendingThreads.set(`${from}:${token}`, { url, expiresAt: Date.now() + PENDING_TTL_MS });
  for (const [key, item] of pendingThreads) {
    if (!item || item.expiresAt < Date.now()) pendingThreads.delete(key);
  }
  return token;
}

function resolveThreadUrl(from, value) {
  if (THREADS_HOST_PATTERN.test(value || '')) return value;
  const item = pendingThreads.get(`${from}:${value}`);
  if (!item || item.expiresAt < Date.now()) return '';
  return item.url;
}

const firstMediaUrl = (...values) => values.find((value) => {
  if (typeof value === 'string') return /^https?:\/\//i.test(value);
  return value && typeof value.url === 'string' && /^https?:\/\//i.test(value.url);
});
const mediaUrlValue = (value) => (typeof value === 'string' ? value : value?.url);

async function fetchThreadsMedia(url) {
  const { data } = await axios.get(THREADS_API_URL, {
    params: { url, apiKey: THREADS_API_KEY },
    timeout: 45000,
  });
  if (!data || data.success === false) {
    throw new Error(data?.message || data?.error || 'Threads API request failed.');
  }
  const result = data.result || data.data || data;
  if (!result) throw new Error('Threads API returned no media.');
  return result;
}

function getPayload(result) {
  if (Array.isArray(result)) return result[0] || {};
  return result?.data && typeof result.data === 'object' ? result.data : (result || {});
}

function getMediaUrl(result) {
  const payload = getPayload(result);
  const videos = Array.isArray(payload.videos) ? payload.videos : [];
  const videoCandidates = videos.flatMap((item) => [item?.directUrl, item?.directDownload, item?.download, item?.url]);
  return mediaUrlValue(firstMediaUrl(
    ...videoCandidates,
    payload.video_url, payload.video, payload.videoUrl, payload.directDownload, payload.download,
  ));
}

function getThreadsCaption(result) {
  const payload = getPayload(result);
  const candidates = [payload.description, payload.caption, payload.text, payload.title, payload.post?.caption, payload.post?.text];
  return candidates.find((value) => typeof value === 'string' && value.trim()) || 'Threads caption is not available for this post.';
}

const infoText = () =>
  `🧵 *Threads Video / Caption*\n\n⚙️ *Status:* Ready\n\n${FOOTER}`;

async function showThreadsOptions(conn, m, ctx, url, caption) {
  const token = createThreadToken(ctx.from, url);
  if (ctx.isGroup) {
    return sendBtns(conn, ctx.jid, {
      title: '🧵 THREADS DOWNLOADER',
      text: infoText(),
      buttons: [
        { display_text: '🎬 VIDEO', id: `.thgrab ${token}` },
        { display_text: '📋 COPY CAPTION', copy_code: caption },
      ],
    }, ctx.msg);
  }
  // Private / self-DM: buttons are stripped — numbered text options instead.
  return ctx.sendMenu({ text: `${infoText()}\n\n*Reply with a number:*\n*1.* 🎬 Video\n*2.* 📋 Caption` }, 'threads:pick', { url, token, caption });
}

onReply('threads:pick', async (conn, mek, m, ctx, sel) => {
  if (sel.num === 2) {
    await ctx.reply(`🧵 *Threads Caption*\n\n${sel.data.caption}`);
    return true;
  }
  if (sel.num !== 1) { await ctx.reply('⚠️ Reply with *1* for the video or *2* for the caption.'); return false; }
  return grabThreadsVideo(conn, mek, m, ctx, sel.data.token, ctx.from);
});

async function grabThreadsVideo(conn, mek, m, ctx, token, from) {
  const url = resolveThreadUrl(from, token);
  if (!url) { await ctx.reply('❌ This Threads menu expired. Send the Threads link again.'); return false; }
  const result = await fetchThreadsMedia(url);
  const mediaUrl = getMediaUrl(result);
  if (!mediaUrl) throw new Error('No video found in this Threads post.');
  return ctx.sock.sendMessage(ctx.jid, {
    video: { url: mediaUrl },
    mimetype: 'video/mp4',
    caption: `🧵 *THREADS VIDEO*\n\n${FOOTER}`,
  }, { quoted: ctx.msg });
}

cmd({
  pattern: 'threads',
  alias: ['thread', 'thdl'],
  desc: 'Download a Threads video or caption',
  category: CAT,
  react: '🧵',
  filename: __filename,
}, async (conn, mek, m, ctx) => {
  try {
    const url = (ctx.args?.[0] || (ctx.msg?.quoted && ctx.msg.quoted.text) || '').trim();
    if (!url || !THREADS_HOST_PATTERN.test(url)) {
      return ctx.reply('❌ Please provide a valid Threads URL.\n\n*Example:* .threads https://www.threads.net/@user/post/123');
    }
    const result = await fetchThreadsMedia(url);
    const caption = getThreadsCaption(result);
    return showThreadsOptions(conn, m, ctx, url, caption);
  } catch (err) {
    console.error('[threads]', err);
    return ctx.reply('❌ Download failed. Please make sure the link is public and try again.');
  }
});

// Hidden: the actual video grab — run by a button tap (group) or a reply number (private).
cmd({
  pattern: 'thgrab',
  category: CAT,
  dontAddCommandList: true,
  filename: __filename,
}, async (conn, mek, m, ctx) => {
  if (!ctx.args?.length) return;
  try {
    await grabThreadsVideo(conn, mek, m, ctx, ctx.args[0], ctx.from);
  } catch (err) {
    console.error('[thgrab]', err);
    return ctx.reply(`❌ Download failed: ${err.message}`);
  }
});

module.exports = { fetchThreadsMedia, getMediaUrl, getThreadsCaption, createThreadToken, resolveThreadUrl };
