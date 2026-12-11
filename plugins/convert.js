'use strict';
const { cmd } = require('../cmd');
const { downloadMediaMessage } = require('wahab-baileys');
const media = require('../lib/downloader').media;
const get = (ctx) => ctx.media();

async function bufferOf(conn, med) { 
  return downloadMediaMessage(med.message, 'buffer', {}, { reuploadRequest: conn.updateMediaMessage }); 
}

cmd({ pattern: 'gif', alias: ['togif', 'videogif'], desc: 'Video ko playable GIF me convert kare', category: 'tools', filename: __filename }, async (conn, mek, m, ctx) => {
  const med = get(ctx); 
  if (!med || med.type !== 'videoMessage') return ctx.usage('gif (video par reply)');
  const input = await bufferOf(conn, med); 
  const { buffer } = await media.prepareVideo(input);
  await conn.sendMessage(ctx.jid, { video: buffer, mimetype: 'video/mp4', gifPlayback: true }, { quoted: ctx.msg });
});

cmd({ pattern: 'toaudio', alias: ['tomp3', 'mp3'], desc: 'Reply video ko audio me convert kare', category: 'tools', filename: __filename }, async (conn, mek, m, ctx) => {
  const med = get(ctx); 
  if (!med || med.type !== 'videoMessage') return ctx.usage('toaudio (video par reply)');
  const audio = await media.prepareMp3(await bufferOf(conn, med)); 
  await conn.sendMessage(ctx.jid, { audio: audio.buffer, mimetype: 'audio/mpeg', ptt: false }, { quoted: ctx.msg });
});

cmd({ pattern: 'togifsticker', alias: ['gifsticker'], desc: 'Video ko animated sticker me convert kare', category: 'tools', filename: __filename }, async (conn, mek, m, ctx) => {
  const med = get(ctx); 
  if (!med || med.type !== 'videoMessage') return ctx.usage('gifsticker (short video par reply)');
  try { 
    const { Sticker, StickerTypes } = require('wa-sticker-formatter');
    const sticker = await new Sticker(await bufferOf(conn, med), { pack: ctx.config.botName, author: ctx.config.poweredBy, type: StickerTypes.FULL, quality: 65 }).toBuffer(); 
    await conn.sendMessage(ctx.jid, { sticker }, { quoted: ctx.msg }); 
  }
  catch (error) { 
    await ctx.reply(`❌ Animated sticker nahi bana: ${error.message}. Short MP4/WebM try karein.`); 
  }
});
