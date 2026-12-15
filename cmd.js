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
//     premiumOnly  sirf premium users (dev bypass — .prem se list me add hota hai, lib/premium.js)
//     dontAddCommandList: true   → menu me na dikhao
//     on: 'body'   → command nahi, har text message par chalta hai
//
//   conn = socket, mek = original message, m = mek + helpers (m.reply, m.chat, m.sender, m.body, m.quoted …)
//   ctx  = { from, args, q, text, reply, react, sender, senderNumber, botNumber, pushname, isGroup,
//            isOwner, isSudo, isAdmins, isBotAdmins, groupMetadata, participants, config, db, usage … }
//
//   Reply menus (user replies "1", "2", "1.2", "next" to a bot message) — works in every plugin:
//     const { onReply } = require('../cmd');
//     onReply('myplugin:pick', async (conn, mek, m, ctx, sel) => { sel.num, sel.text, sel.data … });
//     await ctx.sendMenu({ text: '1. A\n2. B' }, 'myplugin:pick', { any: 'data' });
//   Full guide: docs/REPLY_SYSTEM.md

'use strict';

const fs    = require('fs');
const path  = require('path');
const chalk = require('chalk');
const cfg   = require('./config');
const database = require('./lib/supabase').database;
const { profile } = require('./lib/settings');
const media    = require('./lib/downloader').media;
const { getGroupInfo, groupSettings } = require('./lib/groupsettings');
const { digits, extractText, getContext, quotedText, findMedia, getSenderNumber, resolveNumber } = require('./lib/functions');
// ─── lib/replySession.js (merged) ───
const replySession = (() => {
  let __exports = {};
// lib/replySession.js — Global "reply to a bot message" system (works for EVERY plugin)
//
//   Problem it solves:
//     A plugin sends a numbered menu ("1. Pathaan  2. Pathaan 2 …"). The user REPLIES (quotes)
//     that message with "1", "2", "1.2", "next" or any text. The bot must route that reply back
//     to the plugin that sent the menu — with the data the plugin saved — for this user only,
//     even when many users/chats/linked bots are using menus at the same time.
//
//   How a plugin uses it (inside any cmd handler):
//
//     const { onReply } = require('../cmd');
//
//     // 1) Register a reply handler ONCE per plugin file (name must be unique, e.g. 'movie:search')
//     onReply('demo:pick', async (conn, mek, m, ctx, sel) => {
//         // sel.text  → raw reply text ("2", "1.2", "next")
//         // sel.num   → first number (2)        sel.nums → all numbers ([1, 2] for "1.2" / "1 2")
//         // sel.data  → whatever you stored when sending the menu
//         // sel.keep()/sel.close()/sel.update(newData) → control the session
//         // return false → "invalid choice" (bot reacts ⚠️, session stays open)
//         await ctx.reply(`You picked ${sel.data.items[sel.num - 1]}`);
//     });
//
//     // 2) Send a menu and attach data to it (ctx.sendMenu is added by cmd.js for every handler)
//     await ctx.sendMenu({ text: '1. Apple\n2. Mango' }, 'demo:pick', { items: ['Apple', 'Mango'] });
//
//   Options for ctx.sendMenu(content, handlerName, data, opts):
//     ttl          ms before the menu expires (default REPLY_TTL_MS env or 15 min)
//     anyone       true → anyone in the chat may answer (default: only the user who asked)
//     unquoted     true → in PRIVATE chats a bare number (without quoting) also answers the
//                  user's latest menu (default true). Groups always require quoting.
//     once         true → the menu closes after the first valid answer (default false: the user
//                  can reply again, e.g. pick another episode from the same list)
//
//   Sessions are keyed by  linked-bot (sock.sessionId) + chat + menu message id,
//   expire automatically, are capped in size and are swept every minute.


const chalk = require('chalk');

const DEFAULT_TTL = Math.max(60_000, Number(process.env.REPLY_TTL_MS) || 15 * 60_000);
const MAX_SESSIONS = Math.max(500, Number(process.env.REPLY_MAX_SESSIONS) || 5000);

/** handlerName → async fn(conn, mek, m, ctx, sel) */
const handlers = new Map();
/** key(bot, chat, msgId) → session */
const sessions = new Map();
/** latestKey(bot, chat, user) → session key (for unquoted answers in private chats) */
const latest = new Map();

const keyOf = (bot, chat, id) => `${bot || 'main'}|${chat}|${id}`;
const latestOf = (bot, chat, user) => `${bot || 'main'}|${chat}|${user}`;

/** A plugin registers its reply handler (re-registering on hot reload simply replaces it). */
function onReply(name, fn) {
  if (!name || typeof fn !== 'function') throw new Error('onReply(name, fn): name and fn are required');
  handlers.set(String(name), fn);
}

/**
 * Attach a session to a message the bot already sent.
 * @param {object} sock   Baileys socket (sock.sessionId identifies the linked bot)
 * @param {object} sent   the WAMessage returned by sock.sendMessage
 * @param {object} p      { handler, data, owner, chat, ttl, anyone, unquoted, once }
 */
function register(sock, sent, p = {}) {
  const id = sent?.key?.id;
  const chat = p.chat || sent?.key?.remoteJid;
  if (!id || !chat) return null;
  if (!handlers.has(p.handler)) console.warn(chalk.yellow(`[reply] ⚠️ no handler registered for "${p.handler}" yet`));

  const s = {
    key: keyOf(sock?.sessionId, chat, id),
    bot: sock?.sessionId,
    chat,
    msgId: id,
    handler: p.handler,
    data: p.data ?? {},
    owner: p.owner || null,
    anyone: !!p.anyone,
    unquoted: p.unquoted !== false,
    once: !!p.once,
    ttl: p.ttl || DEFAULT_TTL,
    expiresAt: Date.now() + (p.ttl || DEFAULT_TTL),
    busy: false,
  };
  sessions.set(s.key, s);
  if (s.owner) latest.set(latestOf(s.bot, chat, s.owner), s.key);
  if (sessions.size > MAX_SESSIONS) {           // drop the oldest (Map keeps insertion order)
    const drop = sessions.size - MAX_SESSIONS;
    let i = 0;
    for (const k of sessions.keys()) { if (i++ >= drop) break; sessions.delete(k); }
  }
  return s;
}

/** Send content and register a reply session on it in one call. Returns the sent message. */
async function sendMenu(sock, chat, content, handler, data, opts = {}) {
  const sent = await sock.sendMessage(chat, content, opts.quoted ? { quoted: opts.quoted } : {});
  register(sock, sent, { ...opts, handler, data, chat });
  return sent;
}

function alive(s) {
  if (!s) return null;
  if (s.expiresAt <= Date.now()) { close(s); return null; }
  return s;
}

function close(s) {
  if (!s) return;
  sessions.delete(s.key);
  if (s.owner) {
    const lk = latestOf(s.bot, s.chat, s.owner);
    if (latest.get(lk) === s.key) latest.delete(lk);
  }
}

/** Parse the user's answer: "2" → 2, "1.2" / "1 2" / "1-2" → [1,2], "next" stays text */
function parseSelection(text) {
  const t = String(text || '').trim();
  const nums = (t.match(/\d+/g) || []).map(Number);
  const pure = /^\s*\d+(\s*[.\-\s,]\s*\d+)*\s*$/.test(t);
  return { text: t, lower: t.toLowerCase(), num: nums[0] ?? null, nums, isNumber: pure };
}

/**
 * Find the session this incoming message answers.
 * @param {object} p { sock, msg, chat, sender, senderIds, isGroup, stanzaId, body }
 */
function match(p) {
  const bot = p.sock?.sessionId;
  if (p.stanzaId) {
    const s = alive(sessions.get(keyOf(bot, p.chat, p.stanzaId)));
    if (s) return s;
    return null;                       // quoted something else → never guess
  }
  if (p.isGroup) return null;          // groups: quoting is required
  const sel = parseSelection(p.body);
  if (!sel.isNumber) return null;      // bare text in private chat is a normal message
  for (const id of p.senderIds || [p.sender]) {
    const s = alive(sessions.get(latest.get(latestOf(bot, p.chat, id))));
    if (s && s.unquoted) return s;
  }
  return null;
}

function canAnswer(s, senderIds, isOwnerLike) {
  if (s.anyone || !s.owner || isOwnerLike) return true;
  return senderIds.some((id) => id && (s.owner === id || String(s.owner).split('@')[0] === String(id).split('@')[0]));
}

/**
 * Called by cmd.js for every non-command message. Returns true when a session consumed it.
 * @param {object} p { sock, msg, m, ctx (lazy fn), chat, sender, senderIds, isGroup, stanzaId, body, isOwner }
 */
async function dispatch(p) {
  const s = match(p);
  if (!s) return false;
  if (!canAnswer(s, p.senderIds || [p.sender], false)) return false;   // someone else's menu: ignore silently
  const fn = handlers.get(s.handler);
  if (!fn) { close(s); return false; }

  const react = (e) => p.sock.sendMessage(p.chat, { react: { text: e, key: p.msg.key } }).catch(() => {});
  if (s.busy) { await react('⏳'); return true; }           // double-tap protection

  const sel = parseSelection(p.body);
  let keepOpen = !s.once;
  sel.data = s.data;
  sel.session = s;
  sel.update = (data) => { s.data = data; };
  sel.keep = () => { keepOpen = true; };
  sel.close = () => { keepOpen = false; };

  s.busy = true;
  s.expiresAt = Date.now() + s.ttl;                          // activity refreshes the timer
  try {
    const ctx = await p.ctx();
    const result = await fn(p.sock, p.msg, ctx.m, ctx, sel);
    if (result === false) { keepOpen = true; await react('⚠️'); }
  } catch (err) {
    console.error(chalk.red(`[reply] ${s.handler} error:`), err?.stack || err);
    await p.sock.sendMessage(p.chat, { text: `❌ ${err?.message || 'Something went wrong.'}` }, { quoted: p.msg }).catch(() => {});
    await react('❌');
  } finally {
    s.busy = false;
    if (!keepOpen) close(s);
  }
  return true;
}

// ── Sweeper ──────────────────────────────────────────────────────────────────
const sweeper = setInterval(() => {
  const now = Date.now();
  for (const s of sessions.values()) if (s.expiresAt <= now && !s.busy) close(s);
}, 60_000);
sweeper.unref?.();

const stats = () => ({ sessions: sessions.size, handlers: handlers.size });

__exports = { onReply, register, sendMenu, dispatch, match, close, parseSelection, stats, DEFAULT_TTL, _sessions: sessions };

  return __exports;
})();

