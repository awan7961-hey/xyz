'use strict';

/*
 * plugins/cloth.js — Cloth AI (OmegaTech DeepfakeMaker)
 *
 * Commands (category: ai):
 *   .cloth                    — show all cloth commands
 *   .faceswap <face-url>      — reply to a photo (face swapped onto it)
 *   .videoswap <face-url>     — reply to a video (face swapped onto it)
 *   .clothchange <outfit>     — reply to a photo (change the outfit)
 *   .clothstatus <taskId>     — check a running job
 *
 * Every legitimate DeepfakeMaker action value has a command or alias here:
 *   faceswap family  -> .faceswap (.fswap, .swap, .faceswaphd, .faceswap_hd)
 *   video family     -> .videoswap (.vswap, .faceswapvideo)
 *   clothes family   -> .clothchange (.clotheschange, .clothes)
 *   status / help    -> .clothstatus / .cloth (menu)
 * NOT mapped (name already taken in the bot): .video is the YouTube
 * downloader (plugins/playvideo.js), .cloth is this menu, .remove is the
 * group member remove (plugins/group.js).
 *
 * Flow: a replied photo/video is uploaded first (plugins/files-to-url.js —
 * the .url uploader: Catbox -> Pone.rs -> Pomf -> Zukox -> file.io) to get a
 * temp public URL, which goes into the DeepfakeMaker endpoint. The API
 * returns a result URL; the bot downloads it and sends it back here.
 *
 * Live-probed 2026-12-16 (HTTP 200): action=help lists the actions;
 * faceswap (faceUrl + targetUrl, wait=true) returns { mode:'hd',
 * kind:'faceswap', taskId, userId, resultUrl, imageUrl, status:'completed' };
 * clothesChange (imageUrl + prompt, wait=true) returns { mode:'clothes',
 * kind:'clothes', taskId, userId, resultUrl, imageUrl, status:'completed' };
 * action=status (taskId + userId) returns { kind, taskId, userId,
 * status:'completed', resultUrl, imageUrl, videoResultUrl, raw:{ progress } }.
 *
 * NOT included on purpose: the clothes-removal actions (remover /
 * clothesRemover / remove / undress, and /api/tools/remove-cloth). Those
 * undress people in photos. Face swap and outfit change are the fun AI
 * features; undressing is not built into this bot.
 */

const axios = require('axios');
const { cmd } = require('../cmd');
const { uploadQuotedMedia } = require('./files-to-url');

