'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const baileys = require('wahab-baileys');
const media = require('../lib/downloader').media;
const { cmd } = require('../cmd');
const { downloadMediaMessage } = baileys;
const { Sticker, StickerTypes } = require('wa-sticker-formatter');

const MAX_SECONDS = 25;
const SESSION_MS = 60_000;
const sessions = new Map();
const TEMP_PREFIX = path.join(os.tmpdir(), 'awan_sound_sticker_');

// Wahab-Baileys 1.0.0 has not yet generated these new WhatsApp fields in WAProto.
// Encode the observed forward-compatible protobuf fields without changing node_modules.
function patchAudioStickerProto(proto) {
  const Message = proto?.Message;
  if (!Message || Message.__awanAudioStickerPatched) return;
  const StickerMessage = Message.StickerMessage;
  if (StickerMessage?.encode && Message.AudioMessage?.encode) {
    const originalEncode = StickerMessage.encode;
    StickerMessage.encode = function (object, writer) {
      const audio = object?.audioMessage;
      if (audio && Object.prototype.hasOwnProperty.call(object, 'audioMessage')) delete object.audioMessage;
      const output = originalEncode.call(this, object, writer);
      if (audio) Message.AudioMessage.encode(audio, output.uint32(210).fork()).ldelim(); // StickerMessage field 26
      if (audio) object.audioMessage = audio;
      return output;
    };
    if (typeof StickerMessage.fromObject === 'function') {
      const originalFromObject = StickerMessage.fromObject;
      StickerMessage.fromObject = function (object) {
        const output = originalFromObject.call(this, object);
        if (object?.audioMessage) output.audioMessage = Message.AudioMessage.fromObject
          ? Message.AudioMessage.fromObject(object.audioMessage) : object.audioMessage;
        return output;
      };
    }
  }
  if (Message.encode && Message.FutureProofMessage?.encode) {
    const originalEncode = Message.encode;
    Message.encode = function (object, writer) {
      const audioSticker = object?.audioStickerMessage;
      const hadSticker = !!audioSticker && Object.prototype.hasOwnProperty.call(object, 'stickerMessage');
      const sticker = hadSticker ? object.stickerMessage : undefined;
      const hadAudioSticker = !!audioSticker && Object.prototype.hasOwnProperty.call(object, 'audioStickerMessage');
      if (hadSticker) delete object.stickerMessage;
      if (hadAudioSticker) delete object.audioStickerMessage;
      try {
        const output = originalEncode.call(this, object, writer);
        if (audioSticker) Message.FutureProofMessage.encode(audioSticker, output.uint32(1074).fork()).ldelim(); // Message field 134
        return output;
      } finally {
        if (hadSticker) object.stickerMessage = sticker;
        if (hadAudioSticker) object.audioStickerMessage = audioSticker;
      }
    };
    if (typeof Message.fromObject === 'function') {
      const originalFromObject = Message.fromObject;
      Message.fromObject = function (object) {
        const output = originalFromObject.call(this, object);
        if (object?.audioStickerMessage) output.audioStickerMessage = object.audioStickerMessage;
        return output;
      };
    }
  }
  Message.__awanAudioStickerPatched = true;
}

function temporaryPath(ext) { return `${TEMP_PREFIX}${process.pid}_${crypto.randomBytes(6).toString('hex')}.${ext}`; }
function runFfmpeg(args) {
  return new Promise((resolve, reject) => execFile(media.FFMPEG || 'ffmpeg', ['-hide_banner', '-nostdin', '-y', '-loglevel', 'error', ...args], {
    timeout: 120_000, maxBuffer: 8 * 1024 * 1024,
  }, (error, _stdout, stderr) => error
    ? reject(new Error(String(stderr || error.message).trim().split('\n').filter(Boolean).slice(-6).join(' | ') || 'ffmpeg failed'))
    : resolve()));
}

