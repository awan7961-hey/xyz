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

'use strict';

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

module.exports = { load, scope, useMongo, flushAll, onFlush, clearGroups };
