// 𝐏σєωяє∂ 𝐁y 𝐀ꪝ𝛂͜η̽ 𝐌ᴅ࿐🌷
'use strict';

const { cmd } = require('../cmd');
const { generateWAMessageFromContent, proto } = require('wahab-baileys');

// ── Groups Fetch Helper ──
async function fetchUserGroups(sock) {
    let rawMap = {};
    try {
        if (typeof sock.groupFetchAllParticipating === 'function') {
            rawMap = await sock.groupFetchAllParticipating();
        }
    } catch { }
    
    if (!rawMap || !Object.keys(rawMap).length) {
        if (sock?.chats) {
            for (const [jid, chat] of Object.entries(sock.chats)) {
                if (jid.endsWith('@g.us')) {
                    rawMap[jid] = { id: jid, subject: chat.name || chat.subject || jid };
                }
            }
        }
    }

    const entries = Object.values(rawMap || {});
    entries.sort((a, b) => (a.subject || a.id || '').toLowerCase().localeCompare((b.subject || b.id || '').toLowerCase()));
    
    return entries.map((g, i) => ({ 
        index: i + 1, 
        jid: g.id, 
        name: g.subject || g.id.replace(/@g\.us$/, '') 
    }));
}

// ── View Once Text Sender Helper ──
async function sendViewOnceText(conn, jid, textContent, quotedMsg) {
    const payloadObject = {
        extendedTextMessage: {
            text: textContent,
            viewOnce: true,
            contextInfo: {
                mentionedJid: [],
                groupMentions: []
            }
        }
    };

    const extractedPayload = proto.Message.fromObject(payloadObject);
    const generatedMessage = generateWAMessageFromContent(jid, extractedPayload, { userJid: conn.user.id });

    await conn.relayMessage(jid, generatedMessage.message, {
        messageId: generatedMessage.key.id,
        ...(quotedMsg ? { quoted: quotedMsg } : {})
    });
}

cmd({ 
    pattern: 'vvt', 
    alias: ['viewoncetext', 'vwt'], 
    desc: 'Send View Once Text in groups or via DM with comma index/number support', 
    category: 'tools', 
    filename: __filename 
}, async (conn, mek, m, ctx) => {
    try {
        const from = ctx.jid;
        const rawText = ctx.text.trim();

        if (!rawText) {
            return ctx.usage('vvt [Your Text] OR vvt [Your Text], [Group Number / JID]');
        }

        // 1. Agar command Group mein di gayi hai (@g.us)
        if (from.endsWith('@g.us')) {
            await sendViewOnceText(conn, from, rawText, ctx.msg);
            try { await conn.sendMessage(from, { delete: ctx.msg.key }); } catch (e) {}
            return;
        } 

        // 2. Agar command DM (Inbox) mein di gayi hai
        else {
            const groups = await fetchUserGroups(conn);

            // Check agar user ne comma (,) ke sath target diya ho (e.g. .vvt Hello, 1)
            if (rawText.includes(',')) {
                const lastCommaIndex = rawText.lastIndexOf(',');
                const textContent = rawText.slice(0, lastCommaIndex).trim();
                const targetPart = rawText.slice(lastCommaIndex + 1).trim();

                if (!textContent) {
                    return await ctx.reply('❌ Baraye meharbani text bhi likhein. Misal: `.vvt Hello, 1`');
                }

                let targetJid = '';

                // Agar target ek number index hai (jaise 1, 2, 3...)
                if (/^\d+$/.test(targetPart) && targetPart.length < 5) {
                    const idx = parseInt(targetPart, 10) - 1;
                    if (groups[idx]) {
                        targetJid = groups[idx].jid;
                    } else {
                        return await ctx.reply('❌ Diye gaye number ka koi group موجود nahi hai. Sahi list dekhne ke liye sirf `.vvt` likhein.');
                    }
                } 
                // Agar target ek direct phone number hai (jaise 923xxxxxxxxx)
                else {
                    targetJid = targetPart.includes('@s.whatsapp.net') ? targetPart : `${targetPart.replace(/\D/g, '')}@s.whatsapp.net`;
                }

                await sendViewOnceText(conn, targetJid, textContent, ctx.msg);
                return await ctx.reply(`✅ View Once Text successfully target par send ho gaya!`);
            }

            // Agar user ne sirf text diya hai aur koi comma nahi lagaya, toh groups ki list show kar dein
            if (groups.length === 0) {
                return await ctx.reply('❌ Koi active groups nahi mile!');
            }

            let responseText = `👁️ *VIEW ONCE TEXT (VVT)*\n\nApne kisi group ya number par bhejne ka tarika:\n`;
            responseText += `_.vvt [Aapka Text], [Group Number / JID]_\n\n*Aapke Available Groups:* \n\n`;

            groups.forEach((g) => {
                responseText += `${g.index}. ${g.name}\n`;
            });

            responseText += `\n*Misal ke tor par:* \n\`.vvt Hello dosto, 1\``;

            return await ctx.reply(responseText);
        }

    } catch (e) {
        console.error('[vvt error]', e);
        await ctx.reply(`❌ Error: ${e.message}`);
    }
});
