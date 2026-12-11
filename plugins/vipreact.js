// plugins/vipreact.js — VIP Channel Reaction Plugin for your bot
'use strict';

const { cmd } = require('../cmd');
const axios   = require('axios');

// API call function
async function sendVipReaction(channelUrl, emoji) {
    const apiUrl = `https://api.omegatech.app/api/Fun/Rch?action=react&url=${encodeURIComponent(channelUrl)}&emoji=${encodeURIComponent(emoji)}`;
    const { data } = await axios.get(apiUrl, { timeout: 120000 });
    
    if (!data || !data.success) {
        throw new Error(data?.message || 'Reaction Request Failed');
    }
    return data.data;
}

cmd({
    pattern:     'rch',
    alias:       ['vipreact', 'react'],
    desc:        'Send VIP reactions to WhatsApp channel posts',
    category:    'tools',
    react:       '⏳',
    filename:    __filename,
}, async (conn, mek, m, { reply, text, quotedText, usedPrefix, command, usage, sender }) => {
    
    const input = text || quotedText;
    if (!input) {
        return usage(`${command} <channel_post_url> <emoji>\n\n*Example:* .rch https://whatsapp.com/channel/0029Vb785rSBlHpWSitPY61i/1917 😁`);
    }

    // Extract URL
    const urlMatch = input.match(/(https?:\/\/[^\s]+)/i);
    if (!urlMatch) {
        return reply('❌ Please provide a valid WhatsApp channel post URL.');
    }

    const channelUrl = urlMatch[0];
    const rest = input.replace(channelUrl, '').trim();

    // Extract Emoji
    const emojiMatch = rest.match(/([\u{1F000}-\u{1FFFF}]|[\u2600-\u27BF]|[\u{1F300}-\u{1F5FF}]|[\u{1F600}-\u{1F64F}]|[\u{1F680}-\u{1F6FF}]|[\u{1F700}-\u{1F77F}]|[\u{1F900}-\u{1F9FF}]|[\u{1FA00}-\u{1FA6F}]|[\u{1FA70}-\u{1FAFF}]|[\u2600-\u26FF]|[\u2700-\u27BF]|[😀-🙏])+/u);

    let emoji = '😁';
    if (emojiMatch) {
        emoji = emojiMatch[0];
    } else if (rest) {
        emoji = rest.split(/\s+/)[0] || '😁';
    }

    await reply(`🔄 *Sending VIP reaction...*\n\n🔗 *Target:* ${channelUrl}\n🎭 *Emoji:* ${emoji}\n⏱️ _This may take 10-15 seconds..._`);

    try {
        const res = await sendVipReaction(channelUrl, emoji);

        // Format Response Data based on Omegatech API Response
        const caption = `😁 *VIP REACTION SENT!* ✅\n\n` +
            `🔗 *Target:* ${res.target || channelUrl}\n` +
            `🎭 *Emoji:* ${res.emojis || emoji}\n` +
            `⏱️ *Time:* ${res.time || 'N/A'}\n` +
            `📝 *Status:* ${res.message || 'Queued'}\n` +
            `📋 *Task ID:* ${res.task_id || 'N/A'}\n\n` +
            `⭐ *VIP Info:*\n` +
            `🔑 *Key:* ${res.vip_key || 'N/A'}\n` +
            `📦 *Package:* ${res.vip_package || 'VIP'}\n` +
            `📊 *Usage:* ${res.usage_today}/${res.limit} today\n` +
            `💎 *Points Left:* ${(res.points_remaining || 0).toLocaleString()}\n\n` +
            `📌 *Note:* Reactions are added to a queue and will appear shortly.`;

        await reply(caption);

    } catch (e) {
        console.error('VIP Reaction Error:', e);
        await reply(`❌ *Failed to send VIP reaction.*\n\n*Error:* ${e.message || 'Unknown Error'}`);
    }
});
