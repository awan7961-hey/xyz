// lib/mongodb.js — MongoDB (v1) → Supabase (v2) ONE-TIME migration, boot par
//
//   Zahid ka plan (2026-12-14): naya server `srv1` banao, uske Config Vars
//   me MONGODB_URL lagao. Bot boot par MongoDB ke saare sessions COPY karke
//   Supabase me laga dega (home = srv1). Copy ke baad users ABHI active
//   NAHI honge — pehle purane MongoDB servers (4 Heroku apps) band hone
//   chahiye, warna ek hi number do servers par chalega (440 / number ko
//   khatra). Bot log me saaf kahega: "copy ho gaya, purane servers delete
//   ya stop karo". Jab purane servers mar jayein (unke heartbeat 10 min
//   se khamosh), bot khud users ko srv1 par ACTIVE kar lega. Uske baad
//   MONGODB_URL nikaal do — migration dobara kabhi nahi chalegi.
//
//   Kya copy hota hai: auth (creds + saari signal keys), settings,
//   registry (home → srv1). Servers/meta copy NAHI hote (Supabase ke
//   servers table me sirf zinda Supabase servers; welcome meta purana
//   hota hai). Mongo se KUCH DELETE NAHI hota — sirf parha jata hai,
//   is liye wapas jana ek env flip hai.
//
//   CREDS-ONLY mode (MIGRATE_CREDS_ONLY=1): sirf `|creds` docs copy hote
//   hain — signal key docs skip hote hain (socket sirf creds doc se
//   connect hota hai; Baileys keys khud dobara bana leta hai). Is se
//   127,594 docs ki copy sirf ~20 creds docs ki reh jati hai — minute
//   ka kaam. MIGRATE_NUMBERS env (comma list, 0334.../92... koi bhi
//   shakal) sirf un numbers ko copy karta hai — baaki sab skip hote
//   hain. Dono env vars na hon to copy pehle jaisi hi chalti hai.
//
//   Asal me 87 users / 171,750 auth docs nikle (2026-12-15, dev server
//   ke logs) — copy ghanton ka kaam hai, is liye restoreAll isay
//   BACKGROUND me chalata hai (boot nahi rukti, adopt foran chalta hai).
//   2026-12-15 dopahar: live copy ~1 doc/sec chal rahi thi — poori hone
//   me din lagte. Isi liye CREDS-ONLY mode aaya: sirf ~20 active users
//   ke creds copy karo, baaki 87 me se dead numbers chhor do.
//   Copy NO-CLOBBER hai: jo doc Supabase me pehle se hai, use skip karta
//   hai — live v2 users ke creds kabhi stale Mongo creds se overwrite
//   nahi hote. Naye users seedha Supabase me bante rahenge.

'use strict';

const cfg = require('../config');

let MongoClient = null;
try { ({ MongoClient } = require('mongodb')); }
catch { MongoClient = null; /* package install nahi hua — migration band, bot chalta rahega */ }

const MONGO_URL = process.env.MONGODB_URL || process.env.MONGODB_URI || '';
const OLD_DEAD_MS = 10 * 60 * 1000;   // purana server itni der se khamosh → mara hua
const META_DONE = 'mongoMigrated';           // copy + activate, dono ho gaye
const META_PENDING = 'mongoMigrationPending'; // copy ho gaya, activate baaki

let client = null;
let db = null;
let lastStatus = { state: 'idle', users: [], copied: null, aliveServers: [] };

function enabled() { return (!!MONGO_URL && !!MongoClient) || !!db; }
function status() { return { ...lastStatus, enabled: enabled() }; }

// Sirf tests ke liye: asal Mongo ke baghair fake db lagao (production me kabhi nahi chalta)
function _setTestDb(fakeDb) { db = fakeDb; }
function _resetTest() { db = null; client = null; lastStatus = { state: 'idle', users: [], copied: null, aliveServers: [] }; }

