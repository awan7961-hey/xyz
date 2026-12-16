'use strict';

/*
 * plugins/cloth.js — Cloth AI (OmegaTech DeepfakeMaker + Remove Cloth)
 *
 * Commands (category: ai):
 *   .cloth                    — show all cloth commands
 *   .faceswap <face-url>      — reply to a photo (face swapped onto it)
 *   .videoswap <face-url>     — reply to a video (face swapped onto it)
 *   .clothchange <outfit>     — reply to a photo (change the outfit)
 *   .cr [prompt]              — reply to a photo (uses /api/tools/remove-cloth & clothesRemover)
 *   .clothstatus <taskId>     — check a running job
 */

const axios = require('axios');
const { cmd } = require('../cmd');
const { uploadQuotedMedia } = require('./files-to-url');

const DF_API = 'https://api.omegatech.app/api/ai/DeepfakeMaker';
const REMOVE_CLOTH_API = 'https://api.omegatech.app/api/tools/remove-cloth';

const UA = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
};

const SUBMIT_TIMEOUT_MS = 120000;
const POLL_INTERVAL_MS = 5000;
const POLL_MAX = 12;

const DF_ACTIONS = [
  'faceswap',
  'faceswap_hd',
  'swap',
  'video',
  'videoswap',
  'faceswapvideo',
  'clothes',
  'clothesChange',
  'cloth',
  'remover',
  'clothesRemover',
  'remove',
  'undress',
  'status',
  'help',
];