const DF_API = 'https://api.omegatech.app/api/ai/DeepfakeMaker';
const UA = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' };
const SUBMIT_TIMEOUT_MS = 120000;
const POLL_INTERVAL_MS = 5000;
const POLL_MAX = 12;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function extractUrls(text) {
  const found = String(text || '').match(/https?:\/\/[^\s"'<>\\]+/gi) || [];
  return found.filter((u) => {
    try {
      const p = new URL(u);
      return ['http:', 'https:'].includes(p.protocol);
    } catch { return false; }
  });
}

async function callDf(params) {
  const { data } = await axios.get(DF_API, {
    params,
    timeout: SUBMIT_TIMEOUT_MS,
    headers: UA,
    validateStatus: () => true,
  });
  return data || {};
}

function resultUrlOf(d) {
  if (!d || typeof d !== 'object') return null;
  return d.videoResultUrl || d.resultUrl || d.imageUrl || null;
}

function isVideoResult(d) {
  return Boolean(d?.videoResultUrl) || d?.kind === 'video';
}

function apiError(d) {
  return d?.error || d?.message || `API error (HTTP ${d?.statusCode || '?'})`;
}

async function pollStatus(taskId, userId) {
  for (let i = 0; i < POLL_MAX; i++) {
    await sleep(POLL_INTERVAL_MS);
    let d;
    try {
      d = await callDf({ action: 'status', taskId, ...(userId ? { userId } : {}) });
    } catch (e) {
      if (i === POLL_MAX - 1) throw e;
      continue;
    }
    if (d?.success === false) throw new Error(apiError(d));
    const inner = d?.data || d;
    if ((inner?.status === 'failed' || inner?.status === 'error')) throw new Error(apiError(inner));
    if (inner?.status === 'completed' && resultUrlOf(inner)) return inner;
  }
  return null;
}

async function runJob(ctx, { action, params, caption, isVideo }) {
  const d = await callDf({ action, ...params, wait: true });
  if (d?.success === false) throw new Error(apiError(d));
  let result = d?.data || d;
  let url = resultUrlOf(result);
  if (result?.status !== 'completed' || !url) {
    if (!result?.taskId) throw new Error('No result and no task id from the API.');
    const done = await pollStatus(result.taskId, result.userId);
    if (done) { result = done; url = resultUrlOf(done); }
    if (!url) {
      await ctx.reply(`Still processing. Check it later:\n.clothstatus ${result.taskId}`);
      return;
    }
  }
  const video = isVideo || isVideoResult(result);
  if (video) await ctx.sendVideo(url, caption);
  else await ctx.sendImage(url, caption);
}

async function mediaUrlFromReply(mek, m, wantKind) {
  const up = await uploadQuotedMedia(mek, m);
  if (wantKind && up.mediaInfo.kind !== wantKind) {
    throw new Error(`Reply to a ${wantKind} for this command.`);
  }
  return up.url;
}

function usageError(msg) {
  return new Error(msg);
}

// ─── .cloth — menu (works with or without replying to an image) ───────────

cmd({
  pattern: 'cloth',
  desc: 'Cloth AI — face swap & outfit change (all commands)',
  category: 'ai',
  filename: __filename,
}, async (conn, mek, m, ctx) => {
  await ctx.reply(
    `*Cloth AI* — Face Swap & Outfit Change\n\n` +
    `*Commands:*\n` +
    `• *.faceswap <face-image-url>* — reply to a photo\n` +
    `  Swap a face onto the photo.\n` +
    `  Or: .faceswap <face-url> <photo-url>\n\n` +
    `• *.videoswap <face-image-url>* — reply to a video\n` +
    `  Swap a face onto the video.\n` +
    `  Or: .videoswap <face-url> <video-url>\n\n` +
    `• *.clothchange <outfit>* — reply to a photo\n` +
    `  Change the outfit. Example: .clothchange red dress\n` +
    `  Or: .clothchange <photo-url> red dress\n\n` +
    `• *.clothstatus <taskId>* — check a running job\n\n` +
    `Aliases: .fswap .swap .faceswaphd .faceswap_hd .vswap .faceswapvideo .clotheschange .clothes\n\n` +
    `Reply to a photo/video and the bot uploads it first, then sends the result back here.`
  );
});

// ─── .faceswap — face swap (HD) ────────────────────────────────────────────

cmd({
  pattern: 'faceswap',
  alias: ['fswap', 'swap', 'faceswaphd', 'faceswap_hd'],
  desc: 'Swap a face onto a photo (reply to the photo + face image URL)',
  category: 'ai',
  filename: __filename,
}, async (conn, mek, m, ctx) => {
  try {
    const urls = extractUrls(ctx.text);
    const faceUrl = urls[0] || null;
    if (!faceUrl) {
      throw usageError('Send the face image URL too.\nUsage: .faceswap <face-image-url> (reply to a photo)\nOr: .faceswap <face-url> <photo-url>');
    }
    let targetUrl = urls[1] || null;
    if (!targetUrl) targetUrl = await mediaUrlFromReply(mek, m, 'image');
    await ctx.reply('⏳ Swapping the face, please wait...');
    await runJob(ctx, {
      action: 'faceswap',
      params: { faceUrl, targetUrl },
      caption: 'Face swap done ✅',
      isVideo: false,
    });
  } catch (err) {
    console.error('[CLOTH FACESWAP ERROR]', err.message);
    await ctx.reply(`Face swap failed: ${String(err.message || err).slice(0, 350)}`);
  }
});

// ─── .videoswap — video face swap ──────────────────────────────────────────

cmd({
  pattern: 'videoswap',
  alias: ['vswap', 'faceswapvideo'],
  desc: 'Swap a face onto a video (reply to the video + face image URL)',
  category: 'ai',
  filename: __filename,
}, async (conn, mek, m, ctx) => {
  try {
    const urls = extractUrls(ctx.text);
    const faceUrl = urls[0] || null;
    if (!faceUrl) {
      throw usageError('Send the face image URL too.\nUsage: .videoswap <face-image-url> (reply to a video)\nOr: .videoswap <face-url> <video-url>');
    }
    let targetUrl = urls[1] || null;
    if (!targetUrl) targetUrl = await mediaUrlFromReply(mek, m, 'video');
    await ctx.reply('⏳ Swapping the face on the video, please wait...');
    await runJob(ctx, {
      action: 'video',
      params: { faceUrl, targetUrl },
      caption: 'Video face swap done ✅',
      isVideo: true,
    });
  } catch (err) {
    console.error('[CLOTH VIDEOSWAP ERROR]', err.message);
    await ctx.reply(`Video face swap failed: ${String(err.message || err).slice(0, 350)}`);
  }
});

// ─── .clothchange — change the outfit ──────────────────────────────────────

cmd({
  pattern: 'clothchange',
  alias: ['clotheschange', 'clothes'],
  desc: 'Change the outfit in a photo (reply to the photo + outfit)',
  category: 'ai',
  filename: __filename,
}, async (conn, mek, m, ctx) => {
  try {
    const urls = extractUrls(ctx.text);
    let imageUrl = urls[0] || null;
    let prompt = String(ctx.text || '');
    for (const u of urls) prompt = prompt.replace(u, ' ');
    prompt = prompt.replace(/\s+/g, ' ').trim();
    if (!imageUrl) imageUrl = await mediaUrlFromReply(mek, m, 'image');
    if (!prompt) {
      throw usageError('Tell me the new outfit.\nUsage: .clothchange red dress (reply to a photo)\nOr: .clothchange <photo-url> red dress');
    }
    await ctx.reply('⏳ Changing the outfit, please wait...');
    await runJob(ctx, {
      action: 'clothesChange',
      params: { imageUrl, prompt },
      caption: `Outfit changed: ${prompt}`,
      isVideo: false,
    });
  } catch (err) {
    console.error('[CLOTH CHANGE ERROR]', err.message);
    await ctx.reply(`Outfit change failed: ${String(err.message || err).slice(0, 350)}`);
  }
});

// ─── .clothstatus — check a running job ────────────────────────────────────

cmd({
  pattern: 'clothstatus',
  desc: 'Check a cloth job by task id',
  category: 'ai',
  filename: __filename,
}, async (conn, mek, m, ctx) => {
  try {
    const parts = String(ctx.text || '').trim().split(/\s+/).filter(Boolean);
    const taskId = parts[0] || null;
    const userId = parts[1] || null;
    if (!taskId) throw usageError('Usage: .clothstatus <taskId>');
    const d = await callDf({ action: 'status', taskId, ...(userId ? { userId } : {}) });
    if (d?.success === false) throw new Error(apiError(d));
    const inner = d?.data || d;
    const url = resultUrlOf(inner);
    if (inner?.status === 'completed' && url) {
      if (isVideoResult(inner)) await ctx.sendVideo(url, 'Cloth job done ✅');
      else await ctx.sendImage(url, 'Cloth job done ✅');
      return;
    }
    const progress = inner?.raw?.progress ?? inner?.progress ?? '?';
    await ctx.reply(`Status: ${inner?.status || 'processing'} (${progress}%)\nTask: ${taskId}\nCheck again: .clothstatus ${taskId}`);
  } catch (err) {
    console.error('[CLOTH STATUS ERROR]', err.message);
    await ctx.reply(`Status check failed: ${String(err.message || err).slice(0, 350)}`);
  }
});

module.exports = { DF_API, callDf, resultUrlOf, extractUrls };
