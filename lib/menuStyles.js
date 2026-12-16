'use strict';
// lib/menuStyles.js — menu style registry + shared renderers (AWAN MD v2, 2026-12-15)
//   8 styles: simple (default), catalog, queen, pick, native, location, carousel, latest
//   .menu router + .setmenu + direct .menu<name> commands use this registry.
//   ROUND 2 fixes (2026-12-15, live test feedback): FIX 1 pick channel card
//   (upar card, neeche link nahi) · FIX 2 native sirf single_select (koi
//   channel nahi) · FIX 3 location thumbnail isJpeg + List Menu -> .menu ·
//   FIX 4 carousel lib/ui.js sendCarousel se (max 10 cards) · FIX 5 latest
//   title '' + footer aik dafa.
//   ROUND 3 fixes (2026-12-16, Zahid ki live-test feedback):
//   FIX 1 native EK hi message (image header + info + single_select, alag
//   message nahi) · FIX 2 pick channel card — REAL post ka serverMessageId
//   (newsletter.js se, fake id nahi; JID + naam se card nahi banta — live
//   proof) · FIX 3 carousel card 2 (blank image card) hata diya — 9 cards ·
//   FIX 4 location card — biz node HAMESHA (.alive/drama jaisa; 1:1 me []
//   bhejne se pic nahi aati thi).
//   All categories DYNAMIC from getMenuCommands() — nothing hardcoded.
//   Branding is ALWAYS AWAN MD (config): bot name, footer, version 2.0,
//   developer wa.me/923346915992, channel 0029Vb8NgQZ9hXFEVC0an42D.
//   No other bot's name, link, image or newsletter is used anywhere here.
//   Relay rule (commit 1e611cc): 1:1 / self-DM me koi biz/bot additionalNodes
//   nahi — Baileys khud kabhi ye nodes nahi bhejta, WhatsApp 1:1 me native_flow
//   buttons strip kar deta hai. Groups me biz node rehta hai (proven path).
//   YE RULE SIRF native_flow interactive messages ke liye hai — location card
//   (legacy buttonsMessage) is se MUSTASNA hai: .alive aur drama.js biz node
//   HAMESHA bhejte hain aur unki pic dikhti hai (ROUND 3 FIX 4, neeche
//   buildLocationRelayNodes dekho). Plain listMessage (native) ko koi additionalNodes nahi chahiye — Baileys ka
//   standard tareeqa hai, 1:1 aur group dono me chalta hai.

const fs = require('fs');
const path = require('path');
const { getMenuCommands, register: registerReply } = require('../cmd');
const { getUptime } = require('./functions');
const { withForward, getLastChannelPostId } = require('./newsletter');
const { resolveBotImage } = require('./settings');
const { newsletter: newsletterCfg } = require('../config');
const { proto, generateWAMessageFromContent, prepareWAMessageMedia } = require('wahab-baileys');

const CHANNEL_URL = 'https://whatsapp.com/channel/0029Vb8NgQZ9hXFEVC0an42D';
const DEV_CHAT_URL = 'https://wa.me/923346915992';
const CREATE_BOT_URL = 'https://awan-md.vercel.app';
const MENU_TTL_MS = 15 * 60 * 1000;   // reply-number window (replySession default bhi 15 min hai)
const REPLY_HANDLER = 'menu:pick';

// ─── Shared helpers (plugins/menu.js se liye gaye — simple renderer waisa hi rahe) ───

// Menu ki tasveer: assets/bot.png (na mile to sirf text)
const IMAGE_PATH = path.join(__dirname, '..', 'assets', 'bot.png');
let imageCache;
const menuImage = () => {
  if (imageCache === undefined) {
    try { imageCache = fs.readFileSync(IMAGE_PATH); } catch { imageCache = null; }
  }
  return imageCache;
};

// Category ka emoji (optional). Order bhi yahi hai; baqi categories end me aati hain.
const EMOJI = {
  owner: '👑', islamic: '🕌', downloader: '📥', ai: '🧠', group: '👥',
  fun: '🎪', settings: '⚙️', tools: '🛠️', automation: '🤖', general: '📌', dev: '🧑‍💻',
};
const ORDER = Object.keys(EMOJI);

// Nayi categories ke liye 10 emojis (category ke naam ke hisaab se consistent pick honge)
const DEFAULT_EMOJIS = ['📁', '✨', '⚡', '🎯', '🔥', '🌟', '📦', '🧩', '🚀', '🔮'];

function getCategoryEmoji(cat) {
  if (EMOJI[cat]) return EMOJI[cat];
  let hash = 0;
  for (const ch of String(cat || '')) {
    hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  }
  return DEFAULT_EMOJIS[hash % DEFAULT_EMOJIS.length];
}

// Sirf Category ke liye Bold Upper (𝐀-𝐙)
const BOLD_UPPER = [...'𝐀𝐁𝐂𝐃𝐄𝐅𝐆𝐇𝐈𝐉𝐊𝐋𝐌𝐍𝐎𝐏𝐐𝐑𝐒𝐓𝐔𝐕𝐖𝐗𝐘𝐙'];
const CAT_UPPER_MAP = new Map();
for (let i = 0; i < 26; i++) {
  CAT_UPPER_MAP.set(String.fromCharCode(65 + i), BOLD_UPPER[i]);
  CAT_UPPER_MAP.set(String.fromCharCode(97 + i), BOLD_UPPER[i]);
}

// Sirf Command Pattern ke liye Italic Bold Lower (𝙖-𝙯)
const ITALIC_BOLD_LOWER = [...'𝙖𝙗𝙘𝙙𝙚𝙛𝙜𝙝𝙞𝙟𝙠𝙡𝙢𝙣𝙤𝙥𝙦𝙧𝙨𝙩𝙪𝙫𝙬𝙭𝙮𝙯'];
const CMD_LOWER_MAP = new Map();
for (let i = 0; i < 26; i++) {
  CMD_LOWER_MAP.set(String.fromCharCode(97 + i), ITALIC_BOLD_LOWER[i]);
}

