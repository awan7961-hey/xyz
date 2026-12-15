'use strict';
// lib/menuStyles.js — menu style registry + shared renderers (AWAN MD v2, 2026-12-15)
//   8 styles: simple (default), catalog, queen, pick, native, location, carousel, latest
//   .menu router + .setmenu + direct .menu<name> commands use this registry.
//   All categories DYNAMIC from getMenuCommands() — nothing hardcoded.
//   Branding is ALWAYS AWAN MD (config): bot name, footer, version 2.0,
//   developer wa.me/923346915992, channel 0029Vb8NgQZ9hXFEVC0an42D.
//   No other bot's name, link, image or newsletter is used anywhere here.
//   Relay rule (commit 1e611cc): 1:1 / self-DM me koi biz/bot additionalNodes
//   nahi — Baileys khud kabhi ye nodes nahi bhejta, WhatsApp 1:1 me native_flow
//   buttons strip kar deta hai. Groups me biz node rehta hai (proven path).
//   Plain listMessage (native) ko koi additionalNodes nahi chahiye — Baileys ka
//   standard tareeqa hai, 1:1 aur group dono me chalta hai.

const fs = require('fs');
const path = require('path');
const { getMenuCommands, register: registerReply } = require('../cmd');
const { getUptime } = require('./functions');
const { withForward } = require('./newsletter');
const { resolveBotImage } = require('./settings');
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

// ─── Images (USER ki bot image — wahi source jo menu.js / menu2.js use karte hain) ───

/** User ki apni bot image (base64) ho to Buffer, warna default bot.png (ya null). */
function menuImageFor(config) {
  return resolveBotImage(config?.botImage, menuImage());
}

/**
 * Location card thumbnail: user ki image ko 320x180 cover JPEG me fit karo
 * (drama thumbnail wala pattern) taake bari ya chhoti image dono card par fit ho.
 * sharp na ho to jimp, phir raw buffer, phir khaali.
 */
async function locationThumbnail(imageBuf) {
  const raw = Buffer.isBuffer(imageBuf) && imageBuf.length ? imageBuf : menuImage();
  if (!raw || !raw.length) return Buffer.alloc(0);
  try {
    const sharp = require('sharp');
    return await sharp(raw).resize(320, 180, { fit: 'cover', position: 'centre' }).jpeg({ quality: 75 }).toBuffer();
  } catch { /* jimp try karo */ }
  try {
    const jimpMod = require('jimp');
    const Jimp = jimpMod.Jimp || jimpMod.default || jimpMod;
    const img = await Jimp.read(raw);
    if (typeof img.cover === 'function') img.cover(320, 180);
    else if (typeof img.resize === 'function') img.resize(320, 180);
    if (typeof img.quality === 'function') img.quality(75);
    if (typeof img.getBufferAsync === 'function') return await img.getBufferAsync(Jimp.MIME_JPEG || 'image/jpeg');
    if (typeof img.getBuffer === 'function') return await img.getBuffer('image/jpeg');
  } catch { /* raw buffer lo */ }
  return raw;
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

/** Pick style: "Pick a Category / Reply with a number" + numbered list + channel line. */
function buildPickText({ botName, cats, prefix, channelUrl }) {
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
  lines.push(``);
  lines.push(`📢 Follow AWAN MD channel: ${channelUrl} for updates`);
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

/** Latest style: decorative box, AWAN MD values (version 2.0). */
function buildLatestText({ botName, version, ownerName, time, prefix, totalCmds, footer }) {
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
    ``,
    footer || '',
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
 * Carousel cards (REDESIGN 2026-12-15): koi button nahi — har card me bot ki
 * image (header) + bot ka naam + category + uski SAARI commands card ke andar.
 * Pehla card = AI category, phir baaki categories getMenuCommands wali order me.
 * Returns [{ title, text }] — media header send waqt lagta hai.
 */
function buildCarouselCards({ cats, botName, prefix }) {
  const list = [...(cats || [])];
  const aiIdx = list.findIndex((c) => c.slug === 'ai' || c.name === 'ai');
  const ordered = aiIdx > 0 ? [list[aiIdx], ...list.slice(0, aiIdx), ...list.slice(aiIdx + 1)] : list;
  return ordered.map((c) => ({
    title: `${getCategoryEmoji(c.name)} ${titleCase(c.name)}`,
    text: [
      `*${botName}*`,
      ``,
      `${getCategoryEmoji(c.name)} *${titleCase(c.name)}* (${c.count})`,
      ...c.commands.map((n) => `┃ ➥ ${prefix}${toCmdItalicLower(n)}`),
    ].join('\n'),
  }));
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

/** Pick — "Pick a Category" text list + channel line (reply-number session). */
async function renderPick(ctx) {
  const prefix = ctx.config.prefix || '.';
  const cats = groupCategories(getMenuCommands());
  const text = buildPickText({ botName: ctx.config.botName || 'AWAN MD', cats, prefix, channelUrl: CHANNEL_URL });
  await ctx.sendMenu(withForward({ text }), REPLY_HANDLER, { cats: cats.map((c) => ({ slug: c.slug, name: c.name, count: c.count })) });
}

/** Native — image + info, phir native list (rows = categories). Reply-number + tap dono. */
async function renderNative(ctx) {
  const { sock, jid, msg, config, sender } = ctx;
  const prefix = config.prefix || '.';
  const cats = groupCategories(getMenuCommands());
  const totalCmds = getMenuCommands().length;
  const info = buildNativeInfo({ botName: config.botName || 'AWAN MD', prefix, totalCmds });
  const image = menuImageFor(config);
  if (image) {
    try { await sock.sendMessage(jid, withForward({ image, caption: info }), { quoted: msg }); }
    catch (e) { console.log('Native image error:', e.message); await sock.sendMessage(jid, withForward({ text: info }), { quoted: msg }); }
  } else {
    await sock.sendMessage(jid, withForward({ text: info }), { quoted: msg });
  }
  const list = buildNativeList({ cats });
  const generated = generateWAMessageFromContent(jid, {
    listMessage: proto.Message.ListMessage.create({
      description: list.description,
      buttonText: list.buttonText,
      listType: proto.Message.ListMessage.ListType.SINGLE_SELECT,
      sections: list.sections.map((s) => ({
        title: s.title,
        rows: s.rows.map((r) => ({ title: r.title, rowId: r.rowId, description: r.description })),
      })),
      footerText: list.footerText,
    }),
  }, { userJid: sock.user?.id, quoted: msg });
  // Plain listMessage — Baileys ka standard tareeqa; koi additionalNodes nahi
  // (biz/list node sirf product_list clones ke liye hota hai, plain list ke liye nahi).
  await sock.relayMessage(jid, generated.message, { messageId: generated.key.id });
  registerReply(sock, generated, {
    handler: REPLY_HANDLER,
    data: { cats: cats.map((c) => ({ slug: c.slug, name: c.name, count: c.count })) },
    chat: jid, owner: sender,
  });
}

/** Location — location-card buttonsMessage (Ping + List Menu). 1:1 rule relay par. */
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
          { buttonId: `${prefix}menulatest`, buttonText: { displayText: '📂 List Menu' }, type: 1 },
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
      additionalNodes: buildAdditionalNodes(jid),
    });
  } catch (e) {
    console.error('[location menu error]:', e.message);
    await ctx.reply(`${content.contentText}\n\n1. 🏓 Ping — ${prefix}ping\n2. 📂 List Menu — ${prefix}menulatest`);
  }
}

