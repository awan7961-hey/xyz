'use strict';
// lib/mongodb.js — purana safe.js + mongo.js + database.js + cluster.js + sessions.js (merging)
// istemal: const { mongo, database, cluster, sessions, safe } = require('./mongodb');

// ─── lib/safe.js (merged) ───
const __safe = (() => {
  let __exports = {};
// lib/safe.js — decrypt ki aam galtiyon ka shor band + bot ko girne se bachana
//
//   "No session found to decrypt", "Bad MAC", "Failed to decrypt message with any known session",
//   "transaction failed, rolling back" — yeh Signal protocol ki ROZ ki galtiyan hain (koi message purane keys se aaya).
//   Baileys inhein khud sambhalta hai (sender se message dobara mangwata hai). Bot crash nahi hota, bas logs bhar jate hain.
//   Yahan: unhein ignore karte hain (sirf ginti), asli errors dikhte rehte hain.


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

__exports = { install, logStream, isDecryptError, guard };

  return __exports;
})();
// ─── lib/mongo.js (merged) ───
const __mongo = (() => {
  let __exports = {};
// lib/mongo.js — MongoDB: har user ki POORI login (creds + signal keys) + settings + lease + pairing record
//
//   collections:
//     auth     : creds aur saari signal keys (pre-keys, sessions, sender-keys …)  → redeploy / doosre server par bhi session SAHI rehta hai
//     registry : har number ka home server + lease + pairing record (lib/cluster.js)
//     servers  : har server ki heartbeat (lib/cluster.js) — 7 din purani khud mit jati hai
//     settings : har user ki settings (database.js) — kabhi khud nahi mitti
//     sentmsgs : bheje hue messages (retry ke liye) — 3 din baad khud mit jate hain
//     sessions : PURANA format (sirf creds). Sirf migrate ke liye parha jata hai, migrate ke baad khud mit jata hai.
//
//   Purane collections  owners / locks / pairing  pehli baar connect par khud registry me migrate ho kar DROP ho jate hain.


const { MongoClient } = require('mongodb');
const cfg = require('../config');

let db = null;
let client = null;
const enabled = () => !!db;

async function connect(url = cfg.mongoUrl) {
  client = new MongoClient(url, {
    serverSelectionTimeoutMS: 10000,
    connectTimeoutMS: 10000,
    socketTimeoutMS: 20000,        // slow cluster par operation latke nahi (keys read atki to decrypt ruk jata tha)
    maxPoolSize: 10,               // har server 10 connections (5 servers = 50, M0 limit 500)
    minPoolSize: 0,
    retryWrites: true,
    retryReads: true,
  });
  await client.connect();

  // URL me database ka naam na ho to "awan_md"
  let name = 'awan_md';
  try { name = new URL(url).pathname.replace('/', '') || name; } catch { /* default naam */ }
  db = client.db(name);

  // Indexes (ek baar banenge, dobara chalane se koi nuqsan nahi)
  await Promise.all([
    db.collection('auth').createIndex({ n: 1 }),
    db.collection('auth').createIndex({ linked: 1, at: 1 }, { sparse: true }),     // sirf creds docs me "linked" hota hai → regex scan ki zaroorat nahi
    db.collection('registry').createIndex({ home: 1 }),
    db.collection('servers').createIndex({ lastSeen: 1 }, { expireAfterSeconds: 7 * 24 * 60 * 60 }),
    db.collection('sentmsgs').createIndex({ at: 1 }, { expireAfterSeconds: 3 * 24 * 60 * 60 }),   // purana data TTL se khud saaf (naye writes band hain, RAM cache hai)
  ]).catch((e) => console.error('[AWAN-MD] Mongo index warning:', e.message));
  await migrateOld().catch((e) => console.error('[AWAN-MD] Mongo migrate warning:', e.message));
  return db;
}

// Purana system (owners = pakka server, locks, pairing) → naya registry. Ek baar chalta hai, phir purane collections drop.
async function migrateOld() {
  // Migration sirf EK baar: marker lag jaye to har restart par saari creds parhna band
  const marker = await db.collection('meta').findOne({ _id: 'migrateOld' }).catch(() => null);
  if (marker?.done) return;
  const names = new Set((await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name));
  if (names.has('owners')) {
    const rows = await db.collection('owners').find({}).toArray();
    for (const r of rows) {
      if (r?._id && r.server) await db.collection('registry').updateOne({ _id: r._id }, { $setOnInsert: { home: r.server, at: new Date() } }, { upsert: true });
    }
    console.log(`[AWAN-MD] 🔁 ${rows.length} purane owners → registry (home server) migrate`);
  }
  if (names.has('pairing')) {
    const rows = await db.collection('pairing').find({ lastCodeAt: { $exists: true } }).toArray();
    for (const r of rows) await db.collection('registry').updateOne({ _id: r._id }, { $set: { lastCodeAt: r.lastCodeAt } }, { upsert: true });
  }
  // Purane code ne adhoori pairing ko bhi linked:true likh diya tha (creds.account nahi) → linked:false (janitor 1 ghante baad saaf karega)
  const fake = [];
  for await (const d of db.collection('auth').find({ linked: true, at: { $lt: new Date(Date.now() - 10 * 60 * 1000) } }, { projection: { v: 1 } })) {
    if (typeof d.v === 'string' && !d.v.includes('"account"')) fake.push(d._id);
  }
  if (fake.length) {
    await db.collection('auth').updateMany({ _id: { $in: fake } }, { $set: { linked: false, at: new Date(0) } });
    console.log(`[AWAN-MD] 🧹 ${fake.length} adhoori (kabhi link na hui) sessions pakri — saaf ho jayengi`);
  }
  for (const old of ['owners', 'locks', 'pairing']) {
    if (names.has(old)) { await db.collection(old).drop().catch(() => {}); console.log(`[AWAN-MD] 🧹 purana collection "${old}" hata diya`); }
  }
  await db.collection('meta').updateOne({ _id: 'migrateOld' }, { $set: { done: true, at: new Date() } }, { upsert: true }).catch(() => {});
}

const col = (name) => {
  if (!db) throw new Error('MongoDB connect nahi hua');
  return db.collection(name);
};

async function close() {
  try { await client?.close(); } catch { /* theek hai */ }
  db = null; client = null;
}

// ─── Linked numbers ──────────────────────────────────────────────────────────
// Sirf WOHI number jo sach me WhatsApp se link hain (creds.me maujood). Adhoori pairing wale yahan nahi aate.
async function listLinked() {
  if (!db) return [];
  const out = new Set();
  const rows = await col('auth').find({ linked: true }, { projection: { n: 1 } }).toArray();
  for (const r of rows) out.add(r.n);
  // purane format ke users (migrate abhi nahi hue)
  const old = await col('sessions').find({}, { projection: { _id: 1 } }).toArray().catch(() => []);
  for (const r of old) out.add(r._id);
  return [...out];
}

// Is number ki poori login (creds + keys + purana format) mita do
async function wipeAuth(number) {
  if (!db) return;
  await Promise.all([
    col('auth').deleteMany({ n: number }),
    col('sessions').deleteOne({ _id: number }),
    col('sentmsgs').deleteMany({ _id: new RegExp(`^${number}:`) }),
  ]);
}

// Adhoori pairing ka kachra (linked nahi hue, 1 ghante se purane) saaf
async function cleanupUnlinked(maxAgeMs = 60 * 60 * 1000) {
  if (!db) return 0;
  const old = await col('auth').find(
    { linked: false, at: { $lt: new Date(Date.now() - maxAgeMs) } },
    { projection: { n: 1 } },
  ).toArray();
  const nums = [...new Set(old.map((r) => r.n).filter(Boolean))];
  if (nums.length) await col('auth').deleteMany({ n: { $in: nums } });
  return old.length;
}

// Janitor: (1) bina creds ke bachi hui keys  (2) registry ke purane docs jin ka session hi nahi raha
async function cleanupOrphans(skip = new Set(), maxAgeMs = 60 * 60 * 1000) {
  if (!db) return { keys: 0, registry: 0 };
  const cut = new Date(Date.now() - maxAgeMs);
  const withCreds = new Set((await col('auth').find({ linked: { $exists: true } }, { projection: { n: 1 } }).toArray()).map((r) => r.n));
  const legacy = new Set((await col('sessions').find({}, { projection: { _id: 1 } }).toArray().catch(() => [])).map((r) => r._id));
  const all = await col('auth').distinct('n');
  let keys = 0;
  for (const n of all) {
    if (!n || withCreds.has(n) || legacy.has(n) || skip.has(n)) continue;
    keys += (await col('auth').deleteMany({ n, at: { $lt: cut } })).deletedCount || 0;
  }
  const linked = new Set((await col('auth').find({ linked: true }, { projection: { n: 1 } }).toArray()).map((r) => r.n));
  const regs = await col('registry').find({ at: { $lt: new Date(Date.now() - 24 * 60 * 60 * 1000) } }, { projection: { _id: 1 } }).toArray();
  let registry = 0;
  for (const r of regs) {
    if (linked.has(r._id) || legacy.has(r._id) || skip.has(r._id)) continue;
    await col('registry').deleteOne({ _id: r._id }); registry++;
  }
  return { keys, registry };
}

// ─── Purane API (kuch plugins/scripts ke liye) ───────────────────────────────
const deleteCreds = wipeAuth;
const listNumbers = listLinked;

// 30 din se disconnected/inactive session + config + group settings sab saaf (chalta bot kabhi nahi katega:
// skip me chal rahe numbers hain, aur zinda lease wala bhi nahi katega)
async function cleanupExpired(skip = new Set(), maxAgeMs = 30 * 24 * 60 * 60 * 1000) {
  if (!db) return 0;
  const cut = new Date(Date.now() - maxAgeMs);
  const regs = await col('registry').find(
    { lastOpenAt: { $lt: cut }, $or: [{ until: { $lt: Date.now() } }, { until: null }, { until: { $exists: false } }] },
    { projection: { _id: 1 } },
  ).toArray().catch(() => []);
  let n = 0;
  for (const r of regs) {
    if (!r._id || skip.has(r._id)) continue;
    await wipeAuth(r._id).catch(() => {});
    await col('settings').deleteOne({ _id: r._id }).catch(() => {});
    await col('registry').deleteOne({ _id: r._id }).catch(() => {});
    n++;
  }
  return n;
}

__exports = { connect, close, enabled, col, listLinked, listNumbers, wipeAuth, deleteCreds, cleanupUnlinked, cleanupOrphans, cleanupExpired };

  return __exports;
})();
// ─── lib/database.js (merged) ───
const __database = (() => {
  let __exports = {};
// lib/database.js — HAR USER (linked number) KI APNI SETTINGS
//
//   await db.load(id)           session start hone se pehle (sessions.js karta hai)
//   const s = db.scope(id)      s.get('prefix')  /  s.set('prefix', '!')  /  s.all()  /  s.reset()
//
//   MongoDB mode : "settings" collection, har number ka apna document  (redeploy ke baad bhi bacha rehta hai)
//   File mode    : data/store.json                                      (MongoDB na ho tab; disk bachi ho to hi bachta hai)
//
//   Settings kab saaf NAHI hoti: restart, redeploy, device unlink, dobara link — sirf `.resetsettings` se default hoti hain.
//   Jo key save nahi hui uski value config.js → defaults se aati hai.


const fs   = require('fs');
const path = require('path');
const cfg  = require('../config');

const FILE = path.join(cfg.dataDir, 'store.json');
const DEFAULTS = cfg.defaults;

// Purane version ke naam → naye naam (purane users ki settings ud na jayein)
const RENAMED = {
  autostatusview: 'autoViewStatus', autostatuslike: 'autoLikeStatus', antidelete: 'antiDelete',
  autoread: 'readMessage', autoreact: 'autoReact', anticall: 'antiCall',
};

function migrate(saved) {
  for (const [oldKey, newKey] of Object.entries(RENAMED)) {
    if (oldKey in saved) {
      if (!(newKey in saved)) saved[newKey] = !!saved[oldKey];
      delete saved[oldKey];
    }
  }
  // purana antilink = { groupJid: 'on'|'all' }  →  ab har group ki apni setting: groups[jid].antiLink
  if (saved.antilink && typeof saved.antilink === 'object') {
    saved.groups = saved.groups || {};
    for (const [jid, mode] of Object.entries(saved.antilink)) {
      if (mode && mode !== 'off') saved.groups[jid] = { ...(saved.groups[jid] || {}), antiLink: mode };
    }
    delete saved.antilink;
  }
  // global group-settings ab nahi hoti (har group ki alag hoti hain)
  for (const k of ['antiLink', 'antiLinkWarns', 'antiBad', 'welcomeEnable', 'welcomeMsg', 'goodbyeEnable', 'goodbyeMsg']) delete saved[k];
  return saved;
}

let collection = null;                 // Mongo collection
const cache = new Map();               // id → { saved, timer, loaded, dirty }
let fileData = null;                   // file mode: { id: saved }

const useMongo = (col) => { collection = col; };

const entryOf = (id) => {
  if (!cache.has(id)) cache.set(id, { saved: {}, timer: null, loaded: false, dirty: false });
  return cache.get(id);
};

async function load(id) {
  const entry = entryOf(id);
  if (entry.loaded) return;

  let stored = {};
  if (collection) {
    const doc = await collection.findOne({ _id: id });
    if (doc) { const { _id, _updatedAt, ...rest } = doc; stored = rest; }
  } else {
    if (!fileData) {
      fs.mkdirSync(cfg.dataDir, { recursive: true });
      try { fileData = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { fileData = {}; }
    }
    stored = fileData[id] || {};
  }
  entry.saved  = { ...migrate(stored), ...entry.saved };   // load se pehle jo set hua wo bhi na khoye
  entry.loaded = true;
}

async function write(id, entry) {
  clearTimeout(entry.timer);
  entry.timer = null;
  entry.dirty = false;
  if (collection) {
    await collection.replaceOne({ _id: id }, { _id: id, ...entry.saved, _updatedAt: new Date() }, { upsert: true });
  } else {
    fileData = fileData || {};
    fileData[id] = entry.saved;
    fs.mkdirSync(cfg.dataDir, { recursive: true });
    const tmp = `${FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(fileData, null, 2));
    fs.renameSync(tmp, FILE);                               // beech me crash ho to file kharab nahi hoti
  }
}

function persist(id, entry) {
  entry.dirty = true;
  clearTimeout(entry.timer);
  entry.timer = setTimeout(() => {
    write(id, entry).catch((e) => console.error(`[AWAN-MD] ❌ Settings save nahi hui (${id}): ${e.message}`));
  }, 300);
}

/** Process band hone se pehle jo abhi save nahi hua wo likh do (restart par kuch na khoye) */
const flushHooks = [];
const onFlush = (fn) => { flushHooks.push(fn); };      // jaise activity.js: memory ka data database me likhwane ke liye

async function flushAll() {
  for (const fn of flushHooks) { try { fn(); } catch { /* ignore */ } }
  const jobs = [];
  for (const [id, entry] of cache) if (entry.dirty) jobs.push(write(id, entry).catch(() => {}));
  await Promise.all(jobs);
}
let hooked = false;
function hookExit() {
  if (hooked) return;
  hooked = true;
  // SIGTERM/SIGINT par flushAll index.js ki stop() karti hai (pehle yahan process.exit tha jo sockets ki
  // auth keys Mongo me likhne se PEHLE process band kar deta tha → restart ke baad Bad MAC / slow reply)
  process.on('beforeExit', () => { flushAll(); });
}
hookExit();

function scope(id) {
  const entry = entryOf(id);
  const get = (key) => structuredClone(key in entry.saved ? entry.saved[key] : DEFAULTS[key]);
  return {
    get,
    /** Clone kiye baghair padho (sirf padhne ke liye — badalna mat). Har message par chalne wale code ke liye tez hai. */
    peek: (key) => (key in entry.saved ? entry.saved[key] : DEFAULTS[key]),
    set: (key, value) => { entry.saved[key] = value; persist(id, entry); return value; },
    /** Saari settings (saved + default) */
    all: () => Object.fromEntries(Object.keys(DEFAULTS).map((k) => [k, get(k)])),
    /** Default par wapas. keep = jo keys bachani hain (jaise sudo) */
    reset: (keep = []) => {
      const kept = Object.fromEntries(keep.filter((k) => k in entry.saved).map((k) => [k, entry.saved[k]]));
      entry.saved = kept;
      persist(id, entry);
    },
  };
}

/** Session khatm: group settings + activity saaf, user ki apni config rehti hai (30 din retention) */
function clearGroups(id) {
  const entry = entryOf(id);
  delete entry.saved.groups;
  delete entry.saved.activity;
  persist(id, entry);
}

__exports = { load, scope, useMongo, flushAll, onFlush, clearGroups };

  return __exports;
})();
// ─── lib/cluster.js (merged) ───
const __cluster = (() => {
  let __exports = {};
// lib/cluster.js — multi-server ka dimagh (100 tak servers, har server par 30-50 users)
//
//   MongoDB collections (bot khud banata, update aur saaf karta hai — haath se kuch nahi karna):
//     servers  : har server ki "dhadkan" (heartbeat) har 10 sec → { _id: SERVER_ID, lastSeen, startedAt, count, limit, url }
//     registry : har linked number ka EK document → {
//                  home      : is number ka PAKKA server (jahan pair hua). Restart/update ke baad bhi wahi.
//                  server    : abhi kis server par chal raha hai
//                  instance  : kis process ke paas lease hai (har restart par naya)
//                  until     : lease kab tak (heartbeat se barhti rehti hai, server mare to 40 sec me khatam)
//                  state, lastOpenAt, failRounds, conflicts, lastCodeAt
//                }
//
//   Qaide:
//     1. Ek number ek waqt me sirf EK process par (lease). Do servers ka ek SERVER_ID ho jaye tab bhi takrav nahi.
//     2. Number hamesha apne HOME server par chalta hai. Restart / update par wapas wahin.
//     3. Home server 2 min se band → koi doosra zinda server us number ko MEHMAN (guest) bana kar chala leta hai.
//        Home wapas aaye (aur 1 min se theek chal raha ho) → mehman server number wapas kar deta hai.
//     4. Home server 24 ghante se gayab (delete ho gaya) → jo server chala raha hai wahi naya home ban jata hai.


const os     = require('os');
const crypto = require('crypto');
const chalk  = require('chalk');
const cfg    = require('../config');
const mongo  = __mongo;

const SERVER_ID     = cfg.serverId;
const INSTANCE      = `${SERVER_ID}:${os.hostname()}:${process.pid}:${crypto.randomBytes(3).toString('hex')}`;
const LEASE_TTL_MS  = 40 * 1000;
const BEAT_MS       = 10 * 1000;
const ALIVE_MS      = 45 * 1000;              // itni der se dhadkan nahi → server band samjho
const FAILOVER_MS   = (Number(process.env.FAILOVER_SECONDS) || 120) * 1000;   // home itni der band → mehman server utha le
const WARMUP_MS     = 60 * 1000;              // home wapas aaye to itni der theek chale, phir handback
const REHOME_MS     = 24 * 60 * 60 * 1000;    // home itni der gayab → naya home
const startedAt     = Date.now();

const held = new Map();                       // number → aakhri kamyab renew
let timer  = null;
let onLost = () => {};
let selfUrl = cfg.publicUrl || '';
let countFn = () => held.size;
let dupWarnAt = 0;

const reg  = () => mongo.col('registry');
const srvs = () => mongo.col('servers');
const on   = () => mongo.enabled();

// ─── Lease ───────────────────────────────────────────────────────────────────
/** Lease lo. home diya to yeh server is number ka pakka ghar ban jata hai. */
async function acquire(number, { home } = {}) {
  if (!on()) return true;
  const now = Date.now();
  const set = { instance: INSTANCE, server: SERVER_ID, until: now + LEASE_TTL_MS, heldAt: new Date(), at: new Date() };
  if (home) set.home = home;
  try {
    const doc = await reg().findOneAndUpdate(
      { _id: number, $or: [{ instance: INSTANCE }, { until: { $lt: now } }, { until: null }] },
      { $set: set },
      { upsert: true, returnDocument: 'after' },
    );
    const d = doc?.value !== undefined && doc?.ok !== undefined ? doc.value : doc;   // driver v5/v6 dono
    if (d?.instance === INSTANCE) { held.set(number, now); return true; }
    return false;
  } catch (e) {
    if (e?.code === 11000) return false;       // kisi aur ke paas zinda lease
    console.error(chalk.red(`[cluster] lease error +${number}: ${e.message}`));
    return false;                              // shak ho to connect mat karo
  }
}

async function release(number) {
  held.delete(number);
  if (!on()) return;
  await reg().updateOne({ _id: number, instance: INSTANCE }, { $set: { until: 0, instance: null } }).catch(() => {});
}

async function releaseAll() {
  const list = [...held.keys()];
  held.clear();
  if (!on() || !list.length) return;
  await reg().updateMany({ _id: { $in: list }, instance: INSTANCE }, { $set: { until: 0, instance: null } }).catch(() => {});
}

const owns = (number) => !on() || held.has(number);

// ─── Registry ────────────────────────────────────────────────────────────────
async function get(number) {
  if (!on()) return null;
  return reg().findOne({ _id: number }).catch(() => null);
}

async function getMany(numbers) {
  const out = new Map();
  if (!on() || !numbers.length) return out;
  const rows = await reg().find({ _id: { $in: numbers } }).toArray().catch(() => []);
  for (const r of rows) out.set(r._id, r);
  return out;
}

async function update(number, patch) {
  if (!on()) return;
  await reg().updateOne({ _id: number }, { $set: { ...patch, at: new Date() } }, { upsert: true }).catch(() => {});
}

/** Session mit gaya: lease + home hatao, sirf state/cooldown rakho (janitor 1 din baad doc bhi mita deta hai) */
async function reset(number, patch = {}) {
  held.delete(number);
  if (!on()) return;
  await reg().updateOne(
    { _id: number },
    { $set: { ...patch, until: 0, instance: null, failRounds: 0, conflicts: 0, at: new Date() }, $unset: { home: '', server: '', lastOpenAt: '' } },
    { upsert: true },
  ).catch(() => {});
}

// ─── Servers ─────────────────────────────────────────────────────────────────
async function servers() {
  const out = new Map();
  if (!on()) return out;
  const now = Date.now();
  const rows = await srvs().find({}).toArray().catch(() => []);
  for (const s of rows) {
    const lastSeen = s.lastSeen ? new Date(s.lastSeen).getTime() : 0;
    out.set(s._id, {
      id: s._id, url: s.url || '', count: s.count || 0, limit: s.limit || 0,
      lastSeen, startedAt: s.startedAt ? new Date(s.startedAt).getTime() : 0,
      alive: now - lastSeen < ALIVE_MS && !s.stoppingAt,
    });
  }
  return out;
}

async function server(id) {
  if (!on() || !id) return null;
  return (await servers()).get(id) || null;
}

/**
 * Yeh server is number ke saath kya kare?
 *   'mine'   → mera number (ya kisi ka nahi) — utha lo, home = main
 *   'rehome' → home server 24 ghante se gayab — utha lo, home = main
 *   'guest'  → home band hai (ya full) — mehman ban kar chala lo, home wahi rahe
 *   'skip'   → kisi aur ka kaam
 */
function decide(doc, list) {
  if (!on()) return 'mine';
  const now = Date.now();
  if (doc?.instance && doc.instance !== INSTANCE && doc.until > now) return 'skip';   // kahin aur zinda chal raha hai
  const home = doc?.home;
  if (!home || home === SERVER_ID) return 'mine';
  const s = list.get(home);
  if (now - startedAt < FAILOVER_MS && s?.alive) return s.limit && s.count >= s.limit ? 'guest' : 'skip';   // boot par zinda home ko waqt do
  if (s?.alive) {
    if (s.limit && s.count >= s.limit) return 'guest';
    // Home zinda hai lekin ye number 5 min se kisi server ke paas nahi (lease khatm) —
    // matlab home use chala nahi raha. Mehman ban kar utha lo, home theek ho to handback ho jayega.
    if (doc?.until && now - doc.until > 5 * 60 * 1000) return 'guest';
    return 'skip';
  }
  const deadFor = now - (s?.lastSeen || 0);
  if (deadFor > REHOME_MS) return 'rehome';
  if (deadFor > FAILOVER_MS) return 'guest';
  return 'skip';
}

/** Mehman number ka home wapas aa gaya aur theek chal raha hai? */
function shouldHandBack(doc, list) {
  if (!on() || !doc?.home || doc.home === SERVER_ID) return false;
  const s = list.get(doc.home);
  return !!s && s.alive && Date.now() - s.startedAt > WARMUP_MS && (!s.limit || s.count < s.limit);
}

// ─── Heartbeat ───────────────────────────────────────────────────────────────
async function beat() {
  if (!on()) return;
  const now = Date.now();

  // 1) server ki dhadkan
  try {
    const prev = await srvs().findOneAndUpdate(
      { _id: SERVER_ID },
      { $set: { instance: INSTANCE, host: os.hostname(), lastSeen: new Date(), startedAt: new Date(startedAt), count: countFn(), limit: cfg.maxSessions, url: selfUrl, version: cfg.botVersion }, $unset: { stoppingAt: '' } },
      { upsert: true, returnDocument: 'before' },
    );
    const p = prev?.value !== undefined && prev?.ok !== undefined ? prev.value : prev;
    if (p && p.instance && p.instance !== INSTANCE && now - new Date(p.lastSeen).getTime() < BEAT_MS * 2
        && new Date(p.startedAt).getTime() !== startedAt && now - dupWarnAt > 10 * 60 * 1000 && now - startedAt > 60 * 1000) {
      dupWarnAt = now;
      console.warn(chalk.red(`[cluster] ⚠️ Do servers ka SERVER_ID "${SERVER_ID}" ek hi hai! Har Heroku app ke Config Vars me ALAG SERVER_ID rakho (srv1, srv2 …).`));
    }
  } catch { /* agli dhadkan */ }

  // 2) leases barhao
  const list = [...held.keys()];
  if (!list.length) return;
  try {
    await reg().updateMany({ _id: { $in: list }, instance: INSTANCE }, { $set: { until: now + LEASE_TTL_MS } });
    const still = new Set((await reg().find({ _id: { $in: list }, instance: INSTANCE }, { projection: { _id: 1 } }).toArray()).map((d) => d._id));
    for (const n of list) {
      if (still.has(n)) held.set(n, now);
      else { held.delete(n); onLost(n, 'lease kisi aur server ne le li'); }
    }
  } catch {
    // Mongo se baat nahi ho rahi: TTL khatam hone se pehle khud ruk jao (warna do server ek number chalayenge)
    for (const [n, ok] of [...held]) {
      if (now - ok > LEASE_TTL_MS - 10000) { held.delete(n); onLost(n, 'MongoDB se rabta nahi — lease nahi bacha sakte'); }
    }
  }
}

function start({ lost, count } = {}) {
  if (lost) onLost = lost;
  if (count) countFn = count;
  if (timer) return;
  timer = setInterval(() => beat().catch(() => {}), BEAT_MS);
  timer.unref?.();
}

async function stop() {
  clearInterval(timer); timer = null;
  if (!on()) return;
  // lastSeen NAHI badalte: doosre servers 2 min tak intezar karte hain (restart me itna waqt nahi lagta), numbers idhar-udhar nahi bhagte
  await srvs().updateOne({ _id: SERVER_ID, instance: INSTANCE }, { $set: { stoppingAt: new Date(), count: 0 } }).catch(() => {});
}

/** Request ke Host se apna public URL yaad rakho (manager isay "number kis server par hai" batane me use karta hai) */
function learnUrl(host, proto = 'https') {
  if (selfUrl || !host || /^(localhost|127\.|0\.0\.0\.0|\[)/.test(host) || !host.includes('.')) return;
  selfUrl = `${String(proto).split(',')[0].trim() || 'https'}://${host}`;
}

const uptime = () => Date.now() - startedAt;

__exports = {
  SERVER_ID, INSTANCE,
  acquire, release, releaseAll, owns,
  get, getMany, update, reset,
  servers, server, decide, shouldHandBack,
  beat, start, stop, learnUrl, uptime,
  get url() { return selfUrl; },
};

  return __exports;
})();

// sessions se PEHLE exports set: sessions -> connection -> cmd -> yahan wapas aata hai (circular),
// cmd ko database foran chahiye hota hai.
module.exports = { safe: __safe, mongo: __mongo, database: __database, cluster: __cluster };

// ─── lib/sessions.js (merged) ───
const __sessions = (() => {
  let __exports = {};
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


const fs    = require('fs');
const path  = require('path');
const chalk = require('chalk');
const { DisconnectReason, jidNormalizedUser } = require('wahab-baileys');

const cfg        = require('../config');
const mongo      = __mongo;
const database   = __database;
const settings   = require('./settings');
const connection = require('./connection');
const cluster    = __cluster;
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
    const prevDoc = await cluster.get(number).catch(() => null);
    const prevOpenAt = prevDoc?.lastOpenAt ? new Date(prevDoc.lastOpenAt).getTime() : 0;
    await setPairing(number, { state: 'linked', lastOpenAt: new Date(), failRounds: 0, server: SERVER_ID });

    // Purane format (sessions collection) wala user: creds naye format me likh kar purana doc hata do
    if (mongo.enabled()) {
      const entry = connection.sessions.get(number);
      try { await entry?.saveCreds?.(); await entry?.auth?.flush?.(); await mongo.col('sessions').deleteOne({ _id: number }); } catch { /* agli baar */ }
    }

    // CONNECTED message: naye link par hamesha; purane user ko sirf tab jab bot
    // 6 ghante se zyada band raha ho (aam restart/redeploy par message NAHI jata).
    const isNew = !!sock.__welcome;
    sock.__welcome = false;
    const longGap = prevOpenAt && (Date.now() - prevOpenAt > 6 * 60 * 60 * 1000);
    if (!isNew && !longGap) return;
    log(number, isNew ? `🎉 Naya user link ho gaya: +${number} (home: ${SERVER_ID})` : `🔁 +${number} lambi bandish ke baad dobara connect ho gaya`, 'green');
    const me = settings.profile(database.scope(number));
    const destination = jidNormalizedUser(sock.user?.id || sock.user?.lid || `${number}@s.whatsapp.net`);
    const caption = isNew
      ? `🎉 *Welcome to ${me.botName}!*\n\n✅ Aap ka bot connect ho gaya hai.\n\n🔖 Prefix : ${me.prefix}\n📜 Menu   : ${me.prefix}menu\n⚙️ Settings : ${me.prefix}settings\n\n${me.footer}`
      : `✅ *${me.botName} dobara connect ho gaya hai*\n\nAap ka bot phir se online hai, koi dobara pairing nahi chahiye.\n\n📜 Menu : ${me.prefix}menu\n\n${me.footer}`;
    try {
      const img = fs.readFileSync(path.join(__dirname, '../assets/bot.png'));
      await sock.sendMessage(destination, { image: img, caption });
    } catch {
      await sock.sendMessage(destination, { text: caption })
        .catch((e) => log(number, `CONNECTED DM nahi bhej saka: ${e.message}`, 'yellow'));
    }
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
      // Linked session kabhi khud NAHI mitaya jata (server/panel badle, din bhar band rahe —
      // session Mongo me mehfooz hai, dobara connect ho jayega; dobara pairing nahi).
      // Session sirf unlink/ban (401/403) par saaf hota hai, ya 30 din inactive par janitor se.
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
    const raw  = await sock.requestPairingCode(number, 'AWANMD33');   // custom pairing code: AWAN-MD33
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

__exports = { pair, restoreAll, shutdown, status, stats };

  return __exports;
})();

module.exports.sessions = __sessions;
