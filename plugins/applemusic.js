'use strict';

const axios = require('axios');
const { cmd } = require('../cmd');
const { prepareWAMessageMedia } = require('wahab-baileys');

const APPLE_API_BASE = 'https://api.omegatech.app/api/Search/Applemusic';
const FOOTER_TEXT = '𝐏σєωяє∂ 𝐁у 𝐀ꪝ𝛂͜η̽ 𝐌ᴅ࿐🌷';
const CACHE_TTL_MS = 5 * 60 * 1000;
const searchCache = new Map();
const activeDownloads = new Set();

const clean = (value, max = 140) =>
  String(value || '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);

function getSenderKey(ctx) {
  return `${ctx.jid || ''}::${ctx.sender || ctx.msg?.key?.participant || ctx.msg?.key?.remoteJid || ''}`;
}

function parseAppleInput(rawText) {
  const input = String(rawText || '').trim();
  if (!input) return { mode: 'empty' };

  const match = input.match(/^(.*?)\s+(\d+)$/);
  if (match && match[1].trim()) {
    const num = Number(match[2]);
    if (Number.isSafeInteger(num) && num >= 1) {
      return { mode: 'download', query: match[1].trim(), num };
    }
  }

  return { mode: 'search', query: input };
}

async function getCleanThumbnail(coverUrl) {
  if (!coverUrl) return Buffer.alloc(0);
  try {
    const response = await axios.get(coverUrl, {
      responseType: 'arraybuffer',
      timeout: 15000,
      maxContentLength: 5 * 1024 * 1024,
    });
    const buffer = Buffer.from(response.data);
    if (!buffer.length) return Buffer.alloc(0);

    try {
      const sharp = require('sharp');
      return await sharp(buffer)
        .resize(400, 400, { fit: 'cover' })
        .jpeg({ quality: 85 })
        .toBuffer();
    } catch {
      return buffer;
    }
  } catch {
    return Buffer.alloc(0);
  }
}

async function buildCoverImageMessage(sock, coverUrl) {
  const thumbBuffer = await getCleanThumbnail(coverUrl);
  if (!thumbBuffer.length) return null;

  try {
    const media = await prepareWAMessageMedia(
      { image: thumbBuffer },
      { upload: sock.waUploadToServer }
    );
    return media?.imageMessage || null;
  } catch {
    return null;
  }
}

async function searchAppleMusic(query) {
  const url = `${APPLE_API_BASE}?action=search&query=${encodeURIComponent(query)}`;
  const { data } = await axios.get(url, { timeout: 30000 });
  const results = Array.isArray(data?.data?.results) ? data.data.results : [];

  if (!data?.success || !results.length) {
    throw new Error(`"${clean(query, 60)}" ke liye Apple Music par koi result nahi mila.`);
  }

  return {
    results,
    total: Number(data?.data?.total) || results.length,
  };
}

async function fetchAppleAudioUrl(searchQuery, song) {
  const downloadUrl = `${APPLE_API_BASE}?action=download&query=${encodeURIComponent(searchQuery)}&url=${encodeURIComponent(song.url)}`;
  const { data } = await axios.get(downloadUrl, { timeout: 60000 });

  const audioUrl =
    data?.data?.downloadUrl ||
    data?.downloadUrl ||
    data?.data?.url ||
    data?.url;

  if (!data?.success || !audioUrl) {
    throw new Error('Is track ka audio download link nahi mil saka.');
  }

  return String(audioUrl);
}

async function sendSearchResults(conn, ctx, query, primaryCmd) {
  const senderKey = getSenderKey(ctx);
  await ctx.reply(`🔍 *Apple Music Search:* _${clean(query, 80)}_...`);

  const { results, total } = await searchAppleMusic(query);
  searchCache.set(senderKey, {
    results,
    query,
    timestamp: Date.now(),
  });

  const topFive = results.slice(0, 5);
  const imageMessage = await buildCoverImageMessage(conn, topFive[0]?.cover);

  // Ek single_select button mein saare tracks ki rows taake WhatsApp par cleanly open aur click ho sakein
  const rows = topFive.map((song, index) => {
    const title = clean(song.title || 'Unknown Title', 65);
    const artist = clean(song.artist || 'Unknown Artist', 65);
    const explicitMark = song.explicit ? '🔞 Explicit' : '✅ Clean';

    return {
      header: `${index + 1}. ${explicitMark}`.slice(0, 40),
      id: `${primaryCmd} ${query} ${index + 1}`.slice(0, 200),
      title: title.slice(0, 72),
      description: `Artist: ${artist}`.slice(0, 72),
    };
  });

  const buttons = [
    {
      name: 'single_select',
      buttonParamsJson: JSON.stringify({
        title: '🎵 Select Song to Download',
        sections: [
          {
            title: `Top ${topFive.length} Results (${clean(query, 35)})`,
            highlight_label: 'Apple Music',
            rows,
          },
        ],
      }),
    },
  ];

  const listLines = topFive
    .map((song, i) => {
      const title = clean(song.title || 'Unknown Title', 80);
      const artist = clean(song.artist || 'Unknown Artist', 80);
      return `${i + 1}. *${title}* — ${artist} ${song.explicit ? '🔞' : '✅'}`;
    })
    .join('\n');

  const bodyText =
    `📌 *Select a song to download:*\n\n${listLines}` +
    (results.length > 5 ? `\n\n_Showing top 5 of ${total} results_` : '') +
    `\n\n💡 Ya direct likhein: *${primaryCmd} ${clean(query, 40)} 1*`;

  const interactiveMsg = {
    interactiveMessage: {
      header: {
        title: `🎵 ${total} Results for "${clean(query, 50)}"`,
        subtitle: 'Apple Music Search',
        hasMediaAttachment: Boolean(imageMessage),
        ...(imageMessage ? { imageMessage } : {}),
      },
      body: {
        text: bodyText,
      },
      footer: {
        text: FOOTER_TEXT,
      },
      nativeFlowMessage: {
        buttons,
      },
    },
  };

  await conn.relayMessage(ctx.jid, interactiveMsg, {
    additionalNodes: [
      {
        tag: 'biz',
        attrs: {},
        content: [
          {
            tag: 'interactive',
            attrs: {
              type: 'native_flow',
              v: '1',
            },
            content: [
              {
                tag: 'native_flow',
                attrs: {
                  v: '9',
                  name: 'mixed',
                },
              },
            ],
          },
        ],
      },
    ],
  });
}

async function handleAppleDownload(conn, ctx, query, num) {
  const senderKey = getSenderKey(ctx);
  const downloadKey = `${ctx.jid}::${query.toLowerCase()}::${num}`;

  if (activeDownloads.has(downloadKey)) {
    return ctx.reply('⏳ Is track ka download pehle se chal raha hai.');
  }

  activeDownloads.add(downloadKey);
  try {
    await conn.sendMessage(ctx.jid, { react: { text: '⬇️', key: ctx.msg.key } }).catch(() => {});

    let cached = searchCache.get(senderKey);
    if (cached && Date.now() - cached.timestamp > CACHE_TTL_MS) {
      searchCache.delete(senderKey);
      cached = null;
      return ctx.reply('⏰ Search results expire ho chuke hain. Dobara search karein.');
    }

    let results = cached?.results;
    let searchQuery = cached?.query || query;

    if (!Array.isArray(results) || !results.length) {
      const fresh = await searchAppleMusic(query);
      results = fresh.results;
      searchQuery = query;
      searchCache.set(senderKey, {
        results,
        query,
        timestamp: Date.now(),
      });
    }

    const selectedSong = results[num - 1];
    if (!selectedSong) {
      return ctx.reply(`❌ Result #${num} available nahi hai. 1 se ${results.length} ke darmiyan number try karein.`);
    }

    const title = clean(selectedSong.title || 'Unknown Title', 100);
    const artist = clean(selectedSong.artist || 'Unknown Artist', 100);

    await ctx.reply(`⬇️ *Downloading:* ${title} — ${artist}\n⏳ Please wait...`);

    const audioUrl = await fetchAppleAudioUrl(searchQuery, selectedSong);
    const safeFileName = `${title.replace(/[\\/:*?"<>|]/g, '_')}.mp3`;

    await conn.sendMessage(
      ctx.jid,
      {
        audio: { url: audioUrl },
        mimetype: 'audio/mpeg',
        ptt: false,
        fileName: safeFileName,
        caption: `🎵 *${title}*\n👤 *Artist:* ${artist}\n\n${FOOTER_TEXT}`,
      },
      { quoted: ctx.msg }
    );

    searchCache.delete(senderKey);
    await conn.sendMessage(ctx.jid, { react: { text: '✅', key: ctx.msg.key } }).catch(() => {});
  } catch (error) {
    console.error('[APPLE MUSIC DOWNLOAD]', error);
    await conn.sendMessage(ctx.jid, { react: { text: '❌', key: ctx.msg.key } }).catch(() => {});
    await ctx.reply(`❌ ${clean(error.message || 'Download fail ho gaya.', 180)}`);
  } finally {
    activeDownloads.delete(downloadKey);
  }
}

cmd(
  {
    pattern: 'apple',
    alias: ['applemusic', 'am'],
    desc: 'Search and download songs from Apple Music',
    category: 'downloader',
    filename: __filename,
  },
  async (conn, mek, m, ctx) => {
    const usedPrefix = ctx.prefix || '.';
    const rawCmd = String(ctx.command || 'apple').toLowerCase();
    const primaryCmd = rawCmd === 'applemusic' || rawCmd === 'am' ? `${usedPrefix}${rawCmd}` : `${usedPrefix}apple`;

    if (!ctx.text || !String(ctx.text).trim()) {
      return ctx.usage(`${primaryCmd.slice(1)} Alone  OR  ${primaryCmd.slice(1)} Marshmello Alone 1`);
    }

    const parsed = parseAppleInput(ctx.text);

    try {
      if (parsed.mode === 'download') {
        await handleAppleDownload(conn, ctx, parsed.query, parsed.num);
      } else {
        await sendSearchResults(conn, ctx, parsed.query, primaryCmd);
      }
    } catch (error) {
      console.error('[APPLE MUSIC SEARCH]', error);
      await ctx.reply(`❌ ${clean(error.message || 'Apple Music search mein masla aya.', 180)}`);
    }
  }
);
  