// ─── lib/noprefix.js (merged) ───
// lib/noprefix.js — BINA PREFIX wali commands ka shortcut
//
//   Seedha text par chalti hain (jaise "save", "bhejo") — koi . / ! nahi lagana.
//   Nayi no-prefix command banane ke liye plugins/_withoutprefix_template.js copy karo.
//
//   noPrefix({
//     name:        'mycmd',                       // sirf log / pehchan ke liye
//     words:       ['hi bot', 'hello bot'],       // yeh text (poora message) aaye to chale — chhote/bade harf barabar
//     startsWith:  false,                         // true → message in alfaaz se SHURU ho (baqi text ctx.rest me milta hai)
//     ownerOnly:   false,                         // sirf bot owner / developer
//     privateOnly: false,   groupOnly: false,
//     statusReply: false,                         // true → sirf tab chale jab kisi STATUS par reply kiya ho
//     replyOnly:   false,                         // true → sirf tab chale jab kisi message par reply kiya ho
//   }, async (conn, mek, m, ctx) => { ... });     // ctx me wahi sab (reply, sock, jid, isOwner …) + ctx.word, ctx.rest
//
//   Yaad rakho:
//     • Yeh sirf TEXT (ya caption) wale messages par chalti hain
//     • Prefix wale messages (.save) is se nahi chalte — woh normal cmd hain
//     • Bot "private mode" me ho to non-owner ke messages framework pehle hi rok deta hai