function toCatBoldUpper(str) {
  return [...String(str || '')].map((ch) => CAT_UPPER_MAP.get(ch) || ch).join('');
}

function toCmdItalicLower(str) {
  return [...String(str || '').toLowerCase()].map((ch) => CMD_LOWER_MAP.get(ch) || ch).join('');
}

// PKT waqt (Asia/Karachi): time (hh:mm AM/PM), timeSec (hh:mm:ss AM/PM), day, date (DD/MM/YYYY)
function formatDateTimePKT(timeZone = 'Asia/Karachi') {
  const now = new Date();
  const opts = timeZone ? { timeZone } : {};
  const time = new Intl.DateTimeFormat('en-US', { ...opts, hour: '2-digit', minute: '2-digit', hour12: true }).format(now);
  const timeSec = new Intl.DateTimeFormat('en-US', { ...opts, hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true }).format(now);
  const day = new Intl.DateTimeFormat('en-US', { ...opts, weekday: 'long' }).format(now);
  const parts = new Intl.DateTimeFormat('en-GB', { ...opts, day: '2-digit', month: '2-digit', year: 'numeric' }).formatToParts(now);
  const d = parts.find((p) => p.type === 'day')?.value || '';
  const m = parts.find((p) => p.type === 'month')?.value || '';
  const y = parts.find((p) => p.type === 'year')?.value || '';
  return { time, timeSec, day, date: `${d}/${m}/${y}` };
}

function getRamUsageMB() {
  const os = require('os');
  const totalMB = Math.round(os.totalmem() / (1024 * 1024));
  const freeMB = Math.round(os.freemem() / (1024 * 1024));
  const usedMB = Math.max(0, totalMB - freeMB);
  return `${usedMB}/${totalMB}MB`;
}

function getPlatformLabel(config) {
  const os = require('os');
  if (config.platform) return config.platform;
  const isVps = Boolean(process.env.SSH_CONNECTION || process.env.PM2_HOME || os.platform() === 'linux');
  return isVps ? `vps (${os.type()} ${os.arch()})` : `${os.platform()} (${os.arch()})`;
}

// 'downloader' -> 'Downloader' · 'ai' -> 'Ai'
const titleCase = (s) => {
  const t = String(s || '').trim();
  return t ? t[0].toUpperCase() + t.slice(1).toLowerCase() : t;
};

// 1-20: ❶..⓴, uske baad '21.' jaisa plain number
const CIRCLED = ['❶', '❷', '❸', '❹', '❺', '❻', '❼', '❽', '❾', '❿', '⓫', '⓬', '⓭', '⓮', '⓯', '⓰', '⓱', '⓲', '⓳', '⓴'];
const circled = (n) => (n >= 1 && n <= 20 ? CIRCLED[n - 1] : `${n}.`);

// Category slug: sirf chhote harf + number + '-' (list row id / callback id ke liye)
const slugify = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'misc';

// ─── Categories (DYNAMIC — getMenuCommands se, kabhi hardcoded nahi) ───

/** getMenuCommands() ki list ko category-wise group karo (ORDER phir alphabetical). */
function groupCategories(list) {
  const byCat = new Map();
  for (const c of list || []) {
    if (!c || !c.pattern || !c.category) continue;
    const cat = String(c.category).toLowerCase().trim();
    if (!byCat.has(cat)) byCat.set(cat, []);
    byCat.get(cat).push(String(c.pattern));
  }
  const cats = [...byCat.keys()]
    .filter((cat) => (byCat.get(cat) || []).length > 0)
    .sort((a, b) => {
      const ia = ORDER.indexOf(a), ib = ORDER.indexOf(b);
      if (ia !== -1 && ib !== -1) return ia - ib;
      if (ia !== -1) return -1;
      if (ib !== -1) return 1;
      return a.localeCompare(b);
    })
    .map((cat) => {
      const names = [...new Set(byCat.get(cat))].sort((a, b) => a.localeCompare(b));
      return { slug: slugify(cat), name: cat, count: names.length, commands: names };
    });
  return cats;
}

/** Aik category ka Quran-style box (menu.js wala format — sab styles me yahi istemal hota hai). */
function categoryBox(catName, names, prefix) {
  const list = [...new Set(names || [])].sort((a, b) => a.localeCompare(b));
  if (!list.length) return '';
  const icon = getCategoryEmoji(catName);
  const styledCat = toCatBoldUpper(catName);
  const lines = list.map((n) => `┃ ➥ ${prefix}${toCmdItalicLower(n)}`).join('\n');
  return [
    `╭━━━〔 ${icon} \`${styledCat}\` (${list.length}) 〕━━━┈⊷`,
    lines,
    `╰━━━━━━━━━━━━━━━━━━━━━━━━┈⊷`,
  ].join('\n');
}

// ─── 1:1 rule (commit 1e611cc — lib/ui.js / plugins/menu2.js wala hi rule) ───

/** Non-group (1:1 / self-DM) par koi additionalNodes nahi; groups me biz node waisa hi. */
function buildAdditionalNodes(jid) {
  if (jid && !String(jid).endsWith('@g.us')) return [];
  return [
    {
      tag: 'biz',
      attrs: {},
      content: [
        {
          tag: 'interactive',
          attrs: { type: 'native_flow', v: '1' },
          content: [{ tag: 'native_flow', attrs: { v: '2', name: 'mixed' }, content: undefined }],
        },
      ],
    },
  ];
}

// ─── Channel card (FIX 1 round 2 + ROUND 3 FIX 2, 2026-12-16 — UGCF jaisa upar channel card) ───

