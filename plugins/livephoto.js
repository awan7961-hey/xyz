// plugins/livephoto.js — Video -> Motion Photo / Live Photo
// JS port of motionphoto.py (by Shanev) — same framework, same output:
//   Android Motion Photo -> 1 file (*MP.jpg): cover JPEG + XMP packet + MP4
//   iPhone Live Photo    -> 2 files (.jpg cover + .mov clip)
//   Both                 -> all three files
// Usage: reply to any video with .livephoto [android|iphone|both] [mute]
// Default is android. Clip is 3s from the start, cover frame is the middle
// of the clip, audio kept unless "mute" is given. Files are sent as
// DOCUMENTS — this is deliberate, proven by the user's own live test
// (2026-12-15 19:18 PKT screenshot):
//   - Sending the MP.jpg as an IMAGE loses the motion data: WhatsApp
//     strips the XMP + trailing video from images sent via the API, so it
//     arrives as a plain photo (no motion badge). Baileys itself sends the
//     raw bytes (verified from wahab-baileys 1.0.0 source: encryptedStream
//     AES-encrypts the stream as-is, no re-encode) — the strip happens in
//     WhatsApp's server-side image processing, and there is no proto flag
//     to mark an imageMessage as a motion photo.
//   - Sending as a DOCUMENT keeps every byte (392 kB file intact). Open
//     the document and share/send it as a photo, and it plays as a real
//     Motion Photo with the badge — the user proved this himself.
// So: document send + a caption that tells the user the one-tap step.
'use strict';

const { cmd } = require('../cmd');
const { downloadMediaMessage } = require('wahab-baileys');
const { media } = require('../lib/downloader');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const FFMPEG = (media && media.FFMPEG) || 'ffmpeg';
const get = (ctx) => (typeof ctx.media === 'function' ? ctx.media() : null);

const CLIP_DURATION = 3.0; // seconds (script default)
const MAX_CLIP = 10.0;
const MAX_INPUT_BYTES = 200 * 1024 * 1024;

