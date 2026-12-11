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

'use strict';

const os     = require('os');
const crypto = require('crypto');
const chalk  = require('chalk');
const cfg    = require('../config');
const mongo  = require('./mongo');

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
  if (now - startedAt < FAILOVER_MS) return 'skip';      // abhi boot hue hain — baqi servers ko register hone ka waqt do
  const s = list.get(home);
  if (s?.alive) return s.limit && s.count >= s.limit ? 'guest' : 'skip';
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

module.exports = {
  SERVER_ID, INSTANCE,
  acquire, release, releaseAll, owns,
  get, getMany, update, reset,
  servers, server, decide, shouldHandBack,
  beat, start, stop, learnUrl, uptime,
  get url() { return selfUrl; },
};
