// lib/premium.js — Premium users, TIME-LIMITED (AWAN-MD v2, 2026-12-14)
//   Premium list Supabase ki `meta` table me rehti hai (doc id: 'premiumUsers'),
//   is liye restart/redeploy par bhi mehfooz hai aur SAB servers ek hi list
//   dekhte hain — koi file nahi, koi per-server state nahi.
//   Har entry: { n: '923...', until: <ms timestamp> | null }
//     until = null  → permanent (sirf purani string-entries se aata hai)
//     until = time  → us waqt ke baad premium KHUD khatam (auto-remove)
//   Default: 7 din. Dev `.prem <number> <days>` se 1/2/3/4/7 ya 7 se zyada
//   din bhi de sakta hai (koi bhi poora din). Bare `.prem <number>` toggle
//   karta hai: premium nahi → 7 din add; premium hai → hata do.
//   Dev (config.js → devNumbers) ko premium ki zaroorat nahi — cmd.js me
//   premiumOnly check se pehle hi dev bypass ho jata hai.
//   Load standalone bhi hota hai (koi config/dotenv require nahi).

'use strict';

const DOC_ID = 'premiumUsers';
const CACHE_TTL_MS = 60 * 1000;           // 60 second cache (Supabase par har command me hit nahi)
const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_DAYS = 7;                   // bare `.prem <number>` → 7 din (Zahid: 7 ya 3 — 7 rakha)

// ─── In-memory cache (60s TTL) ──────────────────────────────────────────────
let cache = null;                          // null = abhi load nahi hua (entries array)
let cacheAt = 0;
let lastPruned = 0;                        // aakhri load par kitne expired hate
let warnedNoCol = false;                  // Supabase na hone par sirf ek dafa log

// Test hooks: fake col inject karo / cache saaf karo (sirf tests ke liye)
let testCol = null;
function _setTestCol(col) { testCol = col; cache = null; cacheAt = 0; }
function _resetTest() { testCol = null; cache = null; cacheAt = 0; lastPruned = 0; warnedNoCol = false; }

// ─── Supabase meta col (lazy — lib/supabase load hone se pehle bhi chale) ───
function metaCol() {
  if (testCol) return testCol;
  try {
    const { supabase } = require('./supabase');
    if (supabase && typeof supabase.col === 'function') return supabase.col('meta');
  } catch { /* supabase abhi load nahi hua ya DATABASE_URL nahi */ }
  return null;
}

// ─── Number normalize ───────────────────────────────────────────────────────
//   '0300 1234567' → '923001234567'   '+92 300 1234567' → '923001234567'
//   '923001234567' → '923001234567'   '3001234567' → '923001234567'
//   8–15 digits ke bahar → null
function normalizeNumber(n) {
  let d = String(n || '').replace(/\D/g, '');
  if (!d) return null;
  if (d.length === 10 && d.startsWith('0')) d = '92' + d.slice(1);   // 03xx → 92...
  else if (d.length === 11 && d.startsWith('03')) d = '92' + d.slice(1);
  else if (d.length === 10 && d.startsWith('3')) d = '92' + d;       // 3xx bina 0 ke
  if (d.length < 8 || d.length > 15) return null;
  return d;
}

// ─── Days ───────────────────────────────────────────────────────────────────
//   '3' / '3day' / '3 din' → 3. Poora din, 1 se kam nahi, 0 ya ghalat → null.
function parseDays(x) {
  if (x === undefined || x === null) return null;
  const m = String(x).match(/(\d+)/);
  if (!m) return null;
  const d = parseInt(m[1], 10);
  return d >= 1 ? d : null;
}

// ─── Entry helpers ──────────────────────────────────────────────────────────
function isExpired(e, now = Date.now()) {
  return !!e && e.until != null && e.until <= now;
}

// Baaki din (0 = aaj khatam, null = permanent). Ceil taake "7 din" likha ho to
// 7 din baad hi 0 ho, pehle din 7 hi dikhaye.
function daysLeft(e, now = Date.now()) {
  if (!e || e.until == null) return null;
  return Math.max(0, Math.ceil((e.until - now) / DAY_MS));
}

// Public shape: { number, until, daysLeft, permanent } (until null → permanent)
function toPublic(e, now = Date.now()) {
  return { number: e.n, until: e.until ?? null, daysLeft: daysLeft(e, now), permanent: e.until == null };
}