/**
 * Channel card context: message ke UPAR channel card (pic + naam + Follow)
 * dikhane ke liye — forwardedNewsletterMessageInfo.
 *   • NO isForwarded / forwardingScore — wo "Forwarded many times" label
 *     dikhata hai aur card ko dabata hai (round 2, pic 1).
 *   • serverMessageId SIRF tab jab kisi REAL channel post ka id mila ho
 *     (newsletter.js getLastChannelPostId — bot ki auto-react listener se).
 *     ROUND 2 me JID + naam hi bheje the ("hi kaafi hain" — GHALAT nikla:
 *     Zahid ka live test 2026-12-16: card abhi bhi nahi lag raha). WhatsApp
 *     card ke liye post ka id chahiye taake wo asal post se link kare.
 *   • NO fake serverMessageId — koi banawati number nahi; post id na ho to
 *     field hi mat bhejo (tab card nahi dikhega — restart ke baad pehli
 *     channel post aane tak — lekin ghalat card bhi nahi dikhega).
 *   • JID + naam hamesha config/newsletter se — kabhi hardcode nahi.
 *   NOTE: ye construction proto se verify hai (wire par sahi jata hai),
 *   lekin WhatsApp client ka card render karna LIVE TEST se prove hona
 *   baaki hai — dev par .menu4 dekh kar confirm karo.
 */
function channelCardContext() {
  const fnmi = {
    newsletterJid: newsletterCfg.jid,
    newsletterName: newsletterCfg.name,
  };
  let postId = null;
  try {
    postId = typeof getLastChannelPostId === 'function' ? getLastChannelPostId(newsletterCfg.jid) : null;
  } catch { postId = null; }
  // serverMessageId proto me int32 hai — sirf chhota positive integer lo,
  // warna field chhor do (wrap hua ghalat id bhejne se behtar hai).
  const n = Number(postId);
  if (postId != null && Number.isInteger(n) && n > 0 && n <= 2147483647) fnmi.serverMessageId = n;
  return {
    contextInfo: {
      forwardedNewsletterMessageInfo: fnmi,
    },
  };
}

/**
 * Location card relay nodes (ROUND 3 FIX 4): biz node HAMESHA — 1:1 me bhi.
 *   ROOT CAUSE: renderLocation 1:1 me buildAdditionalNodes se [] bhejta tha
 *   (1e611cc rule), aur pic nahi aati thi; .alive (plugins/general.js) aur
 *   drama.js wahi buttonsMessage + locationMessage + headerType 6 payload
 *   biz node ke SAATH bhejte hain aur unki pic 1:1 me dikhti hai (screenshot
 *   2026-12-16: .alive ki pic clean, .menu6 ki nahi). Thumbnail pipeline
 *   ek jaisa hai (sharp/jimp JPEG, source bhi wahi bot.png/botImage) — farq
 *   SIRF relay nodes ka tha. 1e611cc rule native_flow buttons ke strip hone
 *   par tha; legacy buttonsMessage ke buttons .alive me biz node ke saath
 *   1:1 me dikhte hain, is liye yahan node wapas lagana safe hai.
 */
function buildLocationRelayNodes() {
  return [
    {
      tag: 'biz',
      attrs: {},
      content: [
        {
          tag: 'interactive',
          attrs: { type: 'native_flow', v: '1' },
          content: [{ tag: 'native_flow', attrs: { v: '9', name: 'mixed' }, content: undefined }],
        },
      ],
    },
  ];
}

/** JPEG magic check (FF D8 FF) + min length — thumbnail hamesha real JPEG ho. */
function isJpegBuffer(buf) {
  return (
    Buffer.isBuffer(buf) &&
    buf.length > 50 &&
    buf[0] === 0xff &&
    buf[1] === 0xd8 &&
    buf[2] === 0xff
  );
}

// ─── Images (USER ki bot image — wahi source jo menu.js / menu2.js use karte hain) ───

/** User ki apni bot image (base64) ho to Buffer, warna default bot.png (ya null). */
function menuImageFor(config) {
  return resolveBotImage(config?.botImage, menuImage());
}

/**
 * Location card thumbnail: user ki image ko 320x180 cover JPEG me fit karo
 * (drama thumbnail wala pattern) taake bari ya chhoti image dono card par fit ho.
 * FIX 3 (2026-12-15): har step ka output isJpeg se validate karo — raw non-JPEG
 * (PNG/WebP) buffer jpegThumbnail me bheja to card par pic nahi aati (green map
 * dikhta hai, pic 3). Na bane to khaali buffer (koi thumbnail nahi).
 */
async function locationThumbnail(imageBuf) {
  const raw = Buffer.isBuffer(imageBuf) && imageBuf.length ? imageBuf : menuImage();
  if (!raw || !raw.length) return Buffer.alloc(0);
  try {
    const sharp = require('sharp');
    const out = await sharp(raw).resize(320, 180, { fit: 'cover', position: 'centre' }).jpeg({ quality: 75 }).toBuffer();
    if (isJpegBuffer(out)) return out;
  } catch { /* jimp try karo */ }
  try {
    const jimpMod = require('jimp');
    const Jimp = jimpMod.Jimp || jimpMod.default || jimpMod;
    const img = await Jimp.read(raw);
    if (typeof img.cover === 'function') img.cover(320, 180);
    else if (typeof img.resize === 'function') img.resize(320, 180);
    if (typeof img.quality === 'function') img.quality(75);
    let out = null;
    if (typeof img.getBufferAsync === 'function') out = await img.getBufferAsync(Jimp.MIME_JPEG || 'image/jpeg');
    else if (typeof img.getBuffer === 'function') out = await img.getBuffer(Jimp.MIME_JPEG || 'image/jpeg');
    if (isJpegBuffer(out)) return out;
  } catch { /* raw buffer lo */ }
  if (isJpegBuffer(raw) && raw.length <= 150 * 1024) return raw;
  return Buffer.alloc(0);
}

// ─── Pure text builders (testable — inme koi send nahi, sirf text/payload) ───

