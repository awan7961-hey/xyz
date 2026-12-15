'use strict';
// plugins/gcbot.js — GC BOT ALLOW + GC BOT MODE (per-group, owner-only)
//
//   `.gcbot on` / `.gcbot off` — is group me bot chalega ya nahi (restrict mode)
//     on  → restrict OFF — bot is group me chalega
//     off → restrict ON — bot is group me bilkul nahi chalega (sirf DEV ko reply)
//   `.gcbot` (khali) — is group ki allow/restrict status
//
//   `.gcbotmode public` / `.gcbotmode private` — is group ka mode
//     public  → is group me koi bhi command de to bot reply kare (global mode se upar)
//     private → is group me sirf owner/sudo ko reply
//   `.gcbotmode` (khali) — is group ka mode + global mode
//
//   Dono sirf usi group par lagu jahan likhe gaye. Default: gcbot ON (allow),
//   gcbotmode set nahi = global mode lagu. Dono owner-only hain — group admin
//   nahi chala sakta. DEV hamesha bypass karta hai (cmd.js → gcGate).
//
//   Storage: lib/groupsettings.js → groupSettings(db, jid) — wahi pattern jo
//   .antigcstatus use karta hai (db key "groups" → { [groupJid]: { ... } }).
//   NOTE: .gcbot off ke baad wapas on sirf DEV kar sakta hai (is group me
//   owner ko bhi reply nahi milega) — ye jaan kar off karna.

const { cmd } = require('../cmd');
const { groupSettings } = require('../lib/groupsettings');

// ── Pure helpers (test inhe source se extract karke check karta hai) ────────

/** `.gcbotmode` (khali) ka status reply — group mode + global mode. */
function gcBotModeStatusText(gcMode, globalMode, prefix) {
  const p = prefix || '.';
  const g = String(globalMode || 'private').toLowerCase() === 'public' ? 'PUBLIC' : 'PRIVATE';
  const groupLine = gcMode === 'public'
    ? '📊 Is group me: *PUBLIC* — group setting'
    : gcMode === 'private'
      ? '📊 Is group me: *PRIVATE* — group setting'
      : `📊 Is group me: set nahi — global mode *${g}* lagu hai`;
  return (
    '🤖 *GC Bot Mode*\n\n' +
    `${groupLine}\n` +
    `🌍 Global mode: *${g}*\n\n` +
    'Use:\n' +
    `${p}gcbotmode public — is group me sab ko reply\n` +
    `${p}gcbotmode private — is group me sirf owner/sudo\n\n` +
    '_Sirf is group par lagu. Group setting na ho to global mode chalta hai._');
}

/** `.gcbot` (khali) ka status reply — allow/restrict. */
function gcBotStatusText(allow, prefix) {
  const p = prefix || '.';
  const on = allow !== false;   // undefined = ON (default allow)
  return (
    '🤖 *GC Bot*\n\n' +
    (on
      ? '📊 Is group me: *ON ✅* — bot chal raha hai (restrict OFF)\n\n'
      : '📊 Is group me: *OFF ❌* — bot band hai (restrict ON)\n\n') +
    'Use:\n' +
    `${p}gcbot on — bot is group me chalega\n` +
    `${p}gcbot off — bot is group me band (restrict ON)\n\n` +
    '_Sirf is group par lagu._');
}

// ── Commands ────────────────────────────────────────────────────────────────

cmd({
  pattern: 'gcbotmode',
  desc: 'Is group ka bot mode (public/private)',
  category: 'group',
  groupOnly: true,
  ownerOnly: true,
  filename: __filename,
}, async (conn, mek, m, ctx) => {
  const gs = groupSettings(ctx.db, ctx.from);
  const arg = (ctx.args[0] || '').toLowerCase();
  if (arg !== 'public' && arg !== 'private') {
    return ctx.reply(gcBotModeStatusText(gs.get('gcBotMode'), ctx.db.get('mode'), ctx.prefix));
  }
  gs.set('gcBotMode', arg);
  return ctx.reply(
    '🤖 *GC Bot Mode* (is group me)\n' +
    (arg === 'public'
      ? '📊 *PUBLIC* — ab is group me sab ke commands ka reply milega.'
      : '📊 *PRIVATE* — ab is group me sirf owner/sudo ko reply milega.'));
});

cmd({
  pattern: 'gcbot',
  desc: 'Is group me bot allow / restrict (on/off)',
  category: 'group',
  groupOnly: true,
  ownerOnly: true,
  filename: __filename,
}, async (conn, mek, m, ctx) => {
  const gs = groupSettings(ctx.db, ctx.from);
  const arg = (ctx.args[0] || '').toLowerCase();
  if (arg !== 'on' && arg !== 'off') {
    return ctx.reply(gcBotStatusText(gs.get('gcBotAllow'), ctx.prefix));
  }
  gs.set('gcBotAllow', arg === 'on');
  return ctx.reply(
    '🤖 *GC Bot* (is group me)\n' +
    (arg === 'on'
      ? '📊 *ON ✅* — bot is group me chalega (restrict OFF).'
      : '📊 *OFF ❌* — bot is group me band ho gaya (restrict ON). Ab sirf DEV ko reply milega.'));
});

module.exports = { gcBotModeStatusText, gcBotStatusText };
