// plugins/song.js — .song (YouTube song downloader — ALL-APIS /api/song)
//   API (live-probed 2026-12-16, no key, FREE — Kashmiri-Jutt / ALL-APIS):
//     GET /api/song?url=<yt-url>  → 200 { status: true, result: { title,
//         audio: <direct mp3 link>, source, raw: { ok, type: 'ytmp3',
//         provider: 'tubeapi-mp3-fast', title, thumbnail: null, author: null,
//         duration: 756.993 } } }        // screenshot video, 12.6 min — WORKING
//     GET /api/song?q=<name>      → 500 (underlying 402) — the API does NOT
//         search. Search is yt-search here (findVideo from ./playvideo).
//     GET /api/video?url=<yt-url> → 200 { status: true, result: { title,
//         video: <direct mp4 360p link>, quality: '360p', thumbnail, source } }
//   Flow: .song <query | url> → findVideo (yt-search) → info card (thumbnail)
//         → GROUP: 4 buttons (Audio / Video / Document / Voice Note)
//         → PRIVATE / SELF-DM: numbered options via reply system (song:pick)
//   Hidden: .songdl <audio|video|doc|voice> <url> — download + send.
//   LONG SONGS (2–3 h, mix / playlist): NO duration cap (unlike .play/.video
//   which cap at 1 h / 2 h). Audio goes through lib/downloader sendAudioSmart,
//   which sends long / large audio as a VOICE NOTE automatically — and on a
//   failed audio send it retries as voice, so a long song is always delivered.
//   Video: sendVideoSmart (long / big → document). Document: forceDoc.
//   Category: downloader. NO aliases (Zahid, 2026-12-16). .song exists nowhere
//   else in the repo (verified 2026-12-16 — no removal needed).
//   .play / .video stay in category 'youtube' (Zahid's call, 2026-12-16).
//   All replies in English (new-command rule, 2026-12-15).
'use strict';

const axios = require('axios');
const { cmd, onReply } = require('../cmd');
const { sendBtns } = require('../lib/ui');
const dl = require('../lib/downloader');
const { findVideo, fetchMinatoAudio, fetchMinatoVideo } = require('./playvideo');

const CAT = 'downloader';
const SONG_API = 'https://all-apis-sigma.vercel.app/api/song';
const VIDEO_API = 'https://all-apis-sigma.vercel.app/api/video';
const FOOTER = '> 𝐏σєωяє∂ 𝐁у 𝐀ꪝ𝛂͜η̽ 𝐌ᴅ࿐🌹';
const UA = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36' };