/** Simple style (Quran-style boxes) — plugins/menu.js wala text, waisa hi. */
function buildSimpleText({ prefix, userName, ownerName, botTitle, version, ramText, platform, uptime, totalCmds, time, day, date, cats, footer }) {
  const head = [
    `╭━━━〔 🤖 *${botTitle}* 〕━━━┈⊷`,
    `┃ ❃ *𝐏𝐫𝐞𝐟𝐢𝐱* : ${prefix}`,
    `┃ ❃ *𝐔𝐬𝐞𝐫* : ${userName}`,
    `┃ ❃ *𝐎𝐰𝐧𝐞𝐫* : ${ownerName}`,
    `┃ ❃ *𝐓𝐢𝐦𝐞* : ${time}`,
    `┃ ❃ *𝐃𝐚𝐲* : ${day}`,
    `┃ ❃ *𝐃𝐚𝐭𝐞* : ${date}`,
    `┃ ❃ *𝐕𝐞𝐫𝐬𝐢𝐨𝐧* : ${version}`,
    `┃ ❃ *𝐂𝐦𝐝𝐬* : ${totalCmds}`,
    `┃ ❃ *𝐑𝐚𝐦* : ${ramText}`,
    `┃ ❃ *𝐔𝐩𝐭𝐢𝐦𝐞* : ${uptime}`,
    `┃ ❃ *𝐏𝐥𝐚𝐭𝐟𝐨𝐫𝐦* : ${platform}`,
    `╰━━━━━━━━━━━━━━━━━━━━━━━━┈⊷`,
  ].join('\n');
  const blocks = (cats || []).map((c) => categoryBox(c.name, c.commands, prefix)).filter(Boolean);
  return `${head}\n${blocks.join('\n')}\n${footer || ''}`;
}

/** Queen style: decorative header + OWNER/DATE/TIME + numbered category list + footer lines. */
function buildQueenText({ botName, ownerName, date, timeSec, cats, prefix }) {
  const lines = [
    `╭─── ❤️ ───╮`,
    `💕 ${botName} 💕`,
    `╰─── ❤️ ───╯`,
    ``,
    `👤 OWNER : ${ownerName} 💕`,
    `📅 DATE : ${date}`,
    `⏰ TIME : ${timeSec}`,
    ``,
    `🌸 🌷 🌺 🌸 🌷 🌺`,
    ``,
  ];
  (cats || []).forEach((c, i) => {
    lines.push(`${circled(i + 1)}  ${titleCase(c.name)} Cmd List (${c.count}) ${getCategoryEmoji(c.name)}`);
    lines.push(`________________`);
  });
  lines.push(``);
  lines.push(`${prefix}help: Bot Helper`);
  lines.push(`${prefix}settings: Bot Settings Change`);
  return lines.join('\n');
}

/** Pick style: "Pick a Category / Reply with a number" + numbered list (FIX 1: koi channel line nahi — channel upar card me aata hai, channelCardContext se). */
function buildPickText({ botName, cats, prefix }) {
  const lines = [
    `👑 ${botName}`,
    ``,
    `Pick a Category`,
    `Reply with a number, e.g. 1`,
    ``,
  ];
  (cats || []).forEach((c, i) => {
    lines.push(`→ ${i + 1} ${titleCase(c.name)} (${c.count})`);
  });
  lines.push(``);
  lines.push(`🌐 All Commands: type ${prefix}menu`);
  return lines.join('\n');
}

/** Native style: image caption — info block (Creator = bot name). */
function buildNativeInfo({ botName, prefix, totalCmds }) {
  return [
    `✗ || ${botName} || ✗`,
    ``,
    `› Creator : ${botName}`,
    `› Prefix : ${prefix}`,
    `› Commands : ${totalCmds}`,
    `› Create bot : ${CREATE_BOT_URL}`,
    ``,
    `Tip: ${prefix}help <command> for details`,
  ].join('\n');
}

/** Native style: listMessage fields (description / buttonText / sections / footer). */
function buildNativeList({ cats }) {
  const rows = (cats || []).map((c) => ({
    title: `${getCategoryEmoji(c.name)} ${titleCase(c.name)} (${c.count})`.slice(0, 24),
    rowId: `native:category:${c.slug}`,
    description: `${c.count} commands — tap to view`,
  }));
  return {
    description: 'Pick a Category — tap a row below, or reply to this message with a number.',
    buttonText: '☰ Open menu',
    sections: [{ title: 'Categories', rows }],
    footerText: 'Reply to this message with a number. Valid for only 15 minutes.\nTip: .help <command> for details',
  };
}

/**
 * Native style: SIRF EK button (FIX 2) — single_select "Open menu", categories
 * andar (Apple Music wali command jaisa). sendBtns (lib/ui) se bhejte hain.
 */
function buildNativeButtons({ cats }) {
  const rows = (cats || []).map((c) => ({
    id: `native:category:${c.slug}`,
    title: `${getCategoryEmoji(c.name)} ${titleCase(c.name)} (${c.count})`.slice(0, 24),
    description: `${c.count} commands — tap to view`,
  }));
  return [
    {
      name: 'single_select',
      buttonParamsJson: JSON.stringify({
        title: '☰ Open menu',
        sections: [{ title: 'Categories', rows }],
      }),
    },
  ];
}

