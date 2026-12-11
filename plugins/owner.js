// plugins/owner.js — Owner commands (sudo, sudodel, mode, restart, shutdown)

'use strict';

const { cmd } = require('../cmd');
const { digits } = require('../lib/functions');

cmd({
    pattern:  'sudo',
    desc:     'Add a sudo user',
    category: 'owner',
    rootOnly: true,
    filename: __filename,
}, async (conn, mek, m, { getTarget, resolveNumber, db, reply, send, prefix }) => {
    const list = db.get('sudo');
    const target = getTarget();

    if (!target) {
      if (!list.length) return reply(`👑 *Sudo Users*\n\nAbhi koi nahi.\n\nAdd: ${prefix}sudo @user  (ya reply / number)`);
      const lines = list.map((n, i) => `${i + 1}. @${n}`).join('\n');
      return send({ text: `👑 *Sudo Users*\n\n${lines}`, mentions: list.map((n) => `${n}@s.whatsapp.net`) });
    }

    const num = await resolveNumber(target);
    if (list.includes(num)) return reply('ℹ️ Yeh already sudo hai.');
    db.set('sudo', [...list, num]);
    await send({ text: `✅ @${num} ab sudo user hai.`, mentions: [target] });
});

cmd({
    pattern:  'sudodel',
    desc:     'Remove a sudo user',
    category: 'owner',
    rootOnly: true,
    filename: __filename,
}, async (conn, mek, m, { getTarget, resolveNumber, db, send, reply, usage }) => {
    const target = getTarget();
    if (!target) return usage('sudodel @user  (ya reply / number)');

    const num  = await resolveNumber(target);
    const raw  = digits(target);
    const list = db.get('sudo');
    if (!list.includes(num) && !list.includes(raw)) return reply('ℹ️ Yeh sudo list me nahi hai.');

    db.set('sudo', list.filter((n) => n !== num && n !== raw));
    await send({ text: `✅ @${num} sudo se hata diya gaya.`, mentions: [target] });
});

cmd({
    pattern:  'mode',
    alias:    ['worktype'],
    desc:     'Set bot mode (public/private)',
    category: 'owner',
    ownerOnly: true,
    filename: __filename,
}, async (conn, mek, m, { args, db, reply, prefix }) => {
    const arg = (args[0] || '').toLowerCase();

    if (arg !== 'public' && arg !== 'private') {
      return reply(
        `⚙️ *Bot Mode*\n\nAbhi: *${db.get('mode').toUpperCase()}*\n\n` +
        `${prefix}mode public  — sab use kar sakte hain\n` +
        `${prefix}mode private — sirf owner / sudo`);
    }
    db.set('mode', arg);
    await reply(`⚙️ Mode ab *${arg.toUpperCase()}* hai ✅`);
});

cmd({
    pattern:  'restart',
    desc:     'Restart the bot',
    category: 'owner',
    rootOnly: true,
    filename: __filename,
}, async (conn, mek, m, { sock, reply }) => {
    await reply('🔄 Restarting… thodi der me wapas online.');
    setTimeout(() => {
      require('../cmd').loadPlugins();   // plugins dobara load
      sock.end(new Error('restart'));           // connection.js khud reconnect kar dega
    }, 1000);
});

cmd({
    pattern:  'shutdown',
    desc:     'Shut the bot down',
    category: 'owner',
    devOnly: true,
    filename: __filename,
}, async (conn, mek, m, { reply }) => {
    await reply('🔌 Bot band ho raha hai… dobara chalane ke liye panel se *Start* karo.');
    setTimeout(() => process.exit(0), 1500);
});
