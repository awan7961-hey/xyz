// plugins/vipreact.js — VIP Channel Reaction
// PRIMARY: Zahid API channel-react (user's own API, 2026-12-15):
//   GET https://zahid-api.vercel.app/api/channel-react?url=<post>&emojis=<e1,e2>&server=2&key=<key>
//   One call reacts with ALL emojis at once.
//   Live check 2026-12-15 18:43 PKT: the API answers but its upstream is down
//   (HTTP 502 {"status":false,"message":"Upstream service error"}) on both
//   server=1 and server=2 — code is ready, it works when the upstream is back.
// FALLBACK: OmegaTech Rch API (one emoji per call). Omega host is suspended
// since 2026-12-15 17:47 PKT — left alone, user contacted its owner.
// REMOVED 2026-12-15: Lodearink votech — that is a VOTE API, it now lives
// in its own file plugins/vipvote.js (.vipvote).
// How it works: the user gives a channel POST url + emojis, comma-separated.
// The bot never reveals the channel or the post URL in any reply.
// Alias: .chreact2 (user asked 2026-12-15 18:44 PKT).
'use strict';

const { cmd } = require('../cmd');
const axios = require('axios');

const ZAHID_REACT_API = 'https://zahid-api.vercel.app/api/channel-react';
const ZAHID_KEY = 'ZAHID788';
const ZAHID_SERVER = 2;
const OMEGA_RCH_API = 'https://api.omegatech.app/api/Fun/Rch';

// Zahid API: one call, all emojis. Success = status true / ok true.
async function reactZahid(postUrl, emojis) {
  const { data } = await axios.get(ZAHID_REACT_API, {
    params: { url: postUrl, emojis: emojis.join(','), server: ZAHID_SERVER, key: ZAHID_KEY },
    timeout: 60000,
  });
  if (data?.status === false || data?.ok === false) {
    throw new Error(data?.message || data?.error || 'Reaction service failed');
  }
  return data;
}

// OmegaTech fallback: GET ?action=react&url=<post>&emoji=<emoji>
async function reactOmega(postUrl, emoji) {
  const { data } = await axios.get(OMEGA_RCH_API, {
    params: { action: 'react', url: postUrl, emoji },
    timeout: 60000,
  });
  if (!data?.success) {
    throw new Error(data?.error || data?.message || 'Reaction Request Failed');
  }
  return data.data;
}

const EMOJI_RE = /\p{Extended_Pictographic}(?:\uFE0F)?(?:\u200D\p{Extended_Pictographic}(?:\uFE0F)?)*/gu;

function parseEmojis(rest) {
  if (!rest) return ['😁'];
  const parts = rest.split(',').map((s) => s.trim()).filter(Boolean);
  const list = [];
  for (const p of parts) {
    const m = p.match(EMOJI_RE);
    if (m) list.push(m[0]);
  }
  if (list.length) return list;
  const all = rest.match(EMOJI_RE);
  if (all && all.length) return all;
  return ['😁'];
}

cmd(
  {
    pattern: 'rch',
    alias: ['vipreact', 'react', 'chreact2'],
    desc: 'Send VIP reactions to WhatsApp channel posts',
    category: 'tools',
    react: '⏳',
    filename: __filename,
  },
  async (conn, mek, m, { reply, text, quotedText, usedPrefix, command, usage }) => {
    const input = text || quotedText;
    if (!input) {
      return usage(
        `${command} <channel_post_url> <emoji1,emoji2,...>\n\n` +
          `*Example:* ${usedPrefix || '.'}${command} https://whatsapp.com/channel/0029Vb785rSBlHpWSitPY61i/1917 😂,❤️,🔥\n\n` +
          `*How it works:* give the channel post URL, then as many emojis as you want, separated by commas. All reactions are sent in one go.`
      );
    }

    const urlMatch = input.match(/(https?:\/\/[^\s]+)/i);
    if (!urlMatch) {
      return reply('❌ Please provide a valid WhatsApp channel post URL.');
    }
    const channelUrl = urlMatch[0];
    const rest = input.replace(channelUrl, '').trim();
    const emojis = parseEmojis(rest);

    await reply(`🔄 *Sending ${emojis.length} reaction${emojis.length > 1 ? 's' : ''}...*\n\n🎭 *Emojis:* ${emojis.join(' ')}\n⏱️ _This may take a few seconds..._`);

    // Primary: one Zahid API call for all emojis.
    try {
      await reactZahid(channelUrl, emojis);
      return reply(
        `😁 *VIP REACTION SENT!* ✅\n\n` +
          emojis.map((e) => `✅ ${e}`).join('\n') +
          `\n\n📌 _Sent via Zahid API._`
      );
    } catch (primaryErr) {
      // Fallback: Omega, one emoji per call.
      const results = [];
      for (const emoji of emojis) {
        try {
          await reactOmega(channelUrl, emoji);
          results.push({ ok: true, emoji });
        } catch (e2) {
          results.push({ ok: false, emoji, error: e2.message });
        }
      }
      const okCount = results.filter((r) => r.ok).length;
      const lines = results.map((r) =>
        r.ok ? `✅ ${r.emoji} — sent (OmegaTech)` : `❌ ${r.emoji} — failed: ${r.error}`
      );
      return reply(
        (okCount === emojis.length
          ? `😁 *VIP REACTION SENT!* ✅\n\n`
          : okCount > 0
            ? `⚠️ *PARTLY SENT* (${okCount}/${emojis.length})\n\n`
            : `❌ *FAILED TO SEND REACTION.*\n\n`) +
          lines.join('\n') +
          (okCount < emojis.length
            ? `\n\n📌 *Note:* the main reaction service is down right now (${primaryErr.message}). Try again later.`
            : '')
      );
    }
  }
);

module.exports = { reactZahid, reactOmega, parseEmojis };
