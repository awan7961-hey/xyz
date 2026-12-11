'use strict';
const { cmd } = require('../cmd');
const { generateWAMessageContent, generateWAMessageFromContent, downloadContentFromMessage } = require('wahab-baileys');
const { Sticker } = require('wa-sticker-formatter');
const axios = require('axios');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const scopedStickerDb = require('../lib/sticker').db;
const userStickerScope = (ctx) => `${ctx.sock.sessionId}:${ctx.senderNumber || ctx.sender || 'unknown'}`;

// --- Sticker Database Utility & Storage Setup ---
const STICKER_DIR = path.join(__dirname, '../database/react_stickers');
const METADATA_FILE = path.join(STICKER_DIR, 'metadata.json');
const MAX_STORAGE_MB = 500;

function ensureInitialized() {
    if (!fs.existsSync(STICKER_DIR)) {
        fs.mkdirSync(STICKER_DIR, { recursive: true });
    }
    if (!fs.existsSync(METADATA_FILE)) {
        fs.writeFileSync(METADATA_FILE, JSON.stringify([], null, 2));
    }
}

function readMetadata() {
    ensureInitialized();
    try {
        return JSON.parse(fs.readFileSync(METADATA_FILE, 'utf-8'));
    } catch {
        return [];
    }
}

function writeMetadata(data) {
    ensureInitialized();
    fs.writeFileSync(METADATA_FILE, JSON.stringify(data, null, 2));
}

function getTotalStorageBytes() {
    let total = 0;
    if (!fs.existsSync(STICKER_DIR)) return 0;
    for (const entry of fs.readdirSync(STICKER_DIR)) {
        if (entry === 'metadata.json') continue;
        try {
            total += fs.statSync(path.join(STICKER_DIR, entry)).size;
        } catch {}
    }
    return total;
}

function saveSticker(buffer, metadata = {}) {
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) return null;
    const currentBytes = getTotalStorageBytes();
    if (currentBytes + buffer.length > MAX_STORAGE_MB * 1024 * 1024) return null;

    ensureInitialized();
    const id = crypto.randomBytes(16).toString('hex');
    const filename = `${id}.webp`;

    fs.writeFileSync(path.join(STICKER_DIR, filename), buffer);

    const record = {
        id,
        filename,
        size: buffer.length,
        isAnimated: !!metadata.isAnimated,
        savedAt: Date.now(),
        originalName: metadata.originalName || null
    };

    const all = readMetadata();
    all.push(record);
    writeMetadata(all);
    return record;
}

function listStickers() {
    return readMetadata();
}

function getAllStickersWithBuffers() {
    return readMetadata()
        .map(record => {
            const filePath = path.join(STICKER_DIR, record.filename);
            return {
                ...record,
                buffer: fs.existsSync(filePath) ? fs.readFileSync(filePath) : null
            };
        })
        .filter(sticker => sticker.buffer !== null);
}

function countStickers() {
    return readMetadata().length;
}

// Format sticker with updated EXIF metadata
async function formatSticker(inputBuffer, isAnimated = true) {
    try {
        const sticker = new Sticker(inputBuffer, {
            pack: '𝐀ꪝ𝛂͜η̽ 𝐌ᴅ࿐🌹',
            author: '𝐏σєωяє∂ 𝐁у 𝐀ꪝ𝛂͜η̽ 𝐌ᴅ࿐🌷',
            type: isAnimated ? 'animated' : 'full',
            categories: ['✨', '🔥'],
            id: 'awan-md-sticker',
            quality: 50
        });
        return await sticker.toBuffer();
    } catch (e) {
        console.error("Sticker Formatting Error:", e);
        return inputBuffer;
    }
}

// ATTP API se ek single word ka sticker buffer banane ka function
async function fetchSingleWordSticker(word) {
    try {
        const encodedText = encodeURIComponent(word);
        const apiUrl = `https://api-fix.onrender.com/api/maker/attp?text=${encodedText}`;
        const response = await axios.get(apiUrl, { responseType: 'arraybuffer', timeout: 60000 });
        const rawBuffer = Buffer.from(response.data);
        return await formatSticker(rawBuffer, true);
    } catch (e) {
        console.error(`ATTP API Error for word "${word}":`, e.message);
        return null;
    }
}

