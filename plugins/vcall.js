// plugins/vcall.js — .vping  .vcall  .vcallend   (AWAN-MD v2, ownerOnly + premium)
//   • .vcall sirf PREMIUM users ke liye hai (premiumOnly:true — dev bypass,
//     non-premium owner ko cmd.js se "Premium Only" deny milta hai).
//     Premium .prem se milta hai (plugins/premium.js, list Supabase meta me).
//   • .vping aur .vcallend par koi premium gate NAHI (vping diagnostic hai,
//     vcallend sirf chalti call band karta hai — call shuru hi premium se hoti hai).
//   • DO engines:
//       AUDIO source -> baileys-lite/voip (built-in engine, AUDIO ONLY)
//       VIDEO source -> lib/voip = baileys-lite 0.4.9 ka voip (relay theek,
//                         audio wale jaisa) + purana ffmpeg video engine.
//                         Video FFmpeg se (H.264), audio ffmpeg se alag
//                         nikli hui .ogg (Opus) se — dono ek saath chalti
//                         hain. startVideoOnFirst:true video start karta hai.
//   • .vping: kisi bhi chat me — sirf call/audio/video active dikhati hai,
//     koi folder/path nahi.
//   • .vcall: dost ki private chat me sirf `.vcall` (number NAHI — usi
//     bande ko call, number kahin nazar nahi aata). Inbox (self DM) me
//     `.vcall <number>` lazmi. Group me nahi chalti.
//     Video par reply = video call, audio/voice note par reply = audio call.

console.log('[vcall] file load start');

const path = require('path');
const fs = require('fs');
const os = require('os');
const { cmd } = require('../cmd');

// ===== SETTINGS (yahan se badal sakte hain) =====
const MAX_PARALLEL = 5;                                     // ek saath max kitne logon ko call
const CALL_GAP_MS = Number(process.env.VCALL_GAP_MS) || 1500; // do calls ke beech gap (ban se bachne ke liye)
const DEFAULT_CC = '92';                                    // 03xx... number ke aage lagne wala country code

// Video canvas (16 ke multiple rakhein). Portrait = 9:16 full screen.
const VIDEO_FPS = 24;
// Canvas: 480p (WhatsApp video call ka sweet spot). 576x1024 par relay
// ke packets girte the -> frame freeze. 480x854 phone ki call tile par
// saaf dikhta hai aur smooth chalta hai; chhoti video upscale bhi nahi hoti.
const PORTRAIT = { width: 480, height: 854 };   // 9:16
const LANDSCAPE = { width: 854, height: 480 };  // 16:9
const SQUARE = { width: 480, height: 480 };
const align16 = (n) => Math.max(16, Math.ceil(n / 16) * 16);

// ---- ffmpeg: npm wala binary PATH mein (buildpack ki zaroorat nahi) ----
let FFPROBE_PATH = 'ffprobe';
let FFMPEG_BIN = 'ffmpeg';
try {
  const ff = require('@ffmpeg-installer/ffmpeg').path;
  FFMPEG_BIN = ff;
  process.env.PATH = path.dirname(ff) + path.delimiter + process.env.PATH;
} catch (e) { console.log('[vcall] ffmpeg-installer nahi mila:', e.message); }
try { FFPROBE_PATH = require('@ffprobe-installer/ffprobe').path; } catch {} // optional

