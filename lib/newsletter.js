// lib/newsletter.js — WhatsApp Channel (newsletter): auto-follow + auto-react + "Forwarded from channel" helper
//
//   ► Channels badalni hon to sirf neeche ki DO lists badlo:
//       newsletterJids    — in channels ki nayi post par bot khud react karta hai
//       FollowChannelJids — bot connect hote hi in channels ko follow karta hai
//   ► Menu / ping ka "channel se forward" wala look: withForward({...}) (config.js → newsletter)

'use strict';

const cfg  = require('../config');

// Newsletter channels to react to
const newsletterJids = [
  cfg.newsletter.jid,
  '120363409398296443@newsletter',
];

// Newsletter channels to follow
const FollowChannelJids = [
  cfg.newsletter.jid,
  '120363412658479472@newsletter','120363409398296443@newsletter'
];

// Reaction emojis — yahan se badlo (main code ko haath lagane ki zaroorat nahi)
const reactionEmojis = ['❤️', '👍', '🔥', '😂', '😮', '😎', '💯', '👏', '😍', '🥰', '✨'];

// Follow ki yaad: user ki config me chhota sa flag (channelsFollowedAt).
// Pehle data/followed.json file thi jo Heroku restart par reset ho jati thi,
// is liye har restart par har user ke liye follow dobara call ho jata tha.
// Ab: naya user connect ho to dono channel follow + flag; restart par koi check nahi;
// purane user ka check haftay me sirf ek baar.
const FOLLOW_RECHECK_MS = 7 * 24 * 60 * 60 * 1000;

const lastReactionByChannel = new Map();

// ROUND 3 (2026-12-16): channel ki aakhri dekhi gayi REAL post ka server id.
//   .menu4 (Pick) ka channel card sirf tab banta hai jab
//   forwardedNewsletterMessageInfo me kisi REAL post ka serverMessageId ho —
//   JID + naam se card nahi banta (live proof 2026-12-16), aur fake id kabhi
//   nahi bhejte. Ye id bot ki auto-react listener se aata hai (neeche
//   reactToNewsletterPost me store hota hai); nayi post aate hi update ho
//   jata hai. Restart ke baad pehli post aane tak khaali rehta hai.
const lastChannelPostId = new Map();

/** Channel ki aakhri REAL post ka server id (menu card ke liye) — na ho to null. */
function getLastChannelPostId(channelJid) {
  const v = lastChannelPostId.get(String(channelJid || '').trim());
  return v || null;
}

function cleanJids(jids) {
  if (!Array.isArray(jids)) return [];
  return [...new Set(jids.filter((j) => typeof j === 'string').map((j) => j.trim()).filter(Boolean))];
}

function chooseReaction(channelJid) {
  const previous = lastReactionByChannel.get(channelJid);
  const choices = reactionEmojis.filter((e) => e !== previous);
  const emoji = choices[Math.floor(Math.random() * choices.length)] || reactionEmojis[0];
  lastReactionByChannel.set(channelJid, emoji);
  return emoji;
}

const defaultLog = (msg, level = 'info') => console.log(`[newsletter:${level}] ${msg}`);
const defaultDelay = (ms) => new Promise((r) => setTimeout(r, ms));

async function followConfiguredChannels(conn, number, { log = defaultLog, delayFn = defaultDelay, delayMs = 2000, followedAt = 0, markFollowed } = {}) {
  const channels = cleanJids(FollowChannelJids);
  if (!channels.length) return log(`Auto-follow off for ${number}: FollowChannelJids khali.`, 'info');
  // Haftay ke andar check ho chuka hai to kuch nahi karna (restart par follow call nahi jayegi)
  if (followedAt && Date.now() - Number(followedAt) < FOLLOW_RECHECK_MS) return;

  let allOk = true;
  for (const channelJid of channels) {
    try {
      await conn.newsletterFollow(channelJid);
      log(`Followed ${channelJid} for ${number}`, 'success');
      if (delayMs > 0) await delayFn(delayMs);
    } catch (error) {
      allOk = false;
      // fail hui to flag nahi lagta — agli connection par dobara try hogi
      log(`Follow failed ${number} (${channelJid}): ${error.message}`, 'warning');
    }
  }
  if (allOk && typeof markFollowed === 'function') {
    try { markFollowed(Date.now()); } catch { /* config save fail ho to agli baar phir check hoga */ }
  }
}

