// plugins/aisong.js — AI Song Generator (OmegaTech Sonu3)
// Live-tested 2026-12-15:
//   GET /api/ai/sonu3?action=generate&prompt=<text>
//     -> { success, taskId: "mureka_...", status: "pending",
//          message: "Poll ?action=result&taskId=... to get the song when ready (~90s)" }
//   GET /api/ai/sonu3?action=result&taskId=<id>  (poll every ~15s)
//     -> pending: { status: "pending", message: "Still generating..." }
//     -> done (here: 31s): { status: "done", title, tags, duration,
//          thumbnail, url: "<mp3>", lyrics }
//   IMPORTANT: after "done" the task is DELETED — the next poll returns
//   404 "Task not found". So stop at the FIRST done reply and download
//   the mp3 URL immediately.
'use strict';

const { cmd } = require('../cmd');
const axios = require('axios');

const SONU3_API = 'https://api.omegatech.app/api/ai/sonu3';
const POLL_GAP_MS = 15000;
const MAX_POLLS = 16; // ~240s max wait

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function generateSong(prompt) {
  const { data } = await axios.get(SONU3_API, {
    params: { action: 'generate', prompt },
    timeout: 60000,
  });
  if (!data?.success || !data.taskId) {
    throw new Error(data?.error || data?.message || 'Song generation failed to start');
  }
  return data.taskId;
}

async function pollSong(taskId) {
  for (let i = 0; i < MAX_POLLS; i++) {
    await sleep(POLL_GAP_MS);
    let data;
    try {
      ({ data } = await axios.get(SONU3_API, {
        params: { action: 'result', taskId },
        timeout: 60000,
      }));
    } catch (e) {
      // 404 = task expired/gone — keep polling a little in case it is transient
      if (e.response?.status === 404) continue;
      throw e;
    }
    const status = String(data?.status || '').toLowerCase();
    if (status === 'done' || status === 'completed' || status === 'success') {
      const url = data?.url || data?.audioUrl || data?.downloadUrl || data?.data?.url;
      if (!url) throw new Error('Song is ready but no audio URL was returned');
      return {
        title: data?.title || 'AI Song',
        tags: data?.tags || '',
        duration: Number(data?.duration) || 0,
        thumbnail: data?.thumbnail || '',
        url,
        lyrics: data?.lyrics || '',
      };
    }
    if (/fail|error/.test(status)) {
      throw new Error(data?.error || data?.message || 'Song generation failed');
    }
    // still pending -> keep polling
  }
  throw new Error('Song is still generating after ~4 minutes. Please try again.');
}

cmd(
  {
    pattern: 'aisong',
    desc: 'Generate an AI song from a prompt',
    category: 'ai',
    filename: __filename,
  },
  async (conn, mek, m, ctx) => {
    const { sock, jid, msg, text, reply, usage } = ctx;
    if (!text) return usage('aisong Sad afro song');

    const prompt = text.trim();
    const t0 = Date.now();
    await reply(`🎵 *Generating your song...*\n\n📝 *Prompt:* ${prompt}\n⏱️ _This usually takes 30-90 seconds. Please wait..._`);
    try {
      const taskId = await generateSong(prompt);
      const song = await pollSong(taskId);

      const buf = await axios.get(song.url, {
        responseType: 'arraybuffer',
        timeout: 120000,
        maxContentLength: 100 * 1024 * 1024,
        maxBodyLength: 100 * 1024 * 1024,
      }).then((r) => Buffer.from(r.data));
      if (!buf.length) throw new Error('Empty audio file received');

      const mins = song.duration ? `${Math.floor(song.duration / 60)}:${String(song.duration % 60).padStart(2, '0')}` : 'N/A';
      const caption = `🎵 *${song.title}*\n\n` +
        `📝 *Prompt:* ${prompt}\n` +
        (song.tags ? `🏷️ *Tags:* ${song.tags}\n` : '') +
        `⏱️ *Duration:* ${mins}\n\n` +
        `> 𝐏σєωяє∂ 𝐁у 𝐀ꪝ𝛂͜η̽ 𝐌ᴅ࿐🌹`;

      if (song.thumbnail) {
        await sock.sendMessage(jid, { image: { url: song.thumbnail }, caption }, { quoted: msg }).catch(() => {});
      }
      await sock.sendMessage(jid, { audio: buf, mimetype: 'audio/mpeg', fileName: `${song.title}.mp3`, ptt: false }, { quoted: msg });
      if (song.lyrics) {
        await reply(`📜 *Lyrics — ${song.title}*\n\n${song.lyrics}`.slice(0, 60000)).catch(() => {});
      }
      console.log(`[aisong] Sent "${song.title}" in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    } catch (err) {
      console.error('[aisong] Error:', err);
      return reply(`❌ Song generation failed: ${err.message}`);
    }
  }
);

module.exports = { generateSong, pollSong };