function validate512Webp(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 30 || buffer.toString('ascii', 0, 4) !== 'RIFF' || buffer.toString('ascii', 8, 12) !== 'WEBP') {
    throw new Error('FFmpeg output is not a valid WebP sticker.');
  }
  if (buffer.toString('ascii', 12, 16) !== 'VP8X') {
    throw new Error('FFmpeg output is missing the extended WebP canvas header.');
  }
  const width = 1 + buffer.readUIntLE(24, 3);
  const height = 1 + buffer.readUIntLE(27, 3);
  if (width !== 512 || height !== 512) {
    throw new Error(`FFmpeg output canvas is ${width}×${height}, not 512×512.`);
  }
  return buffer;
}

async function audioDuration(buffer) {
  const source = temporaryPath('ogg');
  try {
    fs.writeFileSync(source, buffer);
    const stderr = await new Promise((resolve) => execFile(media.FFMPEG || 'ffmpeg', ['-hide_banner', '-i', source, '-f', 'null', '-'], {
      timeout: 30_000, maxBuffer: 2 * 1024 * 1024,
    }, (_error, _stdout, output) => resolve(String(output || ''))));
    const match = stderr.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
    return match ? Math.max(1, Math.min(MAX_SECONDS, Math.round(+match[1] * 3600 + +match[2] * 60 + +match[3]))) : 1;
  } finally { fs.rm(source, { force: true }, () => {}); }
}

function audioWaveform(buffer, count = 64) {
  const waveform = Buffer.alloc(count);
  for (let i = 0; i < count; i++) waveform[i] = 18 + (buffer[(i * 19 + 7) % buffer.length] % 76);
  return waveform;
}

async function videoToStickerWebp(input) {
  const source = temporaryPath('bin');
  const output = temporaryPath('webp');
  try {
    fs.writeFileSync(source, input);
    const profiles = [[10, 45], [8, 34], [6, 24], [5, 16]];
    const filters = (fps) => [
      `fps=${fps},scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=black@0,setsar=1,format=rgba`,
      `fps=${fps},scale='min(512,iw)':'min(512,ih)':force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=white@0.0,format=rgba`,
    ];
    let lastError;
    for (const [fps, quality] of profiles) {
      for (const vf of filters(fps)) {
        try {
          // Ignore damaged packets where possible; preserve the full frame on a 512×512 canvas.
          await runFfmpeg(['-fflags', '+discardcorrupt', '-err_detect', 'ignore_err', '-i', source, '-map', '0:v:0', '-t', String(MAX_SECONDS), '-vf', vf, '-an', '-threads', '1', '-c:v', 'libwebp', '-lossless', '0', '-compression_level', '6', '-q:v', String(quality), '-loop', '0', '-preset', 'picture', '-vsync', '0', output]);
          const result = validate512Webp(fs.readFileSync(output));
          if (result.length <= 880 * 1024 || (fps === 5 && quality === 16)) return result;
        } catch (error) {
          lastError = error;
          fs.rmSync(output, { force: true });
        }
      }
    }
    throw lastError || new Error('FFmpeg could not encode the video into a 512×512 WebP sticker.');
  } finally {
    fs.rm(source, { force: true }, () => {});
    fs.rm(output, { force: true }, () => {});
  }
}

async function videoAudioOpus(input) {
  const source = temporaryPath('bin');
  const output = temporaryPath('ogg');
  try {
    fs.writeFileSync(source, input);
    // -map 0:a:0 deliberately fails for silent videos; never silently send a soundless sticker.
    await runFfmpeg(['-i', source, '-map', '0:a:0', '-vn', '-t', String(MAX_SECONDS), '-af', 'aresample=48000:async=1:first_pts=0', '-c:a', 'libopus', '-b:a', '48k', '-vbr', 'on', '-ac', '1', '-ar', '48000', '-application', 'audio', '-f', 'ogg', output]);
    const buffer = fs.readFileSync(output);
    if (buffer.length < 200) throw new Error('Video audio track is empty');
    return buffer;
  } finally {
    fs.rm(source, { force: true }, () => {});
    fs.rm(output, { force: true }, () => {});
  }
}

async function videoHasAudio(source) {
  const stderr = await new Promise((resolve) => execFile(media.FFMPEG || 'ffmpeg', ['-hide_banner', '-i', source], {
    timeout: 30_000, maxBuffer: 2 * 1024 * 1024,
  }, (_error, _stdout, output) => resolve(String(output || ''))));
  return /Stream #\d+:\d+[^\n]*Audio:/i.test(stderr);
}