const norm = (s) => String(s || '').toLowerCase().replace(/[.!?,؟،۔]+/g, ' ').replace(/\s+/g, ' ').trim();

function noPrefix(opts, handler) {
  const words = (opts.words || []).map(norm).filter(Boolean);
  if (!words.length) throw new Error(`noPrefix(${opts.name}): words khali hain`);

  return cmd({
    on: 'body',                               // har text message par framework yeh function chalata hai
    desc: `no-prefix: ${opts.name || words[0]}`,
    category: 'noprefix',
    filename: opts.filename || __filename,
  }, async (conn, mek, m, ctx) => {
    if (ctx.isCmd) return;                    // .save jaisa prefix wala message ho to chhodo
    const body = norm(ctx.body);
    let hit = null, rest = '';
    for (const w of words) {
      if (opts.startsWith ? (body === w || body.startsWith(w + ' ')) : body === w) { hit = w; rest = body.slice(w.length).trim(); break; }
    }
    if (!hit) return;

    if (opts.ownerOnly   && !ctx.isOwner) return;
    if (opts.privateOnly && ctx.isGroup)  return;
    if (opts.groupOnly   && !ctx.isGroup) return;
    const info = ctx.msg.message && Object.values(ctx.msg.message).find((v) => v && typeof v === 'object' && v.contextInfo)?.contextInfo;
    if (opts.replyOnly && !info?.quotedMessage) return;
    if (opts.statusReply && !(info?.quotedMessage && String(info.remoteJid || '').endsWith('@broadcast'))) return;

    ctx.word = hit; ctx.rest = rest; ctx.contextInfo = info || null;
    await handler(conn, mek, m, ctx);
  });
}