// ─── Read (cache ke saath) ──────────────────────────────────────────────────
//   Purana doc (`numbers: ['923...']` string list) bhi parhta hai — wo entries
//   permanent banti hain (until null). Expired entries parhne par hi saaf
//   kar di jati hain (lazy prune, ek dafa save).
async function loadEntries() {
  const now = Date.now();
  if (cache && now - cacheAt < CACHE_TTL_MS) return cache.filter((e) => !isExpired(e, now));
  const col = metaCol();
  if (!col) {
    if (!warnedNoCol) { warnedNoCol = true; console.log('[premium] Supabase meta col nahi mila — cache-only (khali list)'); }
    return cache ? cache.filter((e) => !isExpired(e, now)) : [];
  }
  try {
    const doc = await col.findOne({ _id: DOC_ID });
    let entries = [];
    if (Array.isArray(doc?.entries)) {
      entries = doc.entries
        .map((e) => ({ n: normalizeNumber(e?.n), until: typeof e?.until === 'number' ? e.until : null }))
        .filter((e) => e.n);
    } else if (Array.isArray(doc?.numbers)) {
      // Purana format (Dec-14 pehli wali premium): strings → permanent entries
      entries = doc.numbers.map((x) => normalizeNumber(x)).filter(Boolean).map((n) => ({ n, until: null }));
    }
    // Dedup (pehli entry jeetti hai), sort by number
    const seen = new Set();
    entries = entries.filter((e) => { if (seen.has(e.n)) return false; seen.add(e.n); return true; })
      .sort((a, b) => (a.n < b.n ? -1 : 1));
    const live = entries.filter((e) => !isExpired(e, now));
    const pruned = entries.length - live.length;
    lastPruned = pruned;
    cache = live;
    cacheAt = now;
    if (pruned > 0) {
      // Expired apne aap hat gaye — Supabase me bhi saaf kar do (fire-and-forget nahi,
      // await karo taake list/prune ka natija pakka ho)
      await saveEntries(live).catch(() => {});
      console.log(`[premium] ${pruned} expired premium apne aap hat gaya`);
    }
    return [...live];
  } catch (e) {
    console.log('[premium] list parhne me masla:', e.message);
    return cache ? cache.filter((e) => !isExpired(e, now)) : [];
  }
}

async function getPremiumNumbers() {
  const entries = await loadEntries();
  return entries.map((e) => e.n);
}

async function getEntry(number) {
  const n = normalizeNumber(number);
  if (!n) return null;
  const entries = await loadEntries();
  const e = entries.find((x) => x.n === n);
  return e ? toPublic(e) : null;
}

async function isPremium(number) {
  const n = normalizeNumber(number);
  if (!n) return false;
  const entries = await loadEntries();
  return entries.some((e) => e.n === n);
}

// ─── Write (cache turant invalidate) ────────────────────────────────────────
async function saveEntries(entries) {
  const list = [...entries].sort((a, b) => (a.n < b.n ? -1 : 1));
  cache = [...list];
  cacheAt = Date.now();
  const col = metaCol();
  if (!col) {
    if (!warnedNoCol) { warnedNoCol = true; console.log('[premium] Supabase meta col nahi mila — sirf memory me save hua'); }
    return list;
  }
  await col.updateOne(
    { _id: DOC_ID },
    { $set: { entries: list, updatedAt: new Date() } },
    { upsert: true },
  );
  return list;
}

// days na do to DEFAULT_DAYS (7). Pehle se premium ho to already:true.
async function addPremium(number, days) {
  const n = normalizeNumber(number);
  const d = days === undefined || days === null ? DEFAULT_DAYS : parseDays(days);
  if (!n || d == null) return { added: false, already: false, invalid: true, numbers: await getPremiumNumbers() };
  const entries = await loadEntries();
  const cur = entries.find((e) => e.n === n);
  if (cur) return { added: false, already: true, entry: toPublic(cur), numbers: entries.map((e) => e.n) };
  const entry = { n, until: Date.now() + d * DAY_MS };
  const saved = await saveEntries([...entries, entry]);
  return { added: true, already: false, entry: toPublic(entry), numbers: saved.map((e) => e.n) };
}

// Add ya update: premium set karo N din ke liye (pehle se ho to waqt badal do).
async function setPremium(number, days) {
  const n = normalizeNumber(number);
  const d = days === undefined || days === null ? DEFAULT_DAYS : parseDays(days);
  if (!n || d == null) return { set: false, invalid: true, numbers: await getPremiumNumbers() };
  const entries = await loadEntries();
  const entry = { n, until: Date.now() + d * DAY_MS };
  const rest = entries.filter((e) => e.n !== n);
  const saved = await saveEntries([...rest, entry]);
  return { set: true, entry: toPublic(entry), numbers: saved.map((e) => e.n) };
}

async function removePremium(number) {
  const n = normalizeNumber(number);
  if (!n) return { removed: false, invalid: true, numbers: await getPremiumNumbers() };
  const entries = await loadEntries();
  if (!entries.some((e) => e.n === n)) return { removed: false, numbers: entries.map((e) => e.n) };
  const saved = await saveEntries(entries.filter((e) => e.n !== n));
  return { removed: true, numbers: saved.map((e) => e.n) };
}

// List: public entries + aakhri load par kitne expired apne aap hate
async function listPremium() {
  const entries = await loadEntries();
  return { entries: entries.map((e) => toPublic(e)), pruned: lastPruned };
}

module.exports = {
  normalizeNumber, parseDays, DEFAULT_DAYS, DAY_MS,
  getPremiumNumbers, getEntry, isPremium, addPremium, setPremium, removePremium, listPremium,
  _setTestCol, _resetTest,
};
