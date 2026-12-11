// lib/sessions.js — multi-user manager (multi-server: lib/cluster.js)
//
//   Qaide (yehi is file ka dil hai):
//   1. Sirf WOHI number connect hote hain jo sach me WhatsApp se linked hain. Baqi sab IGNORE.
//   2. Har number ka ek HOME server (jahan pair hua). Restart / update par number wapas wahin aata hai.
//      Home band ho to doosra server mehman ban kar chalata hai, home wapas aaye to lauta deta hai (cluster.js).
//      SERVER_ID har deploy par .env me badalna NAHI parta — Heroku Config Vars me ek baar.
//   3. Device unlink (401), banned (403), device mismatch (411) → session + keys MONGO se bhi saaf, koi reconnect nahi.
//   4. Session kisi aur bot/jagah par khula (440) 3 baar → DB se saaf (warna har restart par larai).
//   5. Reconnect: 5 koshishein (backoff), phir 10 min break. 3 rounds fail + 6 ghante se kabhi open nahi hua
//      → mara hua session, DB se khud saaf (har restart par bekar 5 koshishein band).
//   6. Pairing code SIRF website par user ke number likhne par. Boot / retry / reconnect par kabhi nahi.

'use strict';

const fs    = require('fs');
const path  = require('path');
const chalk = require('chalk');
const { DisconnectReason, jidNormalizedUser } = require('wahab-baileys');

const cfg        = require('../config');
const mongo      = require('./mongo');
const database   = require('./database');
const settings   = require('./settings');
const connection = require('./connection');
const cluster    = require('./cluster');
const { sleep }  = require('./functions');
const { isLinkedCreds } = require('./authstate');

const SERVER_ID        = cluster.SERVER_ID;
const MAX_RESTARTS     = 5;
const PAIR_WINDOW_MS   = 3 * 60 * 1000;    // code dene ke baad itna intezar, phir adhoori pairing saaf
const CODE_REUSE_MS    = 100 * 1000;       // is dauran dobara maangne par WAHI code (naya notification nahi)
const CODE_COOLDOWN_MS = 60 * 1000;        // do codes ke beech kam az kam itna waqfa
const GIVEUP_BREAK_MS  = 10 * 60 * 1000;   // 5 baar reconnect fail → itni der chhor do
const ADOPT_EVERY_MS   = 60 * 1000;   // pehle 15s tha: har server har 15s saare users Mongo se scan karta tha
const JANITOR_MS       = 60 * 60 * 1000;   // pehle 10 min tha, auth scan mehenga hai
const CONCURRENCY      = 4;                // restart par ek sath itne sockets (tez, lekin RAM/CPU achanak na barhe)
const DEAD_ROUNDS      = 3;
const DEAD_AFTER_MS    = (Number(process.env.DEAD_SESSION_HOURS) || 6) * 60 * 60 * 1000;
const CONFLICT_LIMIT   = 3;
const STABLE_MS        = 30 * 60 * 1000;
const TERMINAL         = new Set([401, 403, 411]);   // loggedOut, forbidden (ban), multideviceMismatch

const busy      = new Set();     // jis number par connect / reconnect / pairing chal rahi hai
const attempts  = new Map();     // number → reconnect koshishein
const pending   = new Map();     // number → { code, at, timer }  pairing ka intezar
const cooldown  = new Map();     // number → timestamp (is tak auto-connect mat karo)
const waiters   = new Map();     // number → resolver (pair() "open ya loggedOut?" ka intezar)
const role      = new Map();     // number → 'home' | 'guest'
const pairLocal = new Map();     // Mongo na ho to pairing record yahan

const log = (n, msg, color = 'cyan') => console.log(chalk[color](`[AWAN-MD] ${msg}`));

// ─── Local session folder (sirf jab MongoDB nahi hai) ────────────────────────
const credsFile = (n) => path.join(connection.sessionDir(n), 'creds.json');
const readLocal = (n) => { try { return JSON.parse(fs.readFileSync(credsFile(n), 'utf8')); } catch { return null; } };
const wipeLocal = (n) => fs.rmSync(connection.sessionDir(n), { recursive: true, force: true });