/** Latest style: decorative box, AWAN MD values (version 2.0). FIX 5: footer text me nahi — sirf sendBtns wale footer slot me (warna do baar aata hai). */
function buildLatestText({ botName, version, ownerName, time, prefix, totalCmds }) {
  return [
    `*╭ׂ┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣─̇─̣─᛭*`,
    `*│ ╌─̇─̣⊰ 🎭 ${botName} 🎭 ⊱┈─̇─̣╌*`,
    `*│─̇─̣┄┄┄┄┄┄┄┄┄┄┄┄┄─̇─̣*`,
    `*│❀ 📱 𝐁𝐨𝐭:* ${botName}`,
    `*│❀ 🔖 𝐕𝐞𝐫𝐬𝐢𝐨𝐧:* ${version}`,
    `*│❀ 👤 𝐎𝐰𝐧𝐞𝐫:* ${ownerName}`,
    `*│❀ ⏰ 𝐓𝐢𝐦𝐞:* ${time}`,
    `*│❀ 🔣 𝐏𝐫𝐞𝐟𝐢𝐱:* ${prefix}`,
    `*│❀ 📊 𝐂𝐨𝐦𝐦𝐚𝐧𝐝𝐬:* ${totalCmds}`,
    `*╰┄─̣┄─̇─̣┄─̇─̣┄─̇─̣┄─̇─̣─̇─̣─᛭*`,
    ``,
    `> *OPEN MENU — Please select a category from the button menu below!*`,
  ].join('\n');
}

/** Latest style: single_select (dynamic categories) + Developer Chat + Channel. NO group button. */
function buildLatestButtons({ cats }) {
  const rows = (cats || []).map((c) => ({
    id: `latest:category:${c.slug}`,
    title: `${getCategoryEmoji(c.name)} ${titleCase(c.name)}`.slice(0, 24),
    description: `${c.count} commands — tap to view`,
  }));
  return [
    {
      name: 'single_select',
      buttonParamsJson: JSON.stringify({
        title: 'OPEN MENU',
        sections: [{ title: 'AVAILABLE CATEGORIES', rows }],
      }),
    },
    { name: 'cta_url', buttonParamsJson: JSON.stringify({ display_text: '💬 Developer Chat', url: DEV_CHAT_URL }) },
    { name: 'cta_url', buttonParamsJson: JSON.stringify({ display_text: '📢 Channel', url: CHANNEL_URL }) },
  ];
}

/** Location style: body + footer (thumbnail alag se banta hai). */
function buildLocationContent({ senderName, botName, footer }) {
  return {
    contentText: [
      `Hello ${senderName} 👋`,
      ``,
      `Welcome to *${botName}*`,
      ``,
      'Tap a button below to continue.',
    ].join('\n'),
    footerText: footer || botName,
  };
}

/**
 * Categories ko maxGroups contiguous groups me pack karo (order waisi hi).
 * Cats groups se kam hon to aik aik ka group. Har group aik carousel card.
 */
function packCarouselGroups(cats, maxGroups) {
  const list = [...(cats || [])];
  const n = Math.max(1, Math.floor(maxGroups) || 1);
  if (list.length <= n) return list.map((c) => [c]);
  const groups = [];
  const base = Math.floor(list.length / n);
  let extra = list.length % n;
  let i = 0;
  while (i < list.length) {
    const size = base + (extra > 0 ? 1 : 0);
    if (extra > 0) extra--;
    groups.push(list.slice(i, i + size));
    i += size;
  }
  return groups;
}

/**
 * Carousel cards (FIX 4 round 2 + ROUND 3 FIX 3, 2026-12-16): max 10 cards.
 *   card 1 = bot info (Bot/Version/Owner/Time/Prefix/Commands)
 *   card 2 = AI category + AI ki SAARI commands (poori — WhatsApp khud Read more lagata hai)
 *   card 3-9 = baaki categories, packCarouselGroups se 7 groups (chhoti merge)
 * ROUND 3: card 2 (bot image — sirf naam + "Welcome", koi commands nahi)
 * HATA DIYA — Zahid: wo card bilkul blank/clean dikhta tha. Image header
 * waise bhi har card par lagta hai (renderCarousel har card ko image deta
 * hai), is liye alag image card ki zaroorat nahi. Total ab 9 cards.
 * Kisi card par KOI button nahi. Returns [{ title, text, buttons: [] }].
 */
function buildCarouselCards({ cats, botName, prefix, version, ownerName, time, totalCmds }) {
  const list = [...(cats || [])];
  const aiIdx = list.findIndex((c) => c.slug === 'ai' || c.name === 'ai');
  const ai = aiIdx >= 0 ? list[aiIdx] : null;
  const rest = aiIdx >= 0 ? [...list.slice(0, aiIdx), ...list.slice(aiIdx + 1)] : list;
  const groups = packCarouselGroups(rest, 7);
  const cards = [];
  cards.push({
    title: `🤖 ${botName}`,
    text: [
      `*${botName}*`,
      ``,
      `*𝐁𝐨𝐭: ${botName}*`,
      `*𝐕𝐞𝐫𝐬𝐢𝐨𝐧: ${version || '2.0'}*`,
      `*𝐎𝐰𝐧𝐞𝐫: ${ownerName || 'Owner'}*`,
      `*𝐓𝐢𝐦𝐞: ${time || ''}*`,
      `*𝐏𝐫𝐞𝐟𝐢𝐱: ${prefix}*`,
      `*𝐂𝐨𝐦𝐦𝐚𝐧𝐝𝐬: ${totalCmds}*`,
    ].join('\n'),
    buttons: [],
  });
  if (ai) {
    cards.push({
      title: `${getCategoryEmoji(ai.name)} ${titleCase(ai.name)}`,
      text: [
        `*${botName}*`,
        ``,
        `${getCategoryEmoji(ai.name)} *${titleCase(ai.name)}* (${ai.count})`,
        ...ai.commands.map((n) => `┃ ➥ ${prefix}${toCmdItalicLower(n)}`),
      ].join('\n'),
      buttons: [],
    });
  }
  for (const group of groups) {
    const lines = [`*${botName}*`, ``];
    for (const c of group) {
      lines.push(`${getCategoryEmoji(c.name)} *${titleCase(c.name)}* (${c.count})`);
      lines.push(...c.commands.map((n) => `┃ ➥ ${prefix}${toCmdItalicLower(n)}`));
    }
    cards.push({
      title: group.map((c) => `${getCategoryEmoji(c.name)} ${titleCase(c.name)}`).join(' + '),
      text: lines.join('\n'),
      buttons: [],
    });
  }
  return cards;
}

