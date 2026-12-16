// plugins/pinterest.js — .pinimg + .pinvideo (Pinterest image search + video download)
//   .pinimg — search Pinterest images by query or trending category:
//     API: prexzyapis /search/pinterest?q=<query> → { status, data: [image URLs] }
//     → top 5 images sent (last one with the caption).
//     NOTE (2026-12-16, probed 3x): prexzyapis is DOWN — HTTP 500
//     { status: false, error: "error 403 Forbidden" } (their upstream is 403).
//     The command is wired and ready with 1 retry; when the API is back it
//     works. If it stays down, Zahid will send another Pinterest search API.
//   .pinvideo — download a Pinterest video from its link:
//     API: adeel-xtech /api/pinterest-video?url=<pin-url> → { status, result: <video URL> }
//     (endpoint is alive — a bad link returns a structured 404; a positive
//     live test needs a real pin.it / pinterest.com video link.)
//   Category: downloader. Existing .pin (plugins/social.js, aliases pinterest /
//   pindl) is untouched — .pinvideo does NOT use 'pindl' or 'pinterest' as aliases.
//   All replies in English (new-command rule, 2026-12-15).
'use strict';

const axios = require('axios');
const { cmd } = require('../cmd');

const CAT = 'downloader';
const PIN_SEARCH_API = 'https://prexzyapis.com/search/pinterest';
const PIN_VIDEO_API = 'https://adeel-xtech-apis.vercel.app/api/pinterest-video';
const FOOTER = '> 𝐏σєωяє∂ 𝐁у 𝐀ꪝ𝛂͜η̽ 𝐌ᴅ࿐🌹';
const UA = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36' };

const CATEGORIES = {
  boysdp: ['aesthetic boy dp pinterest', 'attitude boy profile picture', 'dark anime boy dp', 'stylish boy dp hd', 'handsome boy dp for whatsapp'],
  girlsdp: ['aesthetic girl dp pinterest', 'hijab girl dp aesthetic', 'sad aesthetic girl profile picture', 'stylish girl dp hd', 'cute anime girl dp'],
  coupledp: ['matching couple dp pinterest', 'aesthetic couple profile picture', 'romantic couple dp hd', 'anime matching couple dp', 'cute couple dp for whatsapp'],
  islamicdp: ['islamic aesthetic dp pinterest', 'quran quotes background dp', 'kaaba aesthetic wallpaper dp', 'madina dp aesthetic', 'islamic reminder profile picture'],
  saddp: ['sad aesthetic dp pinterest', 'alone boy sad dp', 'broken heart profile picture', 'dark sad dp for whatsapp', 'crying girl aesthetic dp'],
  poetryimg: ['urdu poetry aesthetic images', '2 line urdu poetry dp', 'deep urdu poetry photo pinterest', 'aesthetic poetry background', 'sad poetry status photo'],
  dressimg: ['eid dress design aesthetic', 'kurti design for girls pinterest', 'lawn suit neck design 2026', 'stylish bridal dress design', 'men kurta pajama design'],
  urduquote: ['urdu quotes aesthetic pinterest', 'deep islamic quotes urdu', 'attitude quotes in urdu background', 'motivational urdu quotes photo', 'life lesson urdu quotes'],
  'wallpaper search': ['4k phone wallpaper aesthetic', 'dark nature wallpaper 4k', 'anime wallpaper 4k pinterest', 'aesthetic minimalist wallpaper', 'car wallpaper 4k phone'],
  background: ['aesthetic background HD pinterest', 'editing background HD', 'dark aesthetic background photo', 'poster background design HD', 'banner background aesthetic'],
};

const pinimgMenu = (p) => {
  const cats = Object.keys(CATEGORIES).map((c) => `🔹 *${p}pinimg ${c}*`).join('\n');
  return `📌 *PINTEREST IMAGE SEARCH*\n\n🔍 *Usage:* ${p}pinimg <your query>\n💡 *Example:* ${p}pinimg cat\n\n*Trending categories:*\n\n${cats}\n\n💡 A category runs one of its 5 trending searches at random.\n\n${FOOTER}`;
};