// ─── Helpers ─────────────────────────────────────────────────────────────────
async function isLinked(number) {
  if (mongo.enabled()) {
    const d = await mongo.col('auth').findOne({ _id: `${number}|creds` }, { projection: { linked: 1 } }).catch(() => null);
    if (d?.linked) return true;
    const old = await mongo.col('sessions').findOne({ _id: number }, { projection: { _id: 1 } }).catch(() => null);   // purana format
    return !!old;
  }
  return isLinkedCreds(readLocal(number));
}

/** Is number ka sab kuch saaf (creds, keys, lease, home). Settings (database.js) jaan-boojh kar NAHI mitayi jatin. */
async function wipeAll(number, state = 'unlinked') {
  // Group settings session ke saath khatm; user ki apni config 30 din tak rehti hai (wapas aaye to mil jaye)
  try { database.clearGroups(number); } catch { /* theek hai */ }
  await connection.drop(number);
  wipeLocal(number);
  await mongo.wipeAuth(number).catch(() => {});
  await cluster.reset(number, { state });
  clearPending(number);
  attempts.delete(number);
  role.delete(number);
}

const getPairing = async (n) => (mongo.enabled() ? cluster.get(n) : pairLocal.get(n) || null);
async function setPairing(n, patch) {
  if (!mongo.enabled()) { pairLocal.set(n, { ...(pairLocal.get(n) || {}), ...patch }); return; }
  await cluster.update(n, patch);
}

function clearPending(number) {
  const p = pending.get(number);
  if (p) clearTimeout(p.timer);
  pending.delete(number);
}

const settle = (number, what) => { const w = waiters.get(number); if (w) { waiters.delete(number); w(what); } };
const waitOutcome = (number, ms) => new Promise((resolve) => {
  const t = setTimeout(() => { waiters.delete(number); resolve('timeout'); }, ms);
  waiters.set(number, (x) => { clearTimeout(t); resolve(x); });
});

