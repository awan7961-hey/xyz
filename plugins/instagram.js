// plugins/instagram.js — Instagram reel / post / photos: .ig <link>
'use strict';

const { cmd } = require('../cmd');
const dl = require('../lib/downloader');

// ─── Is plugin ki APIs (nayi API ek line me add karo) ───
const { T, ruhend } = dl;
const IG_APIS = [
  T('knight-ig',   (u) => `https://knightbotapi.stream/api/download/instagram?apikey=knight&url=${u}`),
  T('siputzx-ig',  (u) => `https://api.siputzx.my.id/api/d/igdl?url=${u}`),
  T('vreden-ig',   (u) => `https://api.vreden.my.id/api/igdownload?url=${u}`),
  T('gifted-ig',   (u) => `https://api.giftedtech.co.ke/api/download/instagram?apikey=gifted&url=${u}`),
  T('ryzumi-ig',   (u) => `https://api.ryzumi.vip/api/downloader/igdl?url=${u}`),
  T('delirius-ig', (u) => `https://delirius-apiofc.vercel.app/download/instagram?url=${u}`),
  ruhend('igdl'),
];

cmd({
  pattern: 'igdl', alias: ['instagram', 'ig', 'insta'],
  desc: 'Instagram reel / post / photos', category: 'downloader', filename: __filename,
}, async (conn, mek, m, ctx) => {
  const { text, reply, usage, config } = ctx;
  if (!text || !/instagram\.com|instagr\.am/i.test(text)) return usage('ig https://www.instagram.com/reel/xxxx');
  try {
    const t0 = Date.now();
    const r = await dl.resolve(IG_APIS, text.trim().split(/\s+/)[0], 'media');
    const items = (r.items || [{ url: r.url, isVideo: true }]).slice(0, 10);
    const bufs = await Promise.all(items.map((i) => dl.fetchBuffer(i.url).catch((e) => { console.error('[ig item]', e.message); return null; })));

    let sent = 0;
    for (let i = 0; i < items.length; i++) {
      if (!bufs[i]) continue;
      const cap = `♡ ꯭꯭༑ࠫࠫ‌‌꯭‌༑‌‌📸*Instagram*༑ࠫࠫ‌‌꯭‌༑‌‌‌‌📸${items.length > 1 ? ` (${i + 1}/${items.length})` : ''}\n\n${config.footer || ''}`;
      const isVideo = items[i].isVideo || ['mp4', 'webm'].includes(require('../lib/downloader').media.sniff(bufs[i]).ext);
      if (isVideo) await dl.sendVideoSmart(ctx, bufs[i], { title: 'instagram', caption: cap });
      else await ctx.sendImage(bufs[i], cap);
      sent++;
    }
    if (!sent) throw new Error('Media download nahi ho saka. Post private to nahi?');
    console.log(`[instagram] ${((Date.now() - t0) / 1000).toFixed(1)}s via ${r.provider} (${sent} item)`);
  } catch (err) { console.error('[instagram]', err.message); return reply(`❌ ${err.message}`); }
});