async function audioToOpus(input) {
  const source = temporaryPath('bin');
  const output = temporaryPath('ogg');
  try {
    fs.writeFileSync(source, input);
    await runFfmpeg(['-i', source, '-map', '0:a:0', '-vn', '-t', String(MAX_SECONDS), '-af', 'aresample=48000:async=1:first_pts=0', '-c:a', 'libopus', '-b:a', '48k', '-vbr', 'on', '-ac', '1', '-ar', '48000', '-application', 'audio', '-f', 'ogg', output]);
    const buffer = fs.readFileSync(output);
    if (buffer.length < 200) throw new Error('Audio track is empty');
    return buffer;
  } finally {
    fs.rm(source, { force: true }, () => {});
    fs.rm(output, { force: true }, () => {});
  }
}

function metadata(ctx, pack, author) {
  return {
    pack: pack || ctx.config?.botName || 'AWAN-MD',
    author: author || ctx.config?.poweredBy || ctx.config?.ownerName || 'AWAN-MD',
    type: StickerTypes.FULL,
    quality: 70,
  };
}

async function downloadBuffer(conn, med) {
  if (!med?.message || !med.type) throw new Error('Media message was not found.');
  return downloadMediaMessage(med.message, 'buffer', {}, { reuploadRequest: conn.updateMediaMessage });
}

async function prepareAudioNode(conn, buffer) {
  const seconds = await audioDuration(buffer);
  const { audioMessage } = await baileys.prepareWAMessageMedia({
    audio: buffer,
    mimetype: 'audio/ogg; codecs=opus',
    ptt: true,
  }, { upload: conn.waUploadToServer });
  audioMessage.ptt = true;
  audioMessage.mimetype = 'audio/ogg; codecs=opus';
  audioMessage.seconds = seconds;
  if (!audioMessage.waveform?.length) audioMessage.waveform = audioWaveform(buffer);
  return audioMessage;
}

async function sendAudioSticker(conn, jid, stickerBuffer, audioBuffer, animated = true) {
  if (typeof conn.waUploadToServer !== 'function') throw new Error('WhatsApp media upload function is unavailable.');
  patchAudioStickerProto(baileys.proto);
  const prepared = await baileys.prepareWAMessageMedia({ sticker: stickerBuffer, isAnimated: !!animated }, { upload: conn.waUploadToServer });
  if (!prepared?.stickerMessage) throw new Error('Baileys could not prepare the sticker.');
  prepared.stickerMessage.isAnimated = !!animated;
  prepared.stickerMessage.audioMessage = await prepareAudioNode(conn, audioBuffer);
  // The top-level field 134 is WhatsApp's audioStickerMessage envelope.
  const payload = {
    ...prepared,
    audioStickerMessage: { message: prepared },
    messageContextInfo: { messageSecret: crypto.randomBytes(32) },
  };
  await conn.relayMessage(jid, payload, {});
}

async function makeStampedSticker(buffer, ctx, pack, author, type) {
  let source = buffer;
  let stickerType = StickerTypes.FULL;
  if (type === 'videoMessage') {
    source = await videoToStickerWebp(buffer);
    stickerType = StickerTypes.FULL;
  }
  return new Sticker(source, { ...metadata(ctx, pack, author), type: stickerType }).toBuffer();
}

function isAnimatedWebp(buffer) {
  return Buffer.isBuffer(buffer) && buffer.length > 22 && (
    (buffer.toString('ascii', 12, 16) === 'VP8X' && (buffer[20] & 0x02) !== 0)
    || buffer.includes(Buffer.from('ANIM'))
  );
}

async function sendVideoAsAudioSticker(conn, ctx, videoBuffer, pack, author) {
  const source = temporaryPath('bin');
  let sticker;
  let audio;
  try {
    fs.writeFileSync(source, videoBuffer);
    const hasAudio = await videoHasAudio(source);
    sticker = await makeStampedSticker(videoBuffer, ctx, pack, author, 'videoMessage');
    if (!hasAudio) {
      await conn.sendMessage(ctx.jid, { sticker }, { quoted: ctx.msg });
      return false;
    }
    audio = await videoAudioOpus(videoBuffer);
  } finally { fs.rm(source, { force: true }, () => {}); }
  await sendAudioSticker(conn, ctx.jid, sticker, audio, true);
  return true;
}

