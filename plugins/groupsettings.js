// plugins/groupsettings.js — GROUP KI PROTECTION + AUTO SYSTEM (har group ki apni)
//
//   Yeh group controls sirf bot owner chala sakta hai aur sirf USI group par lagte hain
//   jisme on ki gayi. Baqi groups par koi asar nahi. Save: lib/groupsettings.js  ·  Kaam: lib/automation.js

'use strict';

const { cmd } = require('../cmd');
const { groupSettings } = require('../lib/groupsettings');
const S = require('../lib/settings');

const MODE_TEXT = {
  off:      'OFF ❌',
  delete:   'ON ✅ — sirf message delete',
  warn:     'ON ✅ — delete + warning',
  kick:     'ON ✅ — delete + foran kick',
  warnkick: 'ON ✅ — delete + 2 warning, 3rd baar kick',
  linkkick: 'ON ✅ — link wale status par delete + kick',
  on:       'ON ✅ — sirf WhatsApp group links delete',
  all:      'ON ✅ — har link delete',
};
const modeText = (v) => MODE_TEXT[v] || 'OFF ❌';

const botAdminNote = async (getGroup) => {
  const g = await getGroup();
  return g.isBotAdmin ? '' : '\n\n⚠️ Bot abhi group admin nahi hai — delete / kick tabhi chalega jab bot ko admin banaoge.';
};

// ═════════════ Antibot / Antisticker / Antimedia / Antimentionstatus (modes: del / warn / kick / warnkick) ═════════════
function actionFeature({ pattern, alias = [], key, title, emoji, desc, what }) {
  cmd({
    pattern, alias, desc, category: 'group', groupOnly: true, ownerOnly: true, filename: __filename,
  }, async (conn, mek, m, { args, jid, db, reply, prefix, getGroup }) => {
    const gs  = groupSettings(db, jid);
    const arg = (args[0] || '').toLowerCase();
    const map = { off: 'off', on: 'warnkick', del: 'delete', delete: 'delete', warn: 'warn', kick: 'kick', warnkick: 'warnkick', link: 'linkkick' };

    if (!(arg in map)) {
      return reply(
        `${emoji} *${title}*\n_${what}_\n\n📊 Is group me: ${modeText(gs.get(key))}\n\n` +
        `${prefix}${pattern} on — delete + warnkick\n` +
        `${prefix}${pattern} del — sirf delete\n` +
        `${prefix}${pattern} warn — delete + warning\n` +
        `${prefix}${pattern} kick — delete + foran kick\n` +
        `${prefix}${pattern} warnkick — 2 warning, 3rd par kick\n` +
        `${prefix}${pattern} link — link wala group status delete + kick\n` +
        `${prefix}${pattern} off — band\n\n_Sirf bot owner in settings ko badal sakta hai. Anti-GC-Status action sirf non-admin members par hota hai; owner / sudo exempt._`);
    }
    gs.set(key, map[arg]);
    await reply(`${emoji} *${title}* (is group me)\n📊 ${modeText(map[arg])}${map[arg] !== 'off' ? await botAdminNote(getGroup) : ''}`);
  });
}

actionFeature({ pattern: 'antibot', key: 'antiBot', title: 'Anti-Bot', emoji: '🤖',
  desc: 'Group me bot commands use karna mana',
  what: 'Koi member bot ki command (prefix + cmd) likhe ya doosre bot ka reply aaye to delete + action' });
actionFeature({ pattern: 'antisticker', key: 'antiSticker', title: 'Anti-Sticker', emoji: '🎭',
  desc: 'Group me sticker / gif mana',
  what: 'Sticker ya GIF bhejne par delete + action' });
actionFeature({ pattern: 'antimedia', key: 'antiMedia', title: 'Anti-Media', emoji: '🖼️',
  desc: 'Group me photo / video / audio / file mana',
  what: 'Photo, video, audio, document bhejne par delete + action' });
actionFeature({ pattern: 'antimentionstatus', alias: ['antistatusmention'], key: 'antiMentionStatus', title: 'Anti-Mention-Status', emoji: '📢',
  desc: 'Group ko apne status me mention karna mana',
  what: 'Jo member is group ko apne status me mention kare uska message delete + action' });

