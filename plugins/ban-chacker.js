// plugins/ban-chacker.js — WhatsApp Number Ban Checker

'use strict';

const { cmd } = require('../cmd');
const axios   = require('axios');
const config  = require('../config');

const API_URL = 'https://ultron.my.id/api/check';
const API_KEY = 'ST-44ccd90c0748382c050dccd2b0039e30';

const VIOLATION_MAP = {
  15: 'Permanent Ban',
  21: 'Temporary Ban',
  14: 'Banned (Review Not Requested)'
};

function formatViolation(code, rawStatus) {
  const numCode = Number(code);
  if (VIOLATION_MAP[numCode]) {
    return `${VIOLATION_MAP[numCode]} (Code: ${numCode})`;
  }
  if (rawStatus && typeof rawStatus === 'string') {
    return numCode ? `${rawStatus} (Code: ${numCode})` : rawStatus;
  }
  return numCode ? `Violation Code: ${numCode}` : 'Unknown';
}

cmd({
  pattern:  'bancheck',
  desc:     'Check if a WhatsApp number is banned',
  category: 'tools',
  filename: __filename,
}, async (conn, mek, m, { text, quotedText, reply, usage, command, config: userCfg }) => {
  const rawInput = (text || quotedText || '').trim();
  const cleanNumber = rawInput.replace(/[^0-9]/g, '');

  if (!cleanNumber || cleanNumber.length < 7) {
    return usage(`${command} 923009842133`);
  }

  try {
    const { data } = await axios.get(API_URL, {
      params: {
        number: cleanNumber,
        apikey: API_KEY
      },
      timeout: 45000
    });

    const payload = data?.result || data?.data || data || {};
    const code = payload?.violation_code ?? payload?.code ?? data?.violation_code ?? payload?.status_code;
    const rawStatus = payload?.status ?? payload?.ban_status ?? payload?.message ?? data?.message;

    let isBanned = false;
    if (typeof payload?.banned === 'boolean') {
      isBanned = payload.banned;
    } else if (typeof data?.banned === 'boolean') {
      isBanned = data.banned;
    } else if ([15, 21, 14].includes(Number(code))) {
      isBanned = true;
    } else if (typeof rawStatus === 'string' && /ban/i.test(rawStatus) && !/not\s*ban|unban|clean|active/i.test(rawStatus)) {
      isBanned = true;
    }

    const botTitle = (config?.botName || 'AWAN-MD').toUpperCase();
    const statusBadge = isBanned ? '🔴 BANNED' : '🟢 ACTIVE / NOT BANNED';
    const detailText = isBanned
      ? formatViolation(code, rawStatus)
      : (rawStatus || 'Number is Clean & Active');

    const details = [
      `╭━━━〔 *${botTitle}* 〕━━━╮`,
      `┃ 🛡️ *𝐖𝐇𝐀𝐓𝐒𝐀𝐏𝐏 𝐁𝐀𝐍 𝐂𝐇𝐄𝐂𝐊𝐄𝐑*`,
      `┣━━━━━━━━━━━━━━━━━━━`,
      `┃ 📱 *Number:* +${cleanNumber}`,
      `┃ 📊 *Status:* ${statusBadge}`,
      `┃ 📋 *Info:* ${detailText}`
    ];

    if (code !== undefined && code !== null && code !== '') {
      details.push(`┃ ⚠️ *Violation Code:* ${code}`);
    }
    if (payload?.reason || data?.reason) {
      details.push(`┃ 📝 *Reason:* ${payload.reason || data.reason}`);
    }
    if (payload?.expires || payload?.until || payload?.duration) {
      details.push(`┃ ⏳ *Duration:* ${payload.expires || payload.until || payload.duration}`);
    }

    details.push(`┣━━━━━━━━━━━━━━━━━━━`);
    if (userCfg?.footer) details.push(`┃ ${userCfg.footer}`);
    details.push(`╰━━━━━━━━━━━━━━━━━━━╯`);

    await reply(details.join('\n'));
  } catch (e) {
    const errMsg = e?.response?.data?.message || e?.response?.data?.error || e.message;
    await reply(`❌ *Ban Check Error:* ${errMsg}`);
  }
});