/** Pinterest image search. 1 retry — the API is flaky (500 / upstream 403, Dec 2026). */
async function searchPinterestImages(query) {
  let lastErr = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const { data } = await axios.get(PIN_SEARCH_API, { params: { q: query }, timeout: 30000, headers: UA });
      if (data?.status && Array.isArray(data.data) && data.data.length) {
        return data.data.filter((u) => typeof u === 'string' && /^https?:\/\//i.test(u));
      }
      throw new Error(data?.error || 'No images found for this query.');
    } catch (e) {
      lastErr = e;
      if (attempt === 0) await new Promise((r) => setTimeout(r, 2000));
    }
  }
  throw lastErr || new Error('Pinterest search failed.');
}

/** Pinterest video URL for a pin link. */
async function fetchPinterestVideo(url) {
  const { data } = await axios.get(PIN_VIDEO_API, { params: { url }, timeout: 25000, headers: UA });
  if (!data?.status || !data.result) throw new Error(data?.error || 'Could not find any video for this link.');
  return String(data.result);
}

cmd({
  pattern: 'pinimg',
  alias: ['pinimage', 'pinphoto', 'pinpics'],
  desc: 'Search and download Pinterest images by query or category',
  category: CAT,
  react: '🖼️',
  filename: __filename,
}, async (conn, mek, m, ctx) => {
  try {
    const q = (ctx.text || ctx.q || '').trim();
    if (!q) return ctx.reply(pinimgMenu(ctx.prefix || '.'));

    const input = q.toLowerCase();
    let searchQuery = q;
    let categoryName = 'Custom Search';
    if (CATEGORIES[input]) {
      categoryName = input.toUpperCase();
      const list = CATEGORIES[input];
      searchQuery = list[Math.floor(Math.random() * list.length)];
    }

    let imageUrls;
    try {
      imageUrls = (await searchPinterestImages(searchQuery)).slice(0, 5);
    } catch (e) {
      console.error('[pinimg]', e.message);
      return ctx.reply('❌ Pinterest search is not available right now — the image API is returning an error. Please try again later.');
    }
    if (!imageUrls.length) return ctx.reply('❌ No images found for this query!');

    const captionText =
      `📌 *Pinterest Images*\n\n` +
      `🔍 *Query:* ${searchQuery}\n` +
      `📂 *Category:* ${categoryName}\n` +
      `🖼️ *Total Images:* ${imageUrls.length}\n\n${FOOTER}`;

    for (let i = 0; i < imageUrls.length; i++) {
      const isLast = i === imageUrls.length - 1;
      await ctx.sock.sendMessage(ctx.jid, {
        image: { url: imageUrls[i] },
        caption: isLast ? captionText : '',
      }, { quoted: ctx.msg });
    }
  } catch (err) {
    console.error('[pinimg]', err);
    return ctx.reply('❌ Error fetching images from Pinterest.');
  }
});

cmd({
  pattern: 'pinvideo',
  alias: ['pinv', 'pinterestvideo', 'pvideo'],
  desc: 'Download a Pinterest video from its link',
  category: CAT,
  react: '📌',
  filename: __filename,
}, async (conn, mek, m, ctx) => {
  try {
    const q = (ctx.text || ctx.q || '').trim();
    if (!q) return ctx.reply(`❌ Please provide a valid Pinterest video link!\n\n*Example:* .pinvideo https://pin.it/...`);
    const url = (q.match(/https?:\/\/[^\s]+/i) || [])[0] || null;
    if (!url || (!url.includes('pinterest.com') && !url.includes('pin.it'))) {
      return ctx.reply('❌ Invalid Pinterest URL! Please provide a valid pin.it or pinterest.com link.');
    }
    const videoUrl = await fetchPinterestVideo(url);
    const captionText =
      `📌 *Pinterest Video*\n\n` +
      `⚙️ *Status:* Downloaded\n\n${FOOTER}`;
    await ctx.sock.sendMessage(ctx.jid, {
      video: { url: videoUrl },
      mimetype: 'video/mp4',
      caption: captionText,
    }, { quoted: ctx.msg });
  } catch (err) {
    console.error('[pinvideo]', err.message);
    return ctx.reply(`❌ Error: ${err.message}`);
  }
});

module.exports = { searchPinterestImages, fetchPinterestVideo, CATEGORIES, pinimgMenu };