actionFeature({ pattern: 'antigcstatus', alias: ['antigcsts', 'antigroupstatus', 'antiswgc'], key: 'antiGcStatus', title: 'Anti-GC-Status', emoji: '🚫',
  desc: 'Group ke icon par status lagana mana',
  what: 'Non-admin member group icon par status lagaye to delete + warning / kick; group admins allowed hain' });

// ═════════════ Antilink ═════════════
cmd({
  pattern: 'antilink', desc: 'Block links in this group', category: 'group', groupOnly: true, ownerOnly: true, filename: __filename,
}, async (conn, mek, m, { args, jid, db, reply, prefix, getGroup }) => {
  const gs  = groupSettings(db, jid);
  const arg = (args[0] || '').toLowerCase();
  const modes = ['off', 'on', 'all', 'warn', 'kick', 'warnkick'];

  if (!modes.includes(arg)) {
    return reply(
      `🚫 *Anti-Link*\n\n📊 Is group me: ${modeText(gs.get('antiLink'))}\n\n` +
      `${prefix}antilink on — WhatsApp group links delete\n` +
      `${prefix}antilink all — har link delete\n` +
      `${prefix}antilink warn — har link delete + warning\n` +
      `${prefix}antilink kick — har link delete + kick\n` +
      `${prefix}antilink warnkick — 2 warning, 3rd link par kick\n` +
      `${prefix}antilink off — band\n\n_Sirf isi group par lagu. Admins / owner par nahi._`);
  }
  gs.set('antiLink', arg);
  await reply(`🚫 *Anti-Link* (is group me)\n📊 ${modeText(arg)}${arg !== 'off' ? await botAdminNote(getGroup) : ''}`);
});

// ═════════════ Antibad ═════════════
cmd({
  pattern: 'antibad', desc: 'Delete bad words in this group', category: 'group', groupOnly: true, ownerOnly: true, filename: __filename,
}, async (conn, mek, m, { args, jid, db, reply, prefix, getGroup }) => {
  const gs  = groupSettings(db, jid);
  const arg = (args[0] || '').toLowerCase();
  if (arg !== 'on' && arg !== 'off') {
    return reply(
      `🤬 *Anti-Bad*\n\n📊 Is group me: ${gs.get('antiBad') ? 'ON ✅' : 'OFF ❌'}\n\n` +
      `${prefix}antibad on / off\n\n_Gaali wala message delete hota hai. Lafz badalne: ${prefix}addbad  ${prefix}delbad  ${prefix}badwords (owner)._`);
  }
  gs.set('antiBad', arg === 'on');
  await reply(`🤬 *Anti-Bad* (is group me) ${arg === 'on' ? `ON ✅${await botAdminNote(getGroup)}` : 'OFF ❌'}`);
});

// ═════════════ Welcome / Goodbye ═════════════
function welcomeFeature({ pattern, key, msgKey, title, emoji, fallback, setPattern }) {
  cmd({
    pattern, desc: `${title} message in this group`, category: 'group', groupOnly: true, ownerOnly: true, filename: __filename,
  }, async (conn, mek, m, { args, jid, db, reply, prefix }) => {
    const gs  = groupSettings(db, jid);
    const arg = (args[0] || '').toLowerCase();
    if (arg !== 'on' && arg !== 'off') {
      return reply(`${emoji} *${title}*\n\n📊 Is group me: ${gs.get(key) ? 'ON ✅' : 'OFF ❌'}\n\n${prefix}${pattern} on / off\n_Text badalne ke liye: ${prefix}${setPattern}_`);
    }
    gs.set(key, arg === 'on');
    await reply(`${emoji} *${title}* (is group me) ${arg === 'on' ? 'ON ✅' : 'OFF ❌'}`);
  });

  cmd({
    pattern: setPattern, desc: `Set ${title} text for this group`, category: 'group', groupOnly: true, ownerOnly: true, filename: __filename,
  }, async (conn, mek, m, { q, quotedText, jid, db, reply, prefix }) => {
    const gs   = groupSettings(db, jid);
    const text = (q || quotedText || '').trim();
    if (!text) {
      return reply(
        `✍️ *${title} Message*\n\nAbhi:\n${gs.get(msgKey) || fallback}\n\n` +
        `Badalne ke liye:\n${prefix}${setPattern} <apna message>\nya kisi message ko reply karke ${prefix}${setPattern}\n\n` +
        `Variables: @user  {group}  {count}  {desc}\nDefault par wapas: ${prefix}${setPattern} reset`);
    }
    if (text.toLowerCase() === 'reset') { gs.set(msgKey, ''); return reply(`♻️ ${title} message default par wapas.`); }
    gs.set(msgKey, text);
    await reply(`✅ ${title} message save (sirf is group ke liye):\n\n${text}`);
  });
}
welcomeFeature({ pattern: 'welcome', key: 'welcome', msgKey: 'welcomeMsg', title: 'Welcome', emoji: '👋', fallback: S.DEFAULT_WELCOME, setPattern: 'setwelcomemsg' });
welcomeFeature({ pattern: 'goodbye', key: 'goodbye', msgKey: 'goodbyeMsg', title: 'Goodbye', emoji: '🥀', fallback: S.DEFAULT_GOODBYE, setPattern: 'setgoodbyemsg' });

