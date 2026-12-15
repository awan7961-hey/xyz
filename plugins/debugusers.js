// plugins/debugusers.js — .debugusers (AWAN-MD v2, dev only, 2026-12-15)
//   "3 users kahan se aaye" ka jawab data se — har known number ki asal halat:
//   live / zombie (mara socket) / offline, home/server, lease, migrationPending.
//   .debugusers → total + online + har number ki line
//   Sirf dev chala sakta hai (devOnly).

'use strict';

const { cmd } = require('../cmd');
const { sessions } = require('../lib/supabase');

cmd({
  pattern: 'debugusers',
  alias: ['listusers'],
  desc: 'Known numbers ki asal halat (dev only)',
  category: 'dev',
  devOnly: true,
  filename: __filename,
}, async (conn, mek, m, ctx) => {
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
