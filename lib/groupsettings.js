'use strict';
// lib/groupsettings.js — group settings + group info (purana lib/group.js) + activity (purana lib/activity.js)
// Level 1 merging (2026-12-11): teen related files ek jagah, behavior waisa hi.

// lib/groupsettings.js — HAR GROUP KI APNI SETTINGS (antilink, antibad, antibot, antisticker, antimedia,
// antimentionstatus, welcome, goodbye). Jis group me on karo sirf usi group par lagti hain.
//
//   const gs = groupSettings(db, groupJid);   gs.get('antiLink')   gs.set('antiLink', 'kick')   gs.all()
//
// Database me: db key "groups" → { [groupJid]: { sirf badli hui values } }   (user ke apne record ke andar)


const DEFAULTS = {
  antiLink:          'off',     // off | on | all | warn | kick | warnkick
  antiBad:           false,
  antiBot:           'off',     // off | delete | warn | kick | warnkick
  antiSticker:       'off',
  antiMedia:         'off',
  antiMentionStatus: 'off',
  antiGcStatus:      'off',     // group ke icon par status (group status) — off | delete | warn | kick | warnkick
  welcome:           false,
  goodbye:           false,
  welcomeMsg:        '',
  goodbyeMsg:        '',
  warns:             {},        // { feature: { number: count } }
};

// Ye features "action modes" lete hain (delete / warn / kick / warnkick).
// antiGcStatus is list me NAHI — use plugins/antigcstatus.js sambhalta hai
// (groupGuard se hata diya taake ek status par do dafa action na ho).
const ACTION_FEATURES = ['antiBot', 'antiSticker', 'antiMedia', 'antiMentionStatus'];

// WhatsApp/Baileys has used several wrappers for group-status posts. Inspect
// nested payloads but do not mistake quoted messages for a fresh status.
function isGroupStatusPost(value, depth = 0, seen = new Set()) {
  if (!value || typeof value !== 'object' || depth > 12 || seen.has(value)) return false;
  seen.add(value);
  for (const [key, child] of Object.entries(value)) {
    if (/^groupStatusMessage(?:V\d+)?$/i.test(key) && child) return true;
    if (key === 'isGroupStatus' && child === true) return true;
    if (key === 'quotedMessage') continue;
    if (child && typeof child === 'object' && isGroupStatusPost(child, depth + 1, seen)) return true;
  }
  return false;
}

function isGroupStatusMention(value, depth = 0, seen = new Set()) {
  if (!value || typeof value !== 'object' || depth > 12 || seen.has(value)) return false;
  seen.add(value);
  for (const [key, child] of Object.entries(value)) {
    if (/^groupStatusMentionMessage$/i.test(key) && child) return true;
    if (key === 'quotedMessage') continue;
    if (child && typeof child === 'object' && isGroupStatusMention(child, depth + 1, seen)) return true;
  }
  return false;
}

// Socket handlers may receive the original proto under different fields,
// depending on where normalization happened. Check each explicit location and
// the event itself; isGroupStatusPost skips quotedMessage to avoid false hits.
function isGroupStatusEvent(msg) {
  if (!msg || typeof msg !== 'object') return false;
  return isGroupStatusPost(msg.message) ||
    isGroupStatusPost(msg._rawMessage) ||
    isGroupStatusPost(msg.rawMessage) ||
    isGroupStatusPost(msg);
}

function extractGroupStatusText(value, depth = 0, seen = new Set(), inStatus = false) {
  if (!value || typeof value !== 'object' || depth > 12 || seen.has(value)) return '';
  seen.add(value);
  const parts = [];
  const statusHere = inStatus || value.isGroupStatus === true || value.contextInfo?.isGroupStatus === true;
  for (const [key, child] of Object.entries(value)) {
    if (key === 'quotedMessage') continue;
    const statusNode = statusHere || /^groupStatusMessage(?:V\d+)?$/i.test(key) ||
      /^groupStatusMentionMessage$/i.test(key) || (key === 'isGroupStatus' && child === true);
    if (statusNode && typeof child === 'string' && /^(?:conversation|text|caption|title|body)$/i.test(key)) {
      parts.push(child);
    } else if (child && typeof child === 'object') {
      const nested = extractGroupStatusText(child, depth + 1, seen, statusNode);
      if (nested) parts.push(nested);
    }
  }
  return parts.join('\n');
}