// Owner-only smoke tests: send a realistic mention without changing stored settings.
function testJoinMessage({ pattern, title, emoji }) {
  cmd({ pattern, desc: `Test ${title.toLowerCase()} message`, category: 'group', groupOnly: true, ownerOnly: true, filename: __filename },
    async (conn, mek, m, ctx) => {
      const participants = (ctx.participants || ctx.groupMetadata?.participants || [])
        .map((participant) => typeof participant === 'string' ? participant : participant?.id)
        .filter((jid) => {
          if (!jid) return false;
          const number = String(jid).split('@')[0].split(':')[0].replace(/\D/g, '');
          return number && number !== ctx.senderNumber && number !== ctx.botNumber;
        });
      if (!participants.length) return ctx.reply('❌ Test ke liye koi doosra group member nahi mila.');
      const target = participants[Math.floor(Math.random() * participants.length)];
      const verb = title === 'Welcome' ? 'Welcome' : 'Goodbye';
      await conn.sendMessage(ctx.jid, { text: `${emoji} *${verb}* @${String(target).split('@')[0].split(':')[0]}`, mentions: [target] }, { quoted: mek });
    });
}
testJoinMessage({ pattern: 'testwelcome', title: 'Welcome', emoji: '👋' });
testJoinMessage({ pattern: 'testgoodbye', title: 'Goodbye', emoji: '🥀' });

// ═════════════ Is group ki saari settings ═════════════
cmd({
  pattern: 'gsettings', alias: ['groupsettings', 'gset'], desc: 'Show this group protections', category: 'group',
  groupOnly: true, ownerOnly: true, filename: __filename,
}, async (conn, mek, m, { args, jid, db, reply, prefix, groupName, getGroup }) => {
  const gs = groupSettings(db, jid);
  if ((args[0] || '').toLowerCase() === 'reset') { gs.reset(); return reply('♻️ Is group ki saari settings default (sab OFF) par wapas.'); }

  const s  = gs.all();
  const on = (v) => (v ? 'ON ✅' : 'OFF ❌');
  const g  = await getGroup();
  await reply(
    `🛡️ *${groupName || 'GROUP'} — SETTINGS*\n\n` +
    `🚫 Antilink: ${modeText(s.antiLink)}\n` +
    `🤬 Antibad: ${on(s.antiBad)}\n` +
    `🤖 Antibot: ${modeText(s.antiBot)}\n` +
    `🎭 Antisticker: ${modeText(s.antiSticker)}\n` +
    `🖼️ Antimedia: ${modeText(s.antiMedia)}\n` +
    `📢 Antimentionstatus: ${modeText(s.antiMentionStatus)}\n` +
    `🚫 Antigcstatus: ${modeText(s.antiGcStatus)}\n` +
    `👋 Welcome: ${on(s.welcome)}${s.welcomeMsg ? ' (custom msg)' : ''}\n` +
    `🥀 Goodbye: ${on(s.goodbye)}${s.goodbyeMsg ? ' (custom msg)' : ''}\n\n` +
    `🤖 Bot admin: ${g.isBotAdmin ? 'Haan ✅' : 'Nahi ❌ (delete/kick nahi chalega)'}\n\n` +
    `_Yeh settings sirf isi group ki hain. Reset: ${prefix}gsettings reset_`);
});