// ─── HTML card auto-delete (calc / piano / tabla / dino / htmlcard) ───
// Card message 25 minute baad khud delete-for-everyone ho jata hai.
// (Bot restart ho jaye to timer khatm — message reh jayega, ye sirf safai hai.)
function autoDeleteCard(conn, jid, msgId, minutes = 25) {
  if (!conn || !jid || !msgId) return;
  const t = setTimeout(() => {
    conn.sendMessage(jid, { delete: { remoteJid: jid, fromMe: true, id: msgId } }).catch(() => {});
  }, minutes * 60 * 1000);
  if (t.unref) t.unref();
}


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

// ─── GC allow / mode gate — pure decision (plugins/gcbot.js ke commands ke liye)
//   gcBotAllow: true / false / undefined (undefined = allow — default ON, taake
//     pehle se chalte groups achanak band na ho jayein)
//   gcBotMode: 'public' | 'private' | undefined (undefined = global mode lagu)
//   globalMode: 'public' | 'private'
//   true = reply do, false = chup raho. Order: (a) DEV hamesha allowed —
//   isDev isMod me aa jata hai; (b) group me restrict ON (gcBotAllow === false)
//   → bot bilkul nahi chalta (sirf DEV); (c) group gcBotMode set ho to wahi
//   lagu: public → sab, private → sirf owner/sudo; (d) warna global mode:
//   private me sirf owner/sudo. (Test: test-gcbot-mode-2026-12-15.js — is
//   function ko source se extract karke check karta hai.)
function gcGate({ isDev, isMod, isGroup, gcBotAllow, gcBotMode, globalMode }) {
  if (isDev) return true;                                    // (a) DEV hamesha allowed
  if (isGroup && gcBotAllow === false) return false;          // (b) restrict ON → bot band
  if (isGroup && gcBotMode === 'public') return true;         // (c) group public → sab
  if (isGroup && gcBotMode === 'private') return !!isMod;     // (c) group private → sirf owner/sudo
  if (globalMode === 'private') return !!isMod;               // (d) global private → sirf owner/sudo
  return true;                                                // global public → sab
}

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
  const isDev     = cfg.devNumbers.some((n) => senderIds.includes(n));
  const isOwner   = isSelf || isDev;
  const isSudo    = isDev || db.get('sudo').some((n) => senderIds.includes(n));
  const isMod     = isOwner || isSudo;

  if (askPrefix) {
    if (isOwner || isSudo) await sock.sendMessage(jid, { text: `🔖 Current prefix: *${prefix}*` }, { quoted: msg });
    return;
  }

  // ── GC allow + GC mode + global mode ──────────────────────────────────────
  // (b) restrict ON wale group me bot bilkul nahi chalta (sirf DEV ko reply);
  // (c) gcBotMode set ho to wahi lagu; (d) warna global mode. gcBotMode set
  // nahi = global mode — taake pehle se public bots ke groups achanak band
  // na ho jayein. NOTE: .gcbot off ke baad wapas on sirf DEV kar sakta hai
  // (is group me owner ko bhi reply nahi milega) — ye jaan kar off karna.
  let gcAllow = true; let gcMode;
  if (isGroup) { const gs = groupSettings(db, jid); gcAllow = gs.get('gcBotAllow'); gcMode = gs.get('gcBotMode'); }
  if (!gcGate({ isDev, isMod, isGroup, gcBotAllow: gcAllow, gcBotMode: gcMode, globalMode: db.get('mode') })) return;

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
      // NOTE (2026-12-15): prepareImage/prepareVideo { buffer, mimetype } dete
      // hain — Baileys image/video me sirf Buffer ya { url } leta hai. Poora
      // { buffer, mimetype } object bhejne par Baileys getStream me
      // item.url.toString() par TypeError deta tha, is liye har image send
      // fail ho raha tha. sendAudio pehle se sahi tha (destructure karta hai).
      sendImage: async (src, caption = '') => { const { buffer, mimetype } = await media.prepareImage(src); return say({ image: buffer, mimetype, caption }); },
      sendVideo: async (src, caption = '') => { const { buffer, mimetype } = await media.prepareVideo(src); return say({ video: buffer, mimetype, caption }); },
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
  // premiumOnly: owner hone ke baad bhi premium list me hona lazmi (dev bypass —
  // isDev upar isOwner me aa jata hai, is liye dev yahan kabhi nahi rukta).
  // Lazy require (import cycle se bachne ke liye).
  if (def.premiumOnly && !isDev) {
    const { isPremium } = require('./lib/premium');
    const ok = await isPremium(senderNum);
    if (!ok) return deny('👑 Premium Only', 'Ye feature sirf premium users ke liye hai. Dev se premium lena hoga.');
  }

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
  // FIX 2026-12-13 — Default react pools (config.js → reactPools): HAR command par react,
  // har pool me se ek RANDOM emoji. Sab fire-and-forget, parallel react lane se jate hain
  // (lib/connection.js), kabhi await nahi hote — command ko bilkul nahi rokte.
  // Plugin ka apna def.react ho to receive par wahi jeetta hai; success/error phir bhi pool se.
  const pickReact = (pool, fallback) => {
    const list = Array.isArray(pool) && pool.length ? pool : [fallback];
    return list[Math.floor(Math.random() * list.length)];
  };
  const pools = cfg.reactPools || {};
  const receiveEmoji = def.react || pickReact(pools.receive, cfg.reactOnReceive || '⏳');
  const successEmoji = pickReact(pools.success, cfg.reactOnSuccess || '✅');
  const errorEmoji = pickReact(pools.error, cfg.reactOnError || '❌');
  const ctx = await makeCtx(def, group);
  try {
    ctx.react(receiveEmoji).catch(() => {});
    await def.function(sock, msg, ctx.m, ctx);
    ctx.react(successEmoji).catch(() => {});
  } catch (err) {
    ctx.react(errorEmoji).catch(() => {});
    console.error(chalk.red(`[AWAN-MD] Error in ${prefix}${command}:`), err);
    await ctx.reply(`❌ *Error in ${prefix}${command}*\n${err.message}`).catch(() => {});
  }
}

// exports PEHLE set honge, phir plugins load — taake plugin ke andar require('../cmd') me { cmd } mil jaye
module.exports = { cmd, commands, handleMessage, getCommands, getMenuCommands, getPluginCount, loadPlugins,
  noPrefix, autoDeleteCard, onReply: replySession.onReply, register: replySession.register, replySession };

loadPlugins();