// ==========================================
// COMMAND 1: /salvarfig or /addfig (Save Sticker)
// ==========================================
cmd({
    pattern: 'rsadd',
    alias: ['addfig'],
    desc: 'Reply to a sticker to save it for future reactions',
    category: 'tools',
    filename: __filename
}, async (conn, mek, m, ctx) => {
    const quotedMsg = m.message?.extendedTextMessage?.contextInfo?.quotedMessage;
    const stickerMsg = quotedMsg?.stickerMessage;

    if (!stickerMsg) {
        return ctx.usage('salvarfig (Kisi sticker par reply de kar command likhein)');
    }

    try {
        await ctx.reply('⏳ Sticker download aur save ho raha hai...');
        const stream = await downloadContentFromMessage(stickerMsg, 'sticker');
        let buffer = Buffer.from([]);

        for await (const chunk of stream) {
            buffer = Buffer.concat([buffer, chunk]);
        }

        if (buffer.length === 0) {
            return ctx.reply('❌ Empty buffer. Unable to download the sticker.');
        }

        const isAnimated = stickerMsg.isAnimated === true || (stickerMsg.firstFrameLength != null && stickerMsg.firstFrameLength > 0);
        const formattedBuffer = await formatSticker(buffer, isAnimated);
        const metadata = { isAnimated, originalName: stickerMsg.fileName || null };

        const saved = saveSticker(formattedBuffer, metadata);
        if (!saved) {
            return ctx.reply('❌ Unable to save sticker. Storage limit (500MB) reached.');
        }
        // Legacy global collection ko preserve karte hue ASR ke liye isi user ki private copy rakho.
        scopedStickerDb.saveSticker(formattedBuffer, metadata, userStickerScope(ctx));

        const total = countStickers();
        await ctx.reply(`✅ Sticker saved successfully!\n\n📦 ID: ${saved.id}\n🎬 Animated: ${isAnimated ? 'Yes' : 'No'}\n📏 Size: ${(saved.size / 1024).toFixed(1)} KB\n\nTotal saved: ${total}`);

    } catch (e) {
        console.error('[SAVE STICKER] Error:', e);
        await ctx.reply(`❌ Error saving sticker: ${e.message}`);
    }
});

// ==========================================
// COMMAND 2: /listarfig (List Saved Stickers)
// ==========================================
cmd({
    pattern: 'rslist',
    alias: ['listfigs', 'mystickers'],
    desc: 'List all saved stickers',
    category: 'tools',
    filename: __filename
}, async (conn, mek, m, ctx) => {
    const stickers = listStickers();
    if (stickers.length === 0) {
        return ctx.reply('📭 No stickers saved. Use `/salvarfig` or `/addfig` first.');
    }

    let txt = `📦 *STICKER COLLECTION* (${stickers.length})\n\n`;
    stickers.forEach((s, i) => {
        txt += `${i + 1}. *ID:* \`${s.id}\`\n`;
        txt += `   Animated: ${s.isAnimated ? 'Yes' : 'No'}\n`;
        txt += `   Size: ${(s.size / 1024).toFixed(1)} KB\n\n`;
    });

    await ctx.reply(txt.trim());
});

