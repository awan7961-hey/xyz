'use strict';
const { cmd } = require('../cmd');
const { downloadMediaMessage } = require('wahab-baileys');
const { Sticker, StickerTypes } = require('wa-sticker-formatter');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { exec } = require('child_process');
const axios = require('axios');
const get = (ctx) => ctx.media();

async function bufferOf(conn, med) { 
  return downloadMediaMessage(med.message, 'buffer', {}, { reuploadRequest: conn.updateMediaMessage }); 
}

function embeddedAudio(node, depth = 0) {
    if (!node || typeof node !== 'object' || depth > 6) return null;
    if (node.audioMessage) return node.audioMessage;
    for (const child of [node.audioStickerMessage?.message, node.audioStickerMessage, node.message, node.stickerMessage]) {
        const found = embeddedAudio(child, depth + 1);
        if (found) return found;
    }
    return null;
}

function embeddedSticker(node, depth = 0) {
    if (!node || typeof node !== 'object' || depth > 6) return null;
    if (node.stickerMessage) return node.stickerMessage;
    for (const child of [node.audioStickerMessage?.message, node.audioStickerMessage, node.ephemeralMessage?.message,
        node.viewOnceMessage?.message, node.viewOnceMessageV2?.message, node.viewOnceMessageV2Extension?.message, node.message]) {
        const found = embeddedSticker(child, depth + 1);
        if (found) return found;
    }
    return null;
}

function isAnimatedWebp(buffer) {
    return Buffer.isBuffer(buffer) && buffer.length > 22 && (
        (buffer.toString('ascii', 12, 16) === 'VP8X' && (buffer[20] & 0x02) !== 0)
        || buffer.includes(Buffer.from('ANIM'))
    );
}

async function fetchGif(url) {
    const response = await axios.get(url, { responseType: 'arraybuffer', timeout: 60000 });
    return Buffer.from(response.data);
}

// 1. All-in-One Sticker Command (Image, Video, GIF, Document Video, Sticker)
cmd({ 
  pattern: 'sticker', 
  alias: ['s', 'tosticker'], 
  desc: 'Image, video, GIF ya document video ko sticker me convert kare', 
  category: 'sticker', 
  filename: __filename 
}, async (conn, mek, m, ctx) => {
  const med = get(ctx); 
  
  // Check if message contains supported media types (including document with video/image)
  const docMime = med?.message?.message?.documentMessage?.mimetype || med?.message?.documentMessage?.mimetype || '';
  const isDocVideo = med && med.type === 'documentMessage' && docMime.includes('video');
  const isDocImage = med && med.type === 'documentMessage' && docMime.includes('image');
  
  if (!med || !['imageMessage', 'videoMessage', 'stickerMessage', 'documentMessage'].includes(med.type)) {
    return ctx.usage('sticker (kisi image, video, GIF ya document video par reply karein)');
  }

  await ctx.reply('⏳ Making sticker...');

  const isImage = med.type === 'imageMessage' || isDocImage;
  const isVideo = med.type === 'videoMessage' || isDocVideo || med.type === 'stickerMessage';

  try {
    const inputBuffer = await bufferOf(conn, med);
    // Video se bana hua sticker original clip ka audio bhi carry karta hai.
    // Still images aur existing stickers normal sticker behavior hi rakhenge.
    if (med.type === 'videoMessage' || isDocVideo) {
      const { sendVideoAsAudioSticker } = require('./audio-sticker');
      await sendVideoAsAudioSticker(conn, ctx, inputBuffer);
      return;
    }
    
    // Agar choti image ya pehle se sticker ho toh wa-sticker-formatter use karein
    if (med.type === 'stickerMessage' || (isImage && inputBuffer.length < 5000000)) {
      const sticker = await new Sticker(inputBuffer, { 
        pack: ctx.config?.botName || '𝐀ꪝ𝛂͜η̽ 𝐌ᴅ࿐🌹', 
        author: ctx.config?.poweredBy || '𝐏σєωяє∂ 𝐁у 𝐀ꪝ𝛂͜η̽ 𝐌ᴅ࿐🌷', 
        type: StickerTypes.FULL, 
        quality: 75 
      }).toBuffer(); 
      
      return await conn.sendMessage(ctx.jid, { sticker }, { quoted: ctx.msg });
    }

    // FFmpeg approach for Videos, GIFs, and Document Videos (Animated & Static conversion)
    const tmpIn = path.join(os.tmpdir(), `sticker_in_${Date.now()}.${isImage ? 'jpg' : 'mp4'}`);
    const tmpOut = path.join(os.tmpdir(), `sticker_out_${Date.now()}.webp`);
    fs.writeFileSync(tmpIn, inputBuffer);

    const vf = "scale='min(320,iw)':'min(320,ih)':force_original_aspect_ratio=decrease,fps=15,pad=320:320:-1:-1:color=white@0.0,format=rgba";
    const ffArgs = isImage 
      ? `-vcodec libwebp -vf "${vf}"`
      : `-vcodec libwebp -vf "${vf}" -loop 0 -ss 00:00:00 -t 00:00:05 -preset default -an -vsync 0`;

    await new Promise((resolve, reject) => {
      exec(`ffmpeg -i "${tmpIn}" ${ffArgs} "${tmpOut}" -y`, (err) => err ? reject(err) : resolve());
    });

    // Read the processed webp and apply correct metadata using wa-sticker-formatter
    const webpBuffer = fs.readFileSync(tmpOut);
    const finalSticker = await new Sticker(webpBuffer, {
      pack: ctx.config?.botName || '𝐀ꪝ𝛂͜η̽ 𝐌ᴅ࿐🌹',
      author: ctx.config?.poweredBy || '𝐏σєωяє∂ 𝐁у 𝐀ꪝ𝛂͜η̽ 𝐌ᴅ࿐🌷',
      type: StickerTypes.FULL,
      quality: 75
    }).toBuffer();

    await conn.sendMessage(ctx.jid, { sticker: finalSticker }, { quoted: ctx.msg });

    // Clean temporary files
    for (const f of [tmpIn, tmpOut]) {
      try { fs.unlinkSync(f); } catch {}
    }
  } catch (error) {
    console.error("STICKER ERROR:", error);
    await ctx.reply(`❌ Failed to make sticker: ${error.message}`);
  }
});

