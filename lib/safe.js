// lib/safe.js — decrypt ki aam galtiyon ka shor band + bot ko girne se bachana
//
//   "No session found to decrypt", "Bad MAC", "Failed to decrypt message with any known session",
//   "transaction failed, rolling back" — yeh Signal protocol ki ROZ ki galtiyan hain (koi message purane keys se aaya).
//   Baileys inhein khud sambhalta hai (sender se message dobara mangwata hai). Bot crash nahi hota, bas logs bhar jate hain.
//   Yahan: unhein ignore karte hain (sirf ginti), asli errors dikhte rehte hain.

'use strict';

const chalk = require('chalk');

// libsignal / Baileys ke console + pino messages jo ignore karne hain
const NOISE = new RegExp([
  'Failed to decrypt message with any known session',
  'Session error',
  'Bad MAC',
  'No session found to decrypt',
  'No matching sessions found',
  'No SenderKeyRecord found',
  'No session record',
  'Closing (open |stale open )?session',
  'Decrypted message with closed session',
  'Removing old closed session',
  'Migrating session to',
  'failed to decrypt message',
  'transaction failed, rolling back',
  'Over 2000 messages into the future',
].join('|'), 'i');

// Error object / message ko "decrypt ka aam masla" pehchano
const DECRYPT_ERR = /Bad MAC|No session found|No matching sessions|No SenderKeyRecord|decrypt|InvalidMessage|MessageCounterError|SessionError|PreKeyError|Over 2000 messages/i;
const isDecryptError = (e) => DECRYPT_ERR.test(String(e?.message || e || '')) || DECRYPT_ERR.test(String(e?.name || ''));

let ignored = 0;

/** pino ke liye stream: noise ginta hai, baqi stderr par */
const logStream = {
  write(line) {
    if (NOISE.test(line)) { ignored++; return; }
    process.stderr.write(line);
  },
};

function install() {
  if (install.done) return;
  install.done = true;

  for (const fn of ['error', 'warn', 'info', 'log']) {
    const orig = console[fn].bind(console);
    console[fn] = (...args) => {
      const first = args[0];
      const noisy =
        (typeof first === 'string' && NOISE.test(first)) ||
        (first && typeof first === 'object' && first.constructor?.name === 'SessionEntry');
      if (noisy) { ignored++; return; }
      orig(...args);
    };
  }

  // Har 5 min me ek line: kitni decrypt galtiyan ignore hui
  setInterval(() => {
    if (!ignored) return;
    console.log(chalk.gray(`[AWAN-MD] ℹ️ ${ignored} decrypt warning(s) ignore hue (normal — Baileys khud retry karta hai)`));
    ignored = 0;
  }, 5 * 60 * 1000).unref();

  process.on('unhandledRejection', (e) => {
    if (isDecryptError(e)) { ignored++; return; }
    console.error(chalk.red('[AWAN-MD] Unhandled rejection:'), e);
  });
  process.on('uncaughtException', (e) => {
    if (isDecryptError(e)) { ignored++; return; }
    // Asli crash: process band karo taake Heroku fresh start de. Pehle error nigal kar
    // bot aadha mara hua (zombie) chalta rehta tha aur replies ruk jate thay.
    console.error(chalk.red('[AWAN-MD] Uncaught exception — restart ke liye band ho raha hai:'), e);
    setTimeout(() => process.exit(1), 500).unref?.();
  });
}

/** fn() ko try/catch me chalao: decrypt wali galti chup-chap ignore, baqi log */
async function guard(label, fn) {
  try { return await fn(); }
  catch (e) {
    if (isDecryptError(e)) { ignored++; return undefined; }
    console.error(chalk.red(`[AWAN-MD] ${label}:`), e?.message || e);
    return undefined;
  }
}

module.exports = { install, logStream, isDecryptError, guard };
