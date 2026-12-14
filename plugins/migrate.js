// plugins/migrate.js — MongoDB (v1) → Supabase (v2) migration, dev-only
//
//   `.migrate`           → status dekho (copy hui? kitne users? purane servers zinda hain?)
//   `.migrate activate`  → FORCE activate (sirf jab dev ko yaqeen ho ke purane
//                          MongoDB servers band hain; liveness check skip hoti hai)
//
//   Aam flow me kuch karne ki zaroorat nahi: srv1 boot par khud copy karta
//   hai, purane servers marne par khud activate karta hai, aur log me sab
//   batata hai. Ye command sirf dekhne / zabardasti activate karne ke liye hai.

const { cmd } = require('../cmd');

function clog(tag, msg) { console.log(`[${tag}]`, msg); }

cmd({
  pattern: 'migrate',
  desc: 'MongoDB → Supabase migration status / force activate',
  category: 'dev',
  devOnly: true,
  filename: __filename,
}, async (conn, mek, m, ctx) => {
  const { args = [], reply } = ctx;
  let mongoMigrate;
  try { mongoMigrate = require('../lib/mongodb'); }
  catch (e) { return reply(`❌ Migration module load nahi hui: ${e.message}`); }
  if (!mongoMigrate.enabled()) {
    return reply('ℹ️ Migration band hai — MONGODB_URL Config Vars me nahi hai (ya mongodb package install nahi).');
  }
  const supabase = require('../lib/supabase').supabase;

  const sub = String(args[0] || '').toLowerCase();
  if (sub === 'activate') {
    const res = await mongoMigrate.forceActivate(supabase, clog);
    if (res.state === 'not-pending') return reply('ℹ️ Koi pending migration nahi — ya to copy hui hi nahi, ya pehle se poori hai.');
    return reply(`🎉 Migration (force) poori: ${res.users.length} user(s) ACTIVE ho gaye. Ab MONGODB_URL nikaal do.`);
  }

  // Status: pending ho to liveness check bhi chala do (mar gaye hon to activate ho jayein)
  const st = mongoMigrate.status();
  if (st.state === 'pending') {
    const res = await mongoMigrate.checkActivation(supabase, clog).catch(() => null);
    if (res && res.state === 'activated') {
      return reply(`🎉 Migration poori: ${res.users.length} user(s) ACTIVE ho gaye (purane servers mar gaye). Ab MONGODB_URL nikaal do.`);
    }
  }
  const cur = mongoMigrate.status();
  const lines = [
    '📦 *MongoDB → Supabase Migration*',
    `• State: ${cur.state}`,
    cur.users?.length ? `• Users: ${cur.users.length} (${cur.users.slice(0, 10).join(', ')}${cur.users.length > 10 ? ', …' : ''})` : '',
    cur.copied ? `• Copy: auth ${cur.copied.auth || 0}, settings ${cur.copied.settings || 0}, registry ${cur.copied.registry || 0}` : '',
    cur.aliveServers?.length ? `• Purane servers abhi zinda: ${cur.aliveServers.join(', ')} — pehle inhe DELETE/STOP karo.` : '',
    cur.state === 'pending' ? '• Users abhi active NAHI — purane servers marne ka intezar hai.' : '',
    cur.state === 'done' ? '• Poori ho chuki — MONGODB_URL nikaal do.' : '',
    '',
    'Force activate (sirf jab purane servers band hon): .migrate activate',
  ].filter(Boolean).join('\n');
  return reply(lines);
});

console.log('[migrate] plugin loaded (.migrate)');
