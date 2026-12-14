'use strict';
// lib/settings.js — settings helpers + toggle shortcut (purana lib/toggle.js, Level 1 merging)

// lib/toggle.js — "on / off" wali settings ka cmd ek hi call me banane ka shortcut
//
//   toggle({ pattern: 'autoread', alias: ['readmessage'], key: 'readMessage', title: 'Auto Read', emoji: '📖',
//            category: 'automation', desc: '...', note: '...', offKeys: ['autoRecording'] })
//
//   key     = database ki setting ka naam (config.js → defaults)
//   offKeys = on karte waqt in settings ko off kar do (jaise typing on ho to recording off)
//   (andar se yeh normal cmd({...}) hi banata hai)


function toggle({ pattern, alias = [], key, title, emoji, category, desc, note = '', offKeys = [] }) {
  const { cmd } = require('../cmd');   // cmd.js ke andar se plugin load hote hain, isliye yahan require

  return cmd({
    pattern,
    alias,
    desc,
    category,
    ownerOnly: true,
    filename: __filename,
  }, async (conn, mek, m, { args, reply, prefix, db }) => {
    const arg = (args[0] || '').toLowerCase();

    if (arg !== 'on' && arg !== 'off') {
      const status = db.get(key) ? 'ON ✅' : 'OFF ❌';
      return reply(
        `${emoji} *${title}*\n\n` +
        `📊 Status: ${status}\n\n` +
        `Use:\n${prefix}${pattern} on\n${prefix}${pattern} off` +
        (note ? `\n\n_${note}_` : ''));
    }

    db.set(key, arg === 'on');
    if (arg === 'on') for (const k of offKeys) db.set(k, false);
    await reply(`${emoji} *${title}* ${arg === 'on' ? 'ON ✅' : 'OFF ❌'}`);
  });
}



// ─── settings helpers ───
// lib/settings.js — settings ke chote helpers (har user ka naam/footer/prefix, emoji parse, bad words)


/** Is user ki identity — menu, alive, owner, sticker sab yahin se lete hain (cmd.js isay ctx.config me daalta hai) */
function profile(db) {
  const footer = String(db.get('botFooter') || '').trim();
  return {
    botName:     db.get('botName'),
    ownerName:   db.get('ownerName'),
    ownerNumber: String(db.get('ownerNumber') || '').replace(/\D/g, ''),
    prefix:      db.get('prefix'),
    footer,                                             // jaisa likha hai (> ke sath)
    poweredBy:   footer.replace(/^>\s*/, ''),           // > ke baghair (sticker author wagaira ke liye)
    botImage:    db.get('botImage') || '',               // user ki apni image (base64) — khaali ho to default bot.png
  };
}

/** User ki apni bot image (base64) ho to Buffer, warna default file ka Buffer (ya null) */
function resolveBotImage(botImageB64, defaultBuffer) {
  try {
    if (botImageB64 && typeof botImageB64 === 'string') {
      const buf = Buffer.from(botImageB64, 'base64');
      if (buf && buf.length > 1000) return buf;   // bohat chhota = kharab data, default lo
    }
  } catch { /* default lo */ }
  return defaultBuffer || null;
}

/** Text me se emojis nikalo (comma / space / bina space — sab chalta hai). Max 30. */
function parseEmojis(text = '') {
  const seg = new Intl.Segmenter('en', { granularity: 'grapheme' });
  const out = [];
  for (const { segment } of seg.segment(String(text))) {
    if (/\p{Extended_Pictographic}/u.test(segment) && !out.includes(segment)) out.push(segment);
  }
  return out.slice(0, 30);
}

/** Prefix sahi hai? 1–3 characters, sirf symbol (letter / number / space nahi) */
const isValidPrefix = (p) => /^[^\p{L}\p{N}\s]{1,3}$/u.test(p);

// ─── Anti-Bad: default gaaliyan (user .addbad / .delbad se badal sakta hai) ───
const DEFAULT_BAD_WORDS = [
  // English
  'fuck', 'fucker', 'fucking', 'motherfucker', 'shit', 'bitch', 'bastard', 'asshole', 'dick', 'pussy',
  'slut', 'whore', 'cunt', 'bullshit', 'dickhead', 'wanker',
  // Roman Urdu / Hindi
  'madarchod', 'behenchod', 'bhenchod', 'bhosdike', 'bhosdi', 'bsdk', 'chutiya', 'chutia', 'gandu', 'gaandu',
  'lund', 'loda', 'lora', 'randi', 'raand', 'harami', 'haramzada', 'haramzadi', 'kanjri', 'kamina', 'kameena',
  'kutti', 'kuttiya', 'saala', 'saali', 'tatti', 'hijra', 'lanti', 'launda',
];

const esc = (w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const regexCache = new Map();

/** Message me koi bura lafz hai? Poora lafz match hota hai ("class" me "ass" nahi pakda jata) */
function findBadWord(text, words) {
  if (!text || !words?.length) return null;
  const clean = text.normalize('NFKC').replace(/[\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/g, '').toLowerCase();
  const key = words.join('|');
  let re = regexCache.get(key);
  if (!re) {
    re = new RegExp(`(?<![\\p{L}\\p{N}])(${words.map(esc).join('|')})(?![\\p{L}\\p{N}])`, 'u');
    if (regexCache.size > 50) regexCache.clear();
    regexCache.set(key, re);
  }
  return clean.match(re)?.[1] || null;
}

/** Welcome / goodbye text me @user, {group}, {count}, {desc} badalna */
function fillTemplate(tpl, { user, group, count, desc }) {
  return String(tpl)
    .replace(/@user|\{user\}/gi, `@${user}`)
    .replace(/\{group\}/gi, group)
    .replace(/\{count\}/gi, String(count))
    .replace(/\{desc\}/gi, desc || '');
}

const DEFAULT_WELCOME = '👋 *Welcome* @user\n\n📛 Group: {group}\n👥 Members: {count}\n\nGroup ke rules follow karna 🌸';
const DEFAULT_GOODBYE = '👋 *Goodbye* @user\n\n📛 {group}\n👥 Ab members: {count}\n\nAllah hafiz 🥀';
const DEFAULT_CALL_MSG = '📵 *Anti-Call ON*\nCall band hai, message likh dein.';

module.exports = {
  profile, resolveBotImage, parseEmojis, isValidPrefix, DEFAULT_BAD_WORDS, findBadWord, fillTemplate,
  DEFAULT_WELCOME, DEFAULT_GOODBYE, DEFAULT_CALL_MSG, toggle,
};
