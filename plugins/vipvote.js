// plugins/vipvote.js — VIP Channel Vote (NEW FILE, 2026-12-15)
// The Lodearink votech API is a VOTE API, not a react API — it votes on a
// channel post's POLL options. It used to live inside vipreact.js; the user
// asked 2026-12-15 18:41 PKT to move it into its own VIP vote file.
//   GET https://api.lodearink.name.ng/whatsapp/votech?post-url=<post>&option=<n>
//   -> { ok, option, responseTime, limit, used, remaining, resets_at }
//   Daily limit 2, resets midnight UTC. Failed votes do NOT consume quota.
// Live check 2026-12-15 17:42 PKT: service was 502 ("Voting service failed")
// on option 1 and 2 — the same call WORKED for the user earlier, so the code
// retries once on 5xx and reports the real error honestly. The bot never
// reveals the channel or the post URL in any reply.
// Usage: .vipvote <channel_post_url> <option1,option2,...>
//   Options are poll option NUMBERS, e.g. .vipvote <url> 1,2
//   Emojis also work — each emoji votes one option in order (1st emoji =
//   option 1, 2nd = option 2), same as vipreact.
'use strict';

const { cmd } = require('../cmd');
const axios = require('axios');

const VOTE_API = 'https://api.lodearink.name.ng/whatsapp/votech';

// One vote. Retry once on a 5xx, 2s gap.
async function voteLodearink(postUrl, option) {
  let lastErr = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const { data } = await axios.get(VOTE_API, {
        params: { 'post-url': postUrl, option },
        timeout: 30000,
      });
      if (!data?.ok) {
        throw new Error(data?.error || data?.message || 'Voting service failed');
      }
      return data;
    } catch (e) {
      lastErr = e;
      if (attempt === 0) await new Promise((r) => setTimeout(r, 2000));
    }
  }
  throw lastErr;
}

const EMOJI_RE = /\p{Extended_Pictographic}(?:\uFE0F)?(?:\u200D\p{Extended_Pictographic}(?:\uFE0F)?)*/gu;

// Numbers win if present ("1,2"); otherwise emojis map positionally.
function parseOptions(rest) {
  if (!rest) return [1];
  const nums = rest
    .split(',')
    .map((s) => parseInt(s.trim(), 10))
    .filter((n) => Number.isInteger(n) && n >= 1);
  if (nums.length) return nums;
  const emojis = rest.match(EMOJI_RE) || [];
  if (emojis.length) return emojis.map((_, i) => i + 1);
  return [1];
}

cmd(
  {
    pattern: 'vipvote',
    desc: 'Vote on a WhatsApp channel post poll (VIP vote)',
    category: 'tools',
    react: '⏳',
    filename: __filename,
  },
  async (conn, mek, m, { reply, text, quotedText, usedPrefix, command, usage }) => {
    const input = text || quotedText;
    if (!input) {
      return usage(
        `${command} <channel_post_url> <option1,option2,...>\n\n` +
          `*Example:* ${usedPrefix || '.'}${command} https://whatsapp.com/channel/0029Vb785rSBlHpWSitPY61i/1917 1,2\n\n` +
          `*How it works:* give the channel post URL, then the poll option numbers you want to vote for, separated by commas. Emojis also work — 1st emoji = option 1, 2nd = option 2. Daily limit: 2 votes (resets midnight UTC).`
      );
    }

    const urlMatch = input.match(/(https?:\/\/[^\s]+)/i);
    if (!urlMatch) {
      return reply('❌ Please provide a valid WhatsApp channel post URL.');
    }
    const channelUrl = urlMatch[0];
    const rest = input.replace(channelUrl, '').trim();
    const options = parseOptions(rest);

    await reply(`🗳️ *Voting for option${options.length > 1 ? 's' : ''} ${options.join(', ')}...*\n\n⏱️ _This may take a few seconds each..._`);

    const results = [];
    for (const option of options) {
      try {
        const res = await voteLodearink(channelUrl, option);
        results.push({ ok: true, option, remaining: res.remaining, limit: res.limit });
      } catch (e) {
        results.push({ ok: false, option, error: e.message });
      }
    }

    const okCount = results.filter((r) => r.ok).length;
    const lines = results.map((r) =>
      r.ok ? `✅ Option ${r.option} — voted` : `❌ Option ${r.option} — failed: ${r.error}`
    );
    const remaining = results.find((r) => r.ok && r.remaining !== undefined);
    return reply(
      (okCount === options.length
        ? `🗳️ *VIP VOTE SENT!* ✅\n\n`
        : okCount > 0
          ? `⚠️ *PARTLY VOTED* (${okCount}/${options.length})\n\n`
          : `❌ *FAILED TO VOTE.*\n\n`) +
        lines.join('\n') +
        (remaining ? `\n\n📊 *Votes left today:* ${remaining.remaining}/${remaining.limit}` : '') +
        (okCount < options.length ? `\n\n📌 *Note:* if the voting service is down, try again later.` : '')
    );
  }
);

module.exports = { voteLodearink, parseOptions };