/** Carousel — REDESIGN: koi button nahi; har card me image + bot naam + category + uski saari commands. */
async function renderCarousel(ctx) {
  const { sock, jid, msg, config, sender } = ctx;
  const prefix = config.prefix || '.';
  const botName = String(config.botName || 'AWAN MD').trim();
  const footer = String(config.footer || '').trim();
  const cats = groupCategories(getMenuCommands());
  const cards = buildCarouselCards({ cats, botName, prefix });
  const image = menuImageFor(config);
  try {
    let media = null;
    if (image) {
      try {
        media = await prepareWAMessageMedia({ image }, { upload: sock.waUploadToServer });
      } catch (e) { console.log('[carousel] media error:', e.message); media = null; }
    }
    const builtCards = cards.map((card) => proto.Message.InteractiveMessage.create({
      body: proto.Message.InteractiveMessage.Body.create({ text: card.text }),
      header: proto.Message.InteractiveMessage.Header.create({
        title: ' ',
        hasMediaAttachment: Boolean(media?.imageMessage),
        ...(media?.imageMessage ? { imageMessage: media.imageMessage } : {}),
      }),
      // NO nativeFlowMessage — cards par koi button nahi (redesign 2026-12-15).
    }));
    const bodyText =
      `> *${botName}*\n\n` +
      `🎠 *Swipe left-right — har category ka apna card hai.*\n\n` +
      `Reply with a number, e.g. 1, to see a category's commands.`;
    const interactive = proto.Message.InteractiveMessage.create({
      body: proto.Message.InteractiveMessage.Body.create({ text: bodyText }),
      footer: proto.Message.InteractiveMessage.Footer.create({ text: footer || botName }),
      carouselMessage: proto.Message.InteractiveMessage.CarouselMessage.create({ cards: builtCards, messageVersion: 1 }),
    });
    const generated = generateWAMessageFromContent(jid, {
      messageContextInfo: { deviceListMetadata: {}, deviceListMetadataVersion: 2 },
      interactiveMessage: interactive,
    }, {
      quoted: msg,
      userJid: sock.user?.id,
      ...(sender ? { mentions: [sender] } : {}),
    });
    await sock.relayMessage(jid, generated.message, {
      messageId: generated.key.id,
      additionalNodes: buildAdditionalNodes(jid),
    });
    registerReply(sock, generated, {
      handler: REPLY_HANDLER,
      data: { cats: cats.map((c) => ({ slug: c.slug, name: c.name, count: c.count })) },
      chat: jid, owner: sender,
    });
  } catch (e) {
    console.error('[carousel menu error]:', e.message);
    // Fallback: numbered text list (reply-number session ke saath)
    const lines = cats.map((c, i) => `${i + 1}. ${titleCase(c.name)} (${c.count})`);
    await ctx.sendMenu(withForward({ text: `🎠 *${botName} — Categories*\n\n${lines.join('\n')}\n\nReply with a number, e.g. 1.` }), REPLY_HANDLER,
      { cats: cats.map((c) => ({ slug: c.slug, name: c.name, count: c.count })) });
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
      title: config.botName || 'AWAN MD', text, footer: config.footer || '', buttons,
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
  buildAdditionalNodes, menuImageFor, locationThumbnail,
  buildSimpleText, buildQueenText, buildPickText, buildNativeInfo, buildNativeList,
  buildLatestText, buildLatestButtons, buildLocationContent, buildCarouselCards,
  getCategoryEmoji, toCatBoldUpper, toCmdItalicLower, titleCase, circled, slugify,
  formatDateTimePKT, getRamUsageMB, getPlatformLabel,
  renderSimple, renderQueen, renderPick, renderNative, renderLocation, renderCarousel, renderLatest, renderCatalog,
  CHANNEL_URL, DEV_CHAT_URL, CREATE_BOT_URL, MENU_TTL_MS, REPLY_HANDLER,
};
