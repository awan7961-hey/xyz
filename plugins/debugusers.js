// plugins/debugusers.js — .debugusers (AWAN-MD v2, dev only, 2026-12-15)
//   "3 users kahan se aaye" ka jawab data se — har known number ki asal halat:
//   live / zombie (mara socket) / offline, home/server, lease, migrationPending.
//   .debugusers → total + online + har number ki line
//   Sirf dev chala sakta hai (devOnly).

'use strict';

const { cmd } = require('../cmd');

// [SPR-FIX 2026-12-16] `sessions` top-level par destructured NAHI karte —
// lib/supabase.js `module.exports.sessions` aakhir me set karta hai, lekin
// plugins circular cycle ke dauran load hote hain, us waqt `sessions`
// undefined hota hai (.spr wala hi bug). Handler ke andar lazy require.
console.log('[SPR-FIX] debugusers.js loaded — sessions lazy-resolve (2026-12-16)');

cmd({
  pattern: 'debugusers',
  alias: ['listusers'],
  desc: 'Known numbers ki asal halat (dev only)',
  category: 'dev',
  devOnly: true,
  filename: __filename,
}, async (conn, mek, m, ctx) => {
  // [SPR-FIX 2026-12-16] sessions yahan lazy — top-level destructure
  // circular cycle me undefined pakarta tha (.spr wala hi bug).
  const { sessions } = require('../lib/supabase');
  if (!sessions || typeof sessions._debugUsers !== 'function') {
    return ctx.reply('❌ Sessions abhi tayyar nahi — lib/supabase.js ka `sessions` export nahi mila. Bot restart karo, phir dobara try karo.');
  }
  const dbg = await sessions._debugUsers();
  if (!dbg.users.length) return ctx.reply('🔍 Koi linked number nahi mila.');
  const lines = dbg.users.map((u, i) => {
    const st = u.live ? '🟢 LIVE' : (u.zombie ? '🧟 ZOMBIE (mara socket)' : '⚪ OFFLINE');
    const pend = u.migrationPending ? ' · ⏸️ migration pending' : '';
    const fr = u.failRounds ? ` · fail ${u.failRounds}` : '';
    return `${i + 1}. +${u.n} — ${st}\n   home: ${u.home} · server: ${u.server} · lease: ${u.leaseUntil}${pend}${fr}`;
  });
  return ctx.reply(`🔍 *Users: ${dbg.total} total · ${dbg.online} online*\n\n${lines.join('\n')}`);
});
