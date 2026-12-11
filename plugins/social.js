// plugins/social.js — Twitter/X (.tw) aur Pinterest (.pin) download
'use strict';

const { cmd } = require('../cmd');
const dl = require('../lib/downloader');
const { sniff } = require('../lib/downloader').media;

// ─── Is plugin ki APIs (nayi API ek line me add karo) ───
const { T, ruhend } = dl;
const TWITTER_APIS = [
  T('knight-tw',  (u) => `https://knightbotapi.stream/api/download/twitter?apikey=knight&url=${u}`),
  T('siputzx-tw', (u) => `https://api.siputzx.my.id/api/d/twitter?url=${u}`),
  T('vreden-tw',  (u) => `https://api.vreden.my.id/api/twitter?url=${u}`),
  T('gifted-tw',  (u) => `https://api.giftedtech.co.ke/api/download/twitter?apikey=gifted&url=${u}`),
  T('ryzumi-tw',  (u) => `https://api.ryzumi.vip/api/downloader/twitter?url=${u}`),
  ruhend('twitter'),
];
const PINTEREST_APIS = [
  T('siputzx-pin', (u) => `https://api.siputzx.my.id/api/d/pinterest?url=${u}`),
  T('vreden-pin',  (u) => `https://api.vreden.my.id/api/pinterestdl?url=${u}`),
  T('gifted-pin',  (u) => `https://api.giftedtech.co.ke/api/download/pinterest?apikey=gifted&url=${u}`),
  T('ryzumi-pin',  (u) => `https://api.ryzumi.vip/api/downloader/pinterest?url=${u}`),
  T('knight-pin',  (u) => `https://knightbotapi.stream/api/download/pinterest?apikey=knight&url=${u}`),
];

function social(apis, pattern, alias, re, example, label) {
  cmd({ pattern, alias, desc: `${label} video / photo`, category: 'downloader', filename: __filename },
    async (conn, mek, m, ctx) => {
      const { text, reply, usage, config } = ctx;
      if (!text || !re.test(text)) return usage(`${pattern} ${example}`);
      try {
        const r = await dl.resolve(apis, text.trim().split(/\s+/)[0], 'media');
        const items = (r.items || [{ url: r.url }]).slice(0, 6);
        const bufs = await Promise.all(items.map((i) => dl.fetchBuffer(i.url).catch(() => null)));
        let sent = 0;
        for (const b of bufs.filter(Boolean)) {
          const f = sniff(b);
          const cap = `📥 *${label}*\n\n${config.footer || ''}`;
          if (f.kind === 'image') await ctx.sendImage(b, cap);
          else await dl.sendVideoSmart(ctx, b, { title: label.toLowerCase(), caption: cap });
          sent++;
        }
        if (!sent) throw new Error('Media download nahi ho saka.');
      } catch (err) { console.error(`[${pattern}]`, err.message); return reply(`❌ ${err.message}`); }
    });
}

social(TWITTER_APIS, 'tw', ['twitter', 'x', 'twdl'], /(twitter|x)\.com|t\.co/i, 'https://x.com/user/status/123', 'Twitter/X');
social(PINTEREST_APIS, 'pin', ['pinterest', 'pindl'], /pinterest\.|pin\.it/i, 'https://pin.it/xxxx', 'Pinterest');
