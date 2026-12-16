// plugins/anime.js — Anime search + episode watch links (AWAN MD v2, 2026-12-16)
//   API: OmegaTech AnimeDL (api.omegatech.app, no key, FREE)
//     GET /api/ai/AnimeDL?action=search&q=<query>
//         → { success, data: { query, results: [{ title, url, slug, type: 'episode', episode }], page } }
//     GET /api/ai/AnimeDL?action=stream&url=<episode-url>
//         → { success, data: { title, animeTitle, episode, url,
//             qualities: ['240p','360p','480p','720p','HD'],
//             subtitles: ['id','Sub Indo'],
//             servers: [{ name, stream }],           // watch-player links (play.xtwap.top)
//             navigation: { prev, next, allEpisodes } } }
//     action=info&slug=<slug> returns the SAME data as stream (fallback).
//   Probed live 2026-12-16: search (Naruto → 16 results), stream + info (ep 24,
//   5 qualities, 2 servers) all 200 with real content. There is NO download
//   action (download / watch / details / episode → 400 "Unknown action"), so
//   this plugin sends WATCH links, not video files — the API has no direct mp4.
//   Commands: .anime <query | episode-url>  (aliases: animes, animedl)
//   Flow (reply system, lib/replySession.js): search list → number → episode
//   card (qualities, subtitles, server watch links) → next / prev / all episodes.
//   Moved OUT of plugins/movie.js (2026-12-16): .anime lived there under
//   MovieBox; it now lives here on AnimeDL. movie.js no longer registers .anime.
//   All replies in English (new-command rule, 2026-12-15).
'use strict';

const axios = require('axios');
const { cmd, onReply } = require('../cmd');

const CAT = 'anime';
const API = 'https://api.omegatech.app/api/ai/AnimeDL';
const PAGE_SIZE = 10;
const FOOTER = () => process.env.BOT_FOOTER || '𝐏σєωяє∂ 𝐁у 𝐀ꪝ𝛂͜η̽ 𝐌ᴅ࿐🌷';
const foot = () => `\n\n> *${FOOTER()}*`;

const isUrl = (s) => /^https?:\/\/\S+$/i.test(String(s || '').trim());
const shortTitle = (t, n = 60) => {
  const s = String(t || '').replace(/\s+/g, ' ').trim();
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
};

/** Search AnimeDL. Returns { query, results: [{ title, url, slug, episode }], page }. */
async function searchAnime(q) {
  const { data } = await axios.get(API, { params: { action: 'search', q }, timeout: 30_000 });
  if (!data?.success || !Array.isArray(data?.data?.results)) {
    throw new Error(data?.error || data?.message || 'Anime search failed.');
  }
  const results = data.data.results
    .filter((r) => r && r.url)
    .map((r) => ({ title: String(r.title || 'Unknown'), url: String(r.url), slug: String(r.slug || ''), episode: Number(r.episode) || null }));
  return { query: String(data.data.query || q), results, page: String(data.data.page || '') };
}

/** Episode details (qualities, subtitles, server watch links, navigation).
 *  Primary: stream by URL. Fallback: info by slug (same data, other param). */
async function streamEpisode(url, slug) {
  let data = null;
  try {
    const res = await axios.get(API, { params: { action: 'stream', url }, timeout: 30_000 });
    if (res?.data?.success && res.data.data) data = res.data.data;
  } catch { /* fall through to info */ }
  if (!data && slug) {
    const res = await axios.get(API, { params: { action: 'info', slug }, timeout: 30_000 });
    if (!res?.data?.success || !res.data.data) throw new Error(res?.data?.error || 'Episode not found.');
    data = res.data.data;
  }
  if (!data) throw new Error('Episode not found.');
  return {
    title: String(data.title || ''),
    animeTitle: String(data.animeTitle || ''),
    episode: Number(data.episode) || null,
    url: String(data.url || url),
    qualities: Array.isArray(data.qualities) ? data.qualities.map(String) : [],
    subtitles: Array.isArray(data.subtitles) ? data.subtitles.map(String) : [],
    servers: Array.isArray(data.servers) ? data.servers.filter((s) => s && s.stream).map((s) => ({ name: String(s.name || 'Server'), stream: String(s.stream) })) : [],
    nav: data.navigation || {},
  };
}

const help = (p) => `🎌 *AWAN-MD Anime*

• *${p}anime <name>* — search anime episodes
• *${p}anime <episode link>* — open an episode directly

*How it works:* reply to the bot's message with a number.
Search → episode → watch links (qualities, subtitles, servers).
Reply *next* / *prev* for more episodes, or a number to open one.${foot()}`;