// ─── Callback ids (per-style namespace) ───

/**
 * Tap / list-response id parse karo:
 *   native:category:<slug>  (native list row)
 *   latest:category:<slug>  (latest single_select row)
 * Carousel ka koi callback nahi (cards par button nahi hota — redesign 2026-12-15).
 * Returns { style, slug } ya null.
 */
function parseCallbackId(text) {
  const t = String(text || '').trim();
  const m = t.match(/^(native|latest):category:([a-z0-9][a-z0-9_-]*)$/i);
  if (!m) return null;
  return { style: m[1].toLowerCase(), slug: m[2].toLowerCase() };
}

// ─── setmenu ───

function styleByKey(key) {
  return STYLES.find((s) => s.key === String(key || '').toLowerCase().trim()) || null;
}

function styleByNumber(n) {
  return STYLES.find((s) => s.num === Number(n)) || null;
}

/** db (per-user settings) se style key nikalo — na ho ya ghalat ho to 'simple'. */
function styleKeyFor(db) {
  const raw = typeof db?.get === 'function' ? db.get('menuStyle') : null;
  const k = String(raw || '').toLowerCase().trim();
  return styleByKey(k) ? k : 'simple';
}

/**
 * .setmenu input resolve karo: style naam ('queen'), preview command ('menuqueen'),
 * menu alias ('menu3' / '.menu3'), ya number ('3' / 3). Na mile to null.
 */
function resolveStyleChoice(input) {
  const v = String(input || '').trim().toLowerCase().replace(/^\./, '');
  if (!v) return null;
  if (styleByKey(v)) return v;
  const byPreview = STYLES.find((s) => s.preview.replace(/^\./, '') === v);
  if (byPreview) return byPreview.key;
  const byAlias = STYLES.find((s) => s.menuAlias.replace(/^\./, '') === v);
  if (byAlias) return byAlias.key;
  if (/^\d+$/.test(v)) {
    const byNum = styleByNumber(Number(v));
    if (byNum) return byNum.key;
  }
  return null;
}

/** .setmenu list: number + label + preview command + .menu<N> alias + current par nishan. */
function setmenuListText(currentKey, prefix) {
  const lines = STYLES.map((s) => {
    const mark = s.key === currentKey ? ' ✓ Current' : '';
    const aliasPart = s.menuAlias !== s.preview ? ` (${s.menuAlias})` : '';
    return `${s.num}. ${s.label} — ${s.preview}${aliasPart}${mark}`;
  });
  return (
    `🎨 *Menu Styles*\n\n` +
    lines.join('\n') +
    `\n\nSet with: ${prefix}setmenu <name or number>\nExample: ${prefix}setmenu queen  •  ${prefix}setmenu 3`
  );
}

// ─── Category commands reply (shared — reply-number / list tap / callback, sab yahi) ───

/**
 * Aik category ki commands bhejo (Quran-style box + footer).
 * withImage=true ho to user ki bot image ke saath (carousel/latest callbacks);
 * warna plain text. Na mile to false.
 */
async function sendCategoryCommands(ctx, slug, { withImage = false } = {}) {
  const cats = groupCategories(getMenuCommands());
  const cat = cats.find((c) => c.slug === slug);
  if (!cat) return false;
  const prefix = ctx.config?.prefix || '.';
  const footer = ctx.config?.footer || '';
  const box = categoryBox(cat.name, cat.commands, prefix);
  const text = `${box}\n\n_Reply with another number to see another category._${footer ? `\n${footer}` : ''}`;
  if (withImage) {
    const image = menuImageFor(ctx.config);
    if (image) {
      await ctx.sock.sendMessage(ctx.jid, withForward({ image, caption: text }), { quoted: ctx.msg });
      return true;
    }
  }
  await ctx.reply(text);
  return true;
}

// ─── Renderers (har style ka send — inhe .menu router / direct commands bulate hain) ───

/** Simple — current menu.js jaisa hi (Quran-style boxes), koi reply session nahi. */
async function renderSimple(ctx) {
  const { sock, jid, msg, pushName, config } = ctx;
  const prefix = config.prefix || '.';
  const list = getMenuCommands();
  const { time, day, date } = formatDateTimePKT(config.timezone || 'Asia/Karachi');
  const userName = pushName || ctx.m?.pushName || ctx.mek?.pushName || 'User';
  const ownerName = config.ownerName || 'Owner';
  const botTitle = toCatBoldUpper(config.botName || 'AWAN MD MENU');
  const version = config.botVersion || '1.0.0';
  const cats = groupCategories(list);
  const fullMenu = buildSimpleText({
    prefix, userName, ownerName, botTitle, version,
    ramText: getRamUsageMB(), platform: getPlatformLabel(config), uptime: getUptime(),
    totalCmds: list.length, time, day, date, cats, footer: config.footer || '',
  });
  const image = menuImageFor(config);
  if (image) {
    try {
      await sock.sendMessage(jid, withForward({ image, caption: fullMenu }), { quoted: msg });
      return;
    } catch (e) { console.log('Menu image error:', e.message); }
  }
  await sock.sendMessage(jid, withForward({ text: fullMenu }), { quoted: msg });
}

/** Queen — banner image + decorative header + numbered categories (reply-number session). */
async function renderQueen(ctx) {
  const { sock, jid, msg, config } = ctx;
  const prefix = config.prefix || '.';
  const cats = groupCategories(getMenuCommands());
  const { date, timeSec } = formatDateTimePKT(config.timezone || 'Asia/Karachi');
  const caption = buildQueenText({
    botName: config.botName || 'AWAN MD', ownerName: config.ownerName || 'Owner',
    date, timeSec, cats, prefix,
  });
  const image = menuImageFor(config);
  const content = image ? withForward({ image, caption }) : withForward({ text: caption });
  await ctx.sendMenu(content, REPLY_HANDLER, { cats: cats.map((c) => ({ slug: c.slug, name: c.name, count: c.count })) });
}