// ---- video ka asli size (ffprobe ke baghair, ffmpeg -i se) ----
function probeVideoSize(file) {
  return new Promise((resolve) => {
    require('child_process').execFile(FFMPEG_BIN, ['-hide_banner', '-i', file], { timeout: 10000 }, (err, stdout, stderr) => {
      const text = String(stderr || (err && err.stderr) || '');
      const line = text.split('\n').find((l) => /Stream #.*Video:/.test(l)) || '';
      const m = line.match(/[\s,](\d{2,5})x(\d{2,5})[\s,\[]/);
      if (!m) return resolve(null);
      let w = +m[1], h = +m[2];
      // phone ki video aksar 90 degree rotate metadata ke saath hoti hai (ffmpeg usay khud seedha kar deta hai)
      const rot = text.match(/rotat\w*\D+(-?\d+(?:\.\d+)?)/i);
      if (rot && Math.abs(Math.round(+rot[1])) % 180 === 90) [w, h] = [h, w];
      resolve({ w, h });
    });
  });
}

// ---- video ki audio ALAG se nikalna (ffmpeg) ----
// Naye lib/voip (baileys-lite 0.4.9) ka audio engine built-in hai — mp4 ke
// andar wali AAC audio usko nahi chalti. Is liye video call se pehle ffmpeg
// se audio track alag .ogg (Opus) file me nikalo: video FFmpeg se jayegi,
// audio alag se — dono ek saath play hongi. Na nikle to null (phir video
// file hi audio source banti hai, best-effort).
function extractAudio(videoFile) {
  return new Promise((resolve) => {
    const out = path.join(os.tmpdir(), `vcall_audio_${Date.now()}.ogg`);
    require('child_process').execFile(FFMPEG_BIN, ['-y', '-hide_banner', '-loglevel', 'error', '-i', videoFile, '-vn', '-c:a', 'libopus', '-b:a', '64k', out], { timeout: 60000 }, (err) => {
      if (err || !fs.existsSync(out) || fs.statSync(out).size === 0) {
        console.log('[vcall] audio extract fail:', err && err.message);
        try { if (fs.existsSync(out)) fs.unlinkSync(out); } catch {}
        return resolve(null);
      }
      console.log('[vcall] audio extracted:', out, fs.statSync(out).size, 'bytes');
      resolve(out);
    });
  });
}

// ---- video ko call se PEHLE taiyar karna (purane bot wala tareeqa) ----
// Poori video ek baar me transcode karo: call-ready mp4 (480p, 24fps,
// H.264 baseline, 400k) + uski audio alag .ogg (Opus). Call ke dauran
// engine ko saaf input milta hai (decode halka, encode waqt par) —
// is se video smooth chalti hai, atakti nahi. Lambi/bari video bhi
// isi se guzarti hai (ffmpeg stream karta hai, RAM nahi bharta).
// Fail/timeout ho to null — phir purana tareeqa (original file).
function prepareVideo(inputFile, videoCfg) {
  return new Promise((resolve) => {
    const stamp = Date.now();
    const outVideo = path.join(os.tmpdir(), `vcall_ready_${stamp}.mp4`);
    const outAudio = path.join(os.tmpdir(), `vcall_audio_${stamp}.ogg`);
    const outW = align16(videoCfg.width), outH = align16(videoCfg.height);
    const scaleFilter = `scale=${outW}:${outH}:force_original_aspect_ratio=decrease,pad=${outW}:${outH}:(ow-iw)/2:(oh-ih)/2,setsar=1`;
    const args = ['-y', '-hide_banner', '-loglevel', 'error', '-i', inputFile,
      '-vf', scaleFilter, '-r', String(VIDEO_FPS),
      '-c:v', 'libx264', '-preset', 'veryfast', '-profile:v', 'baseline',
      '-pix_fmt', 'yuv420p', '-b:v', '400k', '-maxrate', '400k', '-bufsize', '400k',
      '-movflags', '+faststart', '-an', outVideo,
      '-map', '0:a', '-vn', '-c:a', 'libopus', '-b:a', '64k', outAudio];
    console.log('[vcall] preparing video (transcode)...');
    const t0 = Date.now();
    require('child_process').execFile(FFMPEG_BIN, args, { timeout: 180000 }, (err) => {
      const ok = !err && fs.existsSync(outVideo) && fs.statSync(outVideo).size > 0;
      if (!ok) {
        console.log('[vcall] prepare fail, original use hogi:', err && err.message);
        try { if (fs.existsSync(outVideo)) fs.unlinkSync(outVideo); } catch {}
        try { if (fs.existsSync(outAudio)) fs.unlinkSync(outAudio); } catch {}
        return resolve(null);
      }
      const audioOk = fs.existsSync(outAudio) && fs.statSync(outAudio).size > 0;
      console.log('[vcall] video ready in', Math.round((Date.now() - t0) / 1000) + 's:', outVideo, fs.statSync(outVideo).size, 'bytes, audio:', audioOk);
      resolve({ video: outVideo, audio: audioOk ? outAudio : null });
    });
  });
}

// source ki shakl ke hisaab se canvas: portrait -> portrait, landscape -> landscape (kaali patti nahi)
function pickVideoConfig(dims) {
  let c = PORTRAIT; // size na mile to portrait (WhatsApp videos aksar portrait hoti hain)
  if (dims) {
    if (dims.w > dims.h * 1.05) c = LANDSCAPE;
    else if (dims.h > dims.w * 1.05) c = PORTRAIT;
    else c = SQUARE;
  }
  return { width: c.width, height: c.height, frameRate: VIDEO_FPS };
}

// ---- VoIP engines: audio aur video ke liye ALAG ----
// baileys-lite README (khud parha): "Audio files and audio URLs work, but
// video does not: video files are rejected" — uska built-in engine AUDIO
// ONLY hai (ffmpeg nahi use karta). Is liye:
//   • AUDIO source  -> baileys-lite/voip (built-in engine, audio only)
//   • VIDEO source  -> lib/voip (vendored, ffmpeg H.264 engine — bot me
//     video bhejne ka wahid tareeqa)
// package.json me baileys-lite "baileys-lite": "npm:@hiroosy/baileys-lite"
// alias se install hota hai, is liye import 'baileys-lite/voip' hai —
// '@hiroosy/baileys-lite/voip' NAHI (wo naam node_modules me nahi hota).
let AudioVoipClass = null;
let VideoVoipClass = null;
let voipSource = null;
async function loadAudioVoip() {
  if (AudioVoipClass) return AudioVoipClass;
  const tries = ['baileys-lite/voip', '@hiroosy/baileys-lite/voip'];
  let lastErr = null;
  for (const spec of tries) {
    try {
      const mod = await import(spec);
      const cand = mod.default || mod.Voip || mod;
      if (typeof cand !== 'function') throw new Error('VoIP export is not a class/function');
      AudioVoipClass = cand;
      console.log('[vcall] audio voip engine:', spec);
      return AudioVoipClass;
    } catch (e) { lastErr = e; }
  }
  throw new Error('baileys-lite voip load nahi hua: ' + (lastErr && lastErr.message));
}
async function loadVideoVoip() {
  if (VideoVoipClass) return VideoVoipClass;
  const file = path.join(__dirname, '../lib/voip/index.js');
  if (!fs.existsSync(file)) throw new Error('lib/voip/index.js nahi mili (lib/voip folder upload nahi hua)');
  const mod = await import(require('url').pathToFileURL(file).href);
  VideoVoipClass = mod.default;
  console.log('[vcall] video voip engine: lib/voip');
  return VideoVoipClass;
}

const audioVoipByConn = new WeakMap();
const videoVoipByConn = new WeakMap();
async function getAudioVoip(conn) {
  let v = audioVoipByConn.get(conn);
  if (!v) {
    const Voip = await loadAudioVoip();
    v = new Voip(conn, { voipLogLevel: 'info', ffprobePath: FFPROBE_PATH, maxConcurrentCalls: MAX_PARALLEL, tmpDir: os.tmpdir() });
    audioVoipByConn.set(conn, v);
  }
  voipSource = 'baileys-lite/voip (audio)';
  return v;
}
async function getVideoVoip(conn) {
  let v = videoVoipByConn.get(conn);
  if (!v) {
    const Voip = await loadVideoVoip();
    v = new Voip(conn, { voipLogLevel: 'info', ffprobePath: FFPROBE_PATH, maxConcurrentCalls: MAX_PARALLEL, tmpDir: os.tmpdir() });
    videoVoipByConn.set(conn, v);
  }
  voipSource = 'lib/voip (video)';
  return v;
}

const activeCalls = new Map(); // chat -> [ { call, number } ]
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- audio ko bar bar chalana (video khud loop hoti hai) ----
function enableAudioLoop(voip, call) {
  try {
    const s = voip.coordinator?.manager?.calls?.get(call.callId);
    if (s?.audioEngine?.setLoopMode) {
      s.audioEngine.setLoopMode(true);
      console.log('[vcall] audio loop ON:', call.callId);
    } else console.log('[vcall] audio loop: call session nahi mili');
  } catch (e) { console.log('[vcall] audio loop set fail:', e.message); }
}

// ---- command se numbers + flags nikalna ----
function parseTargets(args, mentioned) {
  const flags = { audio: false, once: false };
  const numbers = [];
  const skipped = [];
  const add = (raw) => {
    let n = String(raw).replace(/\D/g, '');
    if (!n) return;
    if (n.startsWith('0') && n.length >= 10 && n.length <= 11) n = DEFAULT_CC + n.slice(1); // 03001234567 -> 923001234567
    if (n.length < 8 || n.length > 15) { skipped.push(String(raw)); return; }
    if (!numbers.includes(n)) numbers.push(n);
  };
  for (const tok of args.join(' ').split(/[\s,]+/).filter(Boolean)) {
    const t = tok.toLowerCase();
    if (t === 'audio') flags.audio = true;
    else if (t === 'once') flags.once = true;
    else if (t === 'loop') { /* default hai */ }
    else if (t.startsWith('@')) { /* mention ka text, neeche mentionedJid se aayega */ }
    else if (/\d/.test(t)) add(t);
  }
  for (const j of mentioned || []) {
    const s = String(j);
    if (s.endsWith('@s.whatsapp.net')) add(s.split('@')[0].split(':')[0]);
    else skipped.push('mention(' + s.split('@')[0] + ')');
  }
  return { numbers, flags, skipped };
}

// ---- reply ki hui video/audio save karna ----
function getQuotedNode(m, mek) {
  let q = m?.quoted?.message || null;
  if (!q) {
    const msg = mek?.message || {};
    q = msg[Object.keys(msg)[0]]?.contextInfo?.quotedMessage || null;
  }
  if (!q) return null;
  return q.ephemeralMessage?.message || q.viewOnceMessage?.message || q.viewOnceMessageV2?.message?.viewOnceMessage || q;
}

async function saveQuotedMedia(m, mek) {
  const q = getQuotedNode(m, mek);
  console.log('[vcall] quoted keys:', q ? Object.keys(q) : null);
  if (!q) return null;
  let kind = null, node = null;
  if (q.videoMessage) { kind = 'video'; node = q.videoMessage; }
  else if (q.audioMessage) { kind = 'audio'; node = q.audioMessage; }
  else if (q.documentMessage && /^(video|audio)\//.test(q.documentMessage.mimetype || '')) {
    kind = q.documentMessage.mimetype.startsWith('video') ? 'video' : 'audio';
    node = q.documentMessage;
  }
  if (!node) return null;

  const { downloadContentFromMessage } = require('wahab-baileys');
  const stream = await downloadContentFromMessage(node, kind);
  const chunks = [];
  for await (const c of stream) chunks.push(c);
  const buf = Buffer.concat(chunks);
  console.log('[vcall] downloaded', kind, buf.length, 'bytes');
  if (!buf.length) throw new Error('Media download nahi hui.');
  // Extension ASLI mimetype se — built-in audio engine extension dekh kar
  // codec pehchanta hai (voice note Opus hota hai; usko .mp3 likhna ghalat hai).
  let ext = '.mp3';
  if (kind === 'video') ext = '.mp4';
  else {
    const mime = String(node.mimetype || '').toLowerCase();
    if (mime.includes('ogg') || mime.includes('opus')) ext = '.ogg';
    else if (mime.includes('wav')) ext = '.wav';
    else if (mime.includes('flac')) ext = '.flac';
    else if (mime.includes('aac') || mime.includes('mp4')) ext = '.m4a';
    else if (mime.includes('mpeg') || mime.includes('mp3')) ext = '.mp3';
  }
  const file = path.join(os.tmpdir(), `vcall_${kind}_${Date.now()}${ext}`);
  fs.writeFileSync(file, buf);
  return { file, kind };
}

// ---------------- .vping (test) ----------------
// Kisi bhi chat me chalti hai (owner only). Sirf ye dikhati hai — koi
// folder/path/package ka naam NAHI: call active hai ya nahi, audio active
// hai ya nahi, video active hai ya nahi.
cmd({
  pattern: 'vping',
  desc: 'vcall plugin test',
  category: 'owner',
  ownerOnly: true,
  filename: __filename
}, async (conn, mek, m, ctx) => {
  console.log('[vcall] VPING FIRED');
  const audioOk = fs.existsSync(path.join(__dirname, '../node_modules/baileys-lite/package.json'));
  const videoOk = fs.existsSync(path.join(__dirname, '../lib/voip/index.js'));
  let running = 0;
  for (const arr of activeCalls.values()) running += arr.length;
  await ctx.reply(
    '✅ vcall active hai.\n' +
    `📞 Call: ${running ? running + ' call chal rahi hai' : 'koi call nahi chal rahi'}\n` +
    `🎵 Audio: ${audioOk ? '✅ Active' : '❌ Band'}\n` +
    `🎥 Video: ${videoOk ? '✅ Active' : '❌ Band'}`
  );
});

// ---------------- .vcall ----------------
// Dost ki private chat me:  .vcall (number NAHI — usi bande ko call)
//                           + media par reply
// Inbox (self DM) me:      .vcall 923001234567 (number LAZMI)
// Number ke sath bhi:      dost ki chat me .vcall 923001234567 bhi chal jata hai
// Group me:                nahi chalti
// audio par reply:  .vcall audio      (video par reply + "audio" = sirf awaaz)
// ek baar chalao:   .vcall once       (sirf audio ke liye; video hamesha loop hoti hai)
cmd({
  pattern: 'vcall',
  alias: ['videocall'],
  desc: 'Reply ki hui video/audio ko call par play karo (loop, multi-user)',
  category: 'owner',
  ownerOnly: true,
  premiumOnly: true,
  react: '📞',
  filename: __filename
}, async (conn, mek, m, ctx) => {
  const { args = [], reply, isOwner, mentionedJid } = ctx;
  console.log('[vcall] VCALL FIRED | args:', args, '| isOwner:', isOwner);
  const chat = m.chat;
  try {
    if (!isOwner) return reply('❌ Sirf owner use kar sakta hai.');
    if (ctx.isGroup) return reply('❌ Group me nahi — kisi private chat me chalao.');

    // Self DM (inbox) pehchano: chat = bot ka apna number/LID
    const myDigits = [conn.user?.id, conn.user?.lid, ctx.botNumber].filter(Boolean).map((j) => String(j).replace(/\D/g, ''));
    const chatDigits = String(chat || '').replace(/\D/g, '');
    const isSelfDm = !!chatDigits && myDigits.includes(chatDigits);

    let { numbers, flags, skipped } = parseTargets(args, mentionedJid);
    // Number na likha ho: dost ki chat me usi bande ko call; inbox me number lazmi
    let hideNumber = false;
    if (!numbers.length) {
      if (isSelfDm) {
        return reply(
          '❌ Inbox me number likhna lazmi hai:\n• Video/audio par reply karke:\n  .vcall 923001234567\n• Kai log:\n  .vcall 923001111111 923002222222\n• Sirf awaaz:  .vcall 923001234567 audio\n• Audio sirf ek baar:  .vcall 923001234567 once\n• Band:  .vcallend  (ya .vcallend 923001234567)'
        );
      }
      numbers = [chatDigits];
      hideNumber = true;
    }
    const showNum = (n) => (hideNumber ? '' : ` ${n}`);
    if ((activeCalls.get(chat) || []).length) return reply('⚠️ Is chat mein call chal rahi hai. Pehle .vcallend likhein.');

    const extra = numbers.length > MAX_PARALLEL ? numbers.splice(MAX_PARALLEL) : [];

    const saved = await saveQuotedMedia(m, mek);
    if (!saved) return reply('❌ Pehle kisi video ya audio par reply karke command likhein.');

    // Video source: pehle ffmpeg se audio ALAG nikalo (.ogg/Opus).
    //  - 'audio' flag ho to sirf awaaz chahiye -> audio call (baileys-lite)
    //  - warna video call (lib/voip): media = { audio, video } — video
    //    FFmpeg se, audio alag se. Na nikle to video file hi dono kaam
    //    karegi (best-effort, pehle wala tareeqa).
    let media = saved.file;
    let extractedAudio = null;
    let preparedVideo = null;
    let useVideoEngine = saved.kind === 'video';
    let isAudioCall = !useVideoEngine;
    let videoCfg;
    if (useVideoEngine) {
      const dims = await probeVideoSize(saved.file);
      videoCfg = pickVideoConfig(dims);
      console.log('[vcall] video source:', dims, '-> canvas:', videoCfg);
    }
    if (saved.kind === 'video') {
      if (flags.audio) {
        // Sirf awaaz: nikli hui audio se audio call (baileys-lite engine)
        extractedAudio = await extractAudio(saved.file);
        if (extractedAudio) { media = extractedAudio; useVideoEngine = false; isAudioCall = true; }
        else { const a = saved.file.replace(/\.mp4$/, '_a.mp3'); fs.copyFileSync(saved.file, a); media = a; }
      } else {
        // Video call: pehle poori video taiyar karo (transcode + audio),
        // phir dial karo — purane bot wala tareeqa, smooth playback.
        const prepared = await prepareVideo(saved.file, videoCfg);
        if (prepared) {
          preparedVideo = prepared.video;
          extractedAudio = prepared.audio;
          media = extractedAudio ? { audio: extractedAudio, video: prepared.video } : prepared.video;
        } else {
          extractedAudio = await extractAudio(saved.file);
          if (extractedAudio) media = { audio: extractedAudio, video: saved.file };
        }
      }
    }
    const loopAudio = isAudioCall && !flags.once;

    let remaining = numbers.length;
    const cleanup = () => { for (const f of new Set([saved.file, typeof media === 'string' ? media : null, extractedAudio, preparedVideo].filter(Boolean))) { try { fs.unlinkSync(f); } catch {} } };
    const finishOne = () => { if (--remaining <= 0) cleanup(); };

    const list = [];
    activeCalls.set(chat, list);
    const multi = numbers.length > 1;

    const kindLabel = isAudioCall ? 'audio' : (flags.audio ? 'audio (video ki awaaz)' : 'video ' + videoCfg.width + 'x' + videoCfg.height);
    // Dost ki chat me number kahin nazar NA aaye — sirf "call ki ja rahi hai" waghera
    let head = hideNumber
      ? `📞 Call ki ja rahi hai (${kindLabel}${isAudioCall ? (loopAudio ? ', bar bar' : ', ek baar') : ', bar bar'})`
      : `📞 ${numbers.length} ko call ho rahi hai (${kindLabel}${isAudioCall ? (loopAudio ? ', bar bar' : ', ek baar') : ', bar bar'}):\n${numbers.join(', ')}`;
    if (!hideNumber && extra.length) head += `\n⚠️ Sirf ${MAX_PARALLEL} tak ek saath. Ye chhor diye: ${extra.join(', ')}`;
    if (!hideNumber && skipped.length) head += `\n⚠️ Ye number galat/na-qabil-e-istemal the: ${skipped.join(', ')}`;
    await reply(head);

    // Engine select: audio source -> baileys-lite, video source -> lib/voip
    const voip = await (useVideoEngine ? getVideoVoip(conn) : getAudioVoip(conn)).catch((e) => { throw e; });

    for (let i = 0; i < numbers.length; i++) {
      const number = numbers[i];
      if (i > 0) await sleep(CALL_GAP_MS);
      try {
        // startVideoOnFirst: video engine connect hote hi start ho (ffmpeg).
        // lib/voip ab baileys-lite 0.4.9 ka voip hai (relay theek) + purana
        // ffmpeg video engine — video FFmpeg se, audio alag .ogg se.
        const call = await voip.call(number, media, videoCfg, { autoEndCall: !loopAudio, autoDowngrade: false, startVideoOnFirst: useVideoEngine && !flags.audio });
        const entry = { call, number };
        list.push(entry);
        if (loopAudio) enableAudioLoop(voip, call);

        if (!multi) call.on('ringing', () => reply(hideNumber ? '🔔 Ringing...' : `🔔${showNum(number)}: ringing...`));
        call.on('connected', () => {
          if (loopAudio) enableAudioLoop(voip, call);
          if (useVideoEngine && !flags.audio) console.log('[vcall] video call connected, startVideoOnFirst=true — ffmpeg video process ab start hona chahiye');
          reply(hideNumber ? '✅ Connect ho gayi, play ho raha hai.' : `✅${showNum(number)}: connect ho gayi, play ho raha hai.`);
        });
        call.on('ended', (reason) => {
          const arr = activeCalls.get(chat) || [];
          const k = arr.indexOf(entry);
          if (k >= 0) arr.splice(k, 1);
          if (!arr.length) activeCalls.delete(chat);
          reply(reason === 'declined' ? (hideNumber ? '❌ Call decline ho gayi.' : `❌${showNum(number)} ne call decline ki.`) : (hideNumber ? `📴 Call khatam (${reason}).` : `📴${showNum(number)}: call khatam (${reason}).`));
          finishOne();
        });
        call.on('error', (err) => {
          const msg = err?.message || String(err);
          console.log('[vcall] call error:', number, msg);
          if (/Safety timeout/i.test(msg)) return; // lambi call par aane wala andruni alarm, ignore
          reply(hideNumber ? `⚠️ ${msg}` : `⚠️${showNum(number)}: ${msg}`);
        });
      } catch (e) {
        console.error('[vcall] call fail:', number, e);
        reply(hideNumber ? `❌ Call fail: ${e?.message || e}` : `❌${showNum(number)}: call fail: ${e?.message || e}`);
        finishOne();
      }
    }
    if (!list.length) activeCalls.delete(chat);
  } catch (e) {
    console.error('[vcall] error:', e);
    activeCalls.delete(chat);
    reply('❌ Error: ' + (e?.message || e));
  }
});

// ---------------- .vcallend ----------------
// .vcallend              -> is chat ki sab calls band
// .vcallend 923001234567 -> sirf us number ki call band
cmd({
  pattern: 'vcallend',
  desc: 'Chalti call(s) band karo',
  category: 'owner',
  ownerOnly: true,
  react: '📴',
  filename: __filename
}, async (conn, mek, m, ctx) => {
  console.log('[vcall] VCALLEND FIRED');
  const list = activeCalls.get(m.chat) || [];
  if (!list.length) return ctx.reply('ℹ️ Is chat mein koi call nahi chal rahi.');
  const want = (ctx.args?.[0] || '').replace(/\D/g, '');
  const targets = want ? list.filter((e) => e.number.endsWith(want.replace(/^0/, ''))) : [...list];
  if (!targets.length) return ctx.reply('ℹ️ Ye number is chat ki active calls mein nahi hai.');
  const res = await Promise.allSettled(targets.map((e) => e.call.hangup()));
  const bad = res.filter((r) => r.status === 'rejected').length;
  ctx.reply(want ? `📴 ${targets.length - bad} call band ki ja rahi hain.` + (bad ? ` (${bad} fail)` : '') : '📴 Call band ki ja rahi hai.' + (bad ? ` (${bad} fail)` : ''));
});

console.log('[vcall] file load done (vping, vcall, vcallend)');
