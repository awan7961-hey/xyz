// plugins/vipreact.js — VIP Channel Reaction
// PRIMARY: Lodearink votech API (live-tested 2026-12-15 — option=2 WORKING
// when the user tested it; the service itself is flaky: HTTP 502
// "Voting service failed" on both option=1 and option=2 at 17:42 PKT).
// FALLBACK: OmegaTech Rch API (also down at the same time: HTTP 500
// "service unavailable" at 17:42 PKT — was already unreliable before).
// How it works: the user gives a channel POST url + emojis, comma-separated.
// Each emoji votes ONE poll option in order: 1st emoji -> option 1,
// 2nd emoji -> option 2, and so on. The bot never reveals the channel or
// the post URL in any reply — no Target line anywhere.
'use strict';

const { cmd } = require('../cmd');
const axios = require('axios');

const LODEARINK_API = 'https://api.lodearink.name.ng/whatsapp/votech';
const OMEGA_RCH_API = 'https://api.omegatech.app/api/Fun/Rch';

// Lodearink: GET ?post-url=<post>&option=<n> -> { ok, option, responseTime,
// limit, used, remaining, resets_at }. Daily limit 2, resets midnight UTC.
async function voteLodearink(postUrl, option) {
  const { data } = await axios.get(LODEARINK_API, {
    params: { 'post-url': postUrl, option },
    timeout: 30000,
  });
  if (!data?.ok) {
    throw new Error(data?.error || data?.message || 'Lodearink vote failed');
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

// One emoji = one vote. Retry Lodearink once on a 5xx, then Omega fallback.
async function sendOne(postUrl, emoji, option) {
  let lastErr = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await voteLodearink(postUrl, option);
      return { ok: true, via: 'Lodearink', emoji, option, remaining: res.remaining, limit: res.limit };
    } catch (e) {
      lastErr = e;
      if (attempt === 0) await new Promise((r) => setTimeout(r, 2000));
    }
  }
  try {
    await reactOmega(postUrl, emoji);
    return { ok: true, via: 'OmegaTech', emoji, option };
  } catch (e2) {
    return { ok: false, emoji, option, error: `${lastErr?.message || 'Lodearink failed'} / Omega: ${e2.message}` };
  }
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
    alias: ['vipreact', 'react'],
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
          `*How it works:* each emoji votes one poll option in order — 1st emoji = option 1, 2nd emoji = option 2, and so on. Separate emojis with commas. Add as many as you want.`
      );
    }

    const urlMatch = input.match(/(https?:\/\/[^\s]+)/i);
    if (!urlMatch) {
      return reply('❌ Please provide a valid WhatsApp channel post URL.');
    }
    const channelUrl = urlMatch[0];
    const rest = input.replace(channelUrl, '').trim();
    const emojis = parseEmojis(rest);

    await reply(`🔄 *Sending ${emojis.length} reaction${emojis.length > 1 ? 's' : ''}...*\n\n🎭 *Emojis:* ${emojis.join(' ')}\n⏱️ _This may take a few seconds each..._`);

    const results = [];
    for (let i = 0; i < emojis.length; i++) {
      results.push(await sendOne(channelUrl, emojis[i], i + 1));
    }

    const okCount = results.filter((r) => r.ok).length;
    const lines = results.map((r) =>
      r.ok
        ? `✅ ${r.emoji} — sent (option ${r.option}, ${r.via})`
        : `❌ ${r.emoji} — failed (option ${r.option}): ${r.error}`
    );
    const remaining = results.find((r) => r.ok && r.remaining !== undefined);
    const caption =
      (okCount === emojis.length
        ? `😁 *VIP REACTION SENT!* ✅\n\n`
        : okCount > 0
          ? `⚠️ *PARTLY SENT* (${okCount}/${emojis.length})\n\n`
          : `❌ *FAILED TO SEND REACTION.*\n\n`) +
      lines.join('\n') +
      (remaining ? `\n\n📊 *Votes left today:* ${remaining.remaining}/${remaining.limit}` : '') +
      (okCount < emojis.length ? `\n\n📌 *Note:* If the vote service is down, try again later — both services were unreachable at the last check.` : '');

    await reply(caption);
  }
);