/** Pick — "Pick a Category" text list + upar channel card (FIX 1, reply-number session). */
async function renderPick(ctx) {
  const prefix = ctx.config.prefix || '.';
  const cats = groupCategories(getMenuCommands());
  const text = buildPickText({ botName: ctx.config.botName || 'AWAN MD', cats, prefix });
  await ctx.sendMenu({ text, ...channelCardContext() }, REPLY_HANDLER, { cats: cats.map((c) => ({ slug: c.slug, name: c.name, count: c.count })) });
}

/**
 * Native — EK HI interactive message (ROUND 3 FIX 1): image header + info
 * body + SIRF EK single_select button ("☰ Open menu", categories andar).
 *   Pehle do send hote the (image+caption, phir sendBtns se alag button
 *   message) — Zahid: tasveer wale message ke ANDAR hi native bhej send kare.
 *   sendBtns (lib/ui) image header nahi de sakta (us ka header text-only
 *   hai), is liye interactiveMessage khud banate hain — sendCarousel wala
 *   proven pattern: prepareWAMessageMedia se imageMessage, header me
 *   hasMediaAttachment: true. Reply-number + tap dono — session USI ek
 *   message par register hoti hai. Image/upload na mile to text header
 *   (bot naam) — phir bhi EK hi message, button ke saath.
 */
async function renderNative(ctx) {
  const { sock, jid, msg, config, sender } = ctx;
  const prefix = config.prefix || '.';
  const cats = groupCategories(getMenuCommands());
  const totalCmds = getMenuCommands().length;
  const info = buildNativeInfo({ botName: config.botName || 'AWAN MD', prefix, totalCmds });
  const list = buildNativeList({ cats });
  const buttons = buildNativeButtons({ cats });
  const catsData = cats.map((c) => ({ slug: c.slug, name: c.name, count: c.count }));
  try {
    let header = null;
    const image = menuImageFor(config);
    if (image) {
      try {
        const media = await prepareWAMessageMedia({ image }, { upload: sock.waUploadToServer });
        if (media?.imageMessage) header = { imageMessage: media.imageMessage, hasMediaAttachment: true };
      } catch (e) { console.log('Native image upload error:', e.message); }
    }
    if (!header) header = { title: config.botName || 'AWAN MD', hasMediaAttachment: false };
    const payload = proto.Message.fromObject({
      interactiveMessage: {
        header,
        body: { text: info },
        footer: { text: list.footerText },
        nativeFlowMessage: { buttons, messageParamsJson: '{}' },
      },
    });
    const generated = generateWAMessageFromContent(jid, payload, { userJid: sock.user?.id, quoted: msg });
    await sock.relayMessage(jid, generated.message, {
      messageId: generated.key.id,
      additionalNodes: buildAdditionalNodes(jid),
    });
    if (generated.key?.id) {
      registerReply(sock, generated, {
        handler: REPLY_HANDLER,
        data: { cats: catsData },
        chat: jid, owner: sender,
      });
    }
  } catch (e) {
    console.error('[native menu error]:', e.message);
    // Fallback: numbered text list (reply-number session ke saath, koi channel nahi)
    const lines = cats.map((c, i) => `${i + 1}. ${titleCase(c.name)} (${c.count})`);
    await ctx.sendMenu({ text: `🎨 *${config.botName || 'AWAN MD'} — Categories*\n\n${lines.join('\n')}\n\nReply with a number, e.g. 1.` }, REPLY_HANDLER, { cats: catsData });
  }
}

/** Location — location-card buttonsMessage (Ping + List Menu). ROUND 3 FIX 4:
 *  relay nodes HAMESHA biz node (.alive/drama jaisa) — 1:1 rule yahan nahi
 *  lagta (buildLocationRelayNodes dekho). */
async function renderLocation(ctx) {
  const { sock, jid, msg, config, pushName, sender } = ctx;
  const prefix = config.prefix || '.';
  const botName = String(config.botName || 'AWAN MD').trim();
  const footer = String(config.footer || '').trim();
  const senderName = pushName || ctx.m?.pushName || (sender ? String(sender).split('@')[0] : '') || 'User';
  const image = menuImageFor(config);
  const thumbnail = await locationThumbnail(image);
  const content = buildLocationContent({ senderName, botName, footer });
  try {
    const payload = proto.Message.fromObject({
      buttonsMessage: {
        buttons: [
          { buttonId: `${prefix}ping`, buttonText: { displayText: '🏓 Ping' }, type: 1 },
          { buttonId: `${prefix}menu`, buttonText: { displayText: '📂 List Menu' }, type: 1 },
        ],
        locationMessage: {
          degreesLatitude: 0,
          degreesLongitude: 0,
          name: botName,
          address: footer || botName,
          ...(thumbnail.length ? { jpegThumbnail: thumbnail } : {}),
        },
        contentText: content.contentText,
        footerText: content.footerText,
        headerType: 6,
      },
    });
    const generated = generateWAMessageFromContent(jid, payload, { userJid: sock.user?.id, quoted: msg });
    await sock.relayMessage(jid, generated.message, {
      messageId: generated.key.id,
      additionalNodes: buildLocationRelayNodes(),
    });
  } catch (e) {
    console.error('[location menu error]:', e.message);
    await ctx.reply(`${content.contentText}\n\n1. 🏓 Ping — ${prefix}ping\n2. 📂 List Menu — ${prefix}menu`);
  }
}

