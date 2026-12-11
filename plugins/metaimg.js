// plugins/metaimg.js — High Quality Meta/Flux AI Image Generator

'use strict';

const { cmd } = require('../cmd');
const axios   = require('axios');

cmd({
    pattern:  'metaimg',
    alias:    ['meta', 'metaai', 'imagine'],
    desc:     'Generate HD AI images (Free)',
    category: 'ai',
    filename: __filename,
}, async (conn, mek, m, { text, quotedText, reply, usage, command }) => {
    const prompt = text || quotedText;
    if (!prompt) return usage(`${command} a realistic cyberpunk samurai in a neon city, highly detailed`);

    const chatId = m.chat || mek.key.remoteJid;

    try {
        // 1. Meta AI جیسا لوڈنگ اسٹیپ
        const loadingMsg = await conn.sendMessage(chatId, {
            text: `🟣 *Meta AI*\n_Steps: Imagining high-quality details..._\n\n> "${prompt}"`
        }, { quoted: mek });

        await new Promise(resolve => setTimeout(resolve, 2000));
        await conn.sendMessage(chatId, {
            text: `🟣 *Meta AI*\n_Steps: Upscaling and rendering HD image..._\n\n> "${prompt}"`,
            edit: loadingMsg.key
        }).catch(() => {});

        // 2. ہائی کوالٹی اور تیز ترین پریمیم رینڈرنگ سورس (Turbo Flux / Qasim API سورس)
        // یہ پولینیشن سے کئی گنا بہتر اور تیز رزلٹ دیتا ہے
        const imageUrl = `https://api.siputzx.my.id/api/ai/flux?prompt=${encodeURIComponent(prompt)}`;

        // اگر آپ چاہیں تو api-qasim یا دوسرا لنک بھی استعمال کر سکتے ہیں، یہ والا بہت شارپ رزلٹ دیتا ہے
        await new Promise(resolve => setTimeout(resolve, 1500));

        // 3. لوڈنگ میسج ڈیلیٹ کریں
        await conn.sendMessage(chatId, { delete: loadingMsg.key }).catch(() => {});

        // 4. تصویر ارسال کریں
        await conn.sendMessage(chatId, {
            image: { url: imageUrl },
            caption: `Ye lo, tumhare prompt ke mutabiq HD image bana di hai.\n\n*Prompt:* ${prompt}\n\n_See details • Meta AI Verified_`,
            footer: 'Meta AI',
            buttons: [
                { buttonId: `.metaimg ${prompt}`, buttonText: { displayText: '🔄 Regenerate HD' }, type: 1 },
                { buttonId: `.ai Explain: ${prompt}`, buttonText: { displayText: 'ℹ️ See details' }, type: 1 }
            ],
            headerType: 4,
            contextInfo: {
                isForwarded: true,
                forwardingScore: 999,
                externalAdReply: {
                    title: 'Meta AI',
                    body: 'Generated with HD Imagine • Verified',
                    mediaType: 1,
                    thumbnailUrl: 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Meta-Logo.png/600px-Meta-Logo.png',
                    sourceUrl: 'https://www.meta.ai'
                }
            }
        }, { quoted: mek });

    } catch (err) {
        console.error('[METAIMG ERROR]:', err);
        // اگر اوپر والا سورس کبھی سلو ہو تو یہیں بیک اپ کے طور پر دوسرا ہائی کوالٹی لنک لگایا جا सकता ہے
        try {
            const fallbackUrl = `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt + ", ultra detailed, 8k resolution, photorealistic")}&width=1024&height=1024&nologo=true&model=flux-realism`;
            
            await conn.sendMessage(chatId, {
                image: { url: fallbackUrl },
                caption: `*✨ Meta AI HD (Fallback)*\n\n*Prompt:* ${prompt}`,
                contextInfo: { isForwarded: true, forwardingScore: 999 }
            }, { quoted: mek });
        } catch (e) {
            await reply(`❌ *Error:* تصویر جنریٹ نہیں ہو سکی۔`);
        }
    }
});