// ── [CREDS-ONLY] helpers ────────────────────────────────────────────────
//   Pure functions — tests inhe migrateIfNeeded ke through chala kar
//   check karte hain. Koi number yahan hardcode NAHI — whitelist sirf
//   MIGRATE_NUMBERS env var se aati hai (repo public hai).
//   normNum: config.js wala hi rule — 0334.../334.../92... → 92...
function normNum(v = '') {
  let d = String(v).replace(/\D/g, '');
  if (!d) return '';
  if (d.length === 10 && d.startsWith('0')) d = '92' + d.slice(1);   // 0334... → 92334...
  else if (d.length === 11 && d.startsWith('03')) d = '92' + d.slice(1);
  else if (d.length === 10 && d.startsWith('3')) d = '92' + d;       // 334... bina 0 ke
  return d;
}
// MIGRATE_NUMBERS env (comma list) → Set of normalized numbers, ya null (koi whitelist nahi)
function migrateOnlySet() {
  const set = new Set();
  for (const x of String(process.env.MIGRATE_NUMBERS || '').split(',')) {
    const n = normNum(x.trim());
    if (n) set.add(n);
  }
  return set.size ? set : null;
}
// MIGRATE_CREDS_ONLY=1 → sirf creds docs copy hon (key docs skip)
function credsOnlyEnabled() { return process.env.MIGRATE_CREDS_ONLY === '1'; }
// Kisi doc _id se number nikaalo: '923...|creds' → '923...',
// bare number ('923...', registry/settings _id) → wahi, garbage → ''
function numberFromId(id) {
  const s = String(id || '').trim();
  if (/^\d{8,15}$/.test(s)) return s;
  const m = s.match(/^(\d{8,15})\|/);
  return m ? m[1] : '';
}
// Auth doc copy karna hai? (only = whitelist Set ya null; credsOnly = bool)
function shouldCopyAuthDoc(id, only, credsOnly) {
  const s = String(id || '');
  if (credsOnly && !s.endsWith('|creds')) return false;
  if (only && !only.has(normNum(numberFromId(s)))) return false;
  return true;
}
// Registry/settings _id (bare number) copy karna hai?
function shouldCopyNumberDoc(id, only) {
  if (!only) return true;
  return only.has(normNum(numberFromId(id)));
}

// Mongo docs ke BSON/Date values ko JSONB-safe banao (Dec 12 wale script jaisa)
function clean(v) {
  if (v === null || v === undefined) return v;
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'object' && v._bsontype) {
    if (v._bsontype === 'ObjectId') return String(v);
    if (v._bsontype === 'Binary' && Buffer.isBuffer(v.buffer)) return v.buffer.toString('base64');
    return String(v);
  }
  if (Buffer.isBuffer(v)) return v.toString('base64');
  if (Array.isArray(v)) return v.map(clean);
  if (typeof v === 'object') {
    const out = {};
    for (const [k, val] of Object.entries(v)) out[k] = clean(val);
    return out;
  }
  return v;
}

async function mongoDb() {
  if (db) return db;
  // FIX 2026-12-14 (boot atakna): Mongo connect ka default timeout 30s
  // hai aur galat URL par kabhi kabhi us se bhi zyada latka rehta hai —
  // boot usi me atak jata hai. 10s cap taake boot kabhi na ruke.
  client = new MongoClient(MONGO_URL, { serverSelectionTimeoutMS: 10000, connectTimeoutMS: 10000 });
  await client.connect();
  let dbName = 'awan_md';
  try { dbName = new URL(MONGO_URL).pathname.replace('/', '') || dbName; } catch { /* default */ }
  db = client.db(dbName);
  return db;
}

async function closeMongo() {
  try { await client?.close(); } catch { /* theek hai */ }
  client = null; db = null;
}

// Purane Mongo servers me se kaun abhi bhi zinda samjha jaye? Aakhri
// heartbeat 10 minute se purani ho to mara hua — restart/deploy 2-5 min
// ka hota hai, is liye 45 second wala hisaab yahan NAHI (warna restart
// ke beech me hi activate ho jata aur do servers ek number chalate).
async function aliveOldServers() {
  const mdb = await mongoDb();
  const rows = await mdb.collection('servers').find({}).toArray().catch(() => []);
  const now = Date.now();
  const alive = [];
  for (const s of rows) {
    const lastSeen = s.lastSeen ? new Date(s.lastSeen).getTime() : 0;
    if (now - lastSeen < OLD_DEAD_MS) alive.push(String(s._id));
  }
  return { alive, total: rows.length };
}

// Supabase meta padho/likho (col shim se — rowToDoc/docToRow wahi karta hai)
async function metaGet(supabase, id) {
  try { return await supabase.col('meta').findOne({ _id: id }); } catch { return null; }
}
async function metaSet(supabase, id, value) {
  await supabase.col('meta').findOneAndUpdate(
    { _id: id }, { $set: { ...value } }, { upsert: true },
  ).catch(() => {});
}
async function metaDel(supabase, id) {
  await supabase.col('meta').deleteOne({ _id: id }).catch(() => {});
}

