// cmd.js — command framework: plugins register hote hain, aur message sahi command tak pohchta hai
//
//   Plugin ka pattern (plugins/ me kisi bhi file me, ek file me jitni marzi cmd):
//
//     const { cmd } = require('../cmd');
//
//     cmd({
//         pattern:  'ping',            // command ka naam (.ping)
//         alias:    ['speed'],         // doosre naam (optional)
//         desc:     'Bot ki speed',    // menu / help me
//         category: 'general',         // menu ki category (naya naam likho to nayi category khud ban jati hai)
//         react:    '🏓',              // (optional) command chalte hi yeh emoji lagta hai
//         filename: __filename,
//     }, async (conn, mek, m, ctx) => {
//         const { reply } = ctx;
//         await reply('Pong!');
//     });
//
//   Extra (optional) flags jo cmd({...}) me likh sakte ho:
//     ownerOnly    owner ya sudo            rootOnly   sirf is bot ka owner
//     devOnly      sirf bot developer       groupOnly  sirf group me
//     privateOnly  sirf private chat me     adminOnly  group admin (ya owner/sudo)
//     botAdmin     bot ka group admin hona zaroori
//     dontAddCommandList: true   → menu me na dikhao
//     on: 'body'   → command nahi, har text message par chalta hai
//
//   conn = socket, mek = original message, m = mek + helpers (m.reply, m.chat, m.sender, m.body, m.quoted …)
//   ctx  = { from, args, q, text, reply, react, sender, senderNumber, botNumber, pushname, isGroup,
//            isOwner, isSudo, isAdmins, isBotAdmins, groupMetadata, participants, config, db, usage … }
//
//   Reply menus (user replies "1", "2", "1.2", "next" to a bot message) — works in every plugin:
//     const { onReply } = require('../lib/replySession');
//     onReply('myplugin:pick', async (conn, mek, m, ctx, sel) => { sel.num, sel.text, sel.data … });
//     await ctx.sendMenu({ text: '1. A\n2. B' }, 'myplugin:pick', { any: 'data' });
//   Full guide: docs/REPLY_SYSTEM.md

'use strict';

const fs    = require('fs');
const path  = require('path');
const chalk = require('chalk');
const cfg   = require('./config');
const database = require('./lib/database');
const { profile } = require('./lib/settings');
const media    = require('./lib/media');
const { getGroupInfo } = require('./lib/groupsettings');
const { digits, extractText, getContext, quotedText, findMedia, getSenderNumber, resolveNumber } = require('./lib/functions');
const replySession = require('./lib/replySession');

// ─── Registry ────────────────────────────────────────────────────────────────
const commands = [];            // har cmd({...}) ki definition
const index    = new Map();     // naam / alias → definition
const PLUGIN_DIR = path.resolve(__dirname, 'plugins');

/** Plugin file me yehi function use hota hai: cmd({ info }, async (conn, mek, m, ctx) => {}) */
function cmd(info, func) {
  const def = { ...info, function: func };
  def.pattern  = def.pattern ? String(def.pattern).toLowerCase().trim() : '';
  def.alias    = (Array.isArray(def.alias) ? def.alias : def.alias ? [def.alias] : []).map((a) => String(a).toLowerCase().trim());
  def.desc     = def.desc || '';
  def.category = String(def.category || 'misc').toLowerCase().trim();
  commands.push(def);
  return def;
}

/** plugins/ folder ki saari .js files. '_' se shuru (jaise _template.js) skip hoti hain */
function listPluginFiles(dir) {
  return fs.readdirSync(dir)
    .filter((f) => f.endsWith('.js') && !f.startsWith('_'))
    .map((f) => path.join(dir, f));
}

function loadPlugins() {
  commands.length = 0;
  index.clear();
  let files = 0;

  for (const file of listPluginFiles(PLUGIN_DIR)) {
    delete require.cache[require.resolve(file)];   // hot-reload (.restart) ke liye
    try {
      require(file);
      files++;
    } catch (err) {
      console.error(chalk.red(`[AWAN-MD] ❌ Failed to load ${path.basename(file)}:`), err.message);
    }
  }

  for (const def of commands) {
    if (!def.pattern) continue;                                   // sirf event (on: 'body')
    for (const name of [def.pattern, ...def.alias]) {
      if (index.has(name)) console.warn(chalk.yellow(`[AWAN-MD] ⚠️  "${name}" do jagah define hai — pehla chalega`));
      else index.set(name, def);
    }
  }
  console.log(chalk.cyan(`[AWAN-MD] 📦 ${files} plugin files → ${getPluginCount()} commands (menu me jitni) · ${index.size} naam/alias`));

  // category-wise count (menu jaisa hi)
  const perCat = {};
  for (const c of getMenuCommands()) perCat[c.category] = (perCat[c.category] || 0) + 1;
  console.log(chalk.cyan('[AWAN-MD] 📂 ' + Object.entries(perCat).map(([k, n]) => `${k}: ${n}`).join(' | ')));
}

