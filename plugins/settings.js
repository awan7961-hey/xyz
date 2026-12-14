// plugins/settings.js — Har user ki apni settings (chat se badalti hain, database me save rehti hain)
//
//   Default values: config.js → defaults        Save/load: lib/database.js (har linked number ka apna record)
//   Asal kaam (status, antilink, welcome …):    lib/automation.js
//
//   Group ki settings (antilink, antibad, welcome …) yahan nahi — plugins/groupsettings.js (har group ki alag).
//   Naya on/off setting chahiye?  1) config.js → defaults me key daalo   2) neeche ek toggle({...}) line likho.

'use strict';

const { cmd } = require('../cmd');
const { toggle } = require('../lib/settings');
const S       = require('../lib/settings');

// ═════════════════════════ ON / OFF ═════════════════════════
// ── Settings ──
toggle({ pattern: 'autostatusview', alias: ['autoviewstatus'], key: 'autoViewStatus', title: 'Auto Status View', emoji: '👀',
         category: 'settings', desc: 'Auto view contacts status', note: 'Contacts ke status khud dekh leta hai' });

toggle({ pattern: 'autostatuslike', alias: ['autolikestatus'], key: 'autoLikeStatus', title: 'Auto Status Like', emoji: '💚',
         category: 'settings', desc: 'Auto like contacts status', note: 'Emoji badalne ke liye: .setstatusreact 💋 🤡' });

toggle({ pattern: 'antidelete', key: 'antiDelete', title: 'Anti Delete', emoji: '🗑️',
         category: 'settings', desc: 'Recover deleted messages', note: 'Delete hue messages bot ke apne chat me aa jate hain' });

toggle({ pattern: 'antiviewonce', alias: ['antivv', 'antivo'], key: 'antiViewOnce', title: 'Anti View-Once', emoji: '👁️',
         category: 'settings', desc: 'Save view-once media to your inbox', note: 'Kisi bhi chat ka view-once photo/video/voice aapke inbox me aa jata hai' });

// ── Automation ──
toggle({ pattern: 'autoread', alias: ['readmessage'], key: 'readMessage', title: 'Auto Read', emoji: '📖',
         category: 'automation', desc: 'Auto read all messages' });

toggle({ pattern: 'autoreact', key: 'autoReact', title: 'Auto React', emoji: '😍',
         category: 'automation', desc: 'Auto react to messages', note: 'Emoji badalne ke liye: .setautoreact 💋 🤡' });

toggle({ pattern: 'prankreact', key: 'prankReact', title: 'Prank React', emoji: '👀',
         category: 'automation', desc: 'Randomly react to message-stub events', note: 'Yeh setting sirf is linked bot account ke liye hai.' });

toggle({ pattern: 'autosticker', key: 'autoSticker', title: 'Auto Sticker', emoji: '🎭',
         category: 'automation', desc: 'Har incoming message par library se random sticker reply bheje', note: 'Sticker library group aur private chats me users ke bheje hue stickers se khud banti hai.' });

toggle({ pattern: 'autotyping', key: 'autoTyping', title: 'Auto Typing', emoji: '⌨️', offKeys: ['autoRecording'],
         category: 'automation', desc: 'Show typing… on new messages', note: 'Auto Recording ke sath ek waqt me ek hi chalta hai' });

toggle({ pattern: 'autorecording', key: 'autoRecording', title: 'Auto Recording', emoji: '🎙️', offKeys: ['autoTyping'],
         category: 'automation', desc: 'Show recording… on new messages', note: 'Auto Typing ke sath ek waqt me ek hi chalta hai' });

toggle({ pattern: 'anticall', key: 'antiCall', title: 'Anti Call', emoji: '📵',
         category: 'automation', desc: 'Auto reject calls', note: 'Call khud reject ho jati hai. Message: .setcallmsg' });

// ═════════════════════════ BAD WORDS (list; on/off har group me: .antibad) ═════════════════════════
const cleanWords = (text) => [...new Set(String(text).toLowerCase().split(/[,\n،]+|\s+/).map((w) => w.trim()).filter((w) => w.length >= 2))];
const wordsOf = (db) => db.get('badWords') || [...S.DEFAULT_BAD_WORDS];