/** Carousel — FIX 4: lib/ui.js sendCarousel se (max 10 cards, ttsearch wala proven path). 1:1 me numbered text list. */
async function renderCarousel(ctx) {
  const { sock, jid, msg, config, sender } = ctx;
  const prefix = config.prefix || '.';
  const botName = String(config.botName || 'AWAN MD').trim();
  const cats = groupCategories(getMenuCommands());
  const catsData = cats.map((c) => ({ slug: c.slug, name: c.name, count: c.count }));
  const numberedText = () => {
    const lines = cats.map((c, i) => `${i + 1}. ${titleCase(c.name)} (${c.count})`);
    return `🎠 *${botName} — Categories*\n\n${lines.join('\n')}\n\nReply with a number, e.g. 1.`;
  };
  // 1:1 / self-DM: carousel nahi (WhatsApp native_flow strip kar deta hai) — numbered text list
  if (!ctx.isGroup) {
    await ctx.sendMenu({ text: numberedText() }, REPLY_HANDLER, { cats: catsData });
    return;
  }
  const { time } = formatDateTimePKT(config.timezone || 'Asia/Karachi');
  const image = menuImageFor(config);
  const cards = buildCarouselCards({
    cats, botName, prefix,
    version: config.botVersion || '2.0',
    ownerName: config.ownerName || 'Owner',
    time, totalCmds: getMenuCommands().length,
  }).map((card) => ({ ...card, image }));
  const body =
    `🎠 *${botName}*\n\n` +
    `Swipe left-right — har category ka apna card hai.\n\n` +
    `Reply with a number, e.g. 1, to see a category's commands.`;
  try {
    const { sendCarousel } = require('./ui');
    const sent = await sendCarousel(sock, jid, cards, { title: botName, body, quoted: msg });
    if (sent?.key?.id) {
      registerReply(sock, sent, {
        handler: REPLY_HANDLER,
        data: { cats: catsData },
        chat: jid, owner: sender,
      });
    }
  } catch (e) {
    console.error('[carousel menu error]:', e.message);
    // Fallback: numbered text list (reply-number session ke saath)
    await ctx.sendMenu({ text: numberedText() }, REPLY_HANDLER, { cats: catsData });
  }
}

/** Latest — header box + sendBtns (single_select OPEN MENU + Developer Chat + Channel). */
async function renderLatest(ctx) {
  const { sock, jid, msg, config, sender } = ctx;
  const prefix = config.prefix || '.';
  const cats = groupCategories(getMenuCommands());
  const { time } = formatDateTimePKT(config.timezone || 'Asia/Karachi');
  const text = buildLatestText({
    botName: config.botName || 'AWAN MD', version: config.botVersion || '2.0',
    ownerName: config.ownerName || 'Owner', time, prefix, totalCmds: getMenuCommands().length,
    footer: config.footer || '',
  });
  const buttons = buildLatestButtons({ cats });
  try {
    const { sendBtns } = require('./ui');
    const sent = await sendBtns(sock, jid, {
      title: '', text, footer: config.footer || '', buttons,
    }, msg);
    if (sent?.key?.id) {
      registerReply(sock, sent, {
        handler: REPLY_HANDLER,
        data: { cats: cats.map((c) => ({ slug: c.slug, name: c.name, count: c.count })) },
        chat: jid, owner: sender,
      });
    }
  } catch (e) {
    console.error('[latest menu error]:', e.message);
    await ctx.reply(text);
  }
}

/** Catalog — existing plugins/menu2.js ka handler (lazy require — load order safe). */
async function renderCatalog(ctx) {
  const { menu2Handler } = require('../plugins/menu2');
  await menu2Handler(ctx.conn, ctx.mek, ctx.m, ctx);
}

// ─── Registry (order = menu number order: 1-8) ───

const STYLES = [
  { key: 'simple', num: 1, label: 'Simple', preview: '.menu', menuAlias: '.menu', desc: 'Classic box menu (default)', render: renderSimple },
  { key: 'catalog', num: 2, label: 'Catalog', preview: '.menu2', menuAlias: '.menu2', desc: 'Styled interactive menu with buttons', render: renderCatalog },
  { key: 'queen', num: 3, label: 'Queen', preview: '.menuqueen', menuAlias: '.menu3', desc: 'Banner + decorative header + numbered categories', render: renderQueen },
  { key: 'pick', num: 4, label: 'Pick', preview: '.menupick', menuAlias: '.menu4', desc: 'Pick a category, reply with a number', render: renderPick },
  { key: 'native', num: 5, label: 'Native List', preview: '.menunative', menuAlias: '.menu5', desc: 'Image + native list of categories', render: renderNative },
  { key: 'location', num: 6, label: 'Location Card', preview: '.menulocation', menuAlias: '.menu6', desc: 'Location card with Ping / List Menu buttons', render: renderLocation },
  { key: 'carousel', num: 7, label: 'Carousel', preview: '.menucarousel', menuAlias: '.menu7', desc: 'Swipeable cards, one per category', render: renderCarousel },
  { key: 'latest', num: 8, label: 'Latest', preview: '.menulatest', menuAlias: '.menu8', desc: 'Header box + OPEN MENU list button', render: renderLatest },
];

module.exports = {
  STYLES, styleByKey, styleByNumber, styleKeyFor, resolveStyleChoice, setmenuListText,
  groupCategories, categoryBox, sendCategoryCommands, parseCallbackId,
  buildAdditionalNodes, buildLocationRelayNodes, menuImageFor, locationThumbnail, channelCardContext, isJpegBuffer,
  buildSimpleText, buildQueenText, buildPickText, buildNativeInfo, buildNativeList, buildNativeButtons,
  buildLatestText, buildLatestButtons, buildLocationContent, buildCarouselCards, packCarouselGroups,
  getCategoryEmoji, toCatBoldUpper, toCmdItalicLower, titleCase, circled, slugify,
  formatDateTimePKT, getRamUsageMB, getPlatformLabel,
  renderSimple, renderQueen, renderPick, renderNative, renderLocation, renderCarousel, renderLatest, renderCatalog,
  CHANNEL_URL, DEV_CHAT_URL, CREATE_BOT_URL, MENU_TTL_MS, REPLY_HANDLER,
};