/** Numbered search results (PAGE_SIZE per page, reply-number via 'anime:list'). */
async function showResults(conn, m, ctx, { query, page = 1, items }) {
  const start = (page - 1) * PAGE_SIZE;
  const slice = items.slice(start, start + PAGE_SIZE);
  const hasMore = start + PAGE_SIZE < items.length;
  const rows = slice.map((it, i) => {
    const n = start + i + 1;
    return `*${n}.* 🎌 ${shortTitle(it.title)}${it.episode != null ? `\n     📺 Episode ${it.episode}` : ''}`;
  });
  let text = `🎌 *Anime — "${query}"*\n📄 Page ${page} · ${items.length} episode${items.length === 1 ? '' : 's'} found\n\n${rows.join('\n\n')}\n\n💬 *Reply with a number* to open it.`;
  if (hasMore) text += `\n➡️ Reply *next* for more results.`;
  if (page > 1) text += `\n⬅️ Reply *prev* for the previous page.`;
  text += foot();
  await ctx.sendMenu({ text }, 'anime:list', { query, page, items, hasMore });
}

/** Episode card: qualities, subtitles, server watch links, navigation options. */
async function showEpisode(conn, m, ctx, item) {
  const ep = await streamEpisode(item.url, item.slug);
  const L = [`🎌 *${shortTitle(ep.animeTitle || ep.title, 80)}*${ep.episode != null ? ` — Episode ${ep.episode}` : ''}`, ''];
  if (ep.qualities.length) L.push(`🎞 *Qualities:* ${ep.qualities.join(', ')}`);
  if (ep.subtitles.length) L.push(`💬 *Subtitles:* ${ep.subtitles.join(', ')}`);
  L.push('', `▶️ *Watch links:*`);
  if (ep.servers.length) {
    ep.servers.forEach((s, i) => L.push(`*${i + 1}.* ${s.name}\n     ${s.stream}`));
  } else {
    L.push(`▶️ ${ep.url}`);
  }
  const options = [];
  if (ep.nav.next) options.push(['next', '⏭ Next episode']);
  if (ep.nav.prev) options.push(['prev', '⏮ Previous episode']);
  if (ep.nav.allEpisodes) options.push(['all', '📺 All episodes']);
  if (options.length) {
    L.push('', '*Reply with a number:*', ...options.map(([o, label], i) => `*${i + 1}.* ${label}`));
  }
  L.push(`\n🔗 Episode page: ${ep.url}`);
  await ctx.sendMenu({ text: L.join('\n') + foot() }, 'anime:episode', { item, ep, options: options.map((o) => o[0]) });
}

onReply('anime:list', async (conn, mek, m, ctx, sel) => {
  const d = sel.data;
  if (/^(n|next|more|>)$/.test(sel.lower)) {
    if (!d.hasMore) { await ctx.reply('📄 No more pages.'); return false; }
    return showResults(conn, m, ctx, { query: d.query, page: d.page + 1, items: d.items });
  }
  if (/^(p|prev|previous|back|<)$/.test(sel.lower)) {
    if (d.page <= 1) { await ctx.reply('📄 You are already on the first page.'); return false; }
    return showResults(conn, m, ctx, { query: d.query, page: d.page - 1, items: d.items });
  }
  const item = sel.num && d.items[sel.num - 1];
  if (!item) { await ctx.reply(`⚠️ Reply with a number from 1 to ${d.items.length}${d.hasMore ? ', or *next*' : ''}.`); return false; }
  return showEpisode(conn, m, ctx, item);
});

onReply('anime:episode', async (conn, mek, m, ctx, sel) => {
  const { item, ep, options } = sel.data;
  const action = sel.num ? options[sel.num - 1] : options.find((o) => o.startsWith(sel.lower));
  if (!action) { await ctx.reply(`⚠️ Reply with a number from 1 to ${options.length}.`); return false; }
  if (action === 'all') return ctx.reply(`📺 *All episodes — ${shortTitle(ep.animeTitle || ep.title, 80)}*\n${ep.nav.allEpisodes}${foot()}`);
  const url = action === 'next' ? ep.nav.next : ep.nav.prev;
  if (!url) return ctx.reply('📭 No episode in that direction.');
  const slug = String(url).split('/').filter(Boolean).pop() || '';
  return showEpisode(conn, m, ctx, { title: ep.animeTitle || ep.title, url, slug, episode: null });
});

cmd({ pattern: 'anime', alias: ['animes', 'animedl'], desc: 'Search anime episodes & watch links', category: CAT, react: '🎌', filename: __filename }, async (conn, mek, m, ctx) => {
  const q = (ctx.q || '').trim();
  if (!q) return ctx.reply(help(ctx.prefix));
  try {
    if (isUrl(q)) {
      const slug = q.split('/').filter(Boolean).pop() || '';
      return showEpisode(conn, m, ctx, { title: q, url: q, slug, episode: null });
    }
    const { query, results } = await searchAnime(q.slice(0, 80));
    if (!results.length) return ctx.reply(`❌ No anime found for *"${q}"*. Try another name.`);
    return showResults(conn, m, ctx, { query, page: 1, items: results });
  } catch (e) {
    await ctx.reply(`❌ ${e.message}`);
    return false;
  }
});

module.exports = { searchAnime, streamEpisode, isUrl, shortTitle };
