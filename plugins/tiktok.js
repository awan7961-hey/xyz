// plugins/tiktok.js — TikTok: .tt <link> (video, bina watermark / photo slideshow) · .ttmp3 <link> (sirf gana)
'use strict';

const { cmd } = require('../cmd');
const dl = require('../lib/downloader');

// ─── Is plugin ki APIs (nayi API ek line me add karo). Quality: tikwm se HD (hdplay) khud li jati hai ───
const { T, ruhend } = dl;
const abs = (p) => (!p ? '' : /^https?:/i.test(p) ? p : `https://www.tikwm.com${p}`);
const tikwmPick = (d) => {
  const x = d?.data;
  if (!x) return null;
  if (Array.isArray(x.images) && x.images.length && !x.play) {            // photo slideshow
    return { items: x.images.map((u) => ({ url: u, isVideo: false })), music: abs(x.music), title: x.title, author: x.author?.nickname || '' };
  }
  const url = abs(x.hdplay || x.play);
  return url ? { url, music: abs(x.music), title: x.title || '', author: x.author?.nickname || x.author?.unique_id || '', duration: x.duration || 0 } : null;
};
const TIKTOK_APIS = [
  T('tikwm',       (u) => `https://www.tikwm.com/api/?url=${u}&hd=1`, tikwmPick),
  T('knight-tt',   (u) => `https://knightbotapi.stream/api/download/tiktok?apikey=knight&url=${u}`),
  T('siputzx-tt',  (u) => `https://api.siputzx.my.id/api/d/tiktok?url=${u}`),
  T('vreden-tt',   (u) => `https://api.vreden.my.id/api/tiktok?url=${u}`),
  T('ryzumi-tt',   (u) => `https://api.ryzumi.vip/api/downloader/ttdl?url=${u}`),
  T('delirius-tt', (u) => `https://delirius-apiofc.vercel.app/download/tiktok?url=${u}`),
  ruhend('ttdl'),
];

const TT = /tiktok\.com|vt\.tiktok|vm\.tiktok/i;

const caption = (r, footer) =>
  `♡ ꯭꯭༑ࠫࠫ‌‌꯭‌༑‌‌🍃🎵*${r.title || 'TikTok'}*༑ࠫࠫ‌‌꯭‌༑🍃\n` +
  (r.author ? `*ꗝؖؖؖؖ➥👤 Author: ᥫ᭡* ${r.author}\n` : '') +
  (r.duration ? `*ꗝؖؖؖؖ➥⏱️ Duration: ᥫ᭡* ${Math.floor(r.duration / 60)}:${String(Math.floor(r.duration % 60)).padStart(2, '0')}\n` : '') +
  `\n${footer || ''}`;

cmd({
  pattern: 'tiktok', alias: ['tt', 'tiktokdl', 'ttdl'],
  desc: 'TikTok video (no watermark) / photos', category: 'downloader', filename: __filename,
}, async (conn, mek, m, ctx) => {
  const { text, reply, usage, config } = ctx;
  if (!text || !TT.test(text)) return usage('tt https://vt.tiktok.com/xxxx');
  try {
    const t0 = Date.now();
    const r = await dl.resolve(TIKTOK_APIS, text.trim().split(/\s+/)[0], 'video');
    const cap = caption(r, config.footer);

    if (!r.url && r.items?.length) {                       // photo slideshow
      const bufs = await Promise.all(r.items.slice(0, 10).map((i) => dl.fetchBuffer(i.url).catch(() => null)));
      let first = true;
      for (const b of bufs.filter(Boolean)) { await ctx.sendImage(b, first ? cap : ''); first = false; }
      return;
    }
    const buf = await dl.fetchBuffer(r.url);
    await dl.sendVideoSmart(ctx, buf, { title: r.title || 'tiktok', seconds: r.duration, caption: cap });
    console.log(`[tiktok] ${((Date.now() - t0) / 1000).toFixed(1)}s via ${r.provider}`);
  } catch (err) {
    console.error('[tiktok]', err.message);
    return reply(`❌ ${err.message}`);
  }
});

cmd({
  pattern: 'ttmp3', alias: ['tiktokaudio', 'ttaudio'],
  desc: 'TikTok se sirf audio', category: 'downloader', filename: __filename,
}, async (conn, mek, m, ctx) => {
  const { text, reply, usage } = ctx;
  if (!text || !TT.test(text)) return usage('ttmp3 https://vt.tiktok.com/xxxx');
  try {
    const r = await dl.resolve(TIKTOK_APIS, text.trim().split(/\s+/)[0], 'video');
    if (!r.music) return reply('❌ Is video ka audio link nahi mila.');
    await dl.sendAudioSmart(ctx, await dl.fetchBuffer(r.music), { title: r.title || 'tiktok' });
  } catch (err) { console.error('[ttmp3]', err.message); return reply(`❌ ${err.message}`); }
});

cmd({
  pattern: 'ttsticker', alias: ['ttstickers', 'tiktoksticker'],
  desc: 'TikTok comment stickers',
  category: 'downloader', filename: __filename,
}, async (conn, mek, m, ctx) => {
  const { text, reply, usage, config } = ctx;
  if (!text || !TT.test(text)) return usage('ttsticker https://vm.tiktok.com/...');
  
  try {
    const url = text.trim().split(/\s+/)[0];
    const apiUrl = `https://zahid-api.vercel.app/api/tiktok-stickers?url=${encodeURIComponent(url)}&pages=10&max=60&replies=true&key=ZAHID788`;
    const res = await fetch(apiUrl).then(r => r.json());
    
    if (!res.status || !res.result?.stickers?.length) {
      return reply('❌ Is video me koi sticker nahi mila.');
    }
    
    const stickers = res.result.stickers;
    const PACK_NAME = '𝐀ꪝ𝛂͜η̽ 𝐌ᴅ࿐';
    const AUTHOR = '🌹𝐏σєωяє∂ 𝐁у 𝐀ꪝ𝛂͜η̽ 𝐌ᴅ࿐🌷';
    
    // Download all buffers first
    const downloaded = [];
    for (let i = 0; i < stickers.length; i++) {
      const s = stickers[i];
      try {
        const buf = await dl.fetchBuffer(s.sticker.sticker_url);
        if (buf && buf.length > 100) {
          downloaded.push({
            buf,
            isAnimated: s.sticker.is_animated === true,
            stickerName: s.user?.nickname || `Sticker ${i + 1}`,
            index: i + 1,
          });
        }
      } catch (e) { /* skip */ }
    }
    
    if (!downloaded.length) return reply('❌ Sticker download failed.');
    
    // Send each with pack metadata (native grouping)
    for (const item of downloaded) {
      const name = `${item.stickerName.slice(0, 30)} #${item.index}`;
      try {
        if (typeof ctx.sendSticker === 'function') {
          await ctx.sendSticker(item.buf, { packname: PACK_NAME, author: AUTHOR, isAnimated: item.isAnimated });
        } else {
          await conn.sendMessage(m.chat, { 
            sticker: item.buf, 
            packname: PACK_NAME, 
            author: AUTHOR,
          }, { quoted: mek });
        }
      } catch (e) { console.error('[ttsticker] send fail', e.message); }
    }
    
    await reply(`✅ *${downloaded.length}* sticker(s) bhej diye.\n📦 Pack: ${PACK_NAME}`);
  } catch (err) {
    console.error('[ttsticker]', err.message);
    return reply(`❌ ${err.message}`);
  }
});