/**
 * Boot par chalao (restoreAll se, adopt se PEHLE).
 * Returns: { state: 'disabled'|'done'|'pending'|'activated'|'no-supabase'|'error', users, copied }
 */
async function migrateIfNeeded(supabase, log) {
  if (!enabled()) { lastStatus = { state: 'idle', users: [], copied: null, aliveServers: [] }; return lastStatus; }
  if (!supabase.enabled()) { lastStatus = { state: 'no-supabase', users: [], copied: null, aliveServers: [] }; return lastStatus; }
  const say = (msg, color) => { try { log('mongo-migrate', msg, color || 'cyan'); } catch { console.log('[mongo-migrate]', msg); } };

  try {
    if (await metaGet(supabase, META_DONE)) {
      lastStatus = { state: 'done', users: [], copied: null, aliveServers: [] };
      return lastStatus;
    }
    const pending = await metaGet(supabase, META_PENDING);

    if (!pending) {
      // ── COPY (pehli dafa) ──────────────────────────────────────────
      const mdb = await mongoDb();
      const authRows = await mdb.collection('auth').find({}).toArray().catch(() => []);
      const settingsRows = await mdb.collection('settings').find({}).toArray().catch(() => []);
      const registryRows = await mdb.collection('registry').find({}).toArray().catch(() => []);
      const legacyRows = await mdb.collection('sessions').find({}).toArray().catch(() => []);

      // Kaun se numbers? Registry wale (home koi bhi ho) + creds wale
      const numbers = new Set();
      for (const d of registryRows) if (/^\d{8,15}$/.test(String(d._id))) numbers.add(String(d._id));
      for (const d of authRows) {
        const m = String(d._id).match(/^(\d{8,15})\|creds$/);
        if (m) numbers.add(m[1]);
      }
      // [CREDS-ONLY] env mode: sirf whitelist numbers + (creds-only ho to) sirf creds docs.
      // Dono env vars na hon to `only` null aur `credsOnly` false — neeche sab kuch pehle jaisa.
      const only = migrateOnlySet();
      const credsOnly = credsOnlyEnabled();
      const users = [...numbers].filter((n) => !only || only.has(normNum(n)));
      say(`MongoDB se mila: ${users.length} user(s), auth=${authRows.length} settings=${settingsRows.length} registry=${registryRows.length} legacy=${legacyRows.length}${credsOnly ? ' · CREDS-ONLY mode' : ''}${only ? ` · whitelist ${only.size} number(s)` : ''}`);
      // FIX 2026-12-15 (round 4): copy background me chalti hai — boot
      // nahi rukegi (restoreAll await nahi karta, adopt foran chalta hai).
      say('🔄 Migration background me shuru — boot nahi rukegi');

      let done = { auth: 0, settings: 0, registry: 0, legacy: 0 };
      const skipped = { auth: 0, settings: 0, registry: 0 };
      let skippedKeys = 0;   // [CREDS-ONLY] key docs jo copy hue hi nahi (Supabase call bhi nahi)
      const failed = [];

      for (const d of authRows) {
        try {
          // [CREDS-ONLY] gate — Supabase call se PEHLE: key doc ho ya number
          // whitelist me na ho to skip (findOne bhi nahi chalta).
          // skippedKeys sirf wo key docs jo whitelist se nahi ruke — sirf
          // creds-only ki wajah se ruke (warna whitelist wale bhi gin jate).
          if (!shouldCopyAuthDoc(d._id, only, credsOnly)) {
            if (credsOnly && !String(d._id).endsWith('|creds') && shouldCopyAuthDoc(d._id, only, false)) skippedKeys++;
            continue;
          }
          // FIX 2026-12-15 (round 4, NO-CLOBBER): jo doc Supabase me pehle
          // se hai, use SKIP karo — purane Mongo creds kabhi live v2 creds
          // ke upar nahi likhne chahiye (jo number v2 me dobara pair hua,
          // uske creds stale ho jate).
          const hasAuth = await supabase.col('auth').findOne({ _id: d._id }).catch(() => null);
          if (hasAuth) { skipped.auth++; continue; }
          const { _id, linked, ...rest } = d;
          const fields = { n: d.n, ...clean(rest) };
          // Creds doc: linked hona chahiye (nahi likha to v me '"account"' dekho);
          // key docs par linked field bilkul nahi (warna cleanup unhe creds samajh lega).
          if (String(_id).endsWith('|creds')) {
            fields.linked = linked !== undefined ? !!linked
              : (typeof d.v === 'string' && d.v.includes('"account"'));
          } else delete fields.linked;
          await supabase.col('auth').findOneAndUpdate({ _id }, { $set: fields }, { upsert: true });
          done.auth++;
          if (done.auth % 10000 === 0) say(`... ${done.auth}/${authRows.length} auth copy hue`);
        } catch (e) { failed.push(`auth ${_id}: ${e.message}`); }
      }
      for (const d of settingsRows) {
        try {
          if (!shouldCopyNumberDoc(d._id, only)) continue;   // [CREDS-ONLY] whitelist gate — Supabase call se pehle
          const hasSet = await supabase.col('settings').findOne({ _id: d._id }).catch(() => null);
          if (hasSet) { skipped.settings++; continue; }
          const { _id, _updatedAt, ...rest } = d;
          await supabase.col('settings').findOneAndUpdate({ _id }, { $set: clean(rest) }, { upsert: true });
          done.settings++;
        } catch (e) { failed.push(`settings ${_id}: ${e.message}`); }
      }
      for (const d of registryRows) {
        try {
          if (!shouldCopyNumberDoc(d._id, only)) continue;   // [CREDS-ONLY] whitelist gate — Supabase call se pehle
          // NO-CLOBBER: pehle se maujood number ko haath na lagao — uska
          // home/migrationPending waisa hi rahe (warna live v2 number
          // dobara pending ho jata).
          const hasReg = await supabase.col('registry').findOne({ _id: d._id }).catch(() => null);
          if (hasReg) { skipped.registry++; continue; }
          const { _id, ...rest } = d;
          const fields = clean(rest);
          // Ghar badlo: sab ka home ab srv1 (ye server). Lease saaf — koi
          // live lease nahi (purana process marega tab hi activate hoga).
          // migrationPending: true → adopt inhe skip karega jab tak purane
          // servers mar na jayein (neeche checkActivation dekho).
          fields.home = cfg.serverId;
          fields.server = null;
          fields.instance = null;
          fields.until = 0;
          fields.migrationPending = true;
          await supabase.col('registry').findOneAndUpdate({ _id }, { $set: fields }, { upsert: true });
          done.registry++;
        } catch (e) { failed.push(`registry ${_id}: ${e.message}`); }
      }
      // Purana sessions format → creds (sirf jab creds pehle se na hon)
      for (const d of legacyRows) {
        try {
          const number = String(d._id);
          if (!/^\d{8,15}$/.test(number)) continue;
          if (!shouldCopyNumberDoc(number, only)) continue;   // [CREDS-ONLY] whitelist gate — Supabase call se pehle
          const has = await supabase.col('auth').findOne({ _id: `${number}|creds` });
          if (has) continue;
          const creds = d.creds || '';
          const linked = typeof creds === 'string' && creds.includes('"account"');
          await supabase.col('auth').findOneAndUpdate(
            { _id: `${number}|creds` },
            { $set: { n: number, v: creds, linked, at: new Date().toISOString() } },
            { upsert: true },
          );
          done.legacy++;
        } catch (e) { failed.push(`legacy ${_id}: ${e.message}`); }
      }

      if (skipped.auth || skipped.settings || skipped.registry) say(`⏭️ Pehle se maujood the, skip hue (overwrite nahi hue): auth ${skipped.auth}, settings ${skipped.settings}, registry ${skipped.registry}.`, 'yellow');
      await metaSet(supabase, META_PENDING, { at: new Date().toISOString(), users, copied: done, skipped, failed: failed.slice(0, 20) });
      if (failed.length) say(`⚠️ ${failed.length} fail hue (un users ko dobara pair karna parega): ${failed.slice(0, 5).join(' | ')}`, 'yellow');
      say(`✅ COPY POORI: ${users.length} user(s) MongoDB se Supabase me aa gaye (auth ${done.auth}, settings ${done.settings}, registry ${done.registry})${credsOnly ? ` · CREDS-ONLY (key docs skip: ${skippedKeys})` : ''}${only ? ` · whitelist ${only.size} number(s)` : ''}.`, 'green');
      say(`⏸️ Users ABHI active NAHI hue — purane MongoDB servers abhi chal rahe hain. 👉 Un 4 Heroku apps ko DELETE ya STOP karo — phir bot khud users ko ${cfg.serverId} par ACTIVE kar lega.`, 'yellow');
      lastStatus = { state: 'pending', users, copied: done, aliveServers: [] };
      return lastStatus;
    }

    // Pehle se copy ho chuka — sirf status wapas do (activate adopt karega)
    lastStatus = { state: 'pending', users: pending.users || [], copied: pending.copied || null, aliveServers: [] };
    return lastStatus;
  } catch (e) {
    say(`❌ Migration error: ${e.message} — bot aise hi chalta rahega, MONGODB_URL rehne do aur dobara restart karo.`, 'red');
    lastStatus = { state: 'error', users: [], copied: null, aliveServers: [], error: e.message };
    return lastStatus;
  }
}