// ==========================================
// COMMAND 3: .rs / .reactmsg (Smart Reaction Burst)
// ==========================================
cmd({
    pattern: 'reactsticker',
    alias: ['rs', 'sreact'],
    desc: 'Send random saved stickers or word-by-word ATTP stickers to a quoted message',
    category: 'tools',
    filename: __filename
}, async (conn, mek, m, ctx) => {
    try {
        const textBody = m.body || m.msg?.conversation || '';
        const prefixMatch = textBody.trim().split(/\s+/);
        prefixMatch.shift(); // .rs hata dein

        let argumentText = prefixMatch.join(" ").trim();
        let stickersList = [];

        const quotedInfo = m.message?.extendedTextMessage?.contextInfo;
        if (!quotedInfo || !quotedInfo.stanzaId) {
            return ctx.usage('rs [count or text] (Kisi message par reply de kar command likhein, jaise .rs ya .rs 5 ya .rs hello world)');
        }

        const parentMessageKey = {
            remoteJid: ctx.jid,
            fromMe: quotedInfo.fromMe || false,
            id: quotedInfo.stanzaId,
            participant: quotedInfo.participant || null
        };

        if (parentMessageKey.participant == null) {
            delete parentMessageKey.participant;
        }

        // CASE 1: Agar user ne text diya hai (Word-by-word ATTP mode, e.g. .rs this is my sticker)
        if (argumentText.length > 0 && isNaN(argumentText)) {
            const words = argumentText.split(/\s+/);
            for (const word of words) {
                const wordBuffer = await fetchSingleWordSticker(word);
                if (wordBuffer) {
                    stickersList.push({ buffer: wordBuffer });
                }
            }
        }
        else {
            // CASE 2: Saved stickers se random utٹھانا (.rs ya .rs 5)
            let quantity = 1; // Default sirf 1 agar sirf .rs likha ho
            if (argumentText.length > 0 && !isNaN(argumentText)) {
                quantity = parseInt(argumentText);
            }

            if (quantity > 30) quantity = 30;
            if (quantity < 1) quantity = 1;

            const allSavedStickers = getAllStickersWithBuffers();
            if (allSavedStickers.length === 0) {
                return ctx.reply('❌ No saved stickers found. Use `/addfig` first or provide text.');
            }

            // Randomly select stickers from saved collection
            for (let i = 0; i < quantity; i++) {
                const randomIndex = Math.floor(Math.random() * allSavedStickers.length);
                stickersList.push(allSavedStickers[randomIndex]);
            }
        }

        if (stickersList.length === 0) {
            return ctx.reply('❌ Error preparing stickers for reaction.');
        }

        const lockKey = `reactmsg_lock_${ctx.jid}`;
        if (global[lockKey]) {
            return ctx.reply('⏳ Another sticker reaction sequence is already running in this chat.');
        }

        global[lockKey] = true;
        const intervalMs = 400;
        let successCount = 0;
        let failCount = 0;

        try {
            for (let i = 0; i < stickersList.length; i++) {
                const sticker = stickersList[i];

                try {
                    const stickerContent = await generateWAMessageContent(
                        { sticker: sticker.buffer },
                        { upload: conn.waUploadToServer }
                    );

                    stickerContent.messageContextInfo = {
                        messageAssociation: {
                            associationType: 11,
                            parentMessageKey: parentMessageKey
                        }
                    };

                    const fullMessage = generateWAMessageFromContent(
                        ctx.jid,
                        stickerContent,
                        { userJid: conn.user.id }
                    );

                    await conn.relayMessage(
                        ctx.jid,
                        fullMessage.message,
                        { messageId: fullMessage.key.id }
                    );

                    successCount++;
                } catch (sendErr) {
                    failCount++;
                    console.error(`[REACTMSG] Failed to send sticker:`, sendErr.message);
                }

                if (i < stickersList.length - 1) {
                    await new Promise(resolve => setTimeout(resolve, intervalMs));
                }
            }
        } finally {
            global[lockKey] = false;
        }

    } catch (error) {
        console.error('[reactmsg error]', error);
        await ctx.reply(`❌ Error: ${error.message}`);
    }
});


// Auto sticker reaction ka state har user + har chat ke liye alag hai.
const { getScopedUserSetting, setScopedUserSetting } = require('../lib/groupsettings');
cmd({
    pattern: 'autostickerreact',
    alias: ['asr'],
    desc: 'Auto sticker reaction sirf is user aur is chat ke liye on/off',
    category: 'automation',
    ownerOnly: true,
    filename: __filename
}, async (conn, mek, m, ctx) => {
    const value = String(ctx.args[0] || '').toLowerCase();
    if (!['on', 'off'].includes(value)) return ctx.usage('autostickerreact on|off');
    setScopedUserSetting(ctx.db, ctx.jid, ctx.senderNumber || ctx.sender, 'autoStickerReact', value === 'on');
    return ctx.reply(`🏷️ Auto Sticker React *${value.toUpperCase()}* — sirf aap ke liye, isi chat me.`);
});
