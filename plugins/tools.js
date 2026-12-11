// plugins/tools.js — Cute tools (sticker, toimg, tinyurl)

'use strict';

const { cmd } = require('../cmd');
const sharp = require('sharp');
const axios = require('axios');
const { downloadMediaMessage } = require('wahab-baileys');

cmd({
    pattern:  'toimg',
    alias:    ['toimage'],
    desc:     'Convert sticker to image',
    category: 'tools',
    filename: __filename,
}, async (conn, mek, m, { sock, media, sendImage, usage }) => {
    const med = media();
    if (!med || med.type !== 'stickerMessage') return usage('toimg  (kisi sticker par reply karke)');

    const buffer = await downloadMediaMessage(med.message, 'buffer', {}, { reuploadRequest: sock.updateMediaMessage });
    await sendImage(await sharp(buffer).png().toBuffer(), '🖼️ Sticker → Image');
});

cmd({
    pattern:  'tinyurl',
    desc:     'Shorten a link',
    category: 'tools',
    filename: __filename,
}, async (conn, mek, m, { text, quotedText, reply, usage }) => {
    const url = String(text || quotedText || '').trim();
    let parsed;
    try { parsed = new URL(url); } catch { return usage('tinyurl https://example.com/very/long/link'); }
    if (!['http:', 'https:'].includes(parsed.protocol) || !parsed.hostname) {
        return usage('tinyurl https://example.com/very/long/link');
    }
    try {
        const { data } = await axios.get('https://tinyurl.com/api-create.php', { params: { url: parsed.href }, timeout: 20000 });
        const shortUrl = String(data || '').trim();
        if (!/^https?:\/\/\S+$/i.test(shortUrl)) throw new Error('Shortener returned an invalid link');
        await reply(`🔗 *Short Link*\n\n${shortUrl}`);
    } catch (error) {
        console.error('[tinyurl]', error.message);
        await reply('❌ Link short nahi ho saka. URL check karke baad mein try karein.');
    }
});