// ─── Connection ke callbacks ─────────────────────────────────────────────────
const hooks = {
  async onOpen(number, sock) {
    attempts.delete(number);
    cooldown.delete(number);
    clearPending(number);
    settle(number, 'open');
    await setPairing(number, { state: 'linked', lastOpenAt: new Date(), failRounds: 0, server: SERVER_ID });

    // Purane format (sessions collection) wala user: creds naye format me likh kar purana doc hata do
    if (mongo.enabled()) {
      const entry = connection.sessions.get(number);
      try { await entry?.saveCreds?.(); await entry?.auth?.flush?.(); await mongo.col('sessions').deleteOne({ _id: number }); } catch { /* agli baar */ }
    }

    // CONNECTED message SIRF naye link par (pehle har restart par har user ko jata tha — spam + slow start)
    if (!sock.__welcome) return;
    sock.__welcome = false;
    log(number, `🎉 Naya user link ho gaya: +${number} (home: ${SERVER_ID})`, 'green');
    const me = settings.profile(database.scope(number));
    const destination = jidNormalizedUser(sock.user?.id || sock.user?.lid || `${number}@s.whatsapp.net`);
    await sock.sendMessage(destination, {
      text: `✅ *${me.botName} CONNECTED*\n\n🔖 Prefix : ${me.prefix}\n📜 Menu   : ${me.prefix}menu\n⚙️ Settings : ${me.prefix}settings\n\n${me.footer}`,
    }).catch((e) => log(number, `CONNECTED DM nahi bhej saka: ${e.message}`, 'yellow'));
  },

  async onClose(number, { statusCode, message, linked, openedAt }) {
    // 1) Unlink / ban / device mismatch → sab saaf, KOI reconnect nahi
    if (TERMINAL.has(statusCode) || statusCode === DisconnectReason.loggedOut) {
      log(number, `🚪 +${number}: session khatam (${statusCode}) — MongoDB se saaf. Dobara chahiye to website par pair karo.`, 'red');
      settle(number, 'loggedOut');
      await wipeAll(number, statusCode === 403 ? 'banned' : 'unlinked');
      return;
    }

    // 2) Same session kisi aur jagah khul gaya (440)
    if (statusCode === DisconnectReason.connectionReplaced) {
      settle(number, 'closed');
      await connection.drop(number);
      await cluster.release(number);
      role.delete(number);
      const doc = await cluster.get(number);
      let c = Number(doc?.conflicts) || 0;
      if (openedAt && Date.now() - openedAt > STABLE_MS) c = 0;     // kaafi der theek chala tha → purani ginti khatam
      c++;
      if (c >= CONFLICT_LIMIT) {
        // 440 par session WIPE nahi karte (user gir jata tha): lamba cooldown, phir dobara koshish
        log(number, `⛔ +${number}: session ${c} baar kisi aur jagah khula (440) — 30 min ruk kar dobara, session saaf NAHI kiya.`, 'red');
        await cluster.update(number, { conflicts: 0 });
        cooldown.set(number, Date.now() + 30 * 60 * 1000);
        return;
      }
      await cluster.update(number, { conflicts: c });
      cooldown.set(number, Date.now() + GIVEUP_BREAK_MS);
      log(number, `⚠️ +${number}: session kisi aur jagah khul gaya (440) [${c}/${CONFLICT_LIMIT}] — 10 min ruk kar dobara`, 'yellow');
      return;
    }

    // 3) Pairing poori hone se pehle toot gaya → adhoori pairing saaf. 515 = "link ho gaya, ab dobara connect karo".
    if (!linked && statusCode !== DisconnectReason.restartRequired) {
      log(number, `⌛ +${number}: pairing poori nahi hui (${statusCode ?? message}) — saaf, naya code user ke maangne par`, 'yellow');
      settle(number, 'closed');
      await wipeAll(number, 'failed');
      return;
    }

    // 4) Link ho chuka hai, connection toota → reconnect (backoff)
    settle(number, 'closed');
    const n = (attempts.get(number) || 0) + 1;
    attempts.set(number, n);
    await connection.drop(number);

    if (n > MAX_RESTARTS) {
      attempts.delete(number);
      await cluster.release(number);
      role.delete(number);
      const doc = await cluster.get(number);
      const rounds   = (Number(doc?.failRounds) || 0) + 1;
      const lastOpen = doc?.lastOpenAt ? new Date(doc.lastOpenAt).getTime() : 0;
      if (mongo.enabled() && rounds >= DEAD_ROUNDS && Date.now() - lastOpen > DEAD_AFTER_MS) {
        log(number, `💀 +${number}: ${rounds} rounds se connect nahi ho raha (aakhri baar online: ${lastOpen ? new Date(lastOpen).toISOString() : 'kabhi nahi'}) — mara hua session, MongoDB se saaf`, 'red');
        await wipeAll(number, 'dead');
        return;
      }
      await cluster.update(number, { failRounds: rounds });
      cooldown.set(number, Date.now() + GIVEUP_BREAK_MS);
      log(number, `❌ +${number}: ${MAX_RESTARTS} koshishein fail (round ${rounds}/${DEAD_ROUNDS}) — 10 min baad dobara`, 'red');
      return;
    }

    const wait = statusCode === DisconnectReason.restartRequired ? 1500 : Math.min(3000 * n, 15000);
    log(number, `🔄 Reconnecting +${number} (${n}/${MAX_RESTARTS}) ${wait / 1000}s me…`, 'yellow');
    busy.add(number);
    try {
      await sleep(wait);
      if (!cluster.owns(number)) return;          // is dauran lease chali gayi → doosra server sambhal raha hai
      await connect(number);
    } catch (e) {
      log(number, `Reconnect fail: ${e.message}`, 'red');
    } finally {
      busy.delete(number);
    }
  },
};

/** Socket banao (lease pehle se hamare paas honi chahiye). */
async function connect(number) {
  await database.load(number);
  const sock = await connection.connect(number, hooks);
  return { sock, linked: isLinkedCreds(sock.authState?.creds) };
}

