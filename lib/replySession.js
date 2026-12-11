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
//     const { onReply } = require('../lib/replySession');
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

'use strict';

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

module.exports = { onReply, register, sendMenu, dispatch, match, close, parseSelection, stats, DEFAULT_TTL, _sessions: sessions };
