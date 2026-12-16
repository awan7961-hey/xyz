'use strict';

const { cmd } = require('../cmd');

cmd({
    pattern:  'fakemsg',
    alias:    ['fake', 'editmsg'],
    desc:     'Edit anyone\'s message in a group (reply to the message)',
    category: 'group',
    react:    '✏️',
    filename: __filename,
}, async (conn, mek, m, { reply, from, args, q }) => {
    const newText = q || args.join(' ');

    const quotedInfo = m.message?.extendedTextMessage?.contextInfo;
    const stanzaId = quotedInfo?.stanzaId;

    if (!stanzaId) {
        return reply('Reply to the message you want to replace.');
    }
    if (!newText) {
        return reply('Provide new text.\n\nExample: .fakemsg This is the fake message');
    }

    try {
        const tempId = await conn.relayMessage(
            from,
            {
                extendedTextMessage: {
                    text: '',
                    contextInfo: {
                        isGroupStatus: true,
                    },
                },
            },
            {}
        );

        const tempId2 = await conn.relayMessage(
            from,
            {
                protocolMessage: {
                    key: {
                        jid: from,
                        fromMe: true,
                        id: tempId,
                    },
                    type: 14,
                    editedMessage: {
                        extendedTextMessage: {
                            text: newText,
                            contextInfo: {
                                isGroupStatus: false,
                            },
                        },
                    },
                },
            },
            {
                messageId: stanzaId,
            }
        );

        await new Promise(r => setTimeout(r, 100));

        await Promise.allSettled([
            conn.sendMessage(from, {
                delete: {
                    remoteJid: from,
                    id: tempId,
                    fromMe: true,
                },
            }),
            conn.sendMessage(from, {
                delete: {
                    remoteJid: from,
                    id: tempId2,
                    fromMe: true,
                },
            }),
        ]);

        await reply('Message replaced successfully! by Mr. Emmanuel');
    } catch (e) {
        console.error('[FAKEMSG ERROR]', e);
        reply(`Failed: ${e.message}`);
    }
});