// ─── Website: number do → pairing code lo ────────────────────────────────────
async function freshPairing(number) {
  const rec = await getPairing(number);
  const last = rec?.lastCodeAt ? Number(rec.lastCodeAt) : 0;
  const since = Date.now() - last;
  if (last && since < CODE_COOLDOWN_MS) {
    const s = Math.ceil((CODE_COOLDOWN_MS - since) / 1000);
    return { status: 'cooldown', message: `Pehla code abhi gaya tha. ${s} second baad dobara koshish karo.` };
  }

  try {
    await mongo.wipeAuth(number).catch(() => {});          // bilkul saaf start
    wipeLocal(number);
    log(number, `🔐 Pairing shuru: +${number} (server ${SERVER_ID})`);

    const { sock } = await connect(number);
    sock.__welcome = true;

    // Socket ready hone ka intezar (jaldi code maangne se "Connection Closed" aata hai)
    if (typeof sock.ws?.isOpen === 'undefined') await sleep(2500);
    else for (let i = 0; i < 33 && !sock.ws.isOpen; i++) await sleep(300);
    await sleep(1200);

    // SIRF EK koshish — dobara koshish se user ko kai notifications chale jate hain
    const raw  = await sock.requestPairingCode(number);
    const code = raw?.match(/.{1,4}/g)?.join('-') || raw;
    log(number, `🔑 Pairing Code +${number}: ${code}`, 'green');
    await setPairing(number, { lastCodeAt: Date.now(), state: 'code_issued' });

    const timer = setTimeout(async () => {
      pending.delete(number);
      if (connection.isOpen(number) || isLinkedCreds(connection.sessions.get(number)?.state?.creds)) return;
      log(number, `⌛ +${number}: code ka waqt khatam, link nahi hua — saaf`, 'yellow');
      await wipeAll(number, 'expired');
    }, PAIR_WINDOW_MS);
    timer.unref?.();
    pending.set(number, { code, at: Date.now(), timer });
    return { code, status: 'new_pairing' };
  } catch (e) {
    log(number, `❌ Pairing code nahi ban saka: ${e.message}`, 'red');
    await wipeAll(number, 'failed');
    await setPairing(number, { lastCodeAt: Date.now() });
    throw new Error(`Pairing code nahi ban saka: ${e.message}`);
  }
}

async function pair(number, { force = false } = {}) {
  if (!/^\d{8,15}$/.test(number)) throw new Error('Number sahi nahi hai. Country code ke saath likho, jaise 923001234567');

  if (connection.isOpen(number) && !force) return { status: 'already_connected' };
  if (busy.has(number)) return { status: 'connection_in_progress' };

  const p = pending.get(number);
  if (p && !force && Date.now() - p.at < CODE_REUSE_MS) return { code: p.code, status: 'new_pairing', reused: true };

  // Number kisi aur server par chal raha / us ka home hai → manager us server par bhej deta hai
  if (mongo.enabled() && !force) {
    const doc = await cluster.get(number);
    if (doc?.instance && doc.instance !== cluster.INSTANCE && doc.until > Date.now()) {
      const s = await cluster.server(doc.server);
      if (await isLinked(number)) return { status: 'active_elsewhere', owner: doc.server, ownerUrl: s?.url || '', message: `Bot pehle se ${doc.server} par connected hai.` };
      return { status: 'owned_elsewhere', owner: doc.server, ownerUrl: s?.url || '', message: `Is number ki pairing ${doc.server} par chal rahi hai.` };
    }
    if (doc?.home && doc.home !== SERVER_ID && (await isLinked(number))) {
      const s = await cluster.server(doc.home);
      if (s?.alive) return { status: 'owned_elsewhere', owner: doc.home, ownerUrl: s.url || '', message: `Yeh number ${doc.home} par linked hai.` };
    }
  }

  if (!connection.sessions.has(number) && connection.sessions.size >= cfg.maxSessions) {
    throw new Error('Server full hai. Thori der baad try karo.');
  }

  busy.add(number);
  try {
    if (force) await wipeAll(number, 'reset');
    if (!(await cluster.acquire(number, { home: SERVER_ID }))) return { status: 'connection_in_progress' };
    role.set(number, 'home');

    // Pehle se linked hai? → code NAHI, bas wapas connect karo
    if (!force && (await isLinked(number))) {
      if (connection.sessions.has(number)) return { status: 'reconnecting', message: 'Bot reconnect ho raha hai' };
      cooldown.delete(number);
      const outcome = waitOutcome(number, 10000);
      await connect(number);
      const r = await outcome;
      if (r === 'open')      return { status: 'already_connected' };
      if (r !== 'loggedOut') return { status: 'reconnecting', message: 'Purana session mila, reconnect ho raha hai' };
      // loggedOut: user ne device hata diya tha → naya pairing theek hai (lease dobara lo, wipe ne chhor di)
      if (!(await cluster.acquire(number, { home: SERVER_ID }))) return { status: 'connection_in_progress' };
      role.set(number, 'home');
    }

    return await freshPairing(number);
  } finally {
    busy.delete(number);
  }
}

