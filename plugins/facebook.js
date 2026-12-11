// plugins/facebook.js — Facebook video / reel: .fb <link>
'use strict';

const { cmd } = require('../cmd');
const dl = require('../lib/downloader');

// ─── Is plugin ki APIs (nayi API ek line me add karo). Generic picker HD link ko pehle chunta hai ───
const { T, ruhend } = dl;
const FB_APIS = [
  T('knight-fb',   (u) => `https://knightbotapi.stream/api/download/facebook?apikey=knight&url=${u}`),
  T('siputzx-fb',  (u) => `https://api.siputzx.my.id/api/d/facebook?url=${u}`),
  T('vreden-fb',   (u) => `https://api.vreden.my.id/api/fbdl?url=${u}`),
  T('gifted-fb',   (u) => `https://api.giftedtech.co.ke/api/download/facebook?apikey=gifted&url=${u}`),
  T('ryzumi-fb',   (u) => `https://api.ryzumi.vip/api/downloader/fbdl?url=${u}`),
  T('delirius-fb', (u) => `https://delirius-apiofc.vercel.app/download/facebook?url=${u}`),
  ruhend('fbdown'),
];

const FB = /(facebook\.com|fb\.watch|fb\.me|fb\.com)/i;

cmd({
  pattern: 'fb', alias: ['facebook', 'fbdl'],
  desc: 'Facebook video / reel', category: 'downloader', filename: __filename,
}, async (conn, mek, m, ctx) => {
  const { text, reply, usage, config } = ctx;
  if (!text || !FB.test(text)) return usage('fb https://www.facebook.com/share/r/xxxx');
  try {
    const t0 = Date.now();
    const r = await dl.resolve(FB_APIS, text.trim().split(/\s+/)[0], 'video');
    const buf = await dl.fetchBuffer(r.url);
    const cap = `♡ ꯭꯭༑ࠫࠫ‌‌꯭‌༑‌‌📘*${r.title || 'Facebook Video'}*༑ࠫࠫ‌‌꯭‌༑‌‌‌‌📘\n\n${config.footer || ''}`;
    await dl.sendVideoSmart(ctx, buf, { title: r.title || 'facebook', seconds: r.duration, caption: cap });
    console.log(`[facebook] ${((Date.now() - t0) / 1000).toFixed(1)}s via ${r.provider}`);
  } catch (err) { console.error('[facebook]', err.message); return reply(`❌ ${err.message}`); }
});