const getCommands    = () => commands;

/** Menu me jo commands dikhti hain (pattern ho, dontAddCommandList na ho, duplicate pattern ek hi baar).
 *  .menu aur logs DONO isi se count karte hain — isliye dono ka number hamesha barabar. */
function getMenuCommands() {
  const seen = new Set();
  return commands.filter((c) => {
    if (!c.pattern || c.dontAddCommandList || seen.has(c.pattern)) return false;
    seen.add(c.pattern);
    return true;
  });
}
const getPluginCount = () => getMenuCommands().length;

// ─── m: original message + helpers ───────────────────────────────────────────
function enhance(sock, msg, ctxBits) {
  const m = msg;
  m.chat    = msg.key.remoteJid;
  m.fromMe  = !!msg.key.fromMe;
  m.isGroup = m.chat.endsWith('@g.us');
  m.sender  = ctxBits.sender;
  m.body    = ctxBits.body;
  m.text    = ctxBits.body;
  m.quoted  = ctxBits.quoted ? { message: ctxBits.quoted, text: ctxBits.quotedText, stanzaId: ctxBits.stanzaId, participant: ctxBits.quotedParticipant } : null;
  m.reply   = (text, chatId = m.chat, opts = {}) => sock.sendMessage(chatId, { text: String(text) }, { quoted: msg, ...opts });
  m.react   = (emoji) => sock.sendMessage(m.chat, { react: { text: emoji, key: msg.key } });
  return m;
}

// ─── Main handler (connection.js isay har message par call karta hai) ────────
// Ek command ek hi baar: redelivery par dobara nahi chalegi (RAM, aakhri 5000)
const seenCommands = new Set();