async function reactToNewsletterPost(conn, message, { log = defaultLog } = {}) {
  const channelJid = message?.key?.remoteJid;
  if (!cleanJids(newsletterJids).includes(channelJid)) return false;

  const serverId = message?.key?.server_id ?? message?.newsletterServerId;
  if (serverId === undefined || serverId === null || serverId === '') {
    log(`Post skipped ${channelJid}: server_id missing`, 'debug');
    return false;
  }
  // ROUND 3: real post id yaad rakho (menu channel card ke liye) — react
  // fail bhi ho to id phir bhi kaam ki hai, is liye react se PEHLE store karo.
  lastChannelPostId.set(channelJid, String(serverId));
  try {
    const emoji = chooseReaction(channelJid);
    await conn.newsletterReactMessage(channelJid, String(serverId), emoji);
    log(`Reacted ${emoji} to ${serverId} in ${channelJid}`, 'debug');
    return true;
  } catch (error) {
    log(`Reaction failed ${channelJid}/${serverId}: ${error.message}`, 'warning');
    return false;
  }
}

function setupNewsletter(conn, number, { log = defaultLog, delayFn, followDelayMs = 5000, getFollowedAt, markFollowed } = {}) {
  let followTimer;
  let followScheduled = false;

  const scheduleFollow = () => {
    if (followScheduled) return;
    followScheduled = true;
    followTimer = setTimeout(() => {
      followConfiguredChannels(conn, number, {
        log, delayFn, delayMs: 2000,
        followedAt: typeof getFollowedAt === 'function' ? getFollowedAt() : 0,
        markFollowed,
      }).catch((e) => log(`Auto-follow error ${number}: ${e.message}`, 'error'));
    }, followDelayMs);
  };

  const onConnectionUpdate = ({ connection }) => { if (connection === 'open') scheduleFollow(); };

  const onMessagesUpsert = ({ type, messages = [] }) => {
    if (type && type !== 'notify') return;          // purani synced posts par react nahi
    for (const message of messages) {
      reactToNewsletterPost(conn, message, { log }).catch((e) => log(`Handler error: ${e.message}`, 'warning'));
    }
  };

  conn.ev.on('connection.update', onConnectionUpdate);
  conn.ev.on('messages.upsert', onMessagesUpsert);

  return {
    followNow: () => followConfiguredChannels(conn, number, { log, delayFn, delayMs: 0, followedAt: 0, markFollowed }),
    cleanup: () => {
      if (followTimer) clearTimeout(followTimer);
      conn.ev.off('connection.update', onConnectionUpdate);
      conn.ev.off('messages.upsert', onMessagesUpsert);
    },
  };
}

// ─── "Channel se forward" look (menu / ping) ─────────────────────────────────
function forwardContext(extra = {}) {
  return {
    forwardingScore: 999,
    isForwarded: true,
    forwardedNewsletterMessageInfo: {
      newsletterJid: cfg.newsletter.jid,
      newsletterName: cfg.newsletter.name,
      serverMessageId: 143,
    },
    ...extra,
  };
}

/** sock.sendMessage ke content me channel-forward jodta hai: sock.sendMessage(jid, withForward({ text }), opts) */
const withForward = (content) => ({ ...content, contextInfo: { ...(content.contextInfo || {}), ...forwardContext() } });

module.exports = {
  newsletterJids, FollowChannelJids, reactionEmojis,
  followConfiguredChannels, reactToNewsletterPost, setupNewsletter,
  forwardContext, withForward, getLastChannelPostId,
};