const DF_KINDS = ['faceswap', 'video', 'clothes', 'remover'];
const DF_MODELS = ['v2'];
const DF_ASPECT_RATIOS = ['auto'];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function extractUrls(text) {
  const found = String(text || '').match(/https?:\/\/[^\s"'<>\\]+/gi) || [];
  return found.filter((u) => {
    try {
      const p = new URL(u);
      return ['http:', 'https:'].includes(p.protocol);
    } catch {
      return false;
    }
  });
}

function parseOptions(text) {
  const raw = String(text || '');
  const opts = {};

  const kvMatches = raw.matchAll(/\b(model|aspectRatio|kind|duration|isGif|userId|taskId)=([^\s]+)/gi);
  for (const m of kvMatches) {
    const key = m[1];
    let val = m[2];
    if (key.toLowerCase() === 'duration') {
      const n = Number(val);
      if (!Number.isNaN(n)) opts.duration = n;
    } else if (key.toLowerCase() === 'isgif') {
      opts.isGif = String(val).toLowerCase() === 'true';
    } else if (key.toLowerCase() === 'aspectratio') {
      opts.aspectRatio = val;
    } else if (key.toLowerCase() === 'userid') {
      opts.userId = val;
    } else if (key.toLowerCase() === 'taskid') {
      opts.taskId = val;
    } else {
      opts[key.toLowerCase()] = val;
    }
  }

  return opts;
}

function cleanPromptText(text, urls = []) {
  let out = String(text || '');
  for (const u of urls) out = out.replace(u, ' ');
  out = out.replace(/\b(model|aspectRatio|kind|duration|isGif|userId|taskId)=([^\s]+)/gi, ' ');
  return out.replace(/\s+/g, ' ').trim();
}

async function callDf(params) {
  const merged = {
    model: 'v2',
    aspectRatio: 'auto',
    ...params,
  };
  const { data } = await axios.get(DF_API, {
    params: merged,
    timeout: SUBMIT_TIMEOUT_MS,
    headers: UA,
    validateStatus: () => true,
  });
  return data || {};
}

async function callRemoveClothEndpoint({ imageUrl, prompt }) {
  const params = { imageUrl };
  if (prompt) params.prompt = prompt;
  const { data } = await axios.get(REMOVE_CLOTH_API, {
    params,
    timeout: SUBMIT_TIMEOUT_MS,
    headers: UA,
    validateStatus: () => true,
  });
  return data || {};
}

function resultUrlOf(d) {
  if (!d || typeof d !== 'object') return null;
  const arrImg = Array.isArray(d?.result?.images) ? d.result.images[0] : null;
  return (
    d.videoResultUrl ||
    d.resultUrl ||
    d.imageUrl ||
    d?.result?.image_url ||
    arrImg ||
    d?.sourceUrl ||
    null
  );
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
      d = await callDf({
        action: 'status',
        taskId,
        ...(userId ? { userId } : {}),
      });
    } catch (e) {
      if (i === POLL_MAX - 1) throw e;
      continue;
    }
    if (d?.success === false) throw new Error(apiError(d));
    const inner = d?.data || d;
    if (inner?.status === 'failed' || inner?.status === 'error') {
      throw new Error(apiError(inner));
    }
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
    const done = await pollStatus(result.taskId, result.userId || params?.userId);
    if (done) {
      result = done;
      url = resultUrlOf(done);
    }
    if (!url) {
      await ctx.reply(
        `Still processing. Check it later:\n.clothstatus ${result.taskId}${
          result.userId ? ` ${result.userId}` : ''
        }`
      );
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

cmd(
  {
    pattern: 'cloth',
    desc: 'Cloth AI — face swap, outfit change & tools (all commands)',
    category: 'ai',
    filename: __filename,
  },
  async (conn, mek, m, ctx) => {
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
        `• *.cr [prompt]* — reply to a photo\n` +
        `  Uses /api/tools/remove-cloth & clothesRemover.\n` +
        `  Or: .cr <photo-url> [prompt]\n\n` +
        `• *.clothstatus <taskId> [userId]* — check a running job\n\n` +
        `Optional params: model=v2 aspectRatio=auto kind=faceswap duration=5 isGif=true userId=...\n` +
        `Aliases: .fswap .swap .faceswaphd .faceswap_hd .vswap .faceswapvideo .clotheschange .clothes .clr\n\n` +
        `Reply to a photo/video and the bot uploads it first, then sends the result back here.`
    );
  }
);

// ─── .faceswap — face swap (HD) ────────────────────────────────────────────

cmd(
  {
    pattern: 'faceswap',
    alias: ['fswap', 'swap', 'faceswaphd', 'faceswap_hd'],
    desc: 'Swap a face onto a photo (reply to the photo + face image URL)',
    category: 'ai',
    filename: __filename,
  },
  async (conn, mek, m, ctx) => {
    try {
      const opts = parseOptions(ctx.text);
      const urls = extractUrls(ctx.text);
      const faceUrl = urls[0] || null;
      if (!faceUrl) {
        throw usageError(
          'Send the face image URL too.\nUsage: .faceswap <face-image-url> (reply to a photo)\nOr: .faceswap <face-url> <photo-url>'
        );
      }
      let targetUrl = urls[1] || null;
      if (!targetUrl) targetUrl = await mediaUrlFromReply(mek, m, 'image');
      await ctx.reply('⏳ Swapping the face, please wait...');
      await runJob(ctx, {
        action: 'faceswap',
        params: {
          faceUrl,
          targetUrl,
          kind: opts.kind || 'faceswap',
          model: opts.model || 'v2',
          aspectRatio: opts.aspectRatio || 'auto',
          ...(typeof opts.duration === 'number' ? { duration: opts.duration } : {}),
          ...(typeof opts.isGif === 'boolean' ? { isGif: opts.isGif } : {}),
          ...(opts.userId ? { userId: opts.userId } : {}),
        },
        caption: 'Face swap done ✅',
        isVideo: false,
      });
    } catch (err) {
      console.error('[CLOTH FACESWAP ERROR]', err.message);
      await ctx.reply(`Face swap failed: ${String(err.message || err).slice(0, 350)}`);
    }
  }
);

// ─── .videoswap — video face swap ──────────────────────────────────────────

cmd(
  {
    pattern: 'videoswap',
    alias: ['vswap', 'faceswapvideo'],
    desc: 'Swap a face onto a video (reply to the video + face image URL)',
    category: 'ai',
    filename: __filename,
  },
  async (conn, mek, m, ctx) => {
    try {
      const opts = parseOptions(ctx.text);
      const urls = extractUrls(ctx.text);
      const faceUrl = urls[0] || null;
      if (!faceUrl) {
        throw usageError(
          'Send the face image URL too.\nUsage: .videoswap <face-image-url> (reply to a video)\nOr: .videoswap <face-url> <video-url>'
        );
      }
      let targetUrl = urls[1] || null;
      if (!targetUrl) targetUrl = await mediaUrlFromReply(mek, m, 'video');
      await ctx.reply('⏳ Swapping the face on the video, please wait...');
      await runJob(ctx, {
        action: 'video',
        params: {
          faceUrl,
          targetUrl,
          kind: opts.kind || 'video',
          model: opts.model || 'v2',
          aspectRatio: opts.aspectRatio || 'auto',
          ...(typeof opts.duration === 'number' ? { duration: opts.duration } : {}),
          ...(typeof opts.isGif === 'boolean' ? { isGif: opts.isGif } : {}),
          ...(opts.userId ? { userId: opts.userId } : {}),
        },
        caption: 'Video face swap done ✅',
        isVideo: true,
      });
    } catch (err) {
      console.error('[CLOTH VIDEOSWAP ERROR]', err.message);
      await ctx.reply(`Video face swap failed: ${String(err.message || err).slice(0, 350)}`);
    }
  }
);

// ─── .clothchange — change the outfit ──────────────────────────────────────

cmd(
  {
    pattern: 'clothchange',
    alias: ['clotheschange', 'clothes'],
    desc: 'Change the outfit in a photo (reply to the photo + outfit)',
    category: 'ai',
    filename: __filename,
  },
  async (conn, mek, m, ctx) => {
    try {
      const opts = parseOptions(ctx.text);
      const urls = extractUrls(ctx.text);
      let imageUrl = urls[0] || null;
      const prompt = cleanPromptText(ctx.text, urls);
      if (!imageUrl) imageUrl = await mediaUrlFromReply(mek, m, 'image');
      if (!prompt) {
        throw usageError(
          'Tell me the new outfit.\nUsage: .clothchange red dress (reply to a photo)\nOr: .clothchange <photo-url> red dress'
        );
      }
      await ctx.reply('⏳ Changing the outfit, please wait...');
      await runJob(ctx, {
        action: 'clothesChange',
        params: {
          imageUrl,
          prompt,
          kind: opts.kind || 'clothes',
          model: opts.model || 'v2',
          aspectRatio: opts.aspectRatio || 'auto',
          ...(typeof opts.duration === 'number' ? { duration: opts.duration } : {}),
          ...(typeof opts.isGif === 'boolean' ? { isGif: opts.isGif } : {}),
          ...(opts.userId ? { userId: opts.userId } : {}),
        },
        caption: `Outfit changed: ${prompt}`,
        isVideo: false,
      });
    } catch (err) {
      console.error('[CLOTH CHANGE ERROR]', err.message);
      await ctx.reply(`Outfit change failed: ${String(err.message || err).slice(0, 350)}`);
    }
  }
);

// ─── .cr — /api/tools/remove-cloth & clothesRemover ────────────────────────

cmd(
  {
    pattern: 'cr',
    alias: ['clr'],
    desc: 'Process image with remove-cloth endpoint / clothesRemover',
    category: 'ai',
    filename: __filename,
  },
  async (conn, mek, m, ctx) => {
    try {
      const opts = parseOptions(ctx.text);
      const urls = extractUrls(ctx.text);
      let imageUrl = urls[0] || null;
      const prompt = cleanPromptText(ctx.text, urls);
      if (!imageUrl) imageUrl = await mediaUrlFromReply(mek, m, 'image');

      await ctx.reply('⏳ Processing image, please wait...');

      const directRes = await callRemoveClothEndpoint({ imageUrl, prompt });
      const directUrl = resultUrlOf(directRes);
      if (directRes?.success !== false && directUrl) {
        await ctx.sendImage(directUrl, prompt ? `Done: ${prompt}` : 'Done ✅');
        return;
      }

      await runJob(ctx, {
        action: 'clothesRemover',
        params: {
          imageUrl,
          ...(prompt ? { prompt } : {}),
          kind: opts.kind || 'remover',
          model: opts.model || 'v2',
          aspectRatio: opts.aspectRatio || 'auto',
          ...(typeof opts.duration === 'number' ? { duration: opts.duration } : {}),
          ...(typeof opts.isGif === 'boolean' ? { isGif: opts.isGif } : {}),
          ...(opts.userId ? { userId: opts.userId } : {}),
        },
        caption: prompt ? `Done: ${prompt}` : 'Done ✅',
        isVideo: false,
      });
    } catch (err) {
      console.error('[CR ERROR]', err.message);
      await ctx.reply(`Failed: ${String(err.message || err).slice(0, 350)}`);
    }
  }
);

// ─── .clothstatus — check a running job ────────────────────────────────────

cmd(
  {
    pattern: 'clothstatus',
    desc: 'Check a cloth job by task id',
    category: 'ai',
    filename: __filename,
  },
  async (conn, mek, m, ctx) => {
    try {
      const opts = parseOptions(ctx.text);
      const parts = cleanPromptText(ctx.text).split(/\s+/).filter(Boolean);
      const taskId = opts.taskId || parts[0] || null;
      const userId = opts.userId || parts[1] || null;
      if (!taskId) throw usageError('Usage: .clothstatus <taskId> [userId]');
      const d = await callDf({
        action: 'status',
        taskId,
        ...(userId ? { userId } : {}),
      });
      if (d?.success === false) throw new Error(apiError(d));
      const inner = d?.data || d;
      const url = resultUrlOf(inner);
      if (inner?.status === 'completed' && url) {
        if (isVideoResult(inner)) await ctx.sendVideo(url, 'Cloth job done ✅');
        else await ctx.sendImage(url, 'Cloth job done ✅');
        return;
      }
      const progress = inner?.raw?.progress ?? inner?.progress ?? '?';
      await ctx.reply(
        `Status: ${inner?.status || 'processing'} (${progress}%)\nTask: ${taskId}\nCheck again: .clothstatus ${taskId}${
          userId ? ` ${userId}` : ''
        }`
      );
    } catch (err) {
      console.error('[CLOTH STATUS ERROR]', err.message);
      await ctx.reply(`Status check failed: ${String(err.message || err).slice(0, 350)}`);
    }
  }
);

module.exports = {
  DF_API,
  REMOVE_CLOTH_API,
  DF_ACTIONS,
  DF_KINDS,
  DF_MODELS,
  DF_ASPECT_RATIOS,
  callDf,
  callRemoveClothEndpoint,
  resultUrlOf,
  extractUrls,
};
