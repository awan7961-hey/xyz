// lib/authstate.js — Supabase auth state (creds + signal keys) — useMultiFileAuthState ka behtar badal
//
//   Kyun?  Pehle sirf creds.json Supabase me jata tha, signal keys local folder me. Redeploy par keys ud jati thin,
//   creds wapas aa jati thin → "No session found to decrypt", "Bad MAC", "transaction failed, rolling back"
//   aur phone par "Waiting for this message". Ab keys bhi Supabase me hain.
//
//   • Memory cache: Baileys ko kabhi DB ke intezar me atakna nahi parta
//   • Write fail ho to throw NAHI karta → "transaction failed, rolling back" nahi aata; background me
//     dobara koshish (auto-recovery) hoti rehti hai
//   • Ek hi number ke saare docs `n` field se milte hain → wipe asan

'use strict';

const fs   = require('fs');
const path = require('path');

const FLUSH_RETRIES  = 4;
const RETRY_BG_MS    = 2000;
// FIX 2026-12-13 ("Waiting for this message"): keys 1 sec baad likhi jati thin — crash par
// us 1 sec ki keys kho jati thin aur phone purana session dhoondta rehta tha. Ab 200ms.
// (Dec-14: main par ye hissa reh gaya tha — KEY_FLUSH_MS abhi bhi 1000 tha. Ab port kar diya.)
const KEY_FLUSH_MS   = 200;      // keys ek sath likhne ka waqfa — har message par DB ka intezar NAHI (yahi bot ko slow karta tha)
// Sender-key / session keys foran likho — in ke baghair phone message decrypt hi nahi kar sakta.
const IMMEDIATE_TYPES = new Set(['sender-key', 'session']);
const CACHE_MAX      = 20000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Sach me linked? creds.me to pairing code MAANGTE hi ban jata hai (adhoori pairing bhi "linked" lagti thi →
// har restart par kachra sessions par 5 koshishein). creds.account sirf kamyab pairing ke baad aata hai.
const isLinkedCreds = (c) => !!(c?.me && c?.account);

/**
 * @param {string} number
 * @param {object} col   "auth" collection (Supabase pg shim)
 * @param {{ BufferJSON, initAuthCreds, proto }} [b]  (test ke liye; warna Baileys se)
 * @param {object} [legacyCol]  purana "sessions" collection (sirf creds) — migrate ke liye (v2 me khaali stub)
 * @param {object} [opts]  { expectLinked?: () => Promise<boolean> } — registry ke mutabiq number linked hai?
 */
async function useSupabaseAuthState(number, col, b, legacyCol, opts = {}) {
  const { BufferJSON, initAuthCreds, proto } = b || require('wahab-baileys');
  const credsId = `${number}|creds`;
  const keyId   = (name) => `${number}|${name}`;
  const ser = (v) => JSON.stringify(v, BufferJSON.replacer);
  const des = (s) => JSON.parse(s, BufferJSON.reviver);

  // ── creds load (ya purane format se migrate, ya bilkul naye) ──────────────
  // FIX 2026-12-13 ("Waiting for this message"): creds na milen to pehle chup-chap NAYI
  // identity bana li jati thi — phone bot ko pehchanta hi nahi, messages decrypt nahi hote.
  // Ab: pehle 3 baar dobara parho (transient read fail ho sakta hai); phir bhi na mile AUR
  // registry ke mutabiq number linked ho to ZOR se error do, nayi identity kabhi na banao.
  // Sirf tab nayi identity banao jab number waqai linked nahi (nayi pairing ka rasta).
  // (Dec-14: main par ye hissa reh gaya tha — `creds = creds || initAuthCreds()` chup-chap
  // nayi identity bana raha tha. Ab port kar diya.)
  let creds;
  let doc = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try { doc = await col.findOne({ _id: credsId }); break; }
    catch (e) {
      console.error(`[AWAN-MD] ⚠️ +${number}: creds read fail (koshish ${attempt + 1}/3): ${e.message}`);
      if (attempt < 2) await sleep(300 * (attempt + 1));
    }
  }
  if (doc?.v) {
    creds = des(doc.v);
  } else {
    const legacy = legacyCol ? await legacyCol.findOne({ _id: number }).catch(() => null) : null;
    if (legacy?.creds) {
      try {
        creds = des(legacy.creds);
        console.log(`[AWAN-MD] 🔁 +${number}: purana session naye Supabase format me migrate hua`);
      } catch { creds = null; }
    }
    if (!creds) {
      let expectLinked = false;
      try { expectLinked = !!(await opts.expectLinked?.()); } catch { expectLinked = false; }
      if (expectLinked) {
        throw new Error(`+${number}: creds Supabase me nahi mile jabke number registry me LINKED hai — nayi identity NAHI banai (transient read fail ho sakta hai, dobara koshish karo)`);
      }
      creds = initAuthCreds();
    }
  }

  const cache = new Map();      // "type-id" → value
  const dirty = new Map();      // "type-id" → value | null (null = delete) — abhi DB me nahi likha
  let credsDirty = false;
  let flushing = null;
  let bgTimer = null;
  let keyTimer = null;
  let closed = false;

  // ── DB me likhna (retry ke saath, kabhi throw nahi) ───────────────────────
  async function writeOnce() {
    const snapshot = new Map(dirty);
    const ops = [];
    if (credsDirty) {
      ops.push({ updateOne: { filter: { _id: credsId }, update: { $set: { n: number, v: ser(creds), linked: isLinkedCreds(creds), at: new Date() } }, upsert: true } });
    }
    for (const [name, value] of snapshot) {
      if (value === null) ops.push({ deleteOne: { filter: { _id: keyId(name) } } });
      else ops.push({ updateOne: { filter: { _id: keyId(name) }, update: { $set: { n: number, v: ser(value), at: new Date() } }, upsert: true } });
    }
    if (!ops.length) return;
    const wasCredsDirty = credsDirty;
    credsDirty = false;
    try {
      await col.bulkWrite(ops, { ordered: false });
      for (const [name, value] of snapshot) if (dirty.get(name) === value) dirty.delete(name);   // beech me naya na aaya ho to
    } catch (e) {
      if (wasCredsDirty) credsDirty = true;
      throw e;
    }
  }

  async function flush() {
    if (closed) return;
    while (flushing) await flushing;                 // chalti hui write khatam ho, phir jo naya bacha wo likho
    if (!dirty.size && !credsDirty) return;
    flushing = (async () => {
      let lastErr;
      for (let i = 0; i < FLUSH_RETRIES; i++) {
        try { await writeOnce(); lastErr = null; break; }
        catch (e) { lastErr = e; await sleep(300 * (i + 1)); }
      }
      if (lastErr) {
        console.error(`[AWAN-MD] ⚠️ +${number}: Supabase write fail (${lastErr.message}) — background me dobara koshish hogi`);
        scheduleBg();
      }
    })().finally(() => { flushing = null; });
    return flushing;
  }

  function scheduleBg() {
    if (bgTimer || closed) return;
    bgTimer = setTimeout(async () => {
      bgTimer = null;
      await flush();
      if ((dirty.size || credsDirty) && !closed) scheduleBg();
    }, RETRY_BG_MS);
    bgTimer.unref?.();
  }

  // Keys: memory me foran, DB me 300ms baad ek bulkWrite (Baileys ko DB round-trip ka intezar nahi)
  function scheduleKeys() {
    if (keyTimer || closed) return;
    keyTimer = setTimeout(() => { keyTimer = null; flush().catch(() => {}); }, KEY_FLUSH_MS);
    keyTimer.unref?.();
  }

  const trimCache = () => {
    if (cache.size <= CACHE_MAX) return;
    // Sab se purane aadhe hatao (pehle saara cache ud jata tha, phir sab Supabase se dobara parhna parta tha)
    let remove = Math.floor(cache.size / 2);
    for (const k of cache.keys()) {
      if (remove <= 0) break;
      if (!dirty.has(k)) { cache.delete(k); remove--; }
    }
  };

  // ── Baileys ka interface ──────────────────────────────────────────────────
  const keys = {
    async get(type, ids) {
      const out = {};
      const miss = [];
      for (const id of ids) {
        const name = `${type}-${id}`;
        if (cache.has(name)) { const v = cache.get(name); if (v != null) out[id] = v; }
        else miss.push(id);
      }
      if (miss.length) {
        // FIX 2026-12-13: DB read fail ho to khaali jawab NAHI — 3 baar dobara koshish karo.
        // Khaali jawab par Baileys naye session bana leta hai aur phone "Waiting for this message" dikhata hai.
        // (Dec-14: main par ye hissa reh gaya tha — ek fail par khaali jawab milta tha. Ab port kar diya.)
        let rows = [];
        let readErr = null;
        for (let attempt = 0; attempt < 3; attempt++) {
          try {
            rows = await col.find({ _id: { $in: miss.map((id) => keyId(`${type}-${id}`)) } }).toArray();
            readErr = null;
            break;
          } catch (e) {
            readErr = e;
            console.error(`[AWAN-MD] ⚠️ +${number}: keys read fail (${type}, koshish ${attempt + 1}/3): ${e.message}`);
            if (attempt < 2) await sleep(200 * (attempt + 1));
          }
        }
        if (readErr) console.error(`[AWAN-MD] ❌ +${number}: keys read 3 baar fail (${type}) — khaali wapas ja raha hai, Baileys naye session bana sakta hai`);
        const byId = new Map(rows.map((r) => [r._id, r.v]));
        for (const id of miss) {
          const name = `${type}-${id}`;
          let value = null;
          const raw = byId.get(keyId(name));
          if (raw) { try { value = des(raw); } catch { value = null; } }
          if (type === 'app-state-sync-key' && value) value = proto.Message.AppStateSyncKeyData.fromObject(value);
          cache.set(name, value);
          if (value != null) out[id] = value;
        }
        trimCache();
      }
      return out;
    },

    async set(data) {
      let immediate = false;
      for (const type of Object.keys(data)) {
        if (IMMEDIATE_TYPES.has(type)) immediate = true;   // sender-key / session: phone in ke baghair decrypt nahi kar sakta
        for (const id of Object.keys(data[type])) {
          const name  = `${type}-${id}`;
          const value = data[type][id] ?? null;
          if (value === null) cache.delete(name); else cache.set(name, value);
          dirty.set(name, value);
        }
      }
      // FIX 2026-12-13: sender-key/session keys foran likho (batch ka intezar nahi);
      // baqi keys pehle jaisi 200ms batch me. Restart/close par flush() baqi sab likh deta hai.
      if (immediate) flush().catch(() => {});
      else scheduleKeys();
    },
  };

  const state = { creds, keys };

  return {
    state,
    saveCreds: async () => { credsDirty = true; await flush(); },
    flush: async () => { await flush(); if (dirty.size || credsDirty) await flush(); },
    close: async () => {
      clearTimeout(keyTimer); keyTimer = null;
      try { await flush(); if (dirty.size || credsDirty) await flush(); } catch { /* theek hai */ }
      closed = true; clearTimeout(bgTimer);
    },
  };
}

// ─── Supabase na ho to purana file-based tareeqa (single server) ────────────────
async function useFileAuthState(dir) {
  const { useMultiFileAuthState } = require('wahab-baileys');
  fs.mkdirSync(dir, { recursive: true });
  const r = await useMultiFileAuthState(dir);
  return { state: r.state, saveCreds: r.saveCreds, flush: async () => {}, close: async () => {} };
}

module.exports = { useSupabaseAuthState, useFileAuthState, isLinkedCreds };
