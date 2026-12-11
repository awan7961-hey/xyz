// lib/media.js — media ko bhejne se pehle sahi format me badalta hai (WhatsApp me hamesha chale)
//   Audio : kisi bhi format → OGG Opus (audio/ogg; codecs=opus)
//   Video : mp4 ho to wahi, warna H.264 + AAC mp4
//   Image : jpeg/png ho to wahi, warna jpeg
'use strict';

const fs    = require('fs');
const os    = require('os');
const path  = require('path');
const axios = require('axios');
const { spawn } = require('child_process');

// ffmpeg: @ffmpeg-installer wala, warna system ka
let FFMPEG = 'ffmpeg';
try { FFMPEG = require('@ffmpeg-installer/ffmpeg').path; } catch { /* system ffmpeg */ }
process.env.FFMPEG_PATH = process.env.FFMPEG_PATH || FFMPEG;

const MAX_DOWNLOAD = 750 * 1024 * 1024;
// Bari files ko memory-heavy transcode na karo; ready MP4 direct send hota hai.
const MAX_CONVERT  = 80 * 1024 * 1024;
const OGG = 'audio/ogg; codecs=opus';

let running = 0;
const waiting = [];
async function slot() {
  if (running >= 2) await new Promise((r) => waiting.push(r));
  running++;
  return () => { running--; waiting.shift()?.(); };
}

// ─── Sniff ─────────────────────────────────────────────────────────────────
function sniff(b) {
  if (!b || b.length < 12) return { kind: 'unknown' };
  const s = (a, z) => b.toString('latin1', a, z);
  if (s(0, 4) === 'OggS')                                       return { kind: 'audio', ext: 'ogg',  mime: OGG };
  if (s(0, 3) === 'ID3' || (b[0] === 0xFF && (b[1] & 0xE0) === 0xE0)) return { kind: 'audio', ext: 'mp3', mime: 'audio/mpeg' };
  if (s(0, 4) === 'fLaC')                                       return { kind: 'audio', ext: 'flac', mime: 'audio/flac' };
  if (s(0, 4) === 'RIFF' && s(8, 12) === 'WAVE')                return { kind: 'audio', ext: 'wav',  mime: 'audio/wav' };
  if (s(0, 4) === 'RIFF' && s(8, 12) === 'WEBP')                return { kind: 'image', ext: 'webp', mime: 'image/webp' };
  if (b[0] === 0x1A && b[1] === 0x45 && b[2] === 0xDF && b[3] === 0xA3) return { kind: 'av', ext: 'webm', mime: 'video/webm' };
  if (s(4, 8) === 'ftyp') {
    const brand = s(8, 12);
    if (/^(M4A |M4B |F4A )/.test(brand)) return { kind: 'audio', ext: 'm4a', mime: 'audio/mp4' };
    if (/^(avif|avis)/.test(brand))      return { kind: 'image', ext: 'avif', mime: 'image/avif' };
    return { kind: 'av', ext: 'mp4', mime: 'video/mp4' };
  }
  if (b[0] === 0x89 && s(1, 4) === 'PNG')                       return { kind: 'image', ext: 'png',  mime: 'image/png' };
  if (b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF)          return { kind: 'image', ext: 'jpg',  mime: 'image/jpeg' };
  if (s(0, 4) === 'GIF8')                                       return { kind: 'image', ext: 'gif',  mime: 'image/gif' };
  const head = s(0, 1);
  if (head === '<' || head === '{' || head === '[')             return { kind: 'text' };
  return { kind: 'unknown' };
}

