// index.js — bot yahin se start hota hai (npm start)
//   1) Supabase connect (DATABASE_URL lazmi)   2) pairing website   3) purane users wapas online

'use strict';

const chalk = require('chalk');
require('./lib/supabase').safe.install();     // decrypt ka shor band + unhandled errors se bot nahi girta (sab se pehle)
const cfg   = require('./config');
const cmd   = require('./cmd');

const line = (text) => `  ║ ${text.padEnd(34)} ║`;
console.log(chalk.blue([
  '  ╔' + '═'.repeat(36) + '╗',
  line(`🤖  ${cfg.botName}`),
  line(`Created by: ${cfg.ownerName}`),
  line(`Powered by: ${cfg.poweredBy}`),
  line(`Version:    v${cfg.botVersion}`),
  '  ╚' + '═'.repeat(36) + '╝',
].join('\n')));
console.log(chalk.yellow(`  [Prefix]   "${cfg.prefix}"`));
console.log(chalk.yellow(`  [Commands] ${cmd.getPluginCount()} loaded\n`));

(async () => {
  const supabase = require('./lib/supabase').supabase;
  const database = require('./lib/supabase').database;
  const sessions = require('./lib/supabase').sessions;

  // ── Supabase (login ka backup + settings) — DATABASE_URL lazmi hai ──────────
  try {
    await supabase.connect();
    database.useSupabase(supabase.col('settings'));
    console.log(chalk.green('[AWAN-MD] 🟢 Supabase (Postgres) connected'));
  } catch (e) {
    console.error(chalk.red(`[AWAN-MD] ❌ Supabase connect nahi hua: ${e.message}`));
    console.error(chalk.red('          DATABASE_URL check karo (Transaction pooler, port 6543). Bina database ke redeploy par login ud jayega.'));
    process.exit(1);
  }

  // ── Website + linked users ─────────────────────────────────────────────────
  // Pairing code yahan KABHI auto nahi banta (pehle PAIRING_NUMBER se har restart par code jata tha).
  // Code sirf tab jab user website par khud number likhe.
  require('./lib/web').start();
  await sessions.restoreAll();
})().catch((err) => {
  console.error(chalk.red('[AWAN-MD] Fatal startup error:'), err);
  process.exit(1);
});

// Band hote waqt: sockets ka data Supabase me likho aur leases chhor do (doosra server foran utha le)
let stopping = false;
const stop = async (sig) => {
  if (stopping) return;
  stopping = true;
  console.log(chalk.yellow(`[AWAN-MD] ${sig} — band ho raha hai…`));
  const t = setTimeout(() => process.exit(0), 9000);    // Heroku 30 sec deta hai; 9 sec me sab likh kar band
  t.unref();
  try {
    await require('./lib/supabase').sessions.shutdown();         // sockets band + auth keys Supabase me + leases chhor do
    await require('./lib/supabase').database.flushAll();         // users ki settings
    await require('./lib/supabase').supabase.close();
  } catch { /* theek hai */ }
  process.exit(0);
};
process.on('SIGTERM', () => stop('SIGTERM'));
process.on('SIGINT',  () => stop('SIGINT'));
