const { cmd, autoDeleteCard } = require('../cmd');
const { randomBytes } = require('crypto');

cmd({
    pattern: 'htmlcard',
    alias: ['richcard', 'card'],
    desc: 'Send HTML rich cards (AWAN-MD Brand)',
    category: 'tools',
    react: '🎨',
    filename: __filename,
}, async (conn, mek, m, ctx) => {
    const { reply, from, q, botName, config } = ctx; // Using your bot's framework context

    // Default HTML if no text is provided, branded for AWAN-MD
    const htmlContent = q || `
    <html>
        <body style="background-color: #111; color: white; font-family: sans-serif; text-align: center; padding: 20px;">
            <h1 style="color: #00ffcc;">AWAN MD</h1>
            ${config?.footer ? `<p style="font-size: 18px;">${config.footer}</p>` : ''}
            <hr style="border-color: #333;">
            <p>This is a rich HTML card sent directly from your bot.</p>
            <button style="background: #00ffcc; color: #000; padding: 10px 20px; border: none; border-radius: 5px; font-weight: bold;">Click Me</button>
        </body>
    </html>`;

    try {
        // 1. Generate Random Message ID (as per WhatsApp bot standard)
        const msgId = '3EB0' + randomBytes(18).toString('hex').toUpperCase();

        // 2. Prepare the Payload
        const payload = {
            messageContextInfo: {
                deviceListMetadata: {},
                deviceListMetadataVersion: 2,
                botMetadata: {
                    messageDisclaimerText: 'AWAN-MD Bot',
                    botResponseId: randomBytes(16).toString('hex'),
                    verificationMetadata: {
                        proofs: [{
                            version: 1, useCase: 1,
                            // NIXEL Signature (Keep this safe, update if blocked)
                            signature: 'TklYRUwuTWVzc2FnZUJ1aWxkZXJWNC43LVZlcmlmaWNhdGlvblNpZ25hdHVyZS4uLg==',
                            certificateChain: ['TklYRUwuTWVzc2FnZUJ1aWxkZXJWNC43LUNlcnRpZmljYXRlQ2hhaW4uLi4=']
                        }]
                    }
                }
            },
            botForwardedMessage: {
                message: {
                    richResponseMessage: {
                        messageType: 1,
                        submessages: [{ messageType: 2, messageText: 'AWAN-MD System' }],
                        unifiedResponse: {
                            data: Buffer.from(JSON.stringify({
                                response_id: Date.now().toString(36) + Math.random().toString(36).slice(2),
                                sections: [{
                                    view_model: {
                                        primitive: {
                                            __typename: 'GenAIaeacdsnwHtmlPrimitive',
                                            payload: htmlContent,
                                            trusted_sources: ['nixel.dev', 'zahid-techx.com'] // Add your domains here
                                        },
                                        __typename: 'GenAISingleLayoutViewModel'
                                    }
                                }]
                            })).toString('base64')
                        },
                        contextInfo: {
                            forwardingScore: 1, isForwarded: true,
                            forwardedAiBotMessageInfo: { botJid: '867051314767696@bot' },
                            forwardOrigin: 4
                        }
                    }
                }
            }
        };

        // 3. Send the Card using relayMessage (CRITICAL: sendMessage won't work here)
        await conn.relayMessage(from, payload, { messageId: msgId });

        // 4. The Magic Edit (Bypasses the "Download" prompt)
        const editId = '3EB0' + randomBytes(18).toString('hex').toUpperCase();
        await conn.relayMessage(from, {
            botForwardedMessage: {
                message: {
                    protocolMessage: {
                        key: { remoteJid: from, fromMe: true, id: msgId },
                        type: 14,
                        editedMessage: payload
                    }
                }
            }
        }, { messageId: editId });
        autoDeleteCard(conn, from, msgId);   // 25 minute baad card khud delete

        // React to show success
        await conn.sendMessage(from, { react: { text: '✅', key: mek.key } });

    } catch (error) {
        console.error('HTML Card Error:', error);
        await reply(`❌ *Error:* HTML Card send nahi ho saka.\n\n_Reason: ${error.message}_`);
    }
});
