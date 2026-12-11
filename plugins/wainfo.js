'use strict';

const { cmd } = require('../cmd');

cmd({
    pattern:  'wainfo',
    alias:    ['getpp', 'getwa', 'whois'],
    desc:     'Fetch complete WhatsApp user & business profile info',
    category: 'tools',
    react:    '🔍',
    filename: __filename,
}, async (conn, mek, m, { reply, q, from }) => {
    try {
        let targetJid = null;

        // 1. Check quoted/replied message sender
        const quotedSender = m.quoted ? (m.quoted.sender || m.quoted.participant) : null;
        if (quotedSender) {
            targetJid = quotedSender;
        } 
        // 2. Check mentioned user
        else if (m.mentionedJid && m.mentionedJid[0]) {
            targetJid = m.mentionedJid[0];
        } 
        // 3. Check provided number in query
        else if (q) {
            const cleanNum = q.replace(/\D/g, '');
            if (cleanNum.length >= 7) {
                targetJid = `${cleanNum}@s.whatsapp.net`;
            }
        }

        if (!targetJid) {
            return reply(
                '❌ Please reply to a message, mention a user, or provide a phone number!\n\n' +
                '*Examples:*\n' +
                '• `.wainfo 923001234567`\n' +
                '• `.wainfo @user`\n' +
                '• Reply to any message with `.wainfo`'
            );
        }

        // Normalize JID format
        if (!targetJid.includes('@')) {
            targetJid = `${targetJid}@s.whatsapp.net`;
        }

        // 4. Verify WhatsApp existence & resolve exact JID
        let jid = targetJid;
        let isRegistered = true;
        try {
            if (typeof conn.onWhatsApp === 'function') {
                const waCheck = await conn.onWhatsApp(targetJid);
                if (waCheck && waCheck[0]) {
                    isRegistered = waCheck[0].exists;
                    if (waCheck[0].jid) jid = waCheck[0].jid;
                }
            }
        } catch (e) {
            // Fallback to targetJid if onWhatsApp fails
        }

        if (!isRegistered) {
            return reply('❌ This number is not registered on WhatsApp.');
        }

        // 5. Fetch Profile Picture (Full HD with preview fallback)
        let ppUrl = null;
        try {
            ppUrl = await conn.profilePictureUrl(jid, 'image');
        } catch {
            try {
                ppUrl = await conn.profilePictureUrl(jid, 'preview');
            } catch {
                ppUrl = null;
            }
        }

        // 6. Fetch About / Status (Handles both array and object formats in Baileys)
        let statusText = 'Private / Not Set';
        let statusDate = '';
        try {
            if (typeof conn.fetchStatus === 'function') {
                const statusRes = await conn.fetchStatus(jid);
                const statusObj = Array.isArray(statusRes) ? statusRes[0]?.status || statusRes[0] : statusRes;
                
                if (statusObj && typeof statusObj.status === 'string' && statusObj.status.trim()) {
                    statusText = statusObj.status.trim();
                    if (statusObj.setAt) {
                        const dateObj = new Date(statusObj.setAt);
                        if (!isNaN(dateObj.getTime())) {
                            statusDate = ` _(${dateObj.toLocaleDateString()})_`;
                        }
                    }
                }
            }
        } catch {
            statusText = 'Private / Hidden';
        }

        // 7. Fetch Full Business Profile Details
        let businessInfo = null;
        try {
            if (typeof conn.getBusinessProfile === 'function') {
                businessInfo = await conn.getBusinessProfile(jid);
            }
        } catch {
            businessInfo = null;
        }

        // Check if cover photo URL exists in business metadata (if supported by socket version)
        const coverUrl = businessInfo?.cover_photo?.url || businessInfo?.coverPhoto || null;

        // 8. Format Complete Profile Information
        const displayNum = jid.split('@')[0];
        const pushName = (conn.contacts && conn.contacts[jid]?.name) || (conn.contacts && conn.contacts[jid]?.notify) || '';

        let caption = `*🔍 WHATSAPP PROFILE DETAILS*\n\n`;
        if (pushName) caption += `*👤 Name:* ${pushName}\n`;
        caption += `*📞 Number:* +${displayNum}\n`;
        caption += `*💬 About:* ${statusText}${statusDate}\n`;
        caption += `*🏢 Account Type:* ${businessInfo ? 'WhatsApp Business ✅' : 'Personal Account'}\n`;

        if (businessInfo && typeof businessInfo === 'object') {
            caption += `\n*━━━ 💼 BUSINESS DETAILS ━━━*\n`;
            if (businessInfo.description) {
                caption += `*📝 Description:*\n${businessInfo.description}\n\n`;
            }
            if (businessInfo.category) {
                caption += `*🏷️ Category:* ${businessInfo.category}\n`;
            }
            if (businessInfo.email) {
                caption += `*📧 Email:* ${businessInfo.email}\n`;
            }
            if (businessInfo.address) {
                caption += `*📍 Address:* ${businessInfo.address}\n`;
            }
            // Handle websites array or single string
            if (Array.isArray(businessInfo.website) && businessInfo.website.length > 0) {
                caption += `*🌐 Websites / Links:*\n${businessInfo.website.map(w => `  • ${w}`).join('\n')}\n`;
            } else if (typeof businessInfo.website === 'string' && businessInfo.website) {
                caption += `*🌐 Website:* ${businessInfo.website}\n`;
            }
        }

        caption += `\n*🔗 Direct Link:* https://wa.me/${displayNum}`;
        caption += `\n*🆔 JID:* \`${jid}\``;

        // 9. Send Profile Picture & Full Details
        if (ppUrl) {
            await conn.sendMessage(from, {
                image: { url: ppUrl },
                caption: caption,
                mentions: [jid],
            }, { quoted: mek });
        } else {
            await conn.sendMessage(from, {
                text: caption + '\n\n_⚠️ Profile picture is hidden or not set._',
                mentions: [jid],
            }, { quoted: mek });
        }

        // Send cover photo separately if available
        if (coverUrl) {
            await conn.sendMessage(from, {
                image: { url: coverUrl },
                caption: `*🖼️ Business Cover Photo* (+${displayNum})`,
            }, { quoted: mek });
        }

    } catch (err) {
        console.error('[wainfo error]:', err);
        await reply(`❌ Error fetching profile: ${err.message || 'Unknown error'}`);
    }
});