/**
 * Adopt se har cycle chalao (sirf jab pending ho). Purane servers mar gaye
 * hon to users ko ACTIVE karo: migrationPending hatao, home = srv1.
 * Returns: { state: 'waiting'|'activated'|'not-pending', users, aliveServers }
 */
async function checkActivation(supabase, log) {
  const say = (msg, color) => { try { log('mongo-migrate', msg, color || 'cyan'); } catch { console.log('[mongo-migrate]', msg); } };
  if (!enabled() || !supabase.enabled()) return { state: 'not-pending', users: [], aliveServers: [] };
  const pending = await metaGet(supabase, META_PENDING);
  if (!pending) return { state: 'not-pending', users: [], aliveServers: [] };
  const users = pending.users || [];

  let alive = [];
  try {
    const res = await aliveOldServers();
    alive = res.alive;
  } catch (e) {
    // Mongo se rabta nahi — andhere me activate mat karo (dual-socket ka khatra)
    say(`Mongo se rabta nahi (${e.message}) — activate ruk gaya, purane servers ka pata nahi.`, 'yellow');
    return { state: 'waiting', users, aliveServers: [] };
  }
  if (alive.length) {
    // Sirf tab log karo jab list badli ho (har minute shor nahi)
    const key = alive.join(',');
    if (lastStatus.aliveKey !== key) {
      lastStatus.aliveKey = key;
      say(`⏳ Purane servers abhi zinda hain (${alive.join(', ')}) — users ka intezar hai. Unhe DELETE/STOP karo.`, 'yellow');
    }
    lastStatus = { ...lastStatus, state: 'pending', users, aliveServers: alive };
    return { state: 'waiting', users, aliveServers: alive };
  }

  // Sab mar gaye — ACTIVE karo
  for (const n of users) {
    await supabase.col('registry').findOneAndUpdate(
      { _id: n }, { $set: { home: cfg.serverId, migrationPending: false } }, { upsert: false },
    ).catch(() => {});
  }
  await metaSet(supabase, META_DONE, { at: new Date().toISOString(), users });
  await metaDel(supabase, META_PENDING);
  await closeMongo();
  say(`🎉 MIGRATION POORI: ${users.length} user(s) ${cfg.serverId} par ACTIVE ho gaye. Ab MONGODB_URL Config Vars se nikaal do — migration dobara kabhi nahi chalegi.`, 'green');
  lastStatus = { state: 'done', users, copied: pending.copied || null, aliveServers: [] };
  return { state: 'activated', users, aliveServers: [] };
}

