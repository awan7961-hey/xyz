'use strict';

const { cmd } = require('../cmd');
const axios = require('axios');

// Future mein Railway par deploy karne ke baad sirf yeh 1 URL badalna hai:
const API_BASE_URL = 'https://p-api-setituon-production.up.railway.app'.replace(/\/+$/, '');

const MAX_QUANTITY = 10;
const API_TIMEOUT = 35000;
const DOWNLOAD_TIMEOUT = 150000;

function cleanFileName(value) {
  return String(value || 'video')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80) || 'video';
}

function parseQueryAndQuantity(rawInput) {
  const trimmed = String(rawInput || '').trim();
  if (!trimmed) {
    return { query: '', quantity: 1 };
  }

  const match = trimmed.match(/^(.*?)(?:\s+(\d+))$/);
  if (!match) {
    return { query: trimmed, quantity: 1 };
  }

  const possibleQuery = match[1].trim();
  const parsedQty = parseInt(match[2], 10);

  if (!possibleQuery || Number.isNaN(parsedQty) || parsedQty < 1) {
    return { query: trimmed, quantity: 1 };
  }

  return {
    query: possibleQuery,
    quantity: Math.min(parsedQty, MAX_QUANTITY)
  };
}

function extractVideoId(item) {
  if (!item || typeof item !== 'object') return '';
  if (item.id) return String(item.id).trim();
  const link = String(item.link || item.url || '').trim();
  const match = link.match(/(?:xnxx|xvideos|eporner|xasiat)\.(?:com|tv)\/(.+?)(?:[?#]|$)/i);
  return match ? match[1].replace(/\/+$/, '') : '';
}

function findDirectMp4(obj, depth = 0) {
  if (!obj || depth > 7) return '';

  if (typeof obj === 'string') {
    if (/^https?:\/\//i.test(obj) && /\.mp4(\?|$)/i.test(obj)) {
      return obj;
    }
    return '';
  }

  if (Array.isArray(obj)) {
    for (const entry of obj) {
      const found = findDirectMp4(entry, depth + 1);
      if (found) return found;
    }
    return '';
  }

  if (typeof obj === 'object') {
    for (const val of Object.values(obj)) {
      const found = findDirectMp4(val, depth + 1);
      if (found) return found;
    }
  }

  return '';
}

function buildDescription(searchItem, detailPayload) {
  const detailData = detailPayload?.data && typeof detailPayload.data === 'object'
    ? detailPayload.data
    : (detailPayload && typeof detailPayload === 'object' ? detailPayload : {});

  const descText =
    detailData.description ||
    detailData.desc ||
    detailData.info ||
    searchItem?.description ||
    searchItem?.desc ||
    '';

  const parts = [];
  if (descText) parts.push(String(descText).trim());

  const meta = [];
  if (searchItem?.duration || detailData.duration) {
    meta.push(`⏱️ Duration: ${detailData.duration || searchItem.duration}`);
  }
  if (searchItem?.views || detailData.views) {
    meta.push(`👁️ Views: ${detailData.views || searchItem.views}`);
  }
  if (searchItem?.rating || detailData.rating) {
    meta.push(`⭐ Rating: ${detailData.rating || searchItem.rating}`);
  }
  if (meta.length > 0) parts.push(meta.join(' | '));

  return parts.join('\n').trim() || 'No description available.';
}

async function downloadVideoBuffer(videoUrl) {
  const res = await axios.get(videoUrl, {
    responseType: 'arraybuffer',
    timeout: DOWNLOAD_TIMEOUT,
    maxRedirects: 5,
    headers: {
      'User-Agent': 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36',
      'Referer': new URL(videoUrl).origin + '/'
    }
  });

  const buf = Buffer.from(res.data);
  if (!buf || buf.length < 1024) {
    throw new Error('Downloaded video file is empty or too small');
  }
  return buf;
}

cmd({
  pattern: 'test',
  alias: ['autotest', 'quickmp4'],
  desc: 'Fetch videos by query and quantity with title & description from single API base URL',
  category: 'tools',
  react: '⚡',
  use: '.test <query> [quantity]',
  filename: __filename
}, async (conn, mek, m, { from, reply, q }) => {
  try {
    const { query, quantity } = parseQueryAndQuantity(q);
    if (!query) {
      return reply(
        '⚡ *AUTO TEST FLOW*\n\n' +
        'Use:\n' +
        '• `.test <query>` (1 video)\n' +
        '• `.test <query> 3` (3 videos)\n\n' +
        `🌐 API Base: ${API_BASE_URL}`
      );
    }

    await conn.sendMessage(from, { react: { text: '⏳', key: mek.key } });

    const searchUrl = `${API_BASE_URL}/xnxx/search?query=${encodeURIComponent(query)}`;
    const searchRes = await axios.get(searchUrl, { timeout: API_TIMEOUT });
    const items = Array.isArray(searchRes?.data?.data) ? searchRes.data.data : [];

    if (items.length === 0) {
      await conn.sendMessage(from, { react: { text: '❌', key: mek.key } });
      return reply(`❌ Koi result nahi mila: *${query}*`);
    }

    let sentCount = 0;
    const errors = [];

    for (const item of items) {
      if (sentCount >= quantity) break;

      const vidId = extractVideoId(item);
      if (!vidId) continue;

      const title =
        item?.title ||
        item?.name ||
        `Video ${sentCount + 1}`;

      try {
        const getUrl = `${API_BASE_URL}/xnxx/get?id=${encodeURIComponent(vidId)}`;
        const getRes = await axios.get(getUrl, { timeout: API_TIMEOUT });
        const detailPayload = getRes?.data;

        if (!detailPayload) {
          errors.push(`${title}: Empty detail response`);
          continue;
        }

        const mp4Url = findDirectMp4(detailPayload);
        if (!mp4Url) {
          errors.push(`${title}: Direct .mp4 not found`);
          continue;
        }

        const videoBuf = await downloadVideoBuffer(mp4Url);
        const sizeMB = (videoBuf.length / 1048576).toFixed(2);
        const description = buildDescription(item, detailPayload);

        const caption =
          `🎬 *Title:* ${title}\n\n` +
          `📝 *Description:*\n${description}\n\n` +
          `📦 *Size:* ${sizeMB} MB (${sentCount + 1}/${quantity})`;

        await conn.sendMessage(from, {
          video: videoBuf,
          mimetype: 'video/mp4',
          fileName: `${cleanFileName(title)}.mp4`,
          caption
        }, { quoted: mek });

        sentCount += 1;
      } catch (err) {
        errors.push(`${title}: ${err?.response?.status || err?.message || 'error'}`);
      }
    }

    if (sentCount === 0) {
      await conn.sendMessage(from, { react: { text: '❌', key: mek.key } });
      return reply(
        `❌ *${query}* ke liye koi video download/send nahi ho saki.\n` +
        (errors.length ? `\nDetails:\n• ${errors.slice(0, 3).join('\n• ')}` : '')
      );
    }

    await conn.sendMessage(from, { react: { text: '✅', key: mek.key } });
    if (sentCount < quantity && errors.length > 0) {
      await reply(
        `⚠️ Requested: *${quantity}*, Sent: *${sentCount}*\n` +
        `Kuch items mein error aaya:\n• ${errors.slice(0, 3).join('\n• ')}`
      );
    }
  } catch (err) {
    console.error('[.test error]', err?.message || err);
    try { await conn.sendMessage(from, { react: { text: '❌', key: mek.key } }); } catch (_) {}
    return reply(`❌ Error: ${err?.response?.status || err?.message || err}`);
  }
});
