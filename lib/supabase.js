'use strict';
// lib/supabase.js — safe.js + supabase.js (Postgres) + database.js + cluster.js + sessions.js (merging)
// AWAN MD v2 — Supabase ONLY. Is file me Supabase ka koi code, driver ya fallback nahi hai.
// Database: Supabase Postgres (DATABASE_URL, Transaction pooler port 6543).
// istemal: const { supabase, database, cluster, sessions, safe } = require('./supabase');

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
let firstDecryptSample = null;   // FIX 2026-12-13: pehli decrypt galti ki misaal (number/JID ke saath) —
// warna 5-min counter me sab nigal jata tha aur pata hi nahi chalta tha ke kaunsa number/JID fail ho raha hai.
function noteDecryptSample(line) {
  if (!firstDecryptSample && line) firstDecryptSample = String(line).slice(0, 300).replace(/\n/g, ' ');
}

/** pino ke liye stream: noise ginta hai, baqi stderr par */
const logStream = {
  write(line) {
    if (NOISE.test(line)) { ignored++; noteDecryptSample(line); return; }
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
      if (noisy) { ignored++; noteDecryptSample(typeof first === 'string' ? first : ''); return; }
      orig(...args);
    };
  }

  // Har 5 min me ek line: kitni decrypt galtiyan ignore hui + pehli ki misaal
  setInterval(() => {
    if (!ignored) return;
    console.log(chalk.gray(`[AWAN-MD] ℹ️ ${ignored} decrypt warning(s) ignore hue (normal — Baileys khud retry karta hai)`));
    if (firstDecryptSample) console.log(chalk.gray(`[AWAN-MD] ℹ️ pehli decrypt galti: ${firstDecryptSample}`));
    ignored = 0;
    firstDecryptSample = null;
  }, 5 * 60 * 1000).unref();

  process.on('unhandledRejection', (e) => {
    if (isDecryptError(e)) { ignored++; return; }
    console.error(chalk.red('[AWAN-MD] Unhandled rejection:'), e);
  });
  process.on('uncaughtException', (e) => {
    if (isDecryptError(e)) { ignored++; return; }
    // Asli crash: process band karo taake Heroku fresh start de. Pehle error nigal kar
    // bot aadha mara hua (zombie) chalta rehta tha aur replies ruk jate thay.
    // FIX 2026-12-13 ("Waiting for this message"): pehle 500ms me bina flush ke band hota tha —
    // us waqt ki signal keys kho jati thin. Ab pehle sessions.shutdown() (auth flush) karo, phir exit.
    console.error(chalk.red('[AWAN-MD] Uncaught exception — auth flush karke restart ke liye band ho raha hai:'), e);
    const hardExit = setTimeout(() => process.exit(1), 8000);
    hardExit.unref?.();
    (async () => {
      try { await module.exports.sessions?.shutdown?.(); } catch { /* theek hai */ }
      try { await module.exports.supabase?.close?.(); } catch { /* theek hai */ }
      clearTimeout(hardExit);
      process.exit(1);
    })();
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
// ─── lib/supabase.js (merged) ───
const __supabase = (() => {
  let __exports = {};
// lib/supabase.js — Supabase Postgres: har user ki POORI login (creds + signal keys)
//   + settings + lease + pairing record. Supabase ka koi code yahan nahi hai.
//
//   Tables (supabase-schema.sql):
//     auth     : creds aur saari signal keys (pre-keys, sessions, sender-keys …)  → redeploy / doosre server par bhi session SAHI rehta hai
//     registry : har number ka home server + lease + pairing record (lib/cluster.js)
//     servers  : har server ki heartbeat (lib/cluster.js) — 7 din purani khud mit jati hai
//     settings : har user ki settings (database.js) — kabhi khud nahi mitti
//     meta     : ek-baar markers (jaise migrateOld) — v2 me migration script alag se chalti hai
//     sessions : PURANA Supabase format — v2 me khaali stub (migrate script purane sessions ko
//       seedha naye `auth` format me likhta hai).
//     sentmsgs : bheje hue messages (retry/getMessage ke liye) — FIX 2026-12-13: ab ASLI table hai,
//       taake retry restart ke baad bhi kaam kare. Sirf proto (text/ID), media bytes kabhi nahi;
//       har number ke sirf aakhri ~500 messages (pruneSentMsgs).


const cfg = require('../config');
const chalk = require('chalk');
// ─── Supabase / Postgres backend (v2 ONLY) ───────────────────────────────
//   DATABASE_URL (Transaction pooler, port 6543) se pg Pool. Baaki file
//   (database / cluster / sessions) ko farq nahi parta — wohi col(...) API milti hai.
//   Tables (supabase-schema.sql): auth, settings, registry, servers, meta.
//   Har doc ka poora JSON `data`/`value` column me rehta hai, aur jin fields
//   par query hoti hai (linked, home, server, instance, until, state …)
//   un ke liye alag columns bhi hain.


let pool = null;                 // pg Pool (Supabase mode)
const pgMode = () => !!pool;

const pgUrl = () => cfg.databaseUrl || process.env.DATABASE_URL || '';

// ── Supabase filter matcher (JS me; SQL sirf _id / n / linked tak pushdown) ──
const isDateLike = (v) => v instanceof Date
  || (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:/.test(v) && !Number.isNaN(Date.parse(v)));
const cmpVal = (v) => {
  if (v instanceof Date) return v.getTime();
  if (isDateLike(v)) return Date.parse(v);
  return v;
};
const valEq = (a, b) => {
  if (a instanceof RegExp) return typeof b === 'string' && a.test(b);
  if (b === null || b === undefined) return a === null || a === undefined;
  if (isDateLike(a) || isDateLike(b) || a instanceof Date || b instanceof Date) return cmpVal(a) === cmpVal(b);
  return a === b;
};
function matchCond(docVal, cond) {
  if (cond instanceof RegExp) return typeof docVal === 'string' && cond.test(docVal);
  if (cond !== null && typeof cond === 'object' && !Array.isArray(cond) && !(cond instanceof Date)) {
    for (const [op, v] of Object.entries(cond)) {
      if (op === '$in') { if (!Array.isArray(v) || !v.some((x) => valEq(docVal, x))) return false; }
      else if (op === '$nin') { if (Array.isArray(v) && v.some((x) => valEq(docVal, x))) return false; }
      else if (op === '$lt') { if (!(cmpVal(docVal) < cmpVal(v))) return false; }
      else if (op === '$lte') { if (!(cmpVal(docVal) <= cmpVal(v))) return false; }
      else if (op === '$gt') { if (!(cmpVal(docVal) > cmpVal(v))) return false; }
      else if (op === '$gte') { if (!(cmpVal(docVal) >= cmpVal(v))) return false; }
      else if (op === '$exists') { const has = docVal !== undefined; if (!!v !== has) return false; }
      else if (op === '$ne') { if (valEq(docVal, v)) return false; }
      else return false;
    }
    return true;
  }
  return valEq(docVal, cond);
}
function matchDoc(doc, filter = {}) {
  for (const [k, cond] of Object.entries(filter)) {
    if (k === '$or') { if (!Array.isArray(cond) || !cond.some((f) => matchDoc(doc, f))) return false; }
    else if (k === '$and') { if (!Array.isArray(cond) || !cond.every((f) => matchDoc(doc, f))) return false; }
    else if (!matchCond(doc[k], cond)) return false;
  }
  return true;
}
const applyUpdate = (doc, update = {}) => {
  const out = { ...doc };
  if (update.$set) for (const [k, v] of Object.entries(update.$set)) out[k] = v;
  if (update.$unset) for (const k of Object.keys(update.$unset)) delete out[k];
  return out;
};

// ── Row <-> doc mapping ──────────────────────────────────────────────────────
// FIX 2026-12-13 ("Waiting for this message"): sentmsgs ab ASLI table hai (pehle khaali stub thi).
// Bheje hue messages yahan likhe jate hain taake Baileys retry (getMessage) RESTART ke baad bhi kaam kare.
const PG_TABLES = { auth: 'auth', settings: 'settings', registry: 'registry', servers: 'servers', meta: 'meta', sentmsgs: 'sentmsgs', cache: 'cache' };
const REG_COLS = ['home', 'server', 'instance', 'until', 'state', 'lastOpenAt', 'lastCodeAt', 'failRounds', 'conflicts'];
const SRV_COLS = ['url', 'lastSeen', 'startedAt', 'usersCount', 'usersLimit', 'stoppingAt'];
const toDbDate = (v) => (v === undefined || v === null ? null : (v instanceof Date ? v : new Date(v)));
const toMs = (v) => (v === undefined || v === null ? null : (typeof v === 'number' ? v : new Date(v).getTime()));

function docToRow(name, doc) {
  const id = doc._id;
  if (name === 'auth') {
    const { _id, linked, ...rest } = doc;
    // FIX 2026-12-12: auth.linked column NOT NULL hai — NULL bhejne par
    // "null value in column linked violates not-null constraint" se har
    // key-doc write fail hoti thi (auth save retry loop). Is liye key docs
    // (jin me linked field nahi) ko linked=false bhejo, kabhi NULL nahi.
    // Creds vs keys ka farq parhne par '|creds' suffix se hota hai (rowToDoc).
    return { id, cols: { linked: linked === undefined ? false : !!linked }, data: rest };
  }
  if (name === 'settings') {
    const { _id, ...rest } = doc;
    return { id, cols: {}, data: rest };
  }
  if (name === 'cache') {
    // doc: { _id: "<number>|<kind>|<key>", data: {...}, expires_at: Date }
    return { id, cols: { expires_at: toDbDate(doc.expires_at) }, data: doc.data || {} };
  }
  if (name === 'sentmsgs') {
    // doc: { _id: messageId, n: number, jid, msg: proto (media bytes nahi), at }
    // n/jid data me bhi hain taake whereFor ka n-pushdown (data->>'n') kaam kare.
    return {
      id,
      cols: { number: doc.n ?? null, jid: doc.jid ?? null, created_at: toDbDate(doc.at) },
      data: { n: doc.n, jid: doc.jid, msg: doc.msg, at: doc.at },
    };
  }
  if (name === 'registry') {
    const data = {};
    for (const [k, v] of Object.entries(doc)) if (k !== '_id' && !REG_COLS.includes(k)) data[k] = v;
    return {
      id,
      cols: {
        home: doc.home ?? null, server: doc.server ?? null, instance: doc.instance ?? null,
        until: toMs(doc.until), state: doc.state ?? null,
        last_open_at: toDbDate(doc.lastOpenAt), last_code_at: toDbDate(doc.lastCodeAt),
        fail_rounds: doc.failRounds ?? 0, conflicts: doc.conflicts ?? 0,
      },
      data,
    };
  }
  if (name === 'servers') {
    const data = {};
    for (const [k, v] of Object.entries(doc)) {
      if (k === '_id' || SRV_COLS.includes(k) || k === 'count' || k === 'limit') continue;
      data[k] = v;
    }
    return {
      id,
      cols: {
        url: doc.url ?? null, last_seen: toDbDate(doc.lastSeen), started_at: toDbDate(doc.startedAt),
        users_count: doc.count ?? doc.usersCount ?? 0, users_limit: doc.limit ?? doc.usersLimit ?? 0,
        stopping_at: toDbDate(doc.stoppingAt),
      },
      data,
    };
  }
  // meta
  const { _id, ...rest } = doc;
  return { id, cols: {}, data: rest, valueCol: true };
}

function rowToDoc(name, row) {
  if (!row) return null;
  const data = row.data || row.value || {};
  if (name === 'auth') {
    const d = { _id: row.id, ...data };
    // Sirf creds docs ('<number>|creds') par linked field hoti hai; key docs
    // par linked=false sirf column ki NOT NULL shart ke liye hai, doc me
    // nahi aani chahiye — warna { linked: { $exists: true } } key docs ko
    // bhi creds samajh lega aur cleanup/listLinked bigar jayega.
    if (row.id.endsWith('|creds')) d.linked = !!row.linked;
    else delete d.linked;
    return d;
  }
  if (name === 'settings') return { _id: row.id, ...data };
  if (name === 'cache') return { _id: row.id, data: row.data || {}, expires_at: row.expires_at };
  if (name === 'sentmsgs') {
    return { _id: row.id, n: row.number ?? data.n, jid: row.jid ?? data.jid, msg: data.msg, at: row.created_at ?? data.at };
  }
  if (name === 'registry') {
    return {
      _id: row.id, ...data,
      home: row.home ?? data.home, server: row.server ?? data.server,
      instance: row.instance ?? data.instance,
      until: row.until !== null && row.until !== undefined ? Number(row.until) : data.until,
      state: row.state ?? data.state,
      lastOpenAt: row.last_open_at ?? data.lastOpenAt,
      lastCodeAt: row.last_code_at ?? data.lastCodeAt,
      failRounds: row.fail_rounds ?? data.failRounds ?? 0,
      conflicts: row.conflicts ?? data.conflicts ?? 0,
    };
  }
  if (name === 'servers') {
    return {
      _id: row.id, ...data,
      url: row.url ?? data.url,
      lastSeen: row.last_seen ?? data.lastSeen,
      startedAt: row.started_at ?? data.startedAt,
      count: row.users_count ?? data.count ?? 0,
      limit: row.users_limit ?? data.limit ?? 0,
      stoppingAt: row.stopping_at ?? data.stoppingAt,
    };
  }
  return { _id: row.id, ...data };   // meta
}

// SQL pushdown: sirf _id / n / linked par WHERE, baaki JS matcher sambhalta hai
function whereFor(name, filter = {}) {
  const conds = [];
  const params = [];
  const push = (sql, v) => { params.push(v); conds.push(`${sql} $${params.length}`); };
  if (filter._id !== undefined && typeof filter._id === 'string') push('id =', filter._id);
  else if (filter._id && typeof filter._id === 'object' && Array.isArray(filter._id.$in)) {
    params.push(filter._id.$in); conds.push(`id = ANY($${params.length})`);
  }
  if (filter.n !== undefined && typeof filter.n === 'string') push("data->>'n' =", filter.n);
  else if (filter.n && typeof filter.n === 'object' && Array.isArray(filter.n.$in)) {
    params.push(filter.n.$in); conds.push(`data->>'n' = ANY($${params.length})`);
  }
  if (typeof filter.linked === 'boolean') push('linked =', filter.linked);
  return { sql: conds.length ? `WHERE ${conds.join(' AND ')}` : '', params };
}

async function pgQuery(text, params = []) {
  return pool.query(text, params);
}

async function pgRows(name, filter = {}, client = null) {
  const table = PG_TABLES[name];
  const { sql, params } = whereFor(name, filter);
  const q = client || pool;
  const res = await q.query(`SELECT * FROM ${table} ${sql}`, params);
  return res.rows.map((r) => rowToDoc(name, r)).filter((d) => matchDoc(d, filter));
}

async function pgUpsert(name, doc, client = null) {
  const table = PG_TABLES[name];
  const { id, cols, data, valueCol } = docToRow(name, doc);
  const q = client || pool;
  if (name === 'auth') {
    await q.query(
      `INSERT INTO auth (id, data, linked) VALUES ($1, $2::jsonb, $3)
       ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, linked = EXCLUDED.linked, updated_at = now()`,
      [id, JSON.stringify(data), cols.linked],
    );
  } else if (name === 'settings') {
    await q.query(
      `INSERT INTO settings (id, data) VALUES ($1, $2::jsonb)
       ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`,
      [id, JSON.stringify(data)],
    );
  } else if (name === 'cache') {
    await q.query(
      `INSERT INTO cache (id, data, expires_at) VALUES ($1, $2::jsonb, $3)
       ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, expires_at = EXCLUDED.expires_at, updated_at = now()`,
      [id, JSON.stringify(data), cols.expires_at || null],
    );
  } else if (name === 'sentmsgs') {
    await q.query(
      `INSERT INTO sentmsgs (id, number, jid, data, created_at) VALUES ($1, $2, $3, $4::jsonb, $5)
       ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`,
      [id, cols.number, cols.jid, JSON.stringify(data), cols.created_at || new Date()],
    );
  } else if (name === 'registry') {
    await q.query(
      `INSERT INTO registry (id, home, server, instance, until, state, last_open_at, last_code_at, fail_rounds, conflicts, data)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb)
       ON CONFLICT (id) DO UPDATE SET home=EXCLUDED.home, server=EXCLUDED.server, instance=EXCLUDED.instance,
         until=EXCLUDED.until, state=EXCLUDED.state, last_open_at=EXCLUDED.last_open_at,
         last_code_at=EXCLUDED.last_code_at, fail_rounds=EXCLUDED.fail_rounds, conflicts=EXCLUDED.conflicts,
         data=EXCLUDED.data, updated_at=now()`,
      [id, cols.home, cols.server, cols.instance, cols.until, cols.state, cols.last_open_at, cols.last_code_at, cols.fail_rounds, cols.conflicts, JSON.stringify(data)],
    );
  } else if (name === 'servers') {
    await q.query(
      `INSERT INTO servers (id, url, last_seen, started_at, users_count, users_limit, stopping_at, data)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb)
       ON CONFLICT (id) DO UPDATE SET url=EXCLUDED.url, last_seen=EXCLUDED.last_seen, started_at=EXCLUDED.started_at,
         users_count=EXCLUDED.users_count, users_limit=EXCLUDED.users_limit, stopping_at=EXCLUDED.stopping_at,
         data=EXCLUDED.data, updated_at=now()`,
      [id, cols.url, cols.last_seen, cols.started_at, cols.users_count, cols.users_limit, cols.stopping_at, JSON.stringify(data)],
    );
  } else if (valueCol) {
    await q.query(
      `INSERT INTO meta (id, value) VALUES ($1, $2::jsonb)
       ON CONFLICT (id) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [id, JSON.stringify(data)],
    );
  }
  return doc;
}

async function pgDelete(name, filter, many, client = null) {
  const docs = await pgRows(name, filter, client);
  const table = PG_TABLES[name];
  const q = client || pool;
  const targets = many ? docs : docs.slice(0, 1);
  for (const d of targets) await q.query(`DELETE FROM ${table} WHERE id = $1`, [d._id]);
  return { deletedCount: targets.length };
}

// Supabase jaisi collection (sirf wohi methods jo bot use karta hai)
function pgCol(name) {
  if (!PG_TABLES[name]) {
    // sessions (purana format) — v2 me khaali stub (sentmsgs ab asli table hai, FIX 2026-12-13)
    const empty = { toArray: async () => [], [Symbol.asyncIterator]: async function* () {} };
    return {
      findOne: async () => null,
      find: () => empty,
      findOneAndUpdate: async () => null,
      updateOne: async () => ({ matchedCount: 0, modifiedCount: 0 }),
      updateMany: async () => ({ matchedCount: 0, modifiedCount: 0 }),
      deleteOne: async () => ({ deletedCount: 0 }),
      deleteMany: async () => ({ deletedCount: 0 }),
      replaceOne: async () => ({ matchedCount: 0, modifiedCount: 0 }),
      bulkWrite: async () => ({ ok: 1 }),
      distinct: async () => [],
      createIndex: async () => {},
      countDocuments: async () => 0,
    };
  }
  const cursor = (docs) => ({
    toArray: async () => docs,
    [Symbol.asyncIterator]: async function* () { for (const d of docs) yield d; },
  });
  return {
    async findOne(filter = {}) {
      const docs = await pgRows(name, filter);
      return docs[0] || null;
    },
    find(filter = {}) {
      const p = pgRows(name, filter);
      return {
        toArray: () => p,
        [Symbol.asyncIterator]: async function* () { for (const d of await p) yield d; },
      };
    },
    // Lease ke liye atomic hona lazmi hai: advisory lock + row lock, ek transaction me
    async findOneAndUpdate(filter = {}, update = {}, opts = {}) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const lockKey = filter._id && typeof filter._id === 'string'
          ? `${name}:${filter._id}` : `${name}:*`;
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [lockKey]);
        const docs = await pgRows(name, filter, client);
        const before = docs[0] || null;
        let after = before;
        if (before) {
          after = applyUpdate(before, update);
          await pgUpsert(name, after, client);
        } else if (opts.upsert) {
          const base = { _id: typeof filter._id === 'string' ? filter._id : undefined };
          after = applyUpdate(base, update);
          if (!after._id) throw new Error('findOneAndUpdate upsert: _id nahi mila');
          await pgUpsert(name, after, client);
        }
        await client.query('COMMIT');
        return opts.returnDocument === 'before' ? before : after;
      } catch (e) {
        try { await client.query('ROLLBACK'); } catch { /* theek hai */ }
        throw e;
      } finally {
        client.release();
      }
    },
    async updateOne(filter = {}, update = {}, opts = {}) {
      const docs = await pgRows(name, filter);
      if (docs.length) {
        await pgUpsert(name, applyUpdate(docs[0], update));
        return { matchedCount: 1, modifiedCount: 1 };
      }
      if (opts.upsert) {
        const base = { _id: typeof filter._id === 'string' ? filter._id : undefined };
        if (!base._id) return { matchedCount: 0, modifiedCount: 0 };
        await pgUpsert(name, applyUpdate(base, update));
        return { matchedCount: 0, modifiedCount: 0, upsertedCount: 1, upsertedId: base._id };
      }
      return { matchedCount: 0, modifiedCount: 0 };
    },
    async updateMany(filter = {}, update = {}) {
      const docs = await pgRows(name, filter);
      for (const d of docs) await pgUpsert(name, applyUpdate(d, update));
      return { matchedCount: docs.length, modifiedCount: docs.length };
    },
    async deleteOne(filter = {}) { return pgDelete(name, filter, false); },
    async deleteMany(filter = {}) { return pgDelete(name, filter, true); },
    async replaceOne(filter = {}, doc = {}, opts = {}) {
      const docs = await pgRows(name, filter);
      if (docs.length) {
        await pgUpsert(name, { ...doc, _id: docs[0]._id });
        return { matchedCount: 1, modifiedCount: 1 };
      }
      if (opts.upsert) {
        await pgUpsert(name, { ...doc, _id: doc._id || filter._id });
        return { matchedCount: 0, modifiedCount: 0, upsertedCount: 1 };
      }
      return { matchedCount: 0, modifiedCount: 0 };
    },
    async bulkWrite(ops = []) {
      for (const op of ops) {
        if (op.updateOne) await this.updateOne(op.updateOne.filter, op.updateOne.update, op.updateOne);
        else if (op.deleteOne) await this.deleteOne(op.deleteOne.filter);
        else if (op.replaceOne) await this.replaceOne(op.replaceOne.filter, op.replaceOne.replacement, op.replaceOne);
      }
      return { ok: 1 };
    },
    async distinct(field) {
      const table = PG_TABLES[name];
      if (field === 'n') {
        const res = await pgQuery(`SELECT DISTINCT data->>'n' AS v FROM ${table} WHERE data->>'n' IS NOT NULL`);
        return res.rows.map((r) => r.v);
      }
      const res = await pgQuery(`SELECT DISTINCT data->>$1 AS v FROM ${table} WHERE data ? $1`, [field]);
      return res.rows.map((r) => r.v).filter((v) => v !== null && v !== undefined);
    },
    async createIndex() { /* schema SQL me indexes hain */ },
    async countDocuments(filter = {}) { return (await pgRows(name, filter)).length; },
  };
}

const enabled = () => !!pool;

// ── FIX 2026-12-13 (auto-DDL): Mongo jaisa setup — sirf DATABASE_URL do, baaki bot khud kare ──
// Bot connect() par pehle saari tables khud bana leta hai (CREATE TABLE IF NOT EXISTS).
// Is ke baad user ko Supabase dashboard khol kar SQL chalane ki KABHI zaroorat nahi —
// nayi table aaye to bhi yahin list me add hogi, bot khud bana lega. Definitions
// supabase-schema.sql / supabase-schema-additions.sql wali hi hain (auth.linked
// NOT NULL DEFAULT false samet). Idempotent: har boot par safe, kabhi DROP/ALTER nahi.
const SCHEMA_DDL = [
  { table: 'auth', sql: `create table if not exists auth (id text primary key, data jsonb not null default '{}'::jsonb, linked boolean not null default false, updated_at timestamptz not null default now())` },
  { table: 'auth', sql: `create index if not exists auth_linked_idx on auth (linked)` },
  { table: 'settings', sql: `create table if not exists settings (id text primary key, data jsonb not null default '{}'::jsonb, updated_at timestamptz not null default now())` },
  { table: 'registry', sql: `create table if not exists registry (id text primary key, home text, server text, instance text, until bigint, state text, last_open_at timestamptz, last_code_at timestamptz, fail_rounds integer not null default 0, conflicts integer not null default 0, data jsonb not null default '{}'::jsonb, updated_at timestamptz not null default now())` },
  { table: 'registry', sql: `create index if not exists registry_home_idx on registry (home)` },
  { table: 'servers', sql: `create table if not exists servers (id text primary key, url text, last_seen timestamptz, started_at timestamptz, users_count integer not null default 0, users_limit integer, stopping_at timestamptz, data jsonb not null default '{}'::jsonb, updated_at timestamptz not null default now())` },
  { table: 'meta', sql: `create table if not exists meta (id text primary key, value jsonb not null default '{}'::jsonb, updated_at timestamptz not null default now())` },
  { table: 'sentmsgs', sql: `create table if not exists sentmsgs (id text primary key, number text not null, jid text not null, data jsonb not null default '{}'::jsonb, created_at timestamptz not null default now(), updated_at timestamptz not null default now())` },
  { table: 'sentmsgs', sql: `create index if not exists sentmsgs_number_created_idx on sentmsgs (number, created_at desc)` },
  { table: 'sentmsgs', sql: `create index if not exists sentmsgs_jid_idx on sentmsgs (jid)` },
  { table: 'cache', sql: `create table if not exists cache (id text primary key, data jsonb not null default '{}'::jsonb, expires_at timestamptz, created_at timestamptz not null default now(), updated_at timestamptz not null default now())` },
  { table: 'cache', sql: `create index if not exists cache_expires_idx on cache (expires_at)` },
];
async function ensureTables() {
  if (!pool) return [];
  const failed = [];
  for (const { table, sql } of SCHEMA_DDL) {
    try { await pool.query(sql); }
    catch (e) {
      failed.push(table);
      // Zor se batao ke KAUNSI table nahi bani (DDL permission ya koi aur wajah) — khamoshi se aage mat badho.
      console.error(chalk.red(`[AWAN-MD] ❌ Supabase table "${table}" nahi ban saki (auto-DDL fail): ${e.message} — is table ke baghair bot theek nahi chalega; Supabase dashboard → SQL Editor me schema SQL chalao.`));
    }
  }
  if (!failed.length) console.log('[AWAN-MD] 🟢 Supabase tables ready (auth, settings, registry, servers, meta, sentmsgs, cache)');
  return failed;
}

async function connect() {
  // Sirf Supabase Postgres: DATABASE_URL (Transaction pooler, port 6543) lazmi hai.
  const pg = pgUrl();
  if (!pg) throw new Error('DATABASE_URL nahi hai — Supabase (Postgres) connect nahi hoga. Heroku Config Vars me DATABASE_URL (Transaction pooler, port 6543) daalo.');
  if (/^https?:\/\//.test(pg)) throw new Error('DATABASE_URL me https link hai (SUPABASE_URL) — postgres:// wali Transaction connection string chahiye.');
  const { Pool } = require('pg');
  pool = new Pool({
    connectionString: pg,
    ssl: { rejectUnauthorized: false },
    max: 10,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000,
  });
  await pool.query('SELECT 1');
  console.log('[AWAN-MD] 🟢 Supabase (Postgres) connected');
  // Tables khud banao — user ko SQL Editor kholne ki zaroorat nahi (auto-DDL, upar dekho).
  await ensureTables();
  return pool;
}

const col = (name) => {
  if (!pool) throw new Error('Supabase connect nahi hua — pehle connect() chalao (DATABASE_URL check karo)');
  return pgCol(name);
};

async function close() {
  try { await pool?.end(); } catch { /* theek hai */ }
  pool = null;
}

// ─── Linked numbers ──────────────────────────────────────────────────────────
// Sirf WOHI number jo sach me WhatsApp se link hain (creds.me maujood). Adhoori pairing wale yahan nahi aate.
async function listLinked() {
  if (!pool) return [];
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
  if (!pool) return;
  await Promise.all([
    col('auth').deleteMany({ n: number }),
    col('sessions').deleteOne({ _id: number }),
    col('sentmsgs').deleteMany({ n: number }),   // FIX 2026-12-13: sentmsgs ids ab bare message ids hain (number: prefix nahi)
  ]);
}

// Adhoori pairing ka kachra (linked nahi hue, 1 ghante se purane) saaf
async function cleanupUnlinked(maxAgeMs = 60 * 60 * 1000) {
  if (!pool) return 0;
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
  if (!pool) return { keys: 0, registry: 0 };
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

// FIX 2026-12-13 ("Waiting for this message"): har number ke sentmsgs me sirf aakhri ~500
// messages rakho — ek hi SQL se purane delete (row-by-row nahi). connection.js har 100 writes
// par bulata hai; delete fail ho to agle prune par phir koshish hogi.
async function pruneSentMsgs(number, keep = 500) {
  if (!pool || !number) return 0;
  try {
    const res = await pgQuery(
      `DELETE FROM sentmsgs WHERE number = $1 AND id NOT IN
         (SELECT id FROM sentmsgs WHERE number = $1 ORDER BY created_at DESC LIMIT $2)`,
      [number, keep],
    );
    return res.rowCount || 0;
  } catch { return 0; }
}

// FIX 2026-12-13 (cache survive restart): `cache` table ke seedhe helpers —
// view-once media (6h), anti-delete entries (6h) aur inbound message cache (24h)
// restart ke baad bhi Supabase se milte hain. Likhte waqt expires_at set hoti hai;
// parhte waqt expired row kabhi nahi milti. Sab fire-and-forget istemal ke liye hain.
async function cachePut(id, data, expiresAt) {
  if (!pool || !id) return null;
  try { return await pgUpsert('cache', { _id: id, data: data || {}, expires_at: expiresAt || null }); }
  catch { return null; }
}
async function cacheGet(id) {
  if (!pool || !id) return null;
  try {
    const doc = await col('cache').findOne({ _id: id });
    if (!doc) return null;
    if (doc.expires_at && new Date(doc.expires_at).getTime() <= Date.now()) return null;
    return doc;
  } catch { return null; }
}
async function cacheDel(id) {
  if (!pool || !id) return 0;
  try { return (await col('cache').deleteOne({ _id: id })).deletedCount || 0; }
  catch { return 0; }
}

// FIX 2026-12-13 (cache survive restart): janitor (har ghante) se — purani cache rows
// (expires_at guzar gayi) aur 24 ghante se purane sentmsgs delete. TTLs: cache 6h/24h
// (likhte waqt expires_at set hoti hai), sentmsgs 24h.
async function pruneCache() {
  if (!pool) return 0;
  let n = 0;
  try { n += (await pgQuery(`DELETE FROM cache WHERE expires_at IS NOT NULL AND expires_at < now()`)).rowCount || 0; } catch { /* agli baar */ }
  try { n += (await pgQuery(`DELETE FROM sentmsgs WHERE created_at < now() - interval '24 hours'`)).rowCount || 0; } catch { /* agli baar */ }
  return n;
}

// ─── Purane API (kuch plugins/scripts ke liye) ───────────────────────────────
const deleteCreds = wipeAuth;
const listNumbers = listLinked;

// 30 din se disconnected/inactive session + config + group settings sab saaf (chalta bot kabhi nahi katega:
// skip me chal rahe numbers hain, aur zinda lease wala bhi nahi katega)
async function cleanupExpired(skip = new Set(), maxAgeMs = 30 * 24 * 60 * 60 * 1000) {
  if (!pool) return 0;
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

__exports = { connect, close, enabled, col, listLinked, listNumbers, wipeAuth, deleteCreds, cleanupUnlinked, cleanupOrphans, cleanupExpired, pruneSentMsgs, pruneCache, cachePut, cacheGet, cacheDel, ensureTables, SCHEMA_DDL };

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
//   Supabase mode : "settings" collection, har number ka apna document  (redeploy ke baad bhi bacha rehta hai)
//   File mode    : data/store.json                                      (Supabase na ho tab; disk bachi ho to hi bachta hai)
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

let collection = null;                 // Supabase collection
const cache = new Map();               // id → { saved, timer, loaded, dirty }
let fileData = null;                   // file mode: { id: saved }

const useSupabase = (col) => { collection = col; };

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
  // auth keys Supabase me likhne se PEHLE process band kar deta tha → restart ke baad Bad MAC / slow reply)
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

__exports = { load, scope, useSupabase, flushAll, onFlush, clearGroups };

  return __exports;
})();
// ─── lib/cluster.js (merged) ───
const __cluster = (() => {
  let __exports = {};
// lib/cluster.js — multi-server ka dimagh (100 tak servers, har server par 30-50 users)
//
//   Supabase collections (bot khud banata, update aur saaf karta hai — haath se kuch nahi karna):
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
//     3. Home server 10 min se band → koi doosra zinda server us number ko MEHMAN (guest) bana kar chala leta hai
//        (LIMIT ke saath — GUEST_LIMIT, zyada se zyada 25% slots). Restart/deploy 2-5 min ka hota hai, is liye
//        10 min se pehle koi doosra server users NA uthaye. Home wapas aaye (aur 1 min se theek chal raha ho)
//        → mehman server number wapas kar deta hai.
//     4. Home server 24 ghante se gayab (delete ho gaya) → jo server chala raha hai wahi naya home ban jata hai.


const os     = require('os');
const crypto = require('crypto');
const chalk  = require('chalk');
const cfg    = require('../config');
const supabase = __supabase;

const SERVER_ID     = cfg.serverId;
const INSTANCE      = `${SERVER_ID}:${os.hostname()}:${process.pid}:${crypto.randomBytes(3).toString('hex')}`;
const LEASE_TTL_MS  = 40 * 1000;
const BEAT_MS       = 10 * 1000;
const ALIVE_MS      = 45 * 1000;              // itni der se dhadkan nahi → server band samjho
const FAILOVER_MS   = (Number(process.env.FAILOVER_SECONDS) || 600) * 1000;   // home itni der band → mehman server utha le (10 min: Heroku deploy/restart 2-5 min ka hota hai — itni der me doosra server users NA uthaye; sach me mara server 10 min baad hi mehman bane)
const WARMUP_MS     = 60 * 1000;              // home wapas aaye to itni der theek chale, phir handback
const REHOME_MS     = 24 * 60 * 60 * 1000;    // home itni der gayab → naya home
const startedAt     = Date.now();

const held = new Map();                       // number → aakhri kamyab renew
let timer  = null;
let onLost = () => {};
let selfUrl = cfg.publicUrl || '';
let countFn = () => held.size;
let dupWarnAt = 0;

const reg  = () => supabase.col('registry');
const srvs = () => supabase.col('servers');
const on   = () => supabase.enabled();

// ─── Lease ───────────────────────────────────────────────────────────────────
/** Lease lo. home diya to yeh server is number ka pakka ghar ban jata hai. */
async function acquire(number, { home } = {}) {
  if (!on()) return true;
  const now = Date.now();
  const set = { instance: INSTANCE, server: SERVER_ID, until: now + LEASE_TTL_MS, heldAt: new Date(), at: new Date() };
  if (home) set.home = home;
  try {
    const doc = await reg().findOneAndUpdate(
      // FIX 2026-12-14 (restart par apne users pehchano): lease usi SERVER_ID
      // ki ho to foran wapas lo — ye mere purane process ki lease hai (wo mar
      // chuka hai; naya process usi app ka hai). Doosre server ki zinda lease
      // phir bhi chhoo nahi sakte (until khatm hone tak). Agar do processes
      // ka SERVER_ID ek hi ho (ghalat config), to lease + onLost larai
      // suljha lete hain — haarne wala socket chhor deta hai.
      { _id: number, $or: [{ instance: INSTANCE }, { until: { $lt: now } }, { until: null }, { server: SERVER_ID }] },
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
  await reg().updateOne({ _id: number, instance: INSTANCE }, { $set: { until: 0, instance: null, lastAliveAt: new Date() } }).catch(() => {});
}

async function releaseAll() {
  const list = [...held.keys()];
  held.clear();
  if (!on() || !list.length) return;
  await reg().updateMany({ _id: { $in: list }, instance: INSTANCE }, { $set: { until: 0, instance: null, lastAliveAt: new Date() } }).catch(() => {});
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
    { $set: { ...patch, until: 0, instance: null, failRounds: 0, conflicts: 0, at: new Date() }, $unset: { home: '', server: '', lastOpenAt: '', lastAliveAt: '' } },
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
  // FIX 2026-12-14: zinda lease sirf tab 'skip' jab wo kisi DOOSRE server ki
  // ho. Apne hi SERVER_ID ki lease (purane process ki) ho to 'mine' — restart
  // par apne users foran wapas lo, 40s lease khatm hone ka intezar mat karo
  // (warna boot par "0 user" dikhta hai aur ek minute baad wahi users
  // "+N naye" ban kar aate hain).
  if (doc?.instance && doc.instance !== INSTANCE && doc.until > now) {
    if (doc.server === SERVER_ID) return 'mine';
    // FIX 2026-12-14 raat (auto-connect): lease rakhne wala server mara hua
    // ho (heartbeat 45s se nahi) to lease bekar hai — usay ignore karo aur
    // neeche home logic se faisla karo. Row hi na mile to 'skip' (safe).
    // Zinda server ki lease phir bhi 'skip' — dual-socket ka khatra nahi.
    const owner = list.get(doc.server);
    if (owner && !owner.alive) { /* dead owner — neeche home logic */ }
    else return 'skip';   // kahin aur zinda chal raha hai
  }
  const home = doc?.home;
  if (!home || home === SERVER_ID) return 'mine';
  const s = list.get(home);
  if (now - startedAt < FAILOVER_MS && s?.alive) return s.limit && s.count >= s.limit ? 'guest' : 'skip';   // boot par zinda home ko waqt do
  if (s?.alive) {
    if (s.limit && s.count >= s.limit) return 'guest';
    // Home zinda hai lekin ye number 10 min se kisi server ke paas nahi (lease khatm) —
    // matlab home use chala nahi raha. Mehman ban kar utha lo, home theek ho to handback ho jayega.
    // FIX 2026-12-13: pehle 5 min tha — Supabase slow ho to home zinda hote hue bhi mehman
    // uthata tha aur do live sockets (dual-socket window) ban jate thay. Ab 10 min + home ki
    // heartbeat taaza honi chahiye (s.alive = lastSeen 45s ke andar) — warna 'skip'.
    if (doc?.until && now - doc.until > 10 * 60 * 1000) return 'guest';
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
    await reg().updateMany({ _id: { $in: list }, instance: INSTANCE }, { $set: { until: now + LEASE_TTL_MS, lastAliveAt: new Date(now) } });
    const still = new Set((await reg().find({ _id: { $in: list }, instance: INSTANCE }, { projection: { _id: 1 } }).toArray()).map((d) => d._id));
    for (const n of list) {
      if (still.has(n)) held.set(n, now);
      else { held.delete(n); onLost(n, 'lease kisi aur server ne le li'); }
    }
  } catch {
    // Supabase se baat nahi ho rahi: TTL khatam hone se pehle khud ruk jao (warna do server ek number chalayenge)
    for (const [n, ok] of [...held]) {
      if (now - ok > LEASE_TTL_MS - 10000) { held.delete(n); onLost(n, 'Supabase se rabta nahi — lease nahi bacha sakte'); }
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
  // lastSeen NAHI badalte: doosre servers 10 min (FAILOVER_MS) tak intezar karte hain (restart/deploy me itna waqt nahi lagta), numbers idhar-udhar nahi bhagte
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
module.exports = { safe: __safe, supabase: __supabase, database: __database, cluster: __cluster };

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
//   3. Device unlink (401), banned (403), device mismatch (411) → session + keys Supabase se bhi saaf, koi reconnect nahi.
//   4. Session kisi aur bot/jagah par khula (440) 3 baar → DB se saaf (warna har restart par larai).
//   5. Reconnect: 5 koshishein (backoff), phir 10 min break. 3 rounds fail + 6 ghante se kabhi open nahi hua
//      → mara hua session, DB se khud saaf (har restart par bekar 5 koshishein band).
//   6. Pairing code SIRF website par user ke number likhne par. Boot / retry / reconnect par kabhi nahi.


const fs    = require('fs');
const path  = require('path');
const chalk = require('chalk');
const { DisconnectReason, jidNormalizedUser } = require('wahab-baileys');

const cfg        = require('../config');
const supabase = __supabase;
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
const ADOPT_EVERY_MS   = 60 * 1000;   // pehle 15s tha: har server har 15s saare users Supabase se scan karta tha
const HEAL_EVERY_MS    = 15 * 1000;   // mara socket 15s me dobara connect (adopt ka 60s intezar nahi)
const GUEST_LIMIT      = Math.max(0, Number(process.env.GUEST_LIMIT) || Math.max(5, Math.floor(cfg.maxSessions * 0.25)));  // FIX 2026-12-14: ek server kitne doosre server ke users mehman bana sakta hai (default 30 slots par 7) — apne users pehle, mehman sirf itne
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
const pairLocal = new Map();     // Supabase na ho to pairing record yahan

// WELCOME duplicate guard — FIX 2026-12-14 (welcome kabhi nahi aata tha):
// Pehle welcome sirf `sock.__welcome` flag par tha — wo flag freshPairing wale
// sock par set hota tha, lekin link complete hone par ya to socket dobara open
// hi nahi hota (koi onOpen nahi aata), ya 515 restart par NAYA sock banta hai
// jis par flag nahi hota. Dono haalaton me welcome KABHI nahi aata tha.
// Ab welcome LINK COMPLETE hone par bhejta hai: pairing is boot me issue hui
// (pairingIssuedThisBoot) + creds ab linked hain (me + account). Har nayi
// pairing ka token alag hota hai (lastCodeAt), is liye har link (naya ya
// dobara) par welcome ek dafa jata hai, restart par KABHI NAHI (restart par
// pairingIssuedThisBoot khaali hota hai — ye in-memory hai).
const welcomedCodeAt = new Map();        // number → lastCodeAt (jis pairing ka welcome bhej chuke)
const pairingIssuedThisBoot = new Set(); // number — is boot me is ka pairing code issue hua
const welcomeWatchers = new Map();       // number → setInterval handle (code enter ka intezar)

const log = (n, msg, color = 'cyan') => console.log(chalk[color](`[AWAN-MD] ${msg}`));

// ─── Local session folder (sirf jab Supabase nahi hai) ────────────────────────
const credsFile = (n) => path.join(connection.sessionDir(n), 'creds.json');
const readLocal = (n) => { try { return JSON.parse(fs.readFileSync(credsFile(n), 'utf8')); } catch { return null; } };
const wipeLocal = (n) => fs.rmSync(connection.sessionDir(n), { recursive: true, force: true });

// ─── Helpers ─────────────────────────────────────────────────────────────────
async function isLinked(number) {
  if (supabase.enabled()) {
    const d = await supabase.col('auth').findOne({ _id: `${number}|creds` }, { projection: { linked: 1 } }).catch(() => null);
    if (d?.linked) return true;
    const old = await supabase.col('sessions').findOne({ _id: number }, { projection: { _id: 1 } }).catch(() => null);   // purana format
    return !!old;
  }
  return isLinkedCreds(readLocal(number));
}

/** Is number ka sab kuch saaf (creds, keys, lease, home). Settings (database.js) jaan-boojh kar NAHI mitayi jatin. */
async function wipeAll(number, state = 'unlinked') {
  // FIX 2026-12-14 ("Waiting for this message") + 2026-12-14 raat (bot INACTIVE):
  // transient fail ('failed'/'expired') par LINKED session kabhi na mitao.
  // 'failed' par registry ya STORED creds bhi dekho (live socket khula hi nahi
  // ho to uski creds nahi milti — Dec-14 raat dev server ka number isi tarah
  // unlink hua). 'expired' (pair window) par sirf live creds — pairing setup
  // me registry/stored 'linked' likha ho sakta hai jabke link hua hi nahi.
  // Terminal states ('unlinked'/'banned'/'reset') hamesha wipe hoti hain
  // (user ne waqai unlink kiya ya force reset — tab registry ka 'linked'
  // purana hota hai).
  if (state === 'failed' || state === 'expired') {
    try {
      const liveCreds = connection.sessions.get(number)?.state?.creds;
      let block = isLinkedCreds(liveCreds);
      if (state === 'failed' && !block) {
        // Transient fail: live socket khula hi nahi ho to uski creds nahi
        // milti — aur tab bhi session asli hota hai. Registry ya STORED
        // creds me se koi bhi linked kahe to wipe rok do, warna ek
        // transient fail linked session mita deta hai aur bot INACTIVE ho
        // jata hai (Dec-14 raat: dev server ka number isi tarah unlink hua).
        const regDoc = await cluster.get(number).catch(() => null);
        const storedLinked = await isLinked(number).catch(() => false);
        block = regDoc?.state === 'linked' || storedLinked;
      }
      if (block) {
        log(number, `⚠️ +${number}: wipeAll(${state}) rok diya — session LINKED hai, session saaf NAHI kiya`, 'yellow');
        return;
      }
    } catch { /* check nahi ho saka → neeche wipe karo (purana tareeqa) */ }
  }
  stopWelcomeWatcher(number);
  pairingIssuedThisBoot.delete(number);
  welcomedCodeAt.delete(number);
  // Group settings session ke saath khatm; user ki apni config 30 din tak rehti hai (wapas aaye to mil jaye)
  try { database.clearGroups(number); } catch { /* theek hai */ }
  await connection.drop(number);
  wipeLocal(number);
  await supabase.wipeAuth(number).catch(() => {});
  await cluster.reset(number, { state });
  clearPending(number);
  attempts.delete(number);
  role.delete(number);
}

const getPairing = async (n) => (supabase.enabled() ? cluster.get(n) : pairLocal.get(n) || null);
async function setPairing(n, patch) {
  if (!supabase.enabled()) { pairLocal.set(n, { ...(pairLocal.get(n) || {}), ...patch }); return; }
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

// ─── Unified WELCOME message (self DM) — FIX 2026-12-13 ─────────────────────
// Pehle do alag messages the (naye link par welcome, restart par restart message).
// Ab SIRF EK message hai, dono halaton me wahi: WELCOME — text me "restart"/"dobara"
// ka lafz kahin nahi. Har boot ki pehli open par owner ki self DM me jata hai
// (naya link ho ya aam restart), 2 MIN baad khud delete ho jata hai (timer), aur boot
// par purana welcome message pehle delete kiya jata hai — self DM kabhi bharta nahi.
// Message ki id + time Supabase meta table me hai (restart ke baad bhi milti hai).
// Ye message fresh socket ka PEHLA message hota hai, is liye lib/connection.js ki
// ordered lane se jata hai — "Waiting for this message" ka race is par nahi hota.
// SIRF naye link par: wahi image (user ki apni ho to wahi, warna assets/bot.png) + wahi welcome caption.
const WELCOME_MSG_TTL_MS = 2 * 60 * 1000;   // 2 min — user ki spec (5 min nahi)
const RESTART_MSG_TTL_MS = WELCOME_MSG_TTL_MS; // purana naam, compat ke liye
function welcomeCaption(number) {
  const me = settings.profile(database.scope(number));
  return `🎉 *Welcome to ${me.botName}!*\n\n✅ Aap ka bot connect ho gaya hai.\n\n🔖 Prefix : ${me.prefix}\n📜 Menu   : ${me.prefix}menu\n⚙️ Settings : ${me.prefix}settings\n\n${me.footer}`;
}
// Welcome message ko "delete for me" se delete karo — revoke (delete for
// everyone) se KABHI NAHI. Revoke se self chat me "You deleted this message"
// ka tombstone reh jata hai (2026-12-13 bug).
//
// Sahi shape — wahab-baileys@1.0.0 ke asal code se verify kiya gaya (is fork
// ki lib/Types/Chat.d.ts + lib/Utils/chat-utils.js, 2026-12-13):
//   sock.chatModify({ deleteForMe: { deleteMedia: true, key: WAMessageKey,
//                     timestamp: <seconds> } }, jid)
// key = poora message key { remoteJid, id, fromMe }; timestamp SECONDS me.
// PEHLE KI DO GHALTIAN (is liye 3:32 wala message 2 min baad bhi nahi mita):
//   1) { deleteForMe: { keyIds: [...] } } — is fork me keyIds hota hi nahi,
//      `key.id` par TypeError aata hai aur delete hota hi nahi.
//   2) { clear: { messages: [...] } } — is fork me `clear` ka matlab POORI
//      CHAT clear karna hai (clearChatAction), ek message delete karna nahi;
//      aur us ko `lastMessages` chahiye hota hai. Is liye clear yahan kabhi
//      istemal nahi karna.
// Fail ho to message chhor do aur zor se log karo — revoke fallback NAHI hai,
// kyunke tombstone message rehne se bura hai.
async function deleteWelcomeForMe(sock, destination, id, ts, key) {
  const stamp = Math.floor(Number(ts) > 0 ? Number(ts) : Date.now() / 1000);
  const msgKey = key || { remoteJid: destination, id, fromMe: true };
  if (typeof sock.chatModify !== 'function') {
    log(null, 'Welcome delete-for-me fail: sock.chatModify nahi hai — message chhor diya, revoke nahi kiya', 'yellow');
    return false;
  }
  try {
    await sock.chatModify({ deleteForMe: { deleteMedia: true, key: msgKey, timestamp: stamp } }, destination);
    return true;
  } catch (e) {
    log(null, `Welcome delete-for-me fail: ${e?.message || e} — message chhor diya, revoke nahi kiya`, 'yellow');
    return false;
  }
}
async function sendWelcomeMessage(number, sock) {
  if (!supabase.enabled()) return;
  const destination = jidNormalizedUser(sock.user?.id || sock.user?.lid || `${number}@s.whatsapp.net`);
  const metaId = `welcomeMsg:${number}`;
  // Purana welcome message ho to delete karo, phir meta saaf — naya aane se pehle.
  // (Purani key `restartMsg:<number>` bhi saaf kar do — ek dafa ki migration.)
  try {
    const prev = await supabase.col('meta').findOne({ _id: metaId }).catch(() => null);
    if (prev?.id) {
      await deleteWelcomeForMe(sock, destination, prev.id, prev.ts);
    }
    await supabase.col('meta').deleteOne({ _id: metaId }).catch(() => {});
    await supabase.col('meta').deleteOne({ _id: `restartMsg:${number}` }).catch(() => {});
  } catch { /* theek hai — naya message phir bhi bhejo */ }
  const caption = welcomeCaption(number);
  let sent;
  try {
    // User ki apni bot image ho to wahi, warna default bot.png
    const myImg = settings.profile(database.scope(number)).botImage || '';
    const img = myImg ? Buffer.from(myImg, 'base64') : fs.readFileSync(path.join(__dirname, '../assets/bot.png'));
    sent = await sock.sendMessage(destination, { image: img, caption });
  } catch {
    try { sent = await sock.sendMessage(destination, { text: caption }); }
    catch (e) { log(number, `Welcome message nahi bhej saka: ${e.message}`, 'yellow'); return; }
  }
  if (!sent?.key?.id) return;
  try {
    await supabase.col('meta').updateOne({ _id: metaId }, { $set: { id: sent.key.id, jid: destination, at: new Date(), ts: sent.messageTimestamp } }, { upsert: true });
  } catch { /* delete timer phir bhi chalega */ }
  // 2 min baad khud delete (delete-for-me, tombstone nahi) — aur meta bhi saaf (sirf tab jab yehi id abhi tak wahan ho).
  setTimeout(async () => {
    await deleteWelcomeForMe(sock, destination, sent.key.id, sent.messageTimestamp, sent.key);
    try {
      const cur = await supabase.col('meta').findOne({ _id: metaId }).catch(() => null);
      if (cur?.id === sent.key.id) await supabase.col('meta').deleteOne({ _id: metaId }).catch(() => {});
    } catch { /* theek hai */ }
  }, WELCOME_MSG_TTL_MS).unref?.();
}
const sendRestartMessage = sendWelcomeMessage; // purana naam, compat ke liye

// ─── Welcome LINK COMPLETE par (FIX 2026-12-14) ─────────────────────────────
// Link complete hone par welcome bhejo — jahan bhi link detect ho (onOpen,
// creds.update/onLinked, welcome watcher), yehi ek function chalti hai.
// Shartein (sab poori hon to hi welcome):
//   1) Is boot me is number ki pairing issue hui (pairingIssuedThisBoot —
//      restart par khaali hota hai, is liye restart par welcome KABHI NAHI).
//   2) Creds ab waqai linked hain (me + account — sirf code maangne se nahi).
//   3) Is pairing ka welcome pehle nahi bheja (token = lastCodeAt, har code alag).
// Live sock istemal karo (515 restart par sock badal jata hai — freshPairing
// wala purana sock nahi). Fail ho to false (watcher dobara koshish karega).
async function maybeSendWelcomeOnLink(number, sock) {
  if (!pairingIssuedThisBoot.has(number)) return false;
  const live = connection.sessions.get(number)?.sock || sock;
  if (!live) return false;
  const creds = live.authState?.creds || connection.sessions.get(number)?.state?.creds;
  if (!isLinkedCreds(creds)) return false;
  const rec = await getPairing(number).catch(() => null);
  const token = rec?.lastCodeAt ? Number(rec.lastCodeAt) : 0;
  if (!token) return false;
  if (welcomedCodeAt.get(number) === token) return false;
  welcomedCodeAt.set(number, token);
  stopWelcomeWatcher(number);
  log(number, `🎉 Naya user link ho gaya: +${number} (home: ${SERVER_ID})`, 'green');
  await sendWelcomeMessage(number, live).catch((e) => log(number, `Welcome message: ${e.message}`, 'yellow'));
  return true;
}

function stopWelcomeWatcher(number) {
  const w = welcomeWatchers.get(number);
  if (w) { clearInterval(w); welcomeWatchers.delete(number); }
}

// Code enter hote hi welcome turant bhejo — socket dobara open ho ya na ho.
// Har 5s check karo ke creds linked hue ya nahi; link hote hi welcome chala
// jayega. PAIR_WINDOW_MS ke baad watcher khud band. HTTP jawab is ka intezar
// nahi karta (fire-and-forget, unref).
function startWelcomeWatcher(number, sock) {
  stopWelcomeWatcher(number);
  const deadline = Date.now() + PAIR_WINDOW_MS;
  const iv = setInterval(() => {
    void (async () => {
      if (Date.now() > deadline) { stopWelcomeWatcher(number); return; }
      try { await maybeSendWelcomeOnLink(number, sock); } catch { /* agli baar */ }
    })();
  }, 5000);
  iv.unref?.();
  welcomeWatchers.set(number, iv);
}

// ─── Connection ke callbacks ─────────────────────────────────────────────────
const hooks = {
  async onOpen(number, sock) {
    attempts.delete(number);
    cooldown.delete(number);
    // WELCOME — FIX 2026-12-14: link complete hua to TURANT bhejo (clearPending
    // se PEHLE check karo — pending entry is boot ki pairing ki nishani hai).
    // SIRF link-to-device par (naya user ho ya purana dobara link kare).
    // Restart, active/inactive ya dobara open par KABHI NAHI jata. 2 min baad
    // khud delete ho jata hai (delete-for-me). Fresh socket ka pehla message
    // ordered lane se jata hai, is liye ye kabhi "Waiting" nahi banta.
    await maybeSendWelcomeOnLink(number, sock).catch((e) => log(number, `Welcome check: ${e.message}`, 'yellow'));
    clearPending(number);
    settle(number, 'open');
    // (prevAliveAt ab istemal nahi hota — unified welcome har boot par jata hai,
    // "dobara connect" wala long-gap message khatam kar diya gaya hai.)
    await setPairing(number, { state: 'linked', lastOpenAt: new Date(), lastAliveAt: new Date(), failRounds: 0, server: SERVER_ID });

    // Purane format (sessions collection) wala user: creds naye format me likh kar purana doc hata do
    if (supabase.enabled()) {
      const entry = connection.sessions.get(number);
      try { await entry?.saveCreds?.(); await entry?.auth?.flush?.(); await supabase.col('sessions').deleteOne({ _id: number }); } catch { /* agli baar */ }
    }
  },

  // Link complete (code enter) — creds.update par pata chalta hai, socket
  // dobara open ho ya na ho. Welcome ka pehla mauqa yahi hai (connection.js
  // ke creds.update handler se aata hai). Duplicate guard maybeSendWelcomeOnLink
  // ke andar hai — dobara link hue baghair dobara welcome nahi.
  async onLinked(number, sock) {
    await maybeSendWelcomeOnLink(number, sock).catch(() => {});
  },

  async onClose(number, { statusCode, message, linked, openedAt }) {
    // 1) Unlink / ban / device mismatch → sab saaf, KOI reconnect nahi
    if (TERMINAL.has(statusCode) || statusCode === DisconnectReason.loggedOut) {
      log(number, `🚪 +${number}: session khatam (${statusCode}) — Supabase se saaf. Dobara chahiye to website par pair karo.`, 'red');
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
    // FIX 2026-12-13 ("Waiting for this message"): wipe SIRF tab jab session waqai adhoora ho.
    // Registry me state 'linked' ho to ye linked session hai — transient fail par kabhi na mitao.
    // statusCode na ho (transient/unknown disconnect) to bhi wipe nahi, reconnect ki koshish karo.
    if (!linked && statusCode !== DisconnectReason.restartRequired) {
      const regDoc = await cluster.get(number).catch(() => null);
      if (regDoc?.state === 'linked') {
        log(number, `⚠️ +${number}: disconnect hua lekin registry me LINKED hai — session saaf NAHI kiya, reconnect ki koshish`, 'yellow');
        // neeche case 4 (reconnect) par jao — wipe mat karo
      } else if (statusCode == null) {
        log(number, `⚠️ +${number}: disconnect ka statusCode nahi mila (transient) — session saaf NAHI kiya, reconnect ki koshish`, 'yellow');
        // neeche case 4 (reconnect) par jao — wipe mat karo
      } else {
        log(number, `⌛ +${number}: pairing poori nahi hui (${statusCode ?? message}) — saaf, naya code user ke maangne par`, 'yellow');
        settle(number, 'closed');
        await wipeAll(number, 'failed');
        return;
      }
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
      // session Supabase me mehfooz hai, dobara connect ho jayega; dobara pairing nahi).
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

/** Socket banao (lease pehle se hamare paas honi chahiye).
    FIX 2026-12-14 (website pair atakna): connection.connect() ka socket open
    kabhi kabhi bina timeout ke latka rehta hai (na khulta hai, na error).
    Pehle ye race sirf adopt() me thi — website ka pair() → freshPairing() →
    connect() aur reconnect wala rasta abhi bhi bina timeout ke tha. Is liye
    pehli /code request hamesha ke liye atak jati thi, busy se number kabhi
    nahi nikalta tha, har agli request "connection_in_progress" (THORA RUKO)
    deti thi aur code kabhi nahi banta tha; kabhi socket 30s se zyada me
    khulta tha to Heroku ka router (30s limit) HTTP jawab kaat deta tha —
    code server par ban jata tha (WhatsApp "Enter code" notification bhej
    deta tha) lekin website tak kabhi nahi pahunchta tha. Timeout ab
    connect() ke ANDAR hai, to teeno raste (adopt, pair, reconnect) mehfooz
    hain. 25s is liye: Heroku ka 30s HTTP window cross nahi hota, jawab
    waqt par milta hai; fail ho to busy finally se saaf hota hai. */
const CONNECT_TIMEOUT_MS = 25000;
async function connect(number) {
  number = normalizeNumber(number);
  await database.load(number);
  const sock = await Promise.race([
    connection.connect(number, hooks),
    sleep(CONNECT_TIMEOUT_MS).then(() => { throw new Error('connect timeout (25s) — socket open nahi hua'); }),
  ]);
  return { sock, linked: isLinkedCreds(sock.authState?.creds) };
}

// ─── Pairing semaphore — 500 ek saath aayen to bhi socket-open ek saath nahi (scale fix 2026-12-14) ──
// Ek server par ek saath zyada se zyada PAIRING_CONCURRENT pairing socket-open
// (Heroku Config Vars me PAIRING_CONCURRENT, default 5). Is se zyada aayen to
// socket khole baghair `queued` + line number milta hai — busy hold nahi hota,
// slot khali hote hi line wali pairing apni baari par (FIFO) chalti hai.
// pairingActive = abhi chal rahe pairing (slot liye hue). Yehi counter cap me
// bhi gina jata hai (pairingCapFull), is liye 500 concurrent request bhi
// MAX_SESSIONS cross nahi kar sakti. Note: socket khulte hi wo
// connection.sessions me aa jata hai, is liye cap check `size + active`
// thora conservative hai (burst me effective cap 5 tak kam ho sakta hai,
// kabhi zyada nahi hota). Normal single-user flow bilkul waisa hi hai.
const PAIRING_CONCURRENT = Math.max(1, Number(process.env.PAIRING_CONCURRENT) || 5);
const PAIR_QUEUE_TTL_MS  = 5 * 60 * 1000;   // line me 5 min se zyada khada ho to entry hatao
const PAIR_OUTCOME_TTL_MS = 5 * 60 * 1000;  // background pairing ka natija itni der tak poll ko dikhao
let pairingActive = 0;                      // abhi slot liye hue pairing
const pairQueue = [];                       // FIFO: { number, force, at }
const pairOutcomes = new Map();             // number → { state: 'error' | 'reconnecting' | 'connection_in_progress', message, at }
function pairingQueuePosition(number) {
  const i = pairQueue.findIndex((e) => e.number === number);
  return i < 0 ? 0 : i + 1;
}
function pairQueueRemove(number) {
  const i = pairQueue.findIndex((e) => e.number === number);
  if (i >= 0) pairQueue.splice(i, 1);
}
// Cap: khule sockets + khul rahe pairing (slot liye hue) dono gino
function pairingCapFull(number) {
  return !connection.sessions.has(number) && (connection.sessions.size + pairingActive >= cfg.maxSessions);
}
function pumpPairQueue() {
  // Purani entries saaf karo (line + natije)
  const now = Date.now();
  for (let i = pairQueue.length - 1; i >= 0; i--) {
    if (now - pairQueue[i].at > PAIR_QUEUE_TTL_MS) pairQueue.splice(i, 1);
  }
  for (const [n, o] of pairOutcomes) if (now - o.at > PAIR_OUTCOME_TTL_MS) pairOutcomes.delete(n);
  // FIFO: slot khali + cap me jagah ho to agle ki baari
  while (pairingActive < PAIRING_CONCURRENT && pairQueue.length) {
    if (pairingCapFull(pairQueue[0].number)) break;   // server bhar gaya — 5s wala tick dobara dekhega
    const e = pairQueue.shift();
    pairingActive++;
    runPair(e.number, { force: e.force }).then((r) => {
      // Background pairing ka natija (code/connected pairStatus se milta hai, inhe record karna hai)
      if (r && r.status === 'reconnecting') pairOutcomes.set(e.number, { state: 'reconnecting', message: r.message || 'Purana session mila, reconnect ho raha hai.', at: Date.now() });
      else if (r && r.status === 'connection_in_progress') pairOutcomes.set(e.number, { state: 'connection_in_progress', message: 'Is number ki pairing abhi doosre server par chal rahi hai. Thora ruko, phir dobara try karo.', at: Date.now() });
    }).catch((err) => {
      pairOutcomes.set(e.number, { state: 'error', message: err.message || 'Pairing nahi ho saki.', at: Date.now() });
      log(e.number, `❌ Queued pairing fail +${e.number}: ${err.message}`, 'red');
    }).finally(() => { pairingActive--; pumpPairQueue(); });
  }
}
// Har 5s line dekho — koi session khali hua ho to line walon ki baari aaye (sirf pairing khatam hone par pump karna kafi nahi)
setInterval(pumpPairQueue, 5000).unref?.();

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
    // FIX 2026-12-16: LINKED number ke creds kabhi na mitao — wipe sirf
    // tab jab registry 'linked' na kahe. Pehle wipe phir guard ne dead-end
    // banaya tha (creds gaye + registry linked → naya identity kabhi nahi).
    // rec upar getPairing se parha hai (acquire state nahi badalta, is liye
    // ye koshish se pehle wali state hai).
    if (rec?.state !== 'linked') {
      await supabase.wipeAuth(number).catch(() => {});          // bilkul saaf start
      wipeLocal(number);
    }
    log(number, `🔐 Pairing shuru: +${number} (server ${SERVER_ID})`);

    const { sock } = await connect(number);

    // Socket ready hone ka intezar (jaldi code maangne se "Connection Closed" aata hai)
    if (typeof sock.ws?.isOpen === 'undefined') await sleep(2500);
    else for (let i = 0; i < 33 && !sock.ws.isOpen; i++) await sleep(300);
    await sleep(1200);

    // SIRF EK koshish — dobara koshish se user ko kai notifications chale jate hain
    const raw  = await sock.requestPairingCode(number, 'AWANMD33');   // custom pairing code: AWAN-MD33
    const code = raw?.match(/.{1,4}/g)?.join('-') || raw;
    log(number, `🔑 Pairing Code +${number}: ${code}`, 'green');
    await setPairing(number, { lastCodeAt: Date.now(), state: 'code_issued' });
    pairingIssuedThisBoot.add(number);   // is boot me pairing issue hui — welcome ka token tayyar

    const timer = setTimeout(async () => {
      pending.delete(number);
      if (connection.isOpen(number) || isLinkedCreds(connection.sessions.get(number)?.state?.creds)) return;
      log(number, `⌛ +${number}: code ka waqt khatam, link nahi hua — saaf`, 'yellow');
      await wipeAll(number, 'expired');
    }, PAIR_WINDOW_MS);
    timer.unref?.();
    pending.set(number, { code, at: Date.now(), timer });
    // WELCOME watcher: code enter hote hi welcome turant bhejo — socket dobara
    // open ho ya na ho, creds.update/onOpen/watcher me se jo bhi pehle link dekhe.
    startWelcomeWatcher(number, sock);
    return { code, status: 'new_pairing' };
  } catch (e) {
    log(number, `❌ Pairing code nahi ban saka: ${e.message}`, 'red');
    await wipeAll(number, 'failed');
    await setPairing(number, { lastCodeAt: Date.now() });
    throw new Error(`Pairing code nahi ban saka: ${e.message}`);
  }
}

// FIX 2026-12-15 (3-users bug): ek hi number 3 tareeqon se save ho raha
// tha (923346915992 / 03346915992 / 3346915992) — har format alag auth/
// registry/session key ban jata tha, is liye website 3 users dikhata tha aur
// adopt ek hi number ko 3 dafa connect karne ki koshish karta tha. Ab har
// jagah ek hi canonical form (92...) use hoti hai — yehi rule config.js ke
// normNum / lib/premium.js ke normalizeNumber wala hai.
function normalizeNumber(n) {
  const d = String(n || '').replace(/\D/g, '');
  if (!d) return d;
  if (d.startsWith('0')) return '92' + d.slice(1);
  if (d.startsWith('92')) return d;
  if (d.length === 10 && d.startsWith('3')) return '92' + d;
  return d;
}

// FIX 2026-12-15: owner server se poochho ke YE number us par chal raha
// hai ya nahi (uski /status endpoint — public read). Lease + count se pata
// nahi chalta: owner ke 3 sessions hon to bhi ye number us par nahi ho sakta.
// 2s timeout; jawab na mile to null (pata nahi) — phir purana count rule.
async function ownerRunsNumber(url, number) {
  if (!url) return null;
  try {
    const res = await fetch(`${String(url).replace(/\/+$/, '')}/status?number=${number}`, { signal: AbortSignal.timeout(2000) });
    if (!res.ok) return null;
    const j = await res.json().catch(() => null);
    return j && typeof j.isConnected === 'boolean' ? j.isConnected : null;
  } catch { return null; }
}

// FIX 2026-12-15 (3-users bug, ek dafa): pehle se save hue format variants
// (0334.../334.../923...) ko canonical (92...) me merge karo. Sirf tab jab
// ek normalized form ke 2+ variants hon. Source = live session wala variant,
// warna registry lastCodeAt sab se naya wala, warna canonical (agar uske
// creds hon). Canonical ke creds hon to variants sirf delete hote hain;
// na hon to source ke auth docs + registry + settings canonical par copy
// hote hain, phir variants delete hote hain. Meta flag 'numbersDeduped' —
// dobara nahi chalti. Kuch ghalat ho to sirf log — bot ko rokti nahi.
async function dedupeNumbers() {
  if (!supabase.enabled()) return { merged: 0 };
  try {
    if (await supabase.col('meta').findOne({ _id: 'numbersDeduped' }).catch(() => null)) return { merged: 0, skipped: true };
    const linked = await supabase.listLinked().catch(() => []);
    const groups = new Map();
    for (const n of linked) {
      const c = normalizeNumber(n);
      if (!groups.has(c)) groups.set(c, []);
      if (!groups.get(c).includes(n)) groups.get(c).push(n);
    }
    let merged = 0; const report = [];
    for (const [canon, variants] of groups) {
      // Akela variant bhi merge hota hai (0334... → 923...), warna adopt
      // canonical key par connect karta hai jab ke creds variant key par
      // hain — number kabhi connect nahi hota. Sirf tab chhoro jab variant
      // pehle se canonical ho.
      if (variants.length < 2 && variants[0] === canon) continue;
      let source = variants.find((v) => connection.sessions.has(v) && connection.isOpen(v)) || null;
      if (!source) {
        try {
          const docs = await cluster.getMany(variants);
          let best = null, bestAt = -1;
          for (const v of variants) {
            const at = Number(docs.get(v)?.lastCodeAt || docs.get(v)?.lastOpenAt || 0);
            if (at > bestAt) { bestAt = at; best = v; }
          }
          source = best || null;
        } catch { source = null; }
      }
      if (!source) {
        const cc = await supabase.col('auth').findOne({ _id: `${canon}|creds` }).catch(() => null);
        source = cc ? canon : variants[0];
      }
      const canonCreds = await supabase.col('auth').findOne({ _id: `${canon}|creds` }).catch(() => null);
      if (!canonCreds) {
        const docs = await supabase.col('auth').find({ n: source }).toArray().catch(() => []);
        for (const d of docs) {
          if (typeof d._id !== 'string' || !d._id.startsWith(source + '|')) continue;
          const newId = canon + d._id.slice(source.length);
          await supabase.col('auth').updateOne({ _id: newId }, { $set: { ...d, _id: newId, n: canon } }, { upsert: true }).catch(() => {});
        }
        try {
          const reg = await cluster.get(source).catch(() => null);
          if (reg) {
            await cluster.update(canon, { home: reg.home, server: reg.server, instance: reg.instance, until: reg.until, state: reg.state, lastCodeAt: reg.lastCodeAt, lastOpenAt: reg.lastOpenAt, failRounds: reg.failRounds }).catch(() => {});
          }
        } catch {}
        try {
          const st = await supabase.col('settings').findOne({ _id: source }).catch(() => null);
          if (st) { const { _id, ...rest } = st; await supabase.col('settings').updateOne({ _id: canon }, { $set: { ...rest, _id: canon } }, { upsert: true }).catch(() => {}); }
        } catch {}
      }
      for (const v of variants) {
        if (v === canon) continue;
        await supabase.col('auth').deleteMany({ n: v }).catch(() => {});
        await cluster.reset(v).catch(() => {});
        await supabase.col('settings').deleteOne({ _id: v }).catch(() => {});
      }
      merged++;
      report.push(`${variants.join('+')} → ${canon} (source ${source})`);
    }
    await supabase.col('meta').updateOne({ _id: 'numbersDeduped' }, { $set: { at: new Date(), merged, report } }, { upsert: true }).catch(() => {});
    if (merged) log('dedupe', `🔢 ${merged} number group(s) merge hue: ${report.join(' | ')}`, 'yellow');
    return { merged, report };
  } catch (e) {
    log('dedupe', `dedupe fail: ${e.message}`, 'red');
    return { merged: 0, error: e.message };
  }
}

async function pair(number, { force = false } = {}) {
  number = normalizeNumber(number);
  if (!/^\d{8,15}$/.test(number)) throw new Error('Number sahi nahi hai. Country code ke saath likho, jaise 923001234567');

  // FIX 2026-12-14 raat (auto-connect): mara hua socket (sessions me hai,
  // isOpen false) pehle drop karo — warna pair() "reconnecting" keh kar ruk
  // jata aur bot sirf adopt (60s) ka intezar karta. Drop sirf in-memory
  // entry mitata hai — creds Supabase me rehti hain, session wipe NAHI hota.
  if (connection.sessions.has(number) && !connection.isOpen(number) && !busy.has(number)) {
    log(number, `🧟 +${number}: mara hua socket mila — drop karke dobara connect kar raha hun`, 'yellow');
    await connection.drop(number);
  }

  if (connection.isOpen(number) && !force) return { status: 'already_connected' };
  if (busy.has(number)) return { status: 'connection_in_progress' };

  const p = pending.get(number);
  if (p && !force && Date.now() - p.at < CODE_REUSE_MS) return { code: p.code, status: 'new_pairing', reused: true };

  // Number kisi aur server par chal raha / us ka home hai → manager us server par bhej deta hai
  if (supabase.enabled() && !force) {
    const doc = await cluster.get(number);
    if (doc?.instance && doc.instance !== cluster.INSTANCE && doc.until > Date.now()) {
      const s = await cluster.server(doc.server);
      // FIX 2026-12-14 raat: lease rakhne wala server koi session chala hi
      // nahi raha (count 0 — crash-loop ya stuck) to "pehle se connected"
      // jhooth hai. Neeche reconnect karo — acquire atomic guard hai, is liye
      // dual-socket nahi hoga (lease kisi aur ke paas ho to acquire fail).
      // Pairing chal rahi ho (isLinked false) to phir bhi owned_elsewhere.
      // FIX 2026-12-15: count se pata nahi chalta ke YE number us par hai —
      // owner se /status par poochho (2s); owner kahe "nahi chal raha" to
      // neeche reconnect karo. Jawab na mile to purana count rule.
      if (await isLinked(number)) {
        if (!s || s.count > 0) {
          const runs = await ownerRunsNumber(s?.url, number);
          if (runs !== false) return { status: 'active_elsewhere', owner: doc.server, ownerUrl: s?.url || '', message: `Bot pehle se ${doc.server} par connected hai.` };
        }
        // owner ne kaha number us par nahi chal raha (ya count 0) — neeche runPair
      } else {
        return { status: 'owned_elsewhere', owner: doc.server, ownerUrl: s?.url || '', message: `Is number ki pairing ${doc.server} par chal rahi hai.` };
      }
    }
    if (doc?.home && doc.home !== SERVER_ID && (await isLinked(number))) {
      const s = await cluster.server(doc.home);
      // FIX 2026-12-15: home wala rule bhi owner se confirm karo (upar dekho).
      if (s?.alive && s.count > 0) {
        const runs = await ownerRunsNumber(s.url, number);
        if (runs !== false) return { status: 'owned_elsewhere', owner: doc.home, ownerUrl: s.url || '', message: `Yeh number ${doc.home} par linked hai.` };
      }
    }
  }

  // Line me khada hai? → position batao (dobara line me mat lagao)
  if (!force) {
    const pos = pairingQueuePosition(number);
    if (pos) return { status: 'queued', position: pos, message: `Line me ${pos} number par ho. Thora ruko.` };
  } else {
    pairQueueRemove(number);   // force: purani line wali entry hatao, nayi koshish
  }

  // Cap: khule sockets + khul rahe pairing (slot liye hue) dono gino
  if (pairingCapFull(number)) {
    throw new Error('Server full hai. Thori der baad try karo.');
  }

  // Semaphore: slot khali hai to turant chalao, nahi to line me lagao (busy hold nahi karna)
  if (pairingActive >= PAIRING_CONCURRENT) {
    pairQueue.push({ number, force, at: Date.now() });
    return { status: 'queued', position: pairQueue.length, message: `Line me ${pairQueue.length} number par ho. Thora ruko.` };
  }
  pairingActive++;
  try {
    return await runPair(number, { force });
  } finally {
    pairingActive--;
    pumpPairQueue();
  }
}

// Asal pairing kaam (slot pehle se liya hua hai) — pair() ya pumpPairQueue() se chalta hai.
// (Pehle ye pair() ke andar tha — body waisi hi hai, sirf alag function me nikala.)
async function runPair(number, { force = false } = {}) {
  busy.add(number);
  try {
    if (force) await wipeAll(number, 'reset');
    // FIX 2026-12-16 (stale 'linked'): acquire se PEHLE registry parho.
    // Creds ghayab hain lekin registry 'linked' kehti hai — home server se
    // confirm karo ke wo number chala raha hai ya nahi. Home kahe "nahi
    // chala raha" to registry purani hai (user ne device hata diya) — reset
    // karo taake guard naya pairing na rokay. Home jawab na de ya "chala
    // raha" kahe to guard ko faisla karne do (kuch saaf nahi karte).
    if (!force && supabase.enabled()) {
      const regDoc = await cluster.get(number).catch(() => null);
      if (regDoc?.state === 'linked' && !(await isLinked(number).catch(() => false))) {
        const homeSrv = regDoc.home ? await cluster.server(regDoc.home).catch(() => null) : null;
        const runs = homeSrv?.url ? await ownerRunsNumber(homeSrv.url, number).catch(() => null) : null;
        if (runs === false) {
          log(number, `🧹 +${number}: registry 'linked' purani hai (home ${regDoc.home} number nahi chala raha) — reset karke naya pairing de raha hun`, 'yellow');
          await cluster.reset(number, { state: 'unlinked' });
        }
      }
    }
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

// ─── Pairing ki halat (sirf parhta hai — /pair-status poll ke liye) ──────────
// Website line me khade user ke liye har 3s ye poochti hai. Ye pairing shuru
// NAHI karta aur /code wali rate limit (8/10 min) is par nahi lagti — warna
// 3s wala poll 24s me hi limit kha jata. Order: code/connected pehle, phir
// line, phir chal rahi pairing, phir background pairing ka natija.
async function pairStatus(number) {
  number = normalizeNumber(number);
  if (!/^\d{8,15}$/.test(number)) return { status: false, number, state: 'invalid', message: 'Number sahi nahi hai. Country code ke saath likho, jaise 923001234567' };
  if (connection.isOpen(number)) return { status: true, number, connected: true, state: 'already_connected', message: 'Bot pehle se connected hai.' };
  const p = pending.get(number);
  if (p && Date.now() - p.at < CODE_REUSE_MS) return { code: p.code, status: 'new_pairing', number, reused: true };
  const pos = pairingQueuePosition(number);
  if (pos) return { status: false, number, state: 'queued', position: pos, message: `Line me ${pos} number par ho. Thora ruko.` };
  if (busy.has(number)) return { status: false, number, state: 'connection_in_progress', message: 'Pehli request abhi chal rahi hai, thora ruko.' };
  const o = pairOutcomes.get(number);
  if (o) {
    if (o.state === 'error') pairOutcomes.delete(number);   // error ek dafa dikhao, phir dobara Generate Code dabana hoga
    return { status: false, number, state: o.state, message: o.message };
  }
  const rec = await getPairing(number).catch(() => null);
  const last = rec?.lastCodeAt ? Number(rec.lastCodeAt) : 0;
  if (last && Date.now() - last < CODE_COOLDOWN_MS) {
    const s = Math.ceil((CODE_COOLDOWN_MS - (Date.now() - last)) / 1000);
    return { status: false, number, state: 'cooldown', message: `Pehla code abhi gaya tha. ${s} second baad dobara koshish karo.` };
  }
  return { status: false, number, state: 'idle', message: 'Is number ki koi pairing chal nahi rahi. Generate Code dabao.' };
}

// ─── Linked users ko uthana (boot par + har 15 sec) ──────────────────────────
async function candidates() {
  // FIX 2026-12-15: listLinked ke formats normalize karo — ek hi number ki
  // 2-3 keys hon to ek hi candidate bane (purana system har session ko ek
  // dafa check karta tha, 3 dafa nahi).
  const numbers = new Set((await supabase.listLinked().catch(() => [])).map(normalizeNumber));
  try {
    for (const d of fs.readdirSync(cfg.sessionDir)) {
      const n = normalizeNumber(d.replace('session_', ''));
      if (d.startsWith('session_') && /^\d{8,15}$/.test(n) && isLinkedCreds(readLocal(n))) numbers.add(n);
    }
  } catch { /* session folder abhi nahi hai */ }
  return [...numbers];
}

let adopting = false;
let lastSummary = '';
// FIX 2026-12-14 raat (auto-connect, fast): mara hua socket adopt (60s) ka
// intezar na kare — har 15s sweep karo aur jin numbers ki lease hamare paas
// hai unhe foran dobara connect karo (5-20s wala purana speed). Sirf in-memory
// entry mit-ti hai, creds Supabase me rehti hain — session wipe NAHI hota.
// busy/owns guards: adopt/onClose/pair se takrao nahi, doosre server ka number
// nahi chheerte. Fail ho to lease NAHI chhorte — adopt (60s) dobara koshish karega.
let healTimer = null;
async function healDeadSockets() {
  if (adopting) return 0;   // adopt chal raha hai — wo khud sweep karta hai
  let healed = 0;
  for (const n of connection.sweepDeadSockets()) {
    if (busy.has(n)) continue;
    if (!cluster.owns(n)) continue;   // lease hamare paas nahi — doosra server sambhalega
    busy.add(n);
    try {
      log(n, `🧟 +${n}: socket mara hua tha — 15s heal se dobara connect kar raha hun`, 'yellow');
      await connection.drop(n);
      role.delete(n);
      await connect(n);
      const doc = await cluster.get(n).catch(() => null);
      role.set(n, doc?.home === SERVER_ID ? 'home' : 'guest');
      healed++;
    } catch (e) {
      log(n, `Heal fail +${n}: ${e.message}`, 'red');
    } finally { busy.delete(n); }
  }
  return healed;
}

async function adopt(label = 'adopt') {
  if (adopting) return 0;
  adopting = true;
  let started = 0, elsewhere = 0, handed = 0, migrating = 0, startedOwn = 0, startedGuest = 0;
  try {
    const linked = await candidates();
    const [docs, list] = await Promise.all([cluster.getMany(linked), cluster.servers()]);

    if (label === 'boot') log(label, `🔍 ${linked.length} linked number(s) mile`);

    // FIX 2026-12-14 (ek hi server mehman uthaye): mara server ke users
    // sirf SAB SE KHAALI zinda server uthaye — baaki servers mehman na
    // uthayein, warna users 2-3 servers me bat jate hain. Faisla sab ke
    // liye ek jaisa hai (count, phir SERVER_ID) taake ek hi winner ho.
    // Atomic lease phir bhi aakhri hifazat hai — do server ek number
    // kabhi nahi chala sakte. Apne ('mine'/'rehome') numbers par ye
    // pabandi nahi — har server apne users khud uthata hai.
    const aliveServers = [...list.values()].filter((s) => s.alive && (!s.limit || s.count < s.limit));
    const myCount = connection.sessions.size;
    const amLeastLoaded = aliveServers.every((s) => s.id === SERVER_ID || myCount < s.count || (myCount === s.count && SERVER_ID < s.id));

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

    // FIX 2026-12-14 (MongoDB migration): pending users ko activate karo
    // jab purane servers mar jayein; jab tak pending hain, adopt inhe skip
    // kare (warna purane server ke saath dual-socket ho jayega).
    try {
      const mongoMigrate = require('./mongodb');
      if (mongoMigrate.status().state === 'pending') {
        const res = await mongoMigrate.checkActivation(supabase, log).catch(() => null);
        if (res && res.state === 'activated') {
          const fresh = await cluster.getMany(linked);
          for (const [k, v] of fresh) docs.set(k, v);
        }
      }
    } catch { /* migration band — kuch nahi */ }

    // FIX 2026-12-14 raat (auto-connect): mara hua socket (khamoshi se mar
    // gaya, koi 'close' event nahi) adopt ko dikhta hi nahi tha — sessions.has(n)
    // par skip ho jata tha aur website "already connected" kehti thi. Ab mara
    // socket drop karo taake isi cycle me dobara connect ho — user ko website
    // par click karne ki zaroorat nahi, bot khud wapas aata hai. Drop sirf
    // in-memory entry mitata hai (creds Supabase me rehti hain) — session
    // wipe NAHI hota, standing rule barkarar.
    for (const n of connection.sweepDeadSockets()) {
      if (busy.has(n)) continue;
      log(n, `🧟 +${n}: socket khamoshi se band tha — drop karke dobara connect kar raha hun`, 'yellow');
      await connection.drop(n);
      role.delete(n);
    }

    // 2) Kis ko uthana hai
    const plan = [];
    for (const n of linked) {
      if (connection.sessions.has(n) || busy.has(n)) continue;
      if ((cooldown.get(n) || 0) > Date.now()) continue;
      if (docs.get(n)?.migrationPending) { migrating++; continue; }
      const d = cluster.decide(docs.get(n), list);
      if (d === 'skip') { elsewhere++; continue; }
      // Mehman sirf sab se khaali server uthaye (election upar) — baaki
      // servers use chhor dein, warna mara server ke users sab me bat jayenge.
      if (d === 'guest' && !amLeastLoaded) { elsewhere++; continue; }
      plan.push({ n, d });
    }
    plan.sort((a, b) => (a.d === 'guest') - (b.d === 'guest'));     // apne (home) numbers pehle
    const free = Math.max(0, cfg.maxSessions - connection.sessions.size);
    // FIX 2026-12-14 (mehman LIMIT): apne numbers pehle, mehman sirf
    // GUEST_LIMIT tak (pehle se mehman bane hue bhi gino). Zyada mehman
    // plan me hon to unhe 'elsewhere' gino — doosre server ke hain, zabardasti mat uthao.
    const currentGuests = [...role.values()].filter((r) => r === 'guest').length;
    const guestRoom = Math.max(0, GUEST_LIMIT - currentGuests);
    const todo = [];
    let guestTaken = 0;
    for (const p of plan) {
      if (todo.length >= free) break;
      if (p.d === 'guest') {
        if (guestTaken >= guestRoom) { elsewhere++; continue; }
        guestTaken++;
      }
      todo.push(p);
    }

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
          // connect() ke andar 25s timeout hai (FIX 2026-12-14) — fail ho to
          // "Restore fail" log aaye, adopt poora ho, summary chhape.
          await connect(n);
          started++;
          if (guest) startedGuest++; else startedOwn++;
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
  const summary = `👥 ${SERVER_ID}: ${online}/${cfg.maxSessions} user(s) is server par · ${elsewhere} doosre servers par` + (migrating ? ` · ${migrating} migration ka intezar` : '');
  if (label === 'boot' || started || handed || summary !== lastSummary) {
    // FIX 2026-12-14: "naye" mat kaho — apne users WAPAS aate hain, naye
    // nahi hote. Apne aur mehman alag-alag gino taake log saaf samajh aaye.
    const parts = [];
    if (startedOwn) parts.push(`+${startedOwn} apne wapas aaye`);
    if (startedGuest) parts.push(`+${startedGuest} mehman uthaye`);
    if (handed) parts.push(`${handed} lautaye`);
    if (label === 'boot' || started || handed) log(label, summary + (parts.length ? ` · ${parts.join(' · ')}` : ''));
    lastSummary = summary;
  }
  return started;
}

async function janitor() {
  if (!supabase.enabled()) return;
  try {
    const cleaned = await supabase.cleanupUnlinked();
    const skip = new Set([...connection.sessions.keys(), ...pending.keys(), ...busy]);
    const { keys, registry } = await supabase.cleanupOrphans(skip);
    const expired = await supabase.cleanupExpired(skip);   // 30 din se disconnected session + config saaf
    // FIX 2026-12-13 (cache survive restart): purani cache + 24 ghante se purane sentmsgs saaf —
    // cache table ki expiry aur sentmsgs ki 24h TTL yahin janitor (har ghante) me prune hoti hai.
    await supabase.pruneCache?.().catch(() => {});
    if (cleaned || keys || registry || expired) log('janitor', `🧹 Supabase saaf: ${cleaned} adhoori pairing, ${keys} bekar keys, ${registry} purane records, ${expired} expired (30 din)`);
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

  // FIX 2026-12-15 (round 4, migration copy boot ko block karti thi):
  // MONGODB_URL ho to purane users Supabase me COPY hote hain (home = ye
  // server), phir adopt. Copy BACKGROUND me chalti hai — boot iska intezar
  // NAHI karti. Pehle await tha: 171,750 auth docs ek-ek karke upsert hote
  // the (ghanton ka kaam), is liye redeploy ke baad adopt kabhi nahi chalta
  // tha aur koi number connect nahi hota tha. Error ho to sirf log.
  try {
    const mongoMigrate = require('./mongodb');
    mongoMigrate.migrateIfNeeded(supabase, log).catch((e) => log('mongo-migrate', `migration error: ${e.message}`, 'red'));
  } catch (e) { log('mongo-migrate', `load nahi hui: ${e.message}`, 'yellow'); }

  log('boot', '✅ Migration check done — adopt shuru');

  // FIX 2026-12-15 (3-users bug): pehle se save hue format variants ko ek
  // dafa merge karo, phir adopt — warna adopt ek hi number ko 3 dafa
  // connect karne ki koshish karta hai aur website 3 users dikhata hai.
  await dedupeNumbers().catch(() => {});

  const started = await adopt('boot');
  adoptTimer = setInterval(() => adopt('adopt').catch(() => {}), ADOPT_EVERY_MS);
  adoptTimer.unref?.();
  healTimer = setInterval(() => healDeadSockets().catch(() => {}), HEAL_EVERY_MS);
  healTimer.unref?.();
  setTimeout(() => janitor(), 60 * 1000).unref?.();
  janitorTimer = setInterval(() => janitor(), JANITOR_MS);
  janitorTimer.unref?.();
  return started;
}

/** Server band hote waqt: sockets band (auth Supabase me) + leases chhor do → restart ke baad yahi server foran utha leta hai */
async function shutdown() {
  clearInterval(adoptTimer); clearInterval(janitorTimer); clearInterval(healTimer);
  await Promise.allSettled([...connection.sessions.keys()].map((n) => connection.drop(n)));
  await cluster.releaseAll();
  await cluster.stop();
}

const status = (number) => { number = normalizeNumber(number); return { number, isConnected: connection.isOpen(number) }; };

// ─── Users ki sahih ginti ────────────────────────────────────────────────────
let knownCache = { at: 0, set: new Set() };
async function knownNumbers() {
  if (Date.now() - knownCache.at < 30000) return knownCache.set;
  const set = new Set(await candidates());
  for (const n of connection.sessions.keys()) if (connection.isOpen(n)) set.add(n);
  knownCache = { at: Date.now(), set };
  return set;
}

// Dev-only .debugusers ke liye: har known number ki asal halat ek jagah —
// number, live/zombie/none, home/server, lease, migrationPending. Is se
// "3 users kahan se aaye" ka jawab data se milta hai, guess se nahi.
async function debugUsers() {
  const linked = await candidates().catch(() => []);
  const docs = await cluster.getMany(linked).catch(() => new Map());
  const users = linked.map((n) => {
    const d = docs.get(n) || {};
    const e = connection.sessions.get(n);
    return {
      n, live: e ? connection.isOpen(n) : false, zombie: e ? !connection.isOpen(n) : false,
      home: d.home || '-', server: d.server || '-',
      leaseUntil: d.until ? new Date(Number(d.until)).toISOString() : '-',
      migrationPending: !!d.migrationPending, failRounds: d.failRounds || 0,
    };
  });
  return { total: linked.length, online: [...connection.sessions.keys()].filter(connection.isOpen).length, users };
}

// .spr (supervisor) ke liye: servers table ki live halat + migration state.
//   servers() andar hi alive nikaalta hai (ALIVE_MS 45s + stoppingAt).
//   Migration keys lib/mongodb.js wale hain (META_PENDING / META_DONE).
async function debugServers() {
  const list = [...(await servers().catch(() => new Map())).values()];
  const pend = await supabase.col('meta').findOne({ _id: 'mongoMigrationPending' }).catch(() => null);
  const done = await supabase.col('meta').findOne({ _id: 'mongoMigrated' }).catch(() => null);
  const migUsers = (d) => (d && Array.isArray(d.users) ? d.users.length : (d && typeof d.users === 'number' ? d.users : null));
  return {
    total: list.length,
    alive: list.filter((s) => s.alive).length,
    users: list.reduce((a, s) => a + (s.count || 0), 0),
    capacity: list.reduce((a, s) => a + (s.limit || 0), 0),
    servers: list
      .map((s) => ({ id: s.id, url: s.url || '', alive: !!s.alive, count: s.count || 0, limit: s.limit || 0, lastSeen: s.lastSeen || 0, startedAt: s.startedAt || 0 }))
      .sort((a, b) => String(a.id).localeCompare(String(b.id))),
    migration: done ? { state: 'done', at: done.at || null, users: migUsers(done) }
      : pend ? { state: 'pending', at: pend.at || null, users: migUsers(pend) }
      : { state: 'none', at: null, users: null },
  };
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

__exports = { pair, pairStatus, restoreAll, shutdown, status, stats, normalizeNumber, _debugUsers: debugUsers, _debugServers: debugServers, _sendWelcomeMessage: sendWelcomeMessage, _sendRestartMessage: sendRestartMessage, _deleteWelcomeForMe: deleteWelcomeForMe, _maybeSendWelcomeOnLink: maybeSendWelcomeOnLink, _pairingIssuedThisBoot: pairingIssuedThisBoot, _welcomedCodeAt: welcomedCodeAt, _startWelcomeWatcher: startWelcomeWatcher, _stopWelcomeWatcher: stopWelcomeWatcher, _wipeAll: wipeAll, _adopt: adopt, _heal: healDeadSockets, _dedupe: dedupeNumbers, _welcomeMsgTtlMs: WELCOME_MSG_TTL_MS, _restartMsgTtlMs: RESTART_MSG_TTL_MS, _welcomeCaption: welcomeCaption };

  return __exports;
})();

module.exports.sessions = __sessions;