function groupStatusRevokeContent(groupJid, msg) {
  const key = msg?.key;
  if (!String(groupJid || '').endsWith('@g.us') || !key?.id) return null;
  const participant = key.participant || msg.participant || key.participantAlt || key.participantPn ||
    msg.participantAlt || msg.participantPn;
  if (!participant) return null;
  return {
    protocolMessage: {
      key: { remoteJid: groupJid, id: key.id, fromMe: false, participant },
      type: 0,
    },
  };
}

const ANY_LINK = /(?:\b(?:https?|ftp):\/\/|\bwww\.)[^\s<>()]+|\b(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}(?:\/[^\s<>()]*)?/i;
function groupStatusAction(mode, text) {
  if (mode === 'linkkick') return ANY_LINK.test(String(text || '')) ? 'kick' : null;
  return mode && mode !== 'off' ? mode : null;
}

function groupSettings(db, jid) {
  const read = () => ({ ...DEFAULTS, ...(db.peek('groups')?.[jid] || {}) });
  const userKey = (number) => String(number || '').replace(/\D/g, '') || 'unknown';
  return {
    get: (key) => read()[key],
    all: read,
    set(key, value) {
      const groups = db.get('groups');
      groups[jid] = { ...(groups[jid] || {}), [key]: value };
      db.set('groups', groups);
      return value;
    },
    getUserSetting(key, number, fallback = false) {
      const users = read().userSettings || {};
      return Object.prototype.hasOwnProperty.call(users, userKey(number))
        ? users[userKey(number)][key]
        : fallback;
    },
    setUserSetting(key, number, value) {
      const groups = db.get('groups');
      const group = (groups[jid] = { ...(groups[jid] || {}) });
      group.userSettings = group.userSettings || {};
      group.userSettings[userKey(number)] = { ...(group.userSettings[userKey(number)] || {}), [key]: value };
      db.set('groups', groups);
      return value;
    },
    /** warning count +1 karo aur naya count do */
    addWarn(feature, number) {
      const groups = db.get('groups');
      const g = (groups[jid] = groups[jid] || {});
      g.warns = g.warns || {};
      g.warns[feature] = g.warns[feature] || {};
      g.warns[feature][number] = (g.warns[feature][number] || 0) + 1;
      db.set('groups', groups);
      return g.warns[feature][number];
    },
    clearWarn(feature, number) {
      const groups = db.get('groups');
      if (groups[jid]?.warns?.[feature]) {
        delete groups[jid].warns[feature][number];
        db.set('groups', groups);
      }
    },
    /** Is group ki saari settings default par */
    reset() {
      const groups = db.get('groups');
      delete groups[jid];
      db.set('groups', groups);
    },
  };
}

function scopedUserKey(chatJid, number) {
  return `${String(chatJid || '')}:${String(number || '').replace(/\D/g, '') || 'unknown'}`;
}

function getScopedUserSetting(db, chatJid, number, key, fallback = false) {
  const values = db.peek('stickerReactUsers') || {};
  return Object.prototype.hasOwnProperty.call(values, scopedUserKey(chatJid, number))
    ? values[scopedUserKey(chatJid, number)][key]
    : fallback;
}

function setScopedUserSetting(db, chatJid, number, key, value) {
  const values = db.get('stickerReactUsers') || {};
  const id = scopedUserKey(chatJid, number);
  values[id] = { ...(values[id] || {}), [key]: value };
  db.set('stickerReactUsers', values);
  return value;
}


// ─── purana lib/group.js ───
// lib/group.js — group ki maloomat: kaun admin hai, bot admin hai ya nahi


const { digits } = require('./functions');

const cache = new Map();          // groupJid → { time, meta }
const TTL   = 30 * 1000;          // 30 second cache (WhatsApp rate-limit se bachne ke liye)

/** Participant ki saari ids (id / lid / phoneNumber) sirf digits me */
const participantIds = (p) => [p.id, p.jid, p.lid, p.phoneNumber].filter(Boolean).map(digits);

