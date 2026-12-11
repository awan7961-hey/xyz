// plugins/menu.js — simple .menu
//   • Jo `pattern` likha hai wahi menu me dikhta hai
//   • Jo `category` likhi hai usi category me dikhta hai (jaise category: 'downloader', pattern: 'fb' → DOWNLOADER me .fb)
//   • Naya cmd({...}) banao to menu me khud aa jata hai — kuch badalna nahi
//   • Menu ka total aur bot ke logs ka count same hai (cmd.js → getMenuCommands)

'use strict';

const { cmd, getMenuCommands } = require('../cmd');
const os   = require('os');
const fs   = require('fs');
const path = require('path');
const { formatBytes, getUptime } = require('../lib/functions');
const { withForward } = require('../lib/newsletter');

// Menu ki tasveer: assets/bot.png (na mile to sirf text)
const IMAGE_PATH = path.join(__dirname, '..', 'assets', 'bot.png');
let imageCache;
const menuImage = () => {
  if (imageCache === undefined) {
    try { imageCache = fs.readFileSync(IMAGE_PATH); } catch { imageCache = null; }
  }
  return imageCache;
};

// Category ka emoji (optional) — na ho to 📁. Order bhi yahi hai; baqi categories end me aati hain.
const EMOJI = {
  owner: '👑', islamic: '🕌', downloader: '📥', ai: '🧠', group: '👥',
  fun: '🎪', settings: '⚙️', tools: '🛠️', automation: '🤖', general: '📌', dev: '🧑‍💻',
};
const ORDER = Object.keys(EMOJI);

cmd({
  pattern:  'menu',
  alias:    ['help', 'commands', 'list'],
  desc:     'Show all commands',
  category: 'general',
  filename: __filename,
}, async (conn, mek, m, { reply, sock, jid, msg, config }) => {
  const prefix = config.prefix || '.';
  const list   = getMenuCommands();           // logs wale count jaisi hi list

  // category → [pattern, ...]  (category jaisi likhi hai bilkul wahi)
  const byCat = new Map();
  for (const c of list) {
    if (!byCat.has(c.category)) byCat.set(c.category, []);
    byCat.get(c.category).push(c.pattern);
  }

  const cats = [...byCat.keys()].sort((a, b) => {
    const ia = ORDER.indexOf(a), ib = ORDER.indexOf(b);
    if (ia !== -1 && ib !== -1) return ia - ib;
    if (ia !== -1) return -1;
    if (ib !== -1) return 1;
    return a.localeCompare(b);
  });

  const blocks = cats.map((cat) => {
    const names = byCat.get(cat).sort((a, b) => a.localeCompare(b));
    return `${EMOJI[cat] || '📁'} *${cat.toUpperCase()}* (${names.length})\n` +
           names.map((n) => `➥ ${prefix}${n}`).join('\n');
  });

  const head =
    `*${config.botName || 'BOT'}* v${config.botVersion || '1.0.0'}\n` +
    `Prefix: ${prefix} | Cmds: ${list.length}\n` +
    `RAM: ${formatBytes(process.memoryUsage().heapUsed)} | Uptime: ${getUptime()}`;
  const foot = config.footer || `> Powered by ${config.botName}`;

  const fullMenu = `${head}\n\n${blocks.join('\n\n')}\n\n${foot}`;

  const image = menuImage();
  if (image) {
    try {
      await sock.sendMessage(jid, withForward({ image, caption: fullMenu }), { quoted: msg });
      return;
    } catch (e) { console.log('Menu image error:', e.message); }
  }
  await sock.sendMessage(jid, withForward({ text: fullMenu }), { quoted: msg });
});