async function handleMessage(sock, msg) {
  const body   = extractText(msg).trim();
  const db     = database.scope(sock.sessionId);            // is user ki apni settings
  const prefix = db.get('prefix');                          // har user ka apna prefix (.setprefix)
  const isCmd  = body.startsWith(prefix);
  if (isCmd) {
    // Purani command ignore: bot atka/offline raha ho to ghanton purani commands ek saath nahi chalengi
    const tsRaw = msg.messageTimestamp;
    const ts = typeof tsRaw === 'object' && tsRaw !== null ? Number(tsRaw.low ?? tsRaw) : Number(tsRaw || 0);
    if (ts && Date.now() / 1000 - ts > 300) return;
    const seenKey = `${sock.sessionId}:${msg.key?.id || ''}`;
    if (msg.key?.id && seenCommands.has(seenKey)) return;
    if (msg.key?.id) {
      seenCommands.add(seenKey);
      if (seenCommands.size > 5000) seenCommands.delete(seenCommands.values().next().value);
    }
  }
  const events = commands.filter((c) => c.on === 'body');
  const mediaEvents = commands.filter((c) => c.on === 'media');
  const hasMedia = mediaEvents.length > 0 && !!findMedia(msg);
  const askPrefix = !isCmd && body.trim().toLowerCase() === 'prefix';   // prefix bhool jao to owner "prefix" likh de
  const c = getContext(msg);
  // Reply system: a non-command text that quotes a bot menu (or a bare number in private chat)
  // may be an answer to a plugin menu — see lib/replySession.js
  const maybeReply = !isCmd && !!body && (!!c?.stanzaId || !msg.key.remoteJid.endsWith('@g.us'));
  if (!isCmd && !askPrefix && !maybeReply && !(events.length && body) && !hasMedia) return;

  const jid      = msg.key.remoteJid;
  const from     = jid;
  const isGroup  = jid.endsWith('@g.us');
  const sender   = msg.key.participant || jid;
  const pushName = msg.pushName || 'User';

  // ── Kaun hai? (LID ho ya number — dono se asli number nikalta hai) ──────────
  const senderNum = await getSenderNumber(sock, msg);
  const senderIds = [...new Set([digits(sender), senderNum])];
  // Developer (config.js → devNumbers): kisi bhi user ke bot par SAB commands — sudo ho ya na ho, private mode ho ya ownerOnly
  const isSelf    = !!msg.key.fromMe || (!!sock.ownerNumber && senderIds.includes(sock.ownerNumber));   // is bot ka apna owner
  const isDev     = cfg.devNumbers.some((n) => senderIds.includes(n)) || (!sock.isMulti && isSelf);
  const isOwner   = isSelf || isDev;
  const isSudo    = isDev || db.get('sudo').some((n) => senderIds.includes(n));
  const isMod     = isOwner || isSudo;

  if (askPrefix) {
    if (isOwner || isSudo) await sock.sendMessage(jid, { text: `🔖 Current prefix: *${prefix}*` }, { quoted: msg });
    return;
  }

  // ── Mode: private me sirf owner/sudo ───────────────────────────────────────
  if (db.get('mode') === 'private' && !isMod) return;

  // ── Command parse ──────────────────────────────────────────────────────────
  const withoutPrefix = isCmd ? body.slice(prefix.length).trim() : '';
  const spaceIdx      = withoutPrefix.indexOf(' ');
  const command       = isCmd ? (spaceIdx === -1 ? withoutPrefix : withoutPrefix.slice(0, spaceIdx)).toLowerCase() : '';
  const text          = isCmd && spaceIdx !== -1 ? withoutPrefix.slice(spaceIdx + 1).trim() : '';
  const args          = text.split(/\s+/).filter(Boolean);

  const say  = (content) => sock.sendMessage(jid, content, { quoted: msg });
  const deny = (title, note) => say({ text: `❌ *${title}*\n${note}` });

  const botNumber = digits(sock.user?.id);

  // ── ctx banane wala (command aur event dono ke liye) ────────────────────────
  let groupPromise = null;
  const makeCtx = async (def, group) => {
    if (!group && isGroup) {
      if (!groupPromise) groupPromise = getGroupInfo(sock, jid, sender, senderIds).catch(() => null);
      group = await groupPromise;
    }
    const m = enhance(sock, msg, {
      sender, body, quoted: c?.quotedMessage || null, quotedText: quotedText(msg),
      stanzaId: c?.stanzaId, quotedParticipant: c?.participant,
    });
    return {
      // ── framework ke naam (cmd pattern) ──
      conn: sock, mek: msg, m,
      from, body, isCmd, command, args, q: text, text, isGroup,
      sender, senderNumber: senderNum, botNumber, pushname: pushName, pushName,
      isMe: !!msg.key.fromMe, isOwner, isCreator: isOwner, isSudo, isMod, isDev,
      groupMetadata: group?.meta || null, groupName: group?.meta?.subject || '',
      participants: group?.meta?.participants || [],
      groupAdmins: group?.admins || [], isAdmins: !!group?.isAdmin || isMod, isBotAdmins: !!group?.isBotAdmin,
      reply: (content) => say({ text: String(content) }),

      // ── extra helpers ──
      sock, msg, jid, senderNum, prefix, group,
      config: { ...cfg, ...profile(db) },          // is user ka apna botName / footer / ownerName / prefix …
      ownerNumber: sock.ownerNumber,
      db,
      commands,
      quoted:     c?.quotedMessage || null,
      quotedText: quotedText(msg),
      media:      () => findMedia(msg),           // image/video/sticker (khud ya reply me)
      mentioned:  c?.mentionedJid || [],

      /** Mention / reply / number se target user ka jid */
      getTarget() {
        if (c?.mentionedJid?.length)           return c.mentionedJid[0];
        if (c?.quotedMessage && c.participant) return c.participant;
        const num = digits(args[0]);
        return num.length >= 8 ? `${num}@s.whatsapp.net` : null;
      },
      getGroup: async () => group || getGroupInfo(sock, jid, sender, senderIds),
      resolveNumber: (j) => resolveNumber(sock, j),

      // ── Send helpers ──
      send:  (content) => sock.sendMessage(jid, content),
      react: (emoji)   => sock.sendMessage(jid, { react: { text: emoji, key: msg.key } }),
      // Media bhejne se pehle format sahi kiya jata hai (lib/media.js): audio → OGG Opus, video → mp4, image → jpeg/png
      sendImage: async (src, caption = '') => say({ image: await media.prepareImage(src), caption }),
      sendVideo: async (src, caption = '') => say({ video: await media.prepareVideo(src), caption, mimetype: 'video/mp4' }),
      sendAudio: async (src, { ptt = false } = {}) => {
        const { buffer, mimetype, seconds } = await media.prepareAudio(src, { ptt });
        return say({ audio: buffer, mimetype, ptt, ...(seconds ? { seconds } : {}) });
      },
      sendDoc: (buffer, fileName, mimetype) => say({ document: buffer, fileName, mimetype }),

      /** Send a menu the user can answer by replying (1, 2, 1.2, next …). See lib/replySession.js
       *  ctx.sendMenu(content, 'plugin:handler', data, { ttl, anyone, once, unquoted }) */
      sendMenu: (content, handler, data, opts = {}) =>
        replySession.sendMenu(sock, jid, content, handler, data, { quoted: msg, owner: sender, ...opts }),

      /** Galat istemal par: usage dikhao aur false return karo (⚠️ react lagta hai) */
      usage: async (example) => {
        await say({ text: `ℹ️ *Usage:*\n${prefix}${example}` });
        return false;
      },
    };
  };

  // ── Reply sessions (answers to plugin menus) — handled before body events ──
  if (maybeReply) {
    const consumed = await replySession.dispatch({
      sock, msg, chat: jid, sender, senderIds: [sender], isGroup, stanzaId: c?.stanzaId, body,
      ctx: () => makeCtx(null),
    }).catch((err) => { console.error(chalk.red('[AWAN-MD] Reply error:'), err?.message || err); return false; });
    if (consumed) return;
  }

  // ── Body events (on: 'body') ────────────────────────────────────────────────
  for (const def of events) {
    try {
      const ctx = await makeCtx(def);
      await def.function(sock, msg, ctx.m, ctx);
    } catch (err) { console.error(chalk.red('[AWAN-MD] Event error:'), err.message); }
  }
  if (hasMedia && !isCmd) {
    for (const def of mediaEvents) {
      try {
        const ctx = await makeCtx(def);
        await def.function(sock, msg, ctx.m, ctx);
      } catch (err) { console.error(chalk.red('[AWAN-MD] Media event error:'), err.message); }
    }
  }
  if (!isCmd) return;

  console.log(chalk.magenta(
    `[AWAN-MD] 📩 ${prefix}${command}  from ${pushName} (${isGroup ? 'group' : 'private'}${isOwner ? ', owner' : isSudo ? ', sudo' : ''})`));

  // ── Command nahi mila ──────────────────────────────────────────────────────
  const def = index.get(command);
  if (!def) return;

  // ── Permission checks ──────────────────────────────────────────────────────
  if (def.devOnly && !isDev)    return deny('Developer Only', 'Yeh command sirf bot developer chala sakta hai.');
  if (def.rootOnly && !isOwner) return deny('Owner Only', 'Yeh command sirf bot owner use kar sakta hai.');
  // ownerOnly is intentionally stricter than admin/mod permissions: only the
  // linked bot owner or the configured developer may change bot configuration.
  // Sudo users remain useful for commands explicitly marked adminOnly, but must
  // never be able to toggle automation or other owner configuration.
  if (def.ownerOnly && !isOwner)  return deny('Owner Only', 'Yeh command sirf bot owner ya developer chala sakta hai.');

  const needsGroup = def.groupOnly || def.adminOnly || def.botAdmin;
  if (needsGroup && !isGroup)        return deny('Groups Only', 'Yeh command sirf group me chalti hai.');
  if (def.privateOnly && isGroup)    return deny('Private Only', 'Yeh command sirf private chat me chalti hai.');

  let group = null;
  if (isGroup && (def.adminOnly || def.botAdmin)) {
    group = await getGroupInfo(sock, jid, sender, senderIds);
    if (def.adminOnly && !group.isAdmin && !isMod) return deny('Admin Only', 'Yeh command sirf group admins ke liye hai.');
    if (def.botAdmin && !group.isBotAdmin)         return deny('Bot Not Admin', 'Pehle bot ko group admin banao.');
  }

  // ── Run ────────────────────────────────────────────────────────────────────
  // react: '✨' likha ho to wohi emoji lagta hai aur rehta hai; warna ⏳ → ✅
  const ctx = await makeCtx(def, group);
  try {
    // Await/processing react system KHATM (⏳/✅/❌/⚠️ nahi): command foran shuru hoti hai.
    // Plugin ka apna emoji ho to wo side me parallel jata hai, command ko rokta nahi.
    if (def.react) ctx.react(def.react).catch(() => {});
    await def.function(sock, msg, ctx.m, ctx);
  } catch (err) {
    console.error(chalk.red(`[AWAN-MD] Error in ${prefix}${command}:`), err);
    await ctx.reply(`❌ *Error in ${prefix}${command}*\n${err.message}`).catch(() => {});
  }
}

// exports PEHLE set honge, phir plugins load — taake plugin ke andar require('../cmd') me { cmd } mil jaye
module.exports = { cmd, commands, handleMessage, getCommands, getMenuCommands, getPluginCount, loadPlugins };

loadPlugins();
