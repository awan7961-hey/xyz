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

'use strict';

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

module.exports = { connect, close, enabled, col, listLinked, listNumbers, wipeAuth, deleteCreds, cleanupUnlinked, cleanupOrphans, cleanupExpired };
