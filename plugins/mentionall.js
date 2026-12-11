'use strict';

const { cmd } = require('../cmd');
const { proto, generateWAMessageFromContent } = require('wahab-baileys');

cmd({
    pattern: 'mentionall',
    alias: ['all', 'gc_tagall'],
    desc: 'Mention everyone in a group',
    category: 'group',
    react: '📢',
    filename: __filename
}, async (sock, mek, m, { from, isGroup, isAdmins, isOwner, q, reply }) => {
    
    if (!isGroup) {
        return reply('❌ This command only works in groups.');
    }
    
    if (!isAdmins && !isOwner) {
        return reply('❌ Only group admins or the bot owner can use this command.');
    }

    try {
        const meta = await sock.groupMetadata(from);
        const participants = (meta.participants || []).map(p => p.id).filter(Boolean);
        
        if (!participants.length) {
            return reply('⚠️ No participants found.');
        }

        // Text jo command ke baad likha gaya (e.g. "hello everyone")
        const text = (q && q.trim()) || '📢 Attention everyone!';

        // Purane message (command wale) ko edit karke naya text + mentions bhejna
        const editPayload = proto.Message.fromObject({
            extendedTextMessage: {
                text: `@${from} ${text}`,
                previewType: 0,
                contextInfo: {
                    mentionedJid: participants,
                    groupMentions: [{
                        groupJid: from,
                        groupSubject: text
                    }]
                }
            }
        });

        const out = generateWAMessageFromContent(from, editPayload, { userJid: sock.user?.id });

        // ✅ Yahan edit hota hai — wahi message update hoke jata hai
        await sock.relayMessage(from, out.message, {
            messageId: mek.key.id,          // command message ki id
            participant: mek.key.participant // group me sender
        });

    } catch (e) {
        console.error('[mentionall error]:', e);
        return reply(`❌ Failed to mention everyone: ${e.message}`);
    }
});
