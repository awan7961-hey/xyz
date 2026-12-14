// plugins/menu.js — hardcoded header labels + BOLD_UPPER categories + italic-bold-lower patterns + 10 fallback emojis
//   • Jo `pattern` likha hai wahi menu me dikhta hai
//   • Jo `category` likhi hai usi category me dikhta hai (jaise category: 'downloader', pattern: 'fb' → DOWNLOADER me .fb)
//   • Naya cmd({...}) banao to menu me khud aa jata hai — kuch badalna nahi
//   • Menu ka total aur bot ke logs ka count same hai (cmd.js → getMenuCommands)

'use strict';

const { cmd, getMenuCommands } = require('../cmd');
const os   = require('os');
const fs   = require('fs');
const path = require('path');
const { getUptime } = require('../lib/functions');
const { withForward } = require('../lib/newsletter');
const { resolveBotImage } = require('../lib/settings');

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

function formatDateTimeInfo(timeZone) {
  const now = new Date();
  const opts = timeZone ? { timeZone } : {};

  const time = new Intl.DateTimeFormat('en-US', {
    ...opts,
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(now);

  const day = new Intl.DateTimeFormat('en-US', {
    ...opts,
    weekday: 'long',
  }).format(now);

  const parts = new Intl.DateTimeFormat('en-GB', {
    ...opts,
    day: 'numeric',
    month: 'numeric',
    year: 'numeric',
  }).formatToParts(now);

  const d = parts.find((p) => p.type === 'day')?.value || '';
  const m = parts.find((p) => p.type === 'month')?.value || '';
  const y = parts.find((p) => p.type === 'year')?.value || '';
  const date = `${d}/${m}/${y}`;

  return { time, day, date };
}

function getRamUsageMB() {
  const totalMB = Math.round(os.totalmem() / (1024 * 1024));
  const freeMB  = Math.round(os.freemem() / (1024 * 1024));
  const usedMB  = Math.max(0, totalMB - freeMB);
  return `${usedMB}/${totalMB}MB`;
}

function getPlatformLabel(config) {
  if (config.platform) return config.platform;
  const isVps = Boolean(process.env.SSH_CONNECTION || process.env.PM2_HOME || os.platform() === 'linux');
  return isVps ? `vps (${os.type()} ${os.arch()})` : `${os.platform()} (${os.arch()})`;
}

cmd({
  pattern:  'menu',
  alias:    ['help', 'commands', 'list'],
  desc:     'Show all commands',
  category: 'general',
  filename: __filename,
}, async (conn, mek, m, { reply, sock, jid, msg, pushName, config }) => {
  const prefix    = config.prefix || '.';
  const list      = getMenuCommands();
  const { time, day, date } = formatDateTimeInfo(config.timezone || 'Asia/Karachi');

  const userName  = pushName || m?.pushName || mek?.pushName || 'User';
  const ownerName = config.ownerName || 'Owner';
  const botTitle  = toCatBoldUpper(config.botName || 'AWAN MD MENU');
  const version   = config.botVersion || '1.0.0';
  const ramText   = getRamUsageMB();
  const platform  = getPlatformLabel(config);

  const byCat = new Map();
  for (const c of list) {
    if (!c || !c.pattern || !c.category) continue;
    if (!byCat.has(c.category)) byCat.set(c.category, []);
    byCat.get(c.category).push(c.pattern);
  }

  const cats = [...byCat.keys()]
    .filter((cat) => (byCat.get(cat) || []).length > 0)
    .sort((a, b) => {
      const ia = ORDER.indexOf(a), ib = ORDER.indexOf(b);
      if (ia !== -1 && ib !== -1) return ia - ib;
      if (ia !== -1) return -1;
      if (ib !== -1) return 1;
      return a.localeCompare(b);
    });

  const head = [
    `╭━━━〔 🤖 *${botTitle}* 〕━━━┈⊷`,
    `┃ ❃ *𝐏𝐫𝐞𝐟𝐢𝐱* : ${prefix}`,
    `┃ ❃ *𝐔𝐬𝐞𝐫* : ${userName}`,
    `┃ ❃ *𝐎𝐰𝐧𝐞𝐫* : ${ownerName}`,
    `┃ ❃ *𝐓𝐢𝐦𝐞* : ${time}`,
    `┃ ❃ *𝐃𝐚𝐲* : ${day}`,
    `┃ ❃ *𝐃𝐚𝐭𝐞* : ${date}`,
    `┃ ❃ *𝐕𝐞𝐫𝐬𝐢𝐨𝐧* : ${version}`,
    `┃ ❃ *𝐂𝐦𝐝𝐬* : ${list.length}`,
    `┃ ❃ *𝐑𝐚𝐦* : ${ramText}`,
    `┃ ❃ *𝐔𝐩𝐭𝐢𝐦𝐞* : ${getUptime()}`,
    `┃ ❃ *𝐏𝐥𝐚𝐭𝐟𝐨𝐫𝐦* : ${platform}`,
    `╰━━━━━━━━━━━━━━━━━━━━━━━━┈⊷`,
  ].join('\n');

  const blocks = cats.map((cat) => {
    const names = [...new Set(byCat.get(cat))].sort((a, b) => a.localeCompare(b));
    if (names.length === 0) return null;

    const icon = getCategoryEmoji(cat);
    const styledCat = toCatBoldUpper(cat);
    const lines = names.map((n) => `┃ ➥ ${prefix}${toCmdItalicLower(n)}`).join('\n');

    return [
      `╭━━━〔 ${icon} \`${styledCat}\` (${names.length}) 〕━━━┈⊷`,
      lines,
      `╰━━━━━━━━━━━━━━━━━━━━━━━━┈⊷`,
    ].join('\n');
  }).filter(Boolean);

  const foot = config.footer || `> Powered by ${config.botName || 'Bot'}`;
  const fullMenu = `${head}\n${blocks.join('\n')}\n${foot}`;

  // User ki apni bot image ho to wahi, warna default bot.png
  const image = resolveBotImage(config.botImage, menuImage());
  if (image) {
    try {
      await sock.sendMessage(jid, withForward({ image, caption: fullMenu }), { quoted: msg });
      return;
    } catch (e) { console.log('Menu image error:', e.message); }
  }
  await sock.sendMessage(jid, withForward({ text: fullMenu }), { quoted: msg });
});
