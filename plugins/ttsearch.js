'use strict';

const axios = require('axios');
const { cmd } = require('../cmd');
const { sendCarousel } = require('../lib/ui');
const { onReply, register } = require('../lib/replySession');

const SEARCH_URL = 'https://www.tikwm.com/api/feed/search/';
const MAX_RESULTS = 5;

onReply('ttsearch:select', async (conn, mek, m, ctx, sel) => {
  const item = sel.data.results?.[sel.num - 1];
  if (!/^\s*\d+\s*(audio|mp3)?\s*$/i.test(sel.text) || !item) return false;
  const audio = /\b(audio|mp3)\b/i.test(sel.text);
  const pattern = audio ? 'ttmp3' : 'tiktok';
  const downloader = ctx.commands.find((entry) => entry.pattern === pattern);
  if (!downloader) throw new Error('TikTok downloader command not loaded.');
  await downloader.function(conn, mek, m, { ...ctx, text: item.url });
});

cmd({
  pattern: 'ttsearch',
  alias: ['tiktoks', 'searchtt'],
  desc: 'Search TikTok videos with private text and group carousel results',
  category: 'downloader',
  filename: __filename,
}, async (conn, mek, m, ctx) => {
  const query = String(ctx.text || '').trim();
  if (!query) return ctx.usage('ttsearch minahil malik');

  try {
    await ctx.react('🔎');
    await ctx.reply(`🔎 *Searching TikTok for:* ${query}...`);

    const response = await axios.get(SEARCH_URL, {
      params: { keywords: query, count: MAX_RESULTS, cursor: 0 },
      timeout: 30000,
      maxContentLength: 5 * 1024 * 1024,
      maxBodyLength: 5 * 1024 * 1024,
      headers: { 'User-Agent': 'Mozilla/5.0 (Linux; Android 10) AppleWebKit/537.36 Chrome/120 Safari/537.36' },
    });

    const payload = response.data;
    const videos = payload?.data?.videos;
    if ((payload?.code !== undefined && Number(payload.code) !== 0) || !Array.isArray(videos) || videos.length === 0) {
      throw new Error(payload?.msg || payload?.message || 'No TikTok videos found for this search.');
    }

    const items = videos.slice(0, MAX_RESULTS).map((video) => {
      const videoId = String(video.video_id || video.aweme_id || '').trim();
      const authorId = String(video.author?.unique_id || video.author?.uniqueId || 'tiktok').replace(/^@/, '');
      const url = video.share_url || (videoId ? `https://www.tiktok.com/@${authorId}/video/${videoId}` : '');
      if (!url) return null;
      const title = String(video.title || video.desc || 'TikTok Video').replace(/\s+/g, ' ').trim().slice(0, 220);
      return {
        url,
        title: title || 'TikTok Video',
        creator: String(video.author?.nickname || video.author?.unique_id || 'Unknown Creator').trim().slice(0, 80),
        image: video.cover || video.origin_cover || video.ai_dynamic_cover || '',
      };
    }).filter(Boolean);

    if (!items.length) throw new Error('TikTok results mein valid video links nahi mile.');

    if (!ctx.isGroup) {
      const list = items.map((item, index) =>
        `${index + 1}. *${item.title}*\n   👤 ${item.creator}\n   ${item.url}`
      ).join('\n\n');
      await ctx.sendMenu({
        text: `🎵 *TikTok Search Results*\n🔎 ${query}\n\n${list}\n\nReply to this message with a number to download that video. Add “audio” after the number for audio (example: “2 audio”).`,
      }, 'ttsearch:select', { results: items });
      await ctx.react('✅');
      return;
    }

    const cards = items.map((item, index) => ({
      title: `${index + 1}. ${item.title}`,
      image: item.image,
      text: `🎵 *${item.title}*\n👤 *Creator:* ${item.creator}`,
      buttons: [
        { text: '🎬 Video (MP4)', id: `.tt ${item.url}` },
        { text: '🎵 Audio (MP3)', id: `.ttmp3 ${item.url}` },
      ],
    }));

    const sent = await sendCarousel(conn, ctx.jid, cards, {
      title: 'TikTok Search Results',
      body: `🎵 *TikTok Search Results*\n\n🔎 ${query}\nSwipe or reply to this message with a number to download that video. ➡️`,
      quoted: ctx.msg,
    });
    register(ctx.sock || conn, sent, {
      handler: 'ttsearch:select',
      data: { results: items },
      owner: ctx.sender,
      chat: ctx.jid,
    });

    await ctx.react('✅');
  } catch (error) {
    console.error('[TT SEARCH ERROR]', error);
    await ctx.react('❌').catch(() => {});
    await ctx.reply(`🩸 *TikTok Search Error:*\n${String(error.message || 'Unknown error').slice(0, 180)}`).catch(() => {});
  }
});