// ─── ffmpeg runner (same pattern as lib/downloader.js) ────────────────────
function runFfmpeg(input, inExt, outExt, args) {
  const base = path.join(os.tmpdir(), `livephoto_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
  const inFile = `${base}_in.${inExt}`;
  const outFile = `${base}_out.${outExt}`;
  fs.writeFileSync(inFile, input);
  return new Promise((resolve, reject) => {
    const p = spawn(FFMPEG, ['-hide_banner', '-nostdin', '-y', '-i', inFile, ...args, outFile]);
    let err = '';
    p.stderr.on('data', (d) => { err += d; if (err.length > 20000) err = err.slice(-20000); });
    p.on('error', (e) => { cleanup(); reject(e); });
    p.on('close', (code) => {
      if (code !== 0) {
        cleanup();
        return reject(new Error(`ffmpeg fail (${code}): ${err.split('\n').slice(-3).join(' ').trim()}`));
      }
      const m = err.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
      const seconds = m ? (+m[1] * 3600 + +m[2] * 60 + +m[3]) : undefined;
      let buffer;
      try { buffer = fs.readFileSync(outFile); } catch (e) { cleanup(); return reject(e); }
      cleanup();
      resolve({ buffer, seconds });
    });
    setTimeout(() => { try { p.kill('SIGKILL'); } catch {} }, 180000).unref();
  });
  function cleanup() {
    fs.rm(inFile, { force: true }, () => {});
    fs.rm(outFile, { force: true }, () => {});
  }
}

// ─── Motion Photo XMP (direct port of motionphoto.py) ─────────────────────
function buildMotionXmp(videoSize, presentationUs) {
  const xmp = `<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/" x:xmptk="Adobe XMP Core">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about=""
    xmlns:Camera="http://ns.google.com/photos/1.0/camera/"
    xmlns:Container="http://ns.google.com/photos/1.0/container/"
    xmlns:Item="http://ns.google.com/photos/1.0/container/item/"
    Camera:MotionPhoto="1"
    Camera:MotionPhotoVersion="1"
    Camera:MotionPhotoPresentationTimestampUs="${presentationUs}">
   <Container:Directory>
    <rdf:Seq>
     <rdf:li rdf:parseType="Resource">
      <Container:Item
       Item:Mime="image/jpeg"
       Item:Semantic="Primary"
       Item:Length="0"
       Item:Padding="0"/>
     </rdf:li>
     <rdf:li rdf:parseType="Resource">
      <Container:Item
       Item:Mime="video/mp4"
       Item:Semantic="MotionPhoto"
       Item:Length="${videoSize}"
       Item:Padding="0"/>
     </rdf:li>
    </rdf:Seq>
   </Container:Directory>
  </rdf:Description>
 </rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>`;
  return Buffer.from(xmp, 'utf-8');
}

function insertXmpIntoJpeg(jpegData, xmpPacket) {
  if (jpegData[0] !== 0xff || jpegData[1] !== 0xd8) {
    throw new Error('Not a valid JPEG file');
  }
  const ns = Buffer.from('http://ns.adobe.com/xap/1.0/\x00', 'latin1');
  const payload = Buffer.concat([ns, xmpPacket]);
  const length = payload.length + 2;
  const app1 = Buffer.concat([Buffer.from([0xff, 0xe1]), Buffer.alloc(2), payload]);
  app1.writeUInt16BE(length, 2);
  return Buffer.concat([jpegData.subarray(0, 2), app1, jpegData.subarray(2)]);
}

function createAndroidMotionPhoto(jpegBuf, videoBuf, presentationUs) {
  const xmp = buildMotionXmp(videoBuf.length, presentationUs);
  return Buffer.concat([insertXmpIntoJpeg(jpegBuf, xmp), videoBuf]);
}

// ─── ffmpeg steps (same flags as motionphoto.py) ──────────────────────────
async function extractCover(videoBuf, coverTime) {
  const { buffer, seconds } = await runFfmpeg(videoBuf, 'mp4', 'jpg', [
    '-ss', coverTime.toFixed(3), '-frames:v', '1', '-q:v', '2',
  ]);
  return { cover: buffer, seconds };
}

async function extractClip(videoBuf, start, duration, mute, forIphone) {
  const args = [
    '-ss', start.toFixed(3), '-t', duration.toFixed(3),
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20',
    '-pix_fmt', 'yuv420p', '-r', '30',
  ];
  if (forIphone) args.push('-f', 'mov', '-movflags', '+faststart');
  else args.push('-movflags', '+faststart');
  if (mute) args.push('-an');
  else args.push('-c:a', 'aac', '-b:a', '128k', '-ac', '2');
  const { buffer } = await runFfmpeg(videoBuf, 'mp4', forIphone ? 'mov' : 'mp4', args);
  return buffer;
}

cmd(
  {
    pattern: 'livephoto',
    desc: 'Convert a replied video into a Motion / Live Photo',
    category: 'tools',
    filename: __filename,
  },
  async (conn, mek, m, ctx) => {
    const { sock, jid, msg, text, reply, usage } = ctx;
    const med = get(ctx);
    if (!med || med.type !== 'videoMessage') {
      return usage('livephoto [android|iphone|both] [mute]\n\nReply to a video with .livephoto');
    }

    const args = (text || '').toLowerCase().split(/\s+/).filter(Boolean);
    const target = args.includes('iphone') ? 'iphone' : args.includes('both') ? 'both' : 'android';
    const mute = args.includes('mute');

    try {
      const node = med.message?.videoMessage || med.message?.message?.videoMessage;
      const fileLength = Number(node?.fileLength) || 0;
      if (fileLength > MAX_INPUT_BYTES) {
        return reply('❌ Video is too large (over 200MB). Send a shorter video.');
      }

      await reply('📸 *Making your Live Photo...*\n\n⏱️ _Extracting cover + clip, please wait..._');
      const t0 = Date.now();
      const videoBuf = await downloadMediaMessage(med.message, 'buffer', {}, { reuploadRequest: conn.updateMediaMessage });
      if (!videoBuf?.length) throw new Error('Could not download the video');

      // Probe duration with a first cover frame, then cover at the middle
      const start = 0;
      const probe = await extractCover(videoBuf, 0.5);
      const srcSeconds = probe.seconds || 0;
      const duration = Math.max(0.5, Math.min(CLIP_DURATION, srcSeconds > 0 ? Math.min(srcSeconds, MAX_CLIP) : CLIP_DURATION));
      const coverRel = duration / 2;
      const cover = Math.abs(0.5 - (start + coverRel)) > 0.3
        ? (await extractCover(videoBuf, start + coverRel)).cover
        : probe.cover;
      const presentationUs = Math.round(coverRel * 1_000_000);

      const base = 'livephoto';
      if (target === 'android' || target === 'both') {
        const clip = await extractClip(videoBuf, start, duration, mute, false);
        const mpJpg = createAndroidMotionPhoto(cover, clip, presentationUs);
        // DOCUMENT, not image: image send strips the motion data (see header).
        await sock.sendMessage(jid, {
          document: mpJpg, mimetype: 'image/jpeg', fileName: `${base}MP.jpg`,
          caption: `📸 *Motion Photo* — open this file and share it as a photo: it will play as a Motion Photo in Google Photos.\n🎬 ${duration.toFixed(1)}s clip${mute ? ' (muted)' : ''}`,
        }, { quoted: msg });
      }
      if (target === 'iphone' || target === 'both') {
        const clipMov = await extractClip(videoBuf, start, duration, mute, true);
        // DOCUMENTS, not photo/video: the .mov must stay byte-identical to pair with the .jpg.
        await sock.sendMessage(jid, {
          document: cover, mimetype: 'image/jpeg', fileName: `${base}.jpg`,
          caption: `📸 *Live Photo* — keep the .jpg and .mov together (same name) so iPhone Photos plays it.\n🎬 ${duration.toFixed(1)}s clip${mute ? ' (muted)' : ''}`,
        }, { quoted: msg });
        await sock.sendMessage(jid, {
          document: clipMov, mimetype: 'video/quicktime', fileName: `${base}.mov`,
        }, { quoted: msg });
      }
      console.log(`[livephoto] ${target} done in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    } catch (err) {
      console.error('[livephoto] Error:', err);
      return reply(`❌ Live Photo failed: ${err.message}`);
    }
  }
);

module.exports = { buildMotionXmp, insertXmpIntoJpeg, createAndroidMotionPhoto, extractCover, extractClip, runFfmpeg };
