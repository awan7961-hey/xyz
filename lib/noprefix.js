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

'use strict';

const norm = (s) => String(s || '').toLowerCase().replace(/[.!?,؟،۔]+/g, ' ').replace(/\s+/g, ' ').trim();

function noPrefix(opts, handler) {
  const { cmd } = require('../cmd');          // cmd.js ke andar se plugin load hote hain, isliye yahan require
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

module.exports = { noPrefix, norm };