// ─── Download ──────────────────────────────────────────────────────────────
async function load(src) {
  if (Buffer.isBuffer(src)) return src;
  let lastErr;
  for (let i = 0; i < 2; i++) {
    try {
      const res = await axios.get(String(src), {
        responseType: 'arraybuffer', timeout: 120000, maxContentLength: MAX_DOWNLOAD, maxBodyLength: MAX_DOWNLOAD,
        headers: { 'User-Agent': 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/124 Mobile Safari/537.36' },
      });
      const buf = Buffer.from(res.data);
      if (!buf.length) throw new Error('khali file mili');
      return buf;
    } catch (e) { lastErr = e; }
  }
  throw new Error(`Media download nahi hui (${lastErr?.response?.status || lastErr?.message})`);
}

// ─── ffmpeg ────────────────────────────────────────────────────────────────
async function ffmpeg(input, inExt, outExt, args) {
  const release = await slot();
  const base = path.join(os.tmpdir(), `awan_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
  const inFile = `${base}_in.${inExt}`, outFile = `${base}_out.${outExt}`;
  try {
    fs.writeFileSync(inFile, input);
    const stderr = await new Promise((resolve, reject) => {
      const p = spawn(FFMPEG, ['-hide_banner', '-nostdin', '-y', '-i', inFile, ...args, outFile]);
      let err = '';
      p.stderr.on('data', (d) => { err += d; if (err.length > 20000) err = err.slice(-20000); });
      p.on('error', reject);
      p.on('close', (code) => (code === 0 ? resolve(err) : reject(new Error(`ffmpeg fail (${code}): ${err.split('\n').slice(-3).join(' ').trim()}`))));
      setTimeout(() => { try { p.kill('SIGKILL'); } catch { /* band */ } }, 180000).unref();
    });
    const m = stderr.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
    const seconds = m ? Math.round(+m[1] * 3600 + +m[2] * 60 + +m[3]) : undefined;
    return { buffer: fs.readFileSync(outFile), seconds };
  } finally {
    fs.rm(inFile, { force: true }, () => {});
    fs.rm(outFile, { force: true }, () => {});
    release();
  }
}

// ─── Audio → OGG Opus ──────────────────────────────────────────────────────
async function prepareAudio(src, { ptt = false } = {}) {
  const buf = await load(src);
  const f   = sniff(buf);
  if (f.kind === 'text') throw new Error('Server ne audio ki jagah error bheja. Dobara try karo.');
  if (f.ext === 'ogg') return { buffer: buf, mimetype: OGG };
  if (buf.length > MAX_CONVERT) return { buffer: buf, mimetype: f.mime || 'audio/mpeg' };

  try {
    const { buffer, seconds } = await ffmpeg(buf, f.ext || 'bin', 'ogg', [
      '-vn', '-map_metadata', '-1',
      '-c:a', 'libopus', '-b:a', ptt ? '48k' : '80k', '-vbr', 'on', '-application', ptt ? 'voip' : 'audio',
      '-ar', '48000', '-ac', ptt ? '1' : '2', '-f', 'ogg',
    ]);
    return { buffer, mimetype: OGG, seconds };
  } catch (e) {
    console.error('[media] audio convert fail:', e.message);
    return { buffer: buf, mimetype: f.mime || 'audio/mpeg' };
  }
}

// ─── Audio → MP3 (WhatsApp audio player ke liye) ───────────────────────────
async function prepareMp3(src) {
  const buf = await load(src);
  const f   = sniff(buf);
  if (f.kind === 'text') throw new Error('Server ne audio ki jagah error bheja.');
  if (f.ext === 'mp3') return { buffer: buf, mimetype: 'audio/mpeg' };
  if (buf.length > MAX_CONVERT) return { buffer: buf, mimetype: f.mime || 'audio/mpeg' };

  try {
    const { buffer, seconds } = await ffmpeg(buf, f.ext || 'bin', 'mp3', [
      '-vn', '-map_metadata', '-1',
      '-c:a', 'libmp3lame', '-b:a', '128k', '-ar', '44100', '-ac', '2',
      '-f', 'mp3',
    ]);
    return { buffer, mimetype: 'audio/mpeg', seconds };
  } catch (e) {
    console.error('[media] mp3 convert fail:', e.message);
    return { buffer: buf, mimetype: f.mime || 'audio/mpeg' };
  }
}

// ─── Video → mp4 ───────────────────────────────────────────────────────────
async function prepareVideo(src) {
  const buf = await load(src);
  const f   = sniff(buf);
  if (f.kind === 'text') throw new Error('Server ne video ki jagah error bheja.');
  if (f.ext === 'mp4') return { buffer: buf, mimetype: 'video/mp4' };

  try {
    const { buffer, seconds } = await ffmpeg(buf, f.ext || 'bin', 'mp4', [
      '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '27', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart',
    ]);
    return { buffer, mimetype: 'video/mp4', seconds };
  } catch (e) {
    console.error('[media] video convert fail:', e.message);
    return { buffer: buf, mimetype: f.mime || 'video/mp4' };
  }
}

// ─── Image → jpeg ──────────────────────────────────────────────────────────
async function prepareImage(src) {
  const buf = await load(src);
  const f   = sniff(buf);
  if (f.kind === 'text') throw new Error('Server ne image ki jagah error bheja.');
  if (f.ext === 'jpg' || f.ext === 'png') return { buffer: buf, mimetype: f.mime };

  try {
    return { buffer: await require('sharp')(buf).jpeg({ quality: 90 }).toBuffer(), mimetype: 'image/jpeg' };
  } catch (e) {
    console.error('[media] image convert fail:', e.message);
    return { buffer: buf, mimetype: f.mime || 'image/jpeg' };
  }
}

module.exports = { prepareAudio, prepareMp3, prepareVideo, prepareImage, sniff, load, FFMPEG, OGG };