async function getMetadata(sock, jid) {
  // Cache har session ka alag: pehle ek user ke socket ki metadata doosre user ko mil jati thi
  const key = `${sock.sessionId || ''}:${jid}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.time < TTL) return hit.meta;
  const meta = await sock.groupMetadata(jid);
  cache.set(key, { time: Date.now(), meta });
  if (cache.size > 2000) cache.delete(cache.keys().next().value);
  return meta;
}

/**
 * @param {object} sock
 * @param {string} jid        group jid
 * @param {string} senderJid  message bhejne wale ka jid
 * @param {string[]} extraIds  sender ke aur ids (asli number wagaira)
 * @returns {Promise<{ meta, admins, isAdmin, isBotAdmin }>}
 */
async function getGroupInfo(sock, jid, senderJid, extraIds = []) {
  const meta = await getMetadata(sock, jid);

  const admins  = meta.participants.filter((p) => p.admin === 'admin' || p.admin === 'superadmin');
  const meIds   = [sock.user?.id, sock.user?.lid].filter(Boolean).map(digits);
  const senders = [digits(senderJid), ...extraIds];

  return {
    meta,
    admins,
    isAdmin:    admins.some((p) => participantIds(p).some((i) => senders.includes(i))),
    isBotAdmin: admins.some((p) => participantIds(p).some((i) => meIds.includes(i))),
  };
}



// ─── purana lib/activity.js ───
// lib/activity.js — group me kaun kab bola (".inactive" ke liye)
//
//   touch(sock, groupJid, [ids])      har group message par (automation.js)
//   report(sock, groupJid, members, days)
//
//   Data memory me rehta hai aur har 30 sec me (dirty ho to) user ke database record me save hota hai.



const mem    = new Map();          // sessionId → { data, timer }
const SAVE_MS = 30 * 1000;
const MAX_PER_GROUP = 3000;

const slot = (sock) => {
  if (!mem.has(sock.sessionId)) {
    // Sirf panel/RAM: activity DB me nahi jati (pehle har 30s poora settings document Supabase me likha jata tha).
    // Restart par activity reset ho jati hai, ye temporary data hai.
    mem.set(sock.sessionId, { data: {}, timer: null });
  }
  return mem.get(sock.sessionId);
};

function save(sock) {
  const s = slot(sock);
  clearTimeout(s.timer);
  s.timer = null;
  // DB write band: sirf RAM me rehta hai
}

function touch(sock, groupJid, ids) {
  const s = slot(sock);
  const g = (s.data[groupJid] = s.data[groupJid] || { since: Date.now(), seen: {} });
  const now = Date.now();
  for (const id of ids.filter(Boolean)) g.seen[id] = now;
  if (Object.keys(g.seen).length > MAX_PER_GROUP) {           // bohat purane hata do
    const sorted = Object.entries(g.seen).sort((a, b) => b[1] - a[1]).slice(0, MAX_PER_GROUP);
    g.seen = Object.fromEntries(sorted);
  }
  if (!s.timer) { s.timer = setTimeout(() => save(sock), SAVE_MS); s.timer.unref?.(); }
}

/** members = [{ ids:[digits…], jid }] → jo `days` din se chup hain */
function inactiveMembers(sock, groupJid, members, days) {
  const g = slot(sock).data[groupJid];
  const since  = g?.since || Date.now();
  const limit  = Date.now() - days * 86400000;
  const seen   = g?.seen || {};
  const list = members.filter((m) => {
    const last = Math.max(0, ...m.ids.map((i) => seen[i] || 0));
    return last < limit;
  });
  return { list, since, tracked: !!g };
}

// Activity temporary hai: band hone par save nahi hoti



module.exports = {
  groupSettings, GROUP_DEFAULTS: DEFAULTS, ACTION_FEATURES, getScopedUserSetting, setScopedUserSetting,
  isGroupStatusPost, isGroupStatusEvent, isGroupStatusMention, extractGroupStatusText, groupStatusRevokeContent, groupStatusAction,
  hasAnyLink: (text) => ANY_LINK.test(String(text || '')),
  getGroupInfo, getMetadata, participantIds,
  activity: { touch, inactiveMembers },
};