/** Dev ka force-activate (`.migrate activate`) — purane servers mare hue hain, ye dev ne confirm kiya. */
async function forceActivate(supabase, log) {
  const say = (msg, color) => { try { log('mongo-migrate', msg, color || 'cyan'); } catch { console.log('[mongo-migrate]', msg); } };
  const pending = await metaGet(supabase, META_PENDING);
  if (!pending) return { state: 'not-pending', users: [] };
  const users = pending.users || [];
  for (const n of users) {
    await supabase.col('registry').findOneAndUpdate(
      { _id: n }, { $set: { home: cfg.serverId, migrationPending: false } }, { upsert: false },
    ).catch(() => {});
  }
  await metaSet(supabase, META_DONE, { at: new Date().toISOString(), users, forced: true });
  await metaDel(supabase, META_PENDING);
  await closeMongo();
  say(`🎉 MIGRATION (force) POORI: ${users.length} user(s) ${cfg.serverId} par ACTIVE — dev ne confirm kiya ke purane servers band hain.`, 'green');
  lastStatus = { state: 'done', users, copied: pending.copied || null, aliveServers: [] };
  return { state: 'activated', users, aliveServers: [] };
}

module.exports = { enabled, status, migrateIfNeeded, checkActivation, forceActivate, META_DONE, META_PENDING, _setTestDb, _resetTest };