// ─── Linked users ko uthana (boot par + har 15 sec) ──────────────────────────
async function candidates() {
  const numbers = new Set(await mongo.listLinked().catch(() => []));
  try {
    for (const d of fs.readdirSync(cfg.sessionDir)) {
      const n = d.replace('session_', '');
      if (d.startsWith('session_') && /^\d{8,15}$/.test(n) && isLinkedCreds(readLocal(n))) numbers.add(n);
    }
  } catch { /* session folder abhi nahi hai */ }
  return [...numbers];
}

let adopting = false;
let lastSummary = '';
async function adopt(label = 'adopt') {
  if (adopting) return 0;
  adopting = true;
  let started = 0, elsewhere = 0, handed = 0;
  try {
    const linked = await candidates();
    const [docs, list] = await Promise.all([cluster.getMany(linked), cluster.servers()]);

    // 1) Mehman numbers jin ka home wapas aa gaya → lauta do
    for (const [n, r] of [...role]) {
      if (r !== 'guest' || !cluster.shouldHandBack(docs.get(n), list)) continue;
      log(n, `↩️  +${n}: home server ${docs.get(n).home} wapas aa gaya — number lauta diya`, 'cyan');
      await connection.drop(n);
      await sleep(2000);          // socket poori tarah band ho, phir lease chhoro (warna home connect par 440)
      await cluster.release(n);
      role.delete(n);
      handed++;
    }

    // 2) Kis ko uthana hai
    const plan = [];
    for (const n of linked) {
      if (connection.sessions.has(n) || busy.has(n)) continue;
      if ((cooldown.get(n) || 0) > Date.now()) continue;
      const d = cluster.decide(docs.get(n), list);
      if (d === 'skip') { elsewhere++; continue; }
      plan.push({ n, d });
    }
    plan.sort((a, b) => (a.d === 'guest') - (b.d === 'guest'));     // apne (home) numbers pehle
    const free = Math.max(0, cfg.maxSessions - connection.sessions.size);
    const todo = plan.slice(0, free);

    // 3) Chhote batches me ek sath connect
    for (let i = 0; i < todo.length; i += CONCURRENCY) {
      await Promise.all(todo.slice(i, i + CONCURRENCY).map(async ({ n, d }) => {
        busy.add(n);
        try {
          const guest = d === 'guest';
          if (!(await cluster.acquire(n, guest ? {} : { home: SERVER_ID }))) { elsewhere++; return; }
          role.set(n, guest ? 'guest' : 'home');
          if (d === 'rehome') log(n, `🏠 +${n}: purana home server 24h se gayab — ab ${SERVER_ID} iska home hai`, 'cyan');
          if (guest) log(n, `🛟 +${n}: home ${docs.get(n)?.home} band hai — ${SERVER_ID} par mehman ban kar chal raha hai`, 'cyan');
          await connect(n);
          started++;
        } catch (e) {
          log(n, `Restore fail +${n}: ${e.message}`, 'red');
          await cluster.release(n);
          role.delete(n);
        } finally { busy.delete(n); }
      }));
      if (i + CONCURRENCY < todo.length) await sleep(500);
    }
  } catch (e) {
    log(label, `adopt error: ${e.message}`, 'red');
  } finally { adopting = false; }

  const online = connection.sessions.size;
  const summary = `👥 ${SERVER_ID}: ${online}/${cfg.maxSessions} user(s) is server par · ${elsewhere} doosre servers par`;
  if (label === 'boot' || started || handed || summary !== lastSummary) {
    if (label === 'boot' || started || handed) log(label, summary + (started ? ` · +${started} naye uthaye` : '') + (handed ? ` · ${handed} lautaye` : ''));
    lastSummary = summary;
  }
  return started;
}