// 2. ATTP (Text to Animated Sticker) Command
cmd({
    pattern: "attp",
    alias: ["attptext", "textsticker", "namesticker", "stickername", "at", "att", "atp"],
    react: "✨",
    desc: "Convert text into animated sticker with metadata",
    category: "sticker",
    use: ".attp <text>",
    filename: __filename
},
async (conn, mek, m, ctx) => {
    try {
        const textArgs = ctx.args || (m.body ? m.body.trim().split(/\s+/).slice(1) : []);
        
        if (!textArgs || textArgs.length === 0) {
            return ctx.usage(
                "*🥺 APKO APKE NAME KA STICKER BANANA HAI*\n\n" +
                "*Use:* `.attp APKA NAME`\n\n" +
                "*Example:*\n`.attp Bilal`"
            );
        }

        await ctx.reply("*✨ APKA STICKER BAN RAHA HAI*\n*THORA SA INTAZAR KARE...☺️*");

        const text = encodeURIComponent(textArgs.join(" "));
        const apiUrl = `https://api-fix.onrender.com/api/maker/attp?text=${text}`;

        const gifBuffer = await fetchGif(apiUrl);

        if (!gifBuffer || gifBuffer.length === 0) {
            return ctx.reply("*❌ STICKER BANANE ME ERROR AYA: Empty buffer received.*");
        }

        const stickerFormatter = new Sticker(gifBuffer, {
            pack: ctx.config?.botName || '𝐀ꪝ𝛂͜η̽ 𝐌ᴅ࿐🌹',
            author: ctx.config?.poweredBy || '𝐏σєωяє∂ 𝐁у 𝐀ꪝ𝛂͜η̽ 𝐌ᴅ࿐🌷',
            type: 'animated',
            categories: ['✨', '🔥'],
            id: 'attp-sticker',
            quality: 50
        });

        const finalStickerBuffer = await stickerFormatter.toBuffer();

        await conn.sendMessage(
            ctx.jid,
            { sticker: finalStickerBuffer },
            { quoted: mek }
        );

    } catch (e) {
        console.error("ATTP ERROR:", e);
        await ctx.reply("*❌ STICKER BANANE ME ERROR AYA 🥺*");
    }
});

// 3. Take / Steal Sticker Command (Change Pack & Author Name)
cmd({
    pattern: "take",
    alias: ["steal", "wm"],
    react: "steal",
    desc: "Change sticker pack name and author",
    category: "sticker",
    use: ".take <packname> | <author> یا صرف نام",
    filename: __filename
},
async (conn, mek, m, ctx) => {
    try {
        const med = get(ctx);
        if (!med || med.type !== 'stickerMessage') {
            return ctx.usage("Kisi bhi sticker par reply kar ke `.take` likیں!");
        }

        const inputBuffer = await bufferOf(conn, med);
        const textArgs = ctx.args || (m.body ? m.body.trim().split(/\s+/).slice(1) : []);
        
        let customPack = ctx.config?.botName || '𝐀ꪝ𝛂͜η̽ 𝐌ᴅ࿐🌹';
        let customAuthor = ctx.config?.poweredBy || '𝐏σєωяє∂ 𝐁у 𝐀ꪝ𝛂͜η̽ 𝐌ᴅ࿐🌷';

        if (textArgs.length > 0) {
            const joinedText = textArgs.join(" ");
            if (joinedText.includes('|')) {
                const parts = joinedText.split('|');
                customPack = parts[0].trim() || customPack;
                customAuthor = parts[1].trim() || customAuthor;
            } else {
                customPack = joinedText;
                customAuthor = joinedText;
            }
        }

        const stickerFormatter = new Sticker(inputBuffer, {
            pack: customPack,
            author: customAuthor,
            type: StickerTypes.FULL,
            quality: 75
        });

        const finalStickerBuffer = await stickerFormatter.toBuffer();

        const visualSticker = embeddedSticker(med.message?.message);
        const soundNode = embeddedAudio(visualSticker);
        if (soundNode) {
            const audioMessage = { key: med.message.key, message: { audioMessage: soundNode } };
            const audioBuffer = await downloadMediaMessage(audioMessage, 'buffer', {}, { reuploadRequest: conn.updateMediaMessage });
            if (!audioBuffer?.length) throw new Error('Original sticker audio could not be downloaded; no silent sticker was sent.');
            const { sendAudioSticker } = require('./audio-sticker');
            await sendAudioSticker(conn, ctx.jid, finalStickerBuffer, audioBuffer,
                !!(visualSticker?.isAnimated || isAnimatedWebp(inputBuffer)));
            return;
        }

        await conn.sendMessage(
            ctx.jid,
            { sticker: finalStickerBuffer },
            { quoted: mek }
        );

    } catch (e) {
        console.error("TAKE ERROR:", e);
        await ctx.reply("*❌ Sticker ka watermark change karne me error aaya!*");
    }
});