cmd({
    pattern:  'addbad',
    desc:     'Add bad words (anti-bad)',
    category: 'settings',
    ownerOnly: true,
    filename: __filename,
}, async (conn, mek, m, { q, db, reply, usage }) => {
    const add = cleanWords(q);
    if (!add.length) return usage('addbad lafz1, lafz2');
    const list = wordsOf(db);
    const fresh = add.filter((w) => !list.includes(w));
    db.set('badWords', [...list, ...fresh]);
    await reply(`✅ ${fresh.length} lafz add hue.\n📚 Total: ${list.length + fresh.length}`);
});

cmd({
    pattern:  'delbad',
    desc:     'Remove bad words (anti-bad)',
    category: 'settings',
    ownerOnly: true,
    filename: __filename,
}, async (conn, mek, m, { q, db, reply, usage, prefix }) => {
    if (q.trim().toLowerCase() === 'reset') { db.set('badWords', null); return reply('♻️ Bad words default list par wapas.'); }
    const del = cleanWords(q);
    if (!del.length) return usage(`delbad lafz  (default par wapas: ${prefix}delbad reset)`);
    const list = wordsOf(db);
    const left = list.filter((w) => !del.includes(w));
    if (left.length === list.length) return reply('ℹ️ Yeh lafz list me nahi hai.');
    db.set('badWords', left);
    await reply(`✅ ${list.length - left.length} lafz hata diye.\n📚 Total: ${left.length}`);
});

cmd({
    pattern:  'badwords',
    desc:     'Show bad words list',
    category: 'settings',
    ownerOnly: true,
    filename: __filename,
}, async (conn, mek, m, { db, reply }) => {
    const list = wordsOf(db);
    await reply(`🤬 *Bad Words (${list.length})*\n\n${list.join(', ')}`);
});

// ═════════════════════════ EMOJI LISTS ═════════════════════════
const emojiSetter = ({ pattern, key, title, usageEx }) => cmd({
    pattern,
    desc:     `Set ${title} emojis`,
    category: 'automation',
    ownerOnly: true,
    filename: __filename,
}, async (conn, mek, m, { q, db, reply, prefix }) => {
    const emojis = S.parseEmojis(q);
    if (!emojis.length) return reply(`${title}\n\nAbhi: ${db.get(key).join(' ')}\n\nBadalne ke liye:\n${usageEx.replace(/^\./, prefix)}\n_Jitne marzi emoji (max 30)._`);
    db.set(key, emojis);
    await reply(`✅ *${title}* emojis:\n${emojis.join(' ')}`);
});
emojiSetter({ pattern: 'setautoreact',   key: 'autoReactEmoji', title: 'Auto React',  usageEx: '.setautoreact 💋 🤡 👺 🍆' });
emojiSetter({ pattern: 'setstatusreact', key: 'autoLikeEmoji',  title: 'Status Like', usageEx: '.setstatusreact ❤️ 🌹 ✨' });

cmd({
    pattern:  'setcallmsg',
    alias:    ['rejectcallmsg'],
    desc:     'Set anti-call reply message',
    category: 'automation',
    ownerOnly: true,
    filename: __filename,
}, async (conn, mek, m, { q, db, reply, prefix }) => {
    const text = q.trim();
    if (!text) {
      return reply(
        `📵 *Reject-Call Message*\n\nAbhi: ${db.get('rejectCallMsg') === 'on' ? '(default) ' + S.DEFAULT_CALL_MSG : db.get('rejectCallMsg')}\n\n` +
        `${prefix}setcallmsg off — koi message nahi\n${prefix}setcallmsg on — default message\n${prefix}setcallmsg <apna message>`);
    }
    const low = text.toLowerCase();
    db.set('rejectCallMsg', low === 'on' || low === 'off' ? low : text);
    await reply(low === 'off' ? '📵 Call reject ke baad ab koi message nahi jayega.' : `✅ Reject-call message save:\n\n${low === 'on' ? S.DEFAULT_CALL_MSG : text}`);
});

// ═════════════════════════ IDENTITY (naam, footer, prefix, owner) ═════════════════════════
const valueSetter = ({ pattern, alias, key, title, hint, transform = (v) => v, validate }) => cmd({
    pattern,
    alias,
    desc:     `Set ${title}`,
    category: 'settings',
    rootOnly: true,
    filename: __filename,
}, async (conn, mek, m, { q, db, reply, prefix }) => {
    const value = q.trim();
    if (!value) return reply(`✍️ *${title}*\n\nAbhi: ${db.get(key)}\n\nBadalne ke liye:\n${prefix}${pattern} ${hint}\nDefault par wapas: ${prefix}${pattern} reset`);
    if (value.toLowerCase() === 'reset') { db.set(key, require('../config').defaults[key]); return reply(`♻️ ${title} default par wapas:\n${db.get(key)}`); }
    const bad = validate?.(value);
    if (bad) return reply(`❌ ${bad}`);
    db.set(key, transform(value));
    await reply(`✅ *${title}* ab:\n${db.get(key)}`);
});
valueSetter({ pattern: 'setbotname',     key: 'botName',   title: 'Bot Name',     hint: '<naya naam>' });
valueSetter({ pattern: 'setfooter',      key: 'botFooter', title: 'Bot Footer',   hint: '<footer text>',
              transform: (v) => (v.startsWith('>') ? v : `> ${v}`) });
