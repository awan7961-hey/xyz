// plugins/premium.js — .prem (AWAN-MD v2, dev only, 2026-12-14, timed)
//   Premium users ki list Supabase meta me rehti hai (lib/premium.js) —
//   restart-proof, sab servers ek hi list dekhte hain.
//   .prem <number>             → toggle: premium nahi → 7 din add;
//                                premium hai → hata do
//   .prem <number> <days>      → N din ke liye premium (1/2/3/4/7 ya 7 se
//                                zyada bhi — koi bhi poora din; waqt khatam
//                                hote hi premium KHUD hat jata hai)
//   .prem remove <number>      → premium hatao (.prem del bhi chalta hai)
//   .prem list / .premlist     → poori list + baaki din
//   .prem                      → usage + current count

'use strict';

const { cmd } = require('../cmd');
const { normalizeNumber, parseDays, DEFAULT_DAYS, addPremium, setPremium, removePremium, listPremium, getEntry } = require('../lib/premium');

// args / mention / quoted reply me se number nikalo
function pickNumber(ctx) {
  const raw = ctx.args?.[0] || '';
  let n = normalizeNumber(raw);
  if (n) return n;
  const jid = ctx.getTarget && ctx.getTarget();
  if (jid) n = normalizeNumber(String(jid).split('@')[0]);
  return n || null;
}

// Expiry date PKT me, DD/MM/YYYY
function fmtDate(ms) {
  if (ms == null) return 'kabhi nahi';
  return new Date(ms).toLocaleDateString('en-GB', { timeZone: 'Asia/Karachi' });
}

const USAGE =
  '👑 *Premium*\n' +
  '• .prem <number> — premium do (7 din) / pehle se ho to hata do\n' +
  '• .prem <number> <days> — N din ke liye do (1, 2, 3, 7 ya zyada)\n' +
  '• .prem remove <number> — premium hatao\n' +
  '• .prem list — poori list + baaki din';

cmd({
  pattern: 'prem',
  alias: ['premlist'],
  desc: 'Premium users add/remove/list (dev only, time-limited)',
  category: 'dev',
  devOnly: true,
  filename: __filename,
}, async (conn, mek, m, ctx) => {
  const sub = String(ctx.args?.[0] || '').toLowerCase();

  // .prem list / .premlist
  if (sub === 'list' || ctx.command === 'premlist') {
    const { entries, pruned } = await listPremium();
    if (!entries.length) return ctx.reply('👑 Premium list khali hai.\n\n' + USAGE);
    const lines = entries.map((e, i) => {
      const left = e.permanent ? 'permanent' : `${e.daysLeft} din baaki (khatam: ${fmtDate(e.until)})`;
      return `${i + 1}. ${e.number} — ${left}`;
    });
    const note = pruned > 0 ? `\n\n⏰ ${pruned} expired premium apne aap hat gaya.` : '';
    return ctx.reply(`👑 *Premium users (${entries.length})*\n` + lines.join('\n') + note);
  }

  // .prem remove <number> / .prem del <number>
  if (sub === 'remove' || sub === 'del' || sub === 'delete') {
    const n = normalizeNumber(ctx.args?.[1]) || pickNumber({ ...ctx, args: (ctx.args || []).slice(1) });
    if (!n) return ctx.reply('❌ Number do: .prem remove 923001234567');
    const res = await removePremium(n);
    if (!res.removed) return ctx.reply(`ℹ️ ${n} premium me nahi tha. (total: ${res.numbers.length})`);
    return ctx.reply(`✅ ${n} ka premium hata diya. (total: ${res.numbers.length})`);
  }

  // bare .prem → usage + count
  if (!ctx.args?.length) {
    const { entries } = await listPremium();
    return ctx.reply(`${USAGE}\n\n👑 Abhi premium users: ${entries.length}`);
  }

  // .prem <number> [days]
  const n = pickNumber(ctx);
  if (!n) return ctx.reply('❌ Sahi number do: .prem 923001234567');
  const daysArg = ctx.args?.[1];
  const days = daysArg === undefined ? null : parseDays(daysArg);
  if (daysArg !== undefined && days == null) {
    return ctx.reply('❌ Din sahi do: .prem 923001234567 3  (1, 2, 3, 7 ya zyada)');
  }

  // Din diye hon → set (add ya waqt badal do)
  if (days != null) {
    const res = await setPremium(n, days);
    if (!res.set) return ctx.reply('❌ Sahi number do: .prem 923001234567 3');
    return ctx.reply(`✅ ${n} ko ${days} din ke liye premium de diya 👑 (khatam: ${fmtDate(res.entry.until)}, total: ${res.numbers.length})`);
  }

  // Din nahi diye → toggle: pehle se premium ho to hata do, nahi to 7 din do
  const cur = await getEntry(n);
  if (cur) {
    const res = await removePremium(n);
    return ctx.reply(`✅ ${n} ka premium hata diya 👑 (total: ${res.numbers.length})`);
  }
  const res = await addPremium(n);
  if (res.invalid) return ctx.reply('❌ Sahi number do: .prem 923001234567');
  return ctx.reply(`✅ ${n} ko ${DEFAULT_DAYS} din ke liye premium de diya 👑 (khatam: ${fmtDate(res.entry.until)}, total: ${res.numbers.length})`);
});