const clean = (v, m = 80) =>
  String(v || '').replace(/[\\/:*?"<>|\r\n]/g, '').replace(/\s+/g, ' ').trim().slice(0, m) || 'song';

const infoCaption = (v) =>
  `♡ ꯭꯭༑ࠫࠫ‌‌꯭‌༑‌‌🍃🎵 *${v.title || 'YouTube'}* ༑ࠫࠫ‌‌꯭‌༑🍃\n` +
  `*ꗝؖؖؖؖ➥👤 Channel: ᥫ᭡* ${v.author || 'Unknown'}\n` +
  `*ꗝؖؖؖؖ➥⏱️ Duration: ᥫ᭡* ${v.timestamp || 'N/A'}\n` +
  `*ꗝؖؖؖؖ➥👁️ Views: ᥫ᭡* ${v.views ? Number(v.views).toLocaleString() : '0'}\n` +
  `*ꗝؖؖؖؖ➥📅 Uploaded: ᥫ᭡* ${v.ago || 'N/A'}\n\n${FOOTER}`;

const OPTIONS = [
  { key: 'audio', label: '🎵 AUDIO', num: 1 },
  { key: 'video', label: '🎥 VIDEO', num: 2 },
  { key: 'doc', label: '📄 DOCUMENT', num: 3 },
  { key: 'voice', label: '🎙️ VOICE NOTE', num: 4 },
];
const optionsText = (v) =>
  `🎵 *${v.title || 'YouTube'}*\n` +
  `⏱️ ${v.timestamp || 'N/A'} · 👤 ${v.author || 'Unknown'}\n\n` +
  `*Reply with a number / tap a button:*\n` +
  OPTIONS.map((o) => `*${o.num}.* ${o.label}`).join('\n') +
  `\n\n${FOOTER}`;

/** ALL-APIS audio link. Fallback: Minato ytaudio (short songs only, 10-min cap). */
async function fetchSongAudio(youtubeUrl) {
  try {
    const { data } = await axios.get(SONG_API, { params: { url: youtubeUrl }, timeout: 60000, headers: UA });
    const audio = data?.result?.audio;
    if (data?.status && audio) return { downloadUrl: String(audio).trim(), title: data.result.title || '' };
    throw new Error(data?.message || 'Song API did not return an audio link.');
  } catch (e) {
    console.warn('[song] ALL-APIS /song failed, Minato fallback:', e.message);
    return fetchMinatoAudio(youtubeUrl);
  }
}

/** ALL-APIS video link (360p). Fallback: Minato ytmp4 (short videos only, 10-min cap). */
async function fetchSongVideo(youtubeUrl) {
  try {
    const { data } = await axios.get(VIDEO_API, { params: { url: youtubeUrl }, timeout: 60000, headers: UA });
    const video = data?.result?.video;
    if (data?.status && video) return { downloadUrl: String(video).trim(), title: data.result.title || '' };
    throw new Error(data?.message || 'Video API did not return a video link.');
  } catch (e) {
    console.warn('[song] ALL-APIS /video failed, Minato fallback:', e.message);
    return fetchMinatoVideo(youtubeUrl);
  }
}

/** Download + send one option. `video` (yt-search meta) gives seconds/title; resolved if missing. */
async function deliver(conn, mek, m, ctx, kind, url, video) {
  if (!video) video = await findVideo(url).catch(() => ({ title: 'Song', seconds: 0, url }));
  const title = clean(video.title || 'song');
  const seconds = Number(video.seconds) || 0;

  if (kind === 'audio' || kind === 'voice' || kind === 'doc') {
    const mp3 = await fetchSongAudio(url);
    const buf = await dl.fetchBuffer(mp3.downloadUrl);
    if (kind === 'voice') return dl.sendVoiceSmart(ctx, buf);
    if (kind === 'doc') return dl.sendMediaSmart(ctx, buf, { kind: 'audio', title, forceDoc: true, caption: `🎵 *${title}*\n\n${FOOTER}` });
    try {
      // Long / large audio → sendAudioSmart delivers it as a voice note automatically.
      return await dl.sendAudioSmart(ctx, buf, { seconds });
    } catch (e) {
      console.warn('[song] audio send failed, falling back to document:', e.message);
      return dl.sendMediaSmart(ctx, buf, { kind: 'audio', title, forceDoc: true, caption: `🎵 *${title}*\n\n${FOOTER}` });
    }
  }

  // video
  const mp4 = await fetchSongVideo(url);
  const buf = await dl.fetchBuffer(mp4.downloadUrl);
  return dl.sendVideoSmart(ctx, buf, { title, seconds, caption: `🎬 *${title}*\n\n${FOOTER}` });
}

async function showOptions(conn, m, ctx, video) {
  if (ctx.isGroup) {
    return sendBtns(conn, ctx.jid, {
      title: '🎵 SONG DOWNLOADER',
      text: optionsText(video),
      footer: FOOTER,
      buttons: OPTIONS.map((o) => ({ display_text: o.label, id: `.songdl ${o.key} ${video.url}` })),
    }, ctx.msg);
  }
  // Private / self-DM: buttons are stripped by WhatsApp — numbered text options instead.
  return ctx.sendMenu({ text: optionsText(video) }, 'song:pick', { url: video.url, video });
}

onReply('song:pick', async (conn, mek, m, ctx, sel) => {
  const opt = sel.num && OPTIONS[sel.num - 1];
  if (!opt) { await ctx.reply(`⚠️ Reply with a number from 1 to ${OPTIONS.length}.`); return false; }
  try {
    await deliver(conn, mek, m, ctx, opt.key, sel.data.url, sel.data.video);
  } catch (e) {
    await ctx.reply(`❌ Download failed: ${e.message}`);
    return false;
  }
});

cmd({
  pattern: 'song',
  alias: [],
  desc: 'Download a YouTube song — audio / video / document / voice note',
  category: CAT,
  react: '🎵',
  filename: __filename,
}, async (conn, mek, m, ctx) => {
  const q = (ctx.text || ctx.q || '').trim();
  if (!q) return ctx.reply(`🎵 *AWAN-MD Song*\n\n• *.song <name>* — search a song\n• *.song <YouTube link>* — download from a link\n\nExample: *.song Believer Imagine Dragons*${FOOTER ? `\n\n${FOOTER}` : ''}`);
  try {
    const video = await findVideo(q);
    await (
      video.thumb
        ? ctx.sock.sendMessage(ctx.jid, { image: { url: video.thumb }, caption: infoCaption(video) }, { quoted: ctx.msg })
        : ctx.reply(infoCaption(video))
    ).catch(() => {});
    return showOptions(conn, m, ctx, video);
  } catch (e) {
    return ctx.reply(`❌ ${e.message}`);
  }
});

// Hidden: the actual download — run by a button tap (group) or a reply number (private).
cmd({
  pattern: 'songdl',
  category: CAT,
  dontAddCommandList: true,
  filename: __filename,
}, async (conn, mek, m, ctx) => {
  const kind = (ctx.args?.[0] || '').toLowerCase();
  const url = ctx.args?.[1];
  if (!OPTIONS.some((o) => o.key === kind) || !url) return;
  try {
    await deliver(conn, mek, m, ctx, kind, url);
  } catch (e) {
    console.error('[songdl]', e);
    return ctx.reply(`❌ Download failed: ${e.message}`);
  }
});

module.exports = { fetchSongAudio, fetchSongVideo, deliver, OPTIONS };