valueSetter({ pattern: 'setownername',   key: 'ownerName', title: 'Owner Name',   hint: '<naam>' });
valueSetter({ pattern: 'setownernumber', key: 'ownerNumber', title: 'Owner Number', hint: '923001234567',
              transform: (v) => v.replace(/\D/g, ''), validate: (v) => (/^\d{8,15}$/.test(v.replace(/\D/g, '')) ? '' : 'Number country code ke sath likho, jaise 923001234567') });
valueSetter({ pattern: 'setprefix',      key: 'prefix',    title: 'Prefix',       hint: '!   (. , * / - ! # $ … koi bhi symbol, max 3)',
              validate: (v) => (S.isValidPrefix(v) ? '' : 'Prefix 1 se 3 symbol ka ho (letter / number / space nahi). Jaise: .  !  /  -  *  #') });

// ═════════════════════════ BOT IMAGE (har user ki apni) ═════════════════════════
//   Kisi image par reply karke `.bot image` likho — wo image tumhare bot ki
//   ho jayegi (menu / menu2 / alive / welcome me tumhari image aayegi, Zahid
//   ki default bot.png nahi). Database me save hoti hai (base64), restart
//   par bhi rehti hai. `.bot image reset` se default wapas.
const MAX_BOT_IMAGE_B64 = 600 * 1024;   // ~450KB image se zyada nahi (database halki rahe)
async function streamToBuffer(stream) {
  const chunks = [];
  for await (const c of stream) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
  return Buffer.concat(chunks);
}
cmd({
  pattern: 'bot',
  desc: 'Apni bot image / identity dekho ya badlo',
  category: 'settings',
  rootOnly: true,
  filename: __filename,
}, async (conn, mek, m, ctx) => {
  const { q = '', db, reply, prefix } = ctx;
  const sub = q.trim().toLowerCase();
  const me = S.profile(db);
  if (!sub) {
    return reply(
      '🤖 *Meri Bot Identity*\n\n' +
      `• Image: ${me.botImage ? '✅ Apni image lagi hai' : 'Default (bot.png)'}\n` +
      `• Bot Name: ${me.botName}\n` +
      `• Owner Name: ${me.ownerName}\n` +
      `• Owner Number: ${me.ownerNumber || '(nahi set)'}\n` +
      `• Footer: ${me.footer}\n\n` +
      'Badalne ke liye:\n' +
      `• Image: kisi image par reply karke \`${prefix}bot image\`\n` +
      `• Image wapas default: \`${prefix}bot image reset\`\n` +
      `• Naam/number/footer: \`${prefix}setbotname\`, \`${prefix}setownername\`, \`${prefix}setownernumber\`, \`${prefix}setfooter\``
    );
  }
  if (sub === 'image reset') { db.set('botImage', ''); return reply('♻️ Bot image default (bot.png) par wapas.'); }
  if (sub !== 'image') {
    return reply(`❌ Samajh nahi aaya. Kisi image par reply karke \`${prefix}bot image\` likho, ya \`${prefix}bot\` likh kar dekho.`);
  }
  // Image download karo (quoted image — findMedia view-once/ephemeral bhi kholta hai)
  const { findMedia } = require('../lib/functions');
  const { downloadContentFromMessage } = require('wahab-baileys');
  const found = findMedia(mek);
  if (!found || found.type !== 'imageMessage') {
    return reply(`❌ Pehle kisi image par reply karo, phir \`${prefix}bot image\` likho.`);
  }
  const node = found.message?.message?.imageMessage;
  if (!node) return reply('❌ Image nahi mili — dobara reply karke koshish karo.');
  let buf;
  try {
    buf = await streamToBuffer(await downloadContentFromMessage(node, 'image'));
  } catch (e) { return reply(`❌ Image download nahi hui: ${e.message}`); }
  if (!buf || !buf.length) return reply('❌ Image khaali mili.');
  // Chhota karo (sharp ho to 640px JPEG, warna jaisa hai waisa) taake database halki rahe
  try {
    const sharp = require('sharp');
    buf = await sharp(buf).resize(640, 640, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer();
  } catch { /* sharp nahi — original hi rakho */ }
  const b64 = buf.toString('base64');
  if (b64.length > MAX_BOT_IMAGE_B64) {
    return reply(`❌ Image bohat bari hai (${(buf.length / 1024).toFixed(0)} KB) — chhoti image (640px tak) bhejo.`);
  }
  db.set('botImage', b64);
  return reply(`✅ Bot image save ho gayi (${(buf.length / 1024).toFixed(0)} KB).\nAb \`${prefix}menu\`, \`${prefix}menu2\` ya \`${prefix}alive\` par tumhari image aayegi.`);
});

// ═════════════════════════ SETTINGS DEKHO / RESET ═════════════════════════
cmd({
    pattern:  'settings',
    alias:    ['setting', 'config'],
    desc:     'Show all your bot settings',
    category: 'settings',
    ownerOnly: true,
    filename: __filename,
}, async (conn, mek, m, { db, reply, prefix }) => {
    const s  = db.all();
    const on = (v) => (v ? 'ON ✅' : 'OFF ❌');
    const callMsg = s.rejectCallMsg === 'on' ? 'ON (default)' : s.rejectCallMsg === 'off' ? 'OFF ❌' : 'Custom ✅';

    await reply(
      `⚙️ *YOUR SETTINGS*\n\n` +
      `🤖 BOT_NAME: ${s.botName}\n` +
      `🔖 BOT_FOOTER: ${s.botFooter}\n` +
      `👑 OWNER_NAME: ${s.ownerName}\n` +
      `📞 OWNER_NUMBER: ${s.ownerNumber}\n` +
      `🔣 PREFIX: ${s.prefix}\n` +
      `🌐 WORK_TYPE: ${s.mode}\n\n` +
      `👀 AUTO_VIEW_STATUS: ${on(s.autoViewStatus)}\n` +
      `💚 AUTO_LIKE_STATUS: ${on(s.autoLikeStatus)}\n` +
      `😍 AUTO_LIKE_EMOJI: ${s.autoLikeEmoji.join(' ')}\n` +
      `📖 READ_MESSAGE: ${on(s.readMessage)}\n` +
      `⌨️ AUTO_TYPING: ${on(s.autoTyping)}\n` +
      `🎙️ AUTO_RECORDING: ${on(s.autoRecording)}\n` +
      `😎 AUTO_REACT: ${on(s.autoReact)}\n` +
      `👁️ PRANK_REACT: ${on(s.prankReact)}\n` +
      `🎭 AUTO_STICKER: ${on(s.autoSticker)}\n` +
      `🏷️ AUTO_STICKER_REACT: group/user scope — ${prefix}autostickerreact on|off\n` +
      `✨ AUTO_REACT_EMOJI: ${s.autoReactEmoji.join(' ')}\n\n` +
      `🤬 BAD_WORDS: ${(s.badWords || S.DEFAULT_BAD_WORDS).length} words\n` +
      `🗑️ ANTI_DELETE: ${on(s.antiDelete)}\n` +
      `👁️ ANTI_VIEWONCE_MODE: ${on(s.antiViewOnce)}\n` +
      `📵 ANTI_CALL: ${on(s.antiCall)}\n` +
      `💬 REJECT_CALL_MSG: ${callMsg}\n` +
      `👥 SUDO_NUMBERS: ${s.sudo.length ? s.sudo.join(', ') : '(empty)'}\n\n` +
      `_Group ki settings (antilink, antibad, antibot, welcome …) har group ki alag hain — us group me ${prefix}gsettings likho._\n` +
      `_Reset: ${prefix}resetsettings_`);
});

cmd({
    pattern:  'resetsettings',
    alias:    ['resetconfig'],
    desc:     'Reset all settings to default',
    category: 'settings',
    rootOnly: true,
    filename: __filename,
}, async (conn, mek, m, { args, db, reply, prefix }) => {
    if ((args[0] || '').toLowerCase() !== 'confirm') {
      return reply(`⚠️ Saari settings default par chali jayengi (sudo list bachi rahegi).\n\nPakka? Likho: ${prefix}resetsettings confirm`);
    }
    db.reset(['sudo']);
    await reply(`♻️ Saari settings default par wapas.\n🔖 Prefix ab: ${db.get('prefix')}`);
});