async function janitor() {
  if (!mongo.enabled()) return;
  try {
    const cleaned = await mongo.cleanupUnlinked();
    const skip = new Set([...connection.sessions.keys(), ...pending.keys(), ...busy]);
    const { keys, registry } = await mongo.cleanupOrphans(skip);
    const expired = await mongo.cleanupExpired(skip);   // 30 din se disconnected session + config saaf
    if (cleaned || keys || registry || expired) log('janitor', `🧹 MongoDB saaf: ${cleaned} adhoori pairing, ${keys} bekar keys, ${registry} purane records, ${expired} expired (30 din)`);
  } catch (e) { log('janitor', `janitor: ${e.message}`, 'yellow'); }
}

let adoptTimer = null, janitorTimer = null;
async function restoreAll() {
  cluster.start({
    count: () => connection.sessions.size,
    lost: (n, why) => {
      log(n, `🔀 +${n}: ${why} — yahan band kar diya (session saaf NAHI kiya)`, 'yellow');
      role.delete(n);
      connection.drop(n).catch(() => {});
    },
  });
  await cluster.beat().catch(() => {});                 // server foran register (doosre servers ko pata chale hum zinda hain)
  if (cfg.serverIdSource === 'default') {
    log('boot', `⚠️ SERVER_ID set nahi — "${SERVER_ID}" use ho raha hai. Kai servers hon to har app ke Config Vars me alag SERVER_ID do (srv1, srv2 …).`, 'yellow');
  }
  log('boot', `🖥️  Server: ${SERVER_ID} (${cfg.serverIdSource}) · limit ${cfg.maxSessions}`);

  const started = await adopt('boot');
  adoptTimer = setInterval(() => adopt('adopt').catch(() => {}), ADOPT_EVERY_MS);
  adoptTimer.unref?.();
  setTimeout(() => janitor(), 60 * 1000).unref?.();
  janitorTimer = setInterval(() => janitor(), JANITOR_MS);
  janitorTimer.unref?.();
  return started;
}

/** Server band hote waqt: sockets band (auth Mongo me) + leases chhor do → restart ke baad yahi server foran utha leta hai */
async function shutdown() {
  clearInterval(adoptTimer); clearInterval(janitorTimer);
  await Promise.allSettled([...connection.sessions.keys()].map((n) => connection.drop(n)));
  await cluster.releaseAll();
  await cluster.stop();
}

const status = (number) => ({ number, isConnected: connection.isOpen(number) });

// ─── Users ki sahih ginti ────────────────────────────────────────────────────
let knownCache = { at: 0, set: new Set() };
async function knownNumbers() {
  if (Date.now() - knownCache.at < 30000) return knownCache.set;
  const set = new Set(await candidates());
  for (const n of connection.sessions.keys()) if (connection.isOpen(n)) set.add(n);
  knownCache = { at: Date.now(), set };
  return set;
}

const stats = async () => {
  const total  = (await knownNumbers()).size;
  const online = [...connection.sessions.keys()].filter(connection.isOpen).length;
  return {
    server: SERVER_ID,
    total,
    online,
    offline: Math.max(total - online, 0),
    users: total,
    here: connection.sessions.size,
    capacity: cfg.maxSessions,
    updatedAt: Date.now(),
  };
};

module.exports = { pair, restoreAll, shutdown, status, stats };
