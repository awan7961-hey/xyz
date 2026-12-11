'use strict';

const { cmd } = require('../cmd');
const dl = require('../lib/downloader');
const media = require('../lib/downloader').media;

const { T, ruhend } = dl;
const URL_RE = /https?:\/\/[^\s<>"']+/i;
const cleanUrl = (url) => String(url || '').replace(/[),.!?]+$/, '');
// Common all-social resolver: sab se pehle Nepcoder ko try karo.
const NEPCODER = T('nepcoder-all', (u) => `https://nepcoderapis.pages.dev/api/v1/video/download?url=${u}`);

const tikwmPick = (d) => {
  const x = d?.data;
  if (!x) return null;
  const url = x.hdplay || x.play;
  return url ? { url, title: x.title || 'TikTok', author: x.author?.nickname || '', duration: x.duration || 0 } : null;
};
const TIKTOK = [
  NEPCODER,
  T('tikwm', (u) => `https://www.tikwm.com/api/?url=${u}&hd=1`, tikwmPick),
  T('knight-tt', (u) => `https://knightbotapi.stream/api/download/tiktok?apikey=knight&url=${u}`),
  T('siputzx-tt', (u) => `https://api.siputzx.my.id/api/d/tiktok?url=${u}`),
  T('vreden-tt', (u) => `https://api.vreden.my.id/api/tiktok?url=${u}`),
  ruhend('ttdl'),
];
const INSTAGRAM = [
  NEPCODER,
  T('knight-ig', (u) => `https://knightbotapi.stream/api/download/instagram?apikey=knight&url=${u}`),
  T('siputzx-ig', (u) => `https://api.siputzx.my.id/api/d/igdl?url=${u}`),
  T('vreden-ig', (u) => `https://api.vreden.my.id/api/igdownload?url=${u}`),
  T('gifted-ig', (u) => `https://api.giftedtech.co.ke/api/download/instagram?apikey=gifted&url=${u}`),
  ruhend('igdl'),
];
const FACEBOOK = [
  NEPCODER,
  T('knight-fb', (u) => `https://knightbotapi.stream/api/download/facebook?apikey=knight&url=${u}`),
  T('siputzx-fb', (u) => `https://api.siputzx.my.id/api/d/facebook?url=${u}`),
  T('vreden-fb', (u) => `https://api.vreden.my.id/api/fbdl?url=${u}`),
  T('gifted-fb', (u) => `https://api.giftedtech.co.ke/api/download/facebook?apikey=gifted&url=${u}`),
  ruhend('fbdown'),
];
const YOUTUBE = [
  NEPCODER,
  T('axly-yt', (u) => `https://axlyapi.qzz.io/download/ytmp4?url=${u}`),
  T('adeel-yt', (u) => `https://adeel-xtech-apis.vercel.app/api/ytmp4?url=${u}`),
  T('elite-yt', (u) => `https://eliteprotech-apis.zone.id/download/ytmp4?url=${u}`),
  dl.L('ytdl-local', async (input) => {
    let ytdl;
    try { ytdl = require('@distube/ytdl-core'); } catch { ytdl = require('ytdl-core'); }
    const info = await ytdl.getInfo(input);
    const fmt = ytdl.chooseFormat(info.formats, { quality: 'lowest', filter: (f) => f.hasVideo && f.hasAudio });
    if (!fmt?.url) throw new Error('YouTube format nahi mila');
    return { url: fmt.url, title: info.videoDetails.title, duration: Number(info.videoDetails.lengthSeconds) || 0 };
  }, (d) => d?.url ? d : null),
];

function providersFor(url) {
  if (/tiktok\.com|vt\.tiktok|vm\.tiktok/i.test(url)) return TIKTOK;
  if (/instagram\.com|instagr\.am/i.test(url)) return INSTAGRAM;
  if (/facebook\.com|fb\.watch|fb\.me|fb\.com/i.test(url)) return FACEBOOK;
  if (/youtube\.com|youtu\.be/i.test(url)) return YOUTUBE;
  return null;
}

function inputUrl(ctx) {
  const sources = [ctx.text, ctx.quotedText, ctx.quoted?.caption, ctx.quoted?.text].filter(Boolean);
  for (const source of sources) {
    const found = String(source).match(URL_RE);
    if (found) return cleanUrl(found[0]);
  }
  return '';
}

async function resolveAny(url) {
  const providers = providersFor(url);
  if (providers) return dl.resolve(providers, url, 'video');

  // Direct CDN/file URLs do not need a third-party API.
  const buffer = await dl.fetchBuffer(url);
  const sniffed = media.sniff(buffer);
  if (!['av', 'video', 'audio'].includes(sniffed.kind)) throw new Error('Is URL se downloadable video/media nahi mila.');
  return { url, title: 'download', duration: 0, directBuffer: buffer };
}

const YT_ID = /(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|live\/|embed\/))([\w-]{11})/i;

async function youtubeJpegThumbnail(url) {
  const match = String(url || '').match(YT_ID);
  if (!match) return undefined;
  try {
    const response = await dl.client.get(
      `https://img.youtube.com/vi/${match[1]}/mqdefault.jpg`,
      { responseType: 'arraybuffer', timeout: 10000, maxContentLength: 250 * 1024 }
    );
    const buffer = Buffer.from(response.data);
    return buffer.length ? buffer : undefined;
  } catch (error) {
    console.warn('[dlv] YouTube thumbnail unavailable:', error.message);
    return undefined;
  }
}

async function run(ctx, kind) {
  const url = inputUrl(ctx);
  if (!url) return ctx.usage(`${kind === 'audio' ? 'dlaudio' : 'dlv'} https://video-url`);

  const started = Date.now();
  // This endpoint advertises supported sites; provider APIs below still resolve media URLs.
  await dl.fetchSupportedSites().catch(() => null);
  const result = await resolveAny(url);
  let buffer = result.directBuffer;
  if (!buffer) buffer = await dl.fetchBuffer(result.url);
  if (!buffer?.length) throw new Error('Media download nahi ho saka.');

  const title = result.title || 'download';
  if (kind === 'audio') {
    await dl.sendAudioSmart(ctx, buffer, { title, seconds: result.duration || 0 });
  } else {
    const jpegThumbnail = await youtubeJpegThumbnail(url);
    await dl.sendVideoSmart(ctx, buffer, {
      title,
      seconds: result.duration || 0,
      caption: `🎬 *${title}*\n\n${ctx.config.footer || 'POWERED BY AWAN MD'}`,
      jpegThumbnail,
    });
  }
  console.log(`[alldl] ${kind} ${(Date.now() - started) / 1000}s via ${result.provider || 'direct'}`);
}

cmd({
  pattern: 'dlv', alias: ['downloadvideo', 'dvideo'],
  desc: 'Kisi bhi video URL ko WhatsApp video ki tarah download kare', category: 'downloader', filename: __filename,
}, async (conn, mek, m, ctx) => {
  try { await run(ctx, 'video'); }
  catch (error) { console.error('[dlv]', error.message); return ctx.reply(`❌ ${error.message}`); }
});

cmd({
  pattern: 'dlaudio', alias: ['downloadaudio', 'daudio'],
  desc: 'Video URL se audio/voice-compatible file bheje', category: 'downloader', filename: __filename,
}, async (conn, mek, m, ctx) => {
  try { await run(ctx, 'audio'); }
  catch (error) { console.error('[dlaudio]', error.message); return ctx.reply(`❌ ${error.message}`); }
});