function keyFor(ctx) { return `${ctx.jid}:${ctx.sender}`; }
function clearSession(key) {
  const session = sessions.get(key);
  if (session?.timer) clearTimeout(session.timer);
  sessions.delete(key);
}

cmd({
  pattern: 'audiosticker',
  alias: ['stickeraudio', 'stikeraudio', 'soundsticker'],
  desc: 'Add sound to a sticker: reply to image/sticker; send audio within 60s',
  category: 'sticker',
  filename: __filename,
}, async (conn, mek, m, ctx) => {
  const key = keyFor(ctx);
  const text = String(ctx.text || '').trim();
  if (/^(cancel|stop|off)$/i.test(text)) {
    clearSession(key);
    return ctx.reply('✅ Sound-sticker session cancelled.');
  }
  const med = ctx.media();
  if (!med) return ctx.usage('audiosticker (image/sticker par reply), phir 60 seconds ke andar audio bhejein; video par reply karein to original audio khud lag jayega');
  try {
    const input = await downloadBuffer(conn, med);
    const fileMime = med.message?.message?.documentMessage?.mimetype || med.message?.documentMessage?.mimetype || '';
    if (med.type === 'videoMessage' || (med.type === 'documentMessage' && /video/i.test(fileMime))) {
      const withAudio = await sendVideoAsAudioSticker(conn, ctx, input);
      return ctx.reply(withAudio
        ? '✅ Video ka original sound animated sticker ke saath bhej diya.'
        : '✅ Silent video/GIF ka animated sticker bhej diya; source mein audio track nahi tha.');
    }
    if (!['imageMessage', 'stickerMessage'].includes(med.type)
      && !(med.type === 'documentMessage' && /image/i.test(fileMime))) {
      return ctx.reply('Image ya sticker par reply karein. Video ka audio automatic lagta hai; audio ko next message ke taur par bhejein.');
    }
    const sourceType = med.type === 'documentMessage' ? 'imageMessage' : med.type;
    const sticker = await makeStampedSticker(input, ctx, '', '', sourceType);
    clearSession(key);
    if (sessions.size >= 40) clearSession(sessions.keys().next().value);
    const timer = setTimeout(() => clearSession(key), SESSION_MS);
    timer.unref?.();
    sessions.set(key, { sticker, animated: med.type === 'stickerMessage' && isAnimatedWebp(input), timer, createdAt: Date.now() });
    return ctx.reply(`🔊 Sound sticker ready (${Math.round(SESSION_MS / 1000)}s). Ab audio/voice note bhejein; sound usi sticker mein attach ho jayega. Cancel: ${ctx.prefix}audiosticker cancel`);
  } catch (error) {
    console.error('[audiosticker]', error.message);
    return ctx.reply(`❌ Sound sticker nahi bana: ${error.message}`);
  }
});

cmd({ on: 'media', dontAddCommandList: true, filename: __filename }, async (conn, mek, m, ctx) => {
  if (ctx.isCmd) return;
  const key = keyFor(ctx);
  const session = sessions.get(key);
  if (!session || Date.now() - session.createdAt > SESSION_MS) return;
  const med = ctx.media();
  const fileMime = med?.message?.message?.documentMessage?.mimetype || med?.message?.documentMessage?.mimetype || '';
  if (!med || (med.type !== 'audioMessage' && !(med.type === 'documentMessage' && /audio/i.test(fileMime)))) return;
  clearSession(key);
  try {
    const audio = await downloadBuffer(conn, med);
    const converted = await audioToOpus(audio);
    await sendAudioSticker(conn, ctx.jid, session.sticker, converted, session.animated);
    await conn.sendMessage(ctx.jid, { react: { text: '✅', key: ctx.msg.key } }).catch(() => {});
  } catch (error) {
    console.error('[audiosticker follow-up]', error.message);
    await ctx.reply(`❌ Audio sticker nahi bheja ja saka: ${error.message}`);
  }
});

module.exports = { sendVideoAsAudioSticker, sendAudioSticker, patchAudioStickerProto };
