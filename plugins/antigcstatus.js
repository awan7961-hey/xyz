'use strict';
// plugins/antigcstatus.js — ANTI GROUP-STATUS (per-group protection)
//
//   Har group ki apni setting: `.antigcstatus on` / `.antigcstatus off`
//   (owner ya group admin). Default OFF.
//
//   ON ho to: koi NON-ADMIN member group icon par status lagaye to bot
//     1. status DELETE karta hai (admin revoke),
//     2. us member ko group me WARNING deta hai (mention ke saath),
//     3. 3rd warning par member ko group se REMOVE kar deta hai.
//   Agar status ke text/caption me GROUP LINK ho (chat.whatsapp.com ya koi
//   group link) to foran warn + REMOVE — 3 warning ka intezar nahi.
//   Group admins aur owner/sudo par kabhi action nahi hota. Bot admin na ho
//   to kuch nahi karta (kabhi crash nahi).
//
//   Detection: Azahra AntiStatus v4.0 ke ideas (multi-layer) is bot ke
//   conventions par — lib/groupsettings.js ke helpers + statusAttributions /
//   statusSourceType / groupMentions layers. Reference file ka tenant/Mongo
//   machinery (tenantConfigs, settingsShim, tgId) NAHI liya — settings yahan
//   per user-number + per group Supabase me hain (groups[jid].antiGcStatus).
//   CRITICAL GUARD: group chat me seedha bheji hui normal media (photo/video/
//   audio/sticker/document) kabhi status nahi mani jati.
//
//   Hook: lib/automation.js → onMessage() ke group-status branch se chalta hai
//   (antilink/antibad jaisa hi pattern) — plugins par depend nahi karta.

const { cmd } = require('../cmd');
const { groupSettings, isGroupStatusEvent, extractGroupStatusText, hasAnyLink, getGroupInfo } = require('../lib/groupsettings');
const { database } = require('../lib/supabase');
const { digits } = require('../lib/functions');
const { generateWAMessageFromContent } = require('wahab-baileys');

const MAX_WARN = 3;   // 3rd warning par remove
const GROUP_LINK_RE = /chat\.whatsapp\.com\/[A-Za-z0-9]{10,}/i;

// ── Detection (multi-layer, reference ke ideas + lib helpers) ───────────────
function walkNodes(value, visit, depth = 0, seen = new Set()) {
  if (!value || typeof value !== 'object' || depth > 6 || seen.has(value)) return;
  seen.add(value);
  visit(value);
  for (const [k, child] of Object.entries(value)) {
    if (k === 'quotedMessage') continue;   // quoted status ko fresh status na samjho
    if (child && typeof child === 'object') walkNodes(child, visit, depth + 1, seen);
  }
}

// Reference: statusAttributions GROUP_STATUS (type 4), statusSourceType,
// groupMentions, status@broadcast — lib helper ke upar extra layers.
function analyzeGroupStatus(msg) {
  if (!msg || typeof msg !== 'object') return { isStatus: false, type: null, targetGroups: [] };
  const from = msg.key?.remoteJid || '';
  const isGroupChat = typeof from === 'string' && from.endsWith('@g.us');
  const targetGroups = new Set();
  if (isGroupChat) targetGroups.add(from);

  // CRITICAL GUARD: seedhi group media sirf tab status hai jab koi EXPLICIT
  // status marker mile (neeche layers 1–2) — marker ke baghair kabhi nahi.
  // Is liye guard yahan return nahi karta: pehle dono layers check hoti hain
  // (groupStatusMessage/isGroupStatus, phir statusAttributions waghera), aur
  // marker na mile to aakhir me false milta hai — normal media kabhi nahi pakdi jati.
  // Layer 1: lib helper (groupStatusMessage/V2, isGroupStatus, nested wrappers).
  if (isGroupStatusEvent(msg)) {
    return { isStatus: true, type: 'group', targetGroups: [...targetGroups] };
  }

  // Layer 2: WhatsApp official attributions / source type / mentions.
  let detected = null;
  const sources = [msg.message, msg._rawMessage, msg.rawMessage].filter(Boolean);
  for (const src of sources) {
    walkNodes(src, (node) => {
      const ci = node.contextInfo;
      if (!ci || typeof ci !== 'object') return;
      if (Array.isArray(ci.statusAttributions) && ci.statusAttributions.some((sa) =>
        sa && (sa.groupStatus || sa.type === 4 || sa.type === 'GROUP_STATUS'))) detected = 'group';
      if (ci.statusSourceType !== undefined && ci.statusSourceType !== null) detected = detected || 'group';
      if (ci.statusAttributionType !== undefined && ci.statusAttributionType !== null && ci.statusAttributionType !== 0) detected = detected || 'group';
      if (Array.isArray(ci.groupMentions) && ci.groupMentions.length > 0) {
        detected = 'mention';
        for (const g of ci.groupMentions) {
          const jid = (g && (g.groupJid || g.groupId)) || (typeof g === 'string' ? g : null);
          if (jid && typeof jid === 'string' && jid.endsWith('@g.us')) targetGroups.add(jid);
        }
      }
      if (ci.remoteJid === 'status@broadcast') detected = detected || (isGroupChat ? 'group' : 'mention');
      if (ci.groupJid && typeof ci.groupJid === 'string' && ci.groupJid.endsWith('@g.us')) targetGroups.add(ci.groupJid);
    });
    if (detected) break;
  }
  if (detected === 'group') return { isStatus: true, type: 'group', targetGroups: [...targetGroups] };
  return { isStatus: false, type: null, targetGroups: [] };
}

// ── Revoke (multi-stage, PN/LID candidates — reference ka tareeqa) ──────────
function sameUser(a, b) {
  if (!a || !b) return false;
  return String(a).split('@')[0].split(':')[0] === String(b).split('@')[0].split(':')[0];
}

async function resolveRevokeCandidates(sock, groupJid, participant, participantAlt) {
  const out = new Set();
  for (const raw of [participant, participantAlt].filter(Boolean)) {
    out.add(raw);
    if (String(raw).includes(':')) out.add(String(raw).split(':')[0] + '@s.whatsapp.net');
  }
  try {
    const meta = await sock.groupMetadata(groupJid).catch(() => null);
    if (meta?.participants) {
      for (const raw of [...out]) {
        const num = String(raw).split('@')[0].split(':')[0];
        const p = meta.participants.find((part) =>
          [part.id, part.lid, part.phoneNumber, part.pn].some((x) => x && String(x).split('@')[0].split(':')[0] === num));
        if (p) {
          if (p.id) out.add(p.id.includes(':') ? p.id.split(':')[0] + '@s.whatsapp.net' : p.id);
          if (p.lid) out.add(p.lid);
        }
      }
    }
  } catch { /* metadata na mile to raw candidates hi kafi hain */ }
  return [...out].filter(Boolean);
}

async function revokeGroupStatus(sock, groupJid, statusId, participant, participantAlt) {
  if (!sock || !groupJid || !statusId) return false;
  const candidates = await resolveRevokeCandidates(sock, groupJid, participant, participantAlt);
  if (!candidates.length && participant) candidates.push(participant);
  let ok = false;

  // Stage 1: Baileys admin delete (har PN/LID candidate par).
  for (const part of candidates) {
    try {
      await sock.sendMessage(groupJid, {
        delete: { remoteJid: groupJid, fromMe: false, id: statusId, participant: part },
      });
      ok = true;
    } catch { /* agla candidate */ }
  }
  // Stage 2: raw protocolMessage REVOKE (edit='8') — group status ka asli tareeqa.
  for (const part of candidates) {
    try {
      const revokeContent = {
        protocolMessage: {
          key: { remoteJid: groupJid, fromMe: false, id: statusId, participant: part },
          type: 0, // REVOKE
        },
      };
      const revoke = generateWAMessageFromContent(groupJid, revokeContent, { userJid: sock.user?.id });
      await sock.relayMessage(groupJid, revoke.message, {
        messageId: revoke.key.id,
        additionalAttributes: { edit: '8' },
        additionalNodes: [{ tag: 'meta', attrs: { is_group_status: 'true', origin: 'group_status' } }],
      });
      ok = true;
    } catch { /* agla candidate */ }
  }
  return ok;
}

// ── Handler (automation.js se chalta hai) ────────────────────────────────────
async function handleAntiGcStatus(sock, msg) {
  try {
    const jid = msg?.key?.remoteJid;
    if (!jid || !jid.endsWith('@g.us') || msg.key.fromMe) return false;
    const db = database.scope(sock.sessionId);
    const gs = groupSettings(db, jid);
    const mode = gs.get('antiGcStatus');
    if (!mode || mode === 'off') return false;   // default OFF, sirf ON wale group par

    const analysis = analyzeGroupStatus(msg);
    if (!analysis.isStatus || analysis.type !== 'group') return false;

    const sender = msg.key.participant || msg.participant || '';
    if (!sender) return false;
    const { isAdmin, isBotAdmin } = await getGroupInfo(sock, jid, sender, [sender]).catch(() => ({}));
    if (isAdmin) return false;   // group admin ka status — chhoo bhi nahi
    if (!isBotAdmin) {
      console.log(`[antigcstatus] bot ${jid} me admin nahi — status delete nahi kar sakta.`);
      return false;
    }

    const num = digits(sender);
    const statusText = [extractGroupStatusText(msg), extractGroupStatusText(msg._rawMessage)]
      .filter(Boolean).join('\n');
    const hasLink = hasAnyLink(statusText) || GROUP_LINK_RE.test(statusText);

    // Pehle status DELETE (revoke), phir warning/remove.
    const revoked = await revokeGroupStatus(sock, jid, msg.key.id, sender, msg.key.participantAlt || msg.participantAlt);
    if (revoked) console.log(`[AWAN-MD] [${sock.sessionId}] group status revoked (${msg.key.id})`);
    else console.warn(`[antigcstatus] revoke fail hua (${msg.key.id}) — status reh sakta hai.`);

    const notify = (text) => sock.sendMessage(jid, { text, mentions: [sender] }, { quoted: msg }).catch(() => {});

    // LINK: warn + foran REMOVE (3 warning ka intezar nahi).
    if (hasLink) {
      gs.clearWarn('antiGcStatus', num);
      await notify(
        `🚫 *Anti-GC-Status — Link*\n@${num} group status me group link share karna mana hai — status delete kar diya gaya aur aap ko group se remove kar diya gaya.`);
      await sock.groupParticipantsUpdate(jid, [sender], 'remove').catch((e) =>
        console.warn('[antigcstatus] link wale member ko remove nahi kar saka:', e?.message || e));
      return true;
    }

    const count = gs.addWarn('antiGcStatus', num);
    if (count >= MAX_WARN) {
      gs.clearWarn('antiGcStatus', num);
      await notify(
        `👢 *Anti-GC-Status*\n@${num} ne ${MAX_WARN} baar group status lagaya — group se remove kar diya gaya.`);
      await sock.groupParticipantsUpdate(jid, [sender], 'remove').catch((e) =>
        console.warn('[antigcstatus] member ko remove nahi kar saka:', e?.message || e));
      return true;
    }
    await notify(
      `⚠️ *Anti-GC-Status — Warning ${count}/${MAX_WARN}*\n@${num} group ke icon par status lagana mana hai — status delete kar diya gaya.\n_${MAX_WARN}rd baar par group se remove kar diya jayega._`);
    return true;
  } catch (e) {
    console.error('[antigcstatus] handler error:', e?.message || e);
    return false;
  }
}

// ── Command: .antigcstatus on / off (owner ya group admin) ───────────────────
const MODE_TEXT = {
  off: 'OFF ❌', delete: 'ON ✅ — sirf status delete', warn: 'ON ✅ — delete + warning',
  kick: 'ON ✅ — delete + foran kick', warnkick: `ON ✅ — delete + warning (${MAX_WARN}rd par kick)`,
  linkkick: 'ON ✅ — link wala status delete + kick',
};
cmd({
  pattern: 'antigcstatus',
  desc: 'Group status lagana mana (per-group)',
  category: 'group',
  groupOnly: true,
  adminOnly: true,
  filename: __filename,
}, async (conn, mek, m, ctx) => {
  const gs = groupSettings(ctx.db, ctx.from);
  const arg = (ctx.args[0] || '').toLowerCase();
  const map = { off: 'off', on: 'warnkick', del: 'delete', delete: 'delete', warn: 'warn', kick: 'kick', warnkick: 'warnkick', link: 'linkkick' };
  if (!(arg in map)) {
    return ctx.reply(
      `🚫 *Anti-GC-Status*\n_Group ke icon par status lagana mana_\n\n📊 Is group me: ${MODE_TEXT[gs.get('antiGcStatus')] || 'OFF ❌'}\n\n` +
      `${ctx.prefix}antigcstatus on — delete + warning, ${MAX_WARN}rd par kick\n` +
      `${ctx.prefix}antigcstatus del — sirf delete\n` +
      `${ctx.prefix}antigcstatus warn — delete + warning\n` +
      `${ctx.prefix}antigcstatus kick — delete + foran kick\n` +
      `${ctx.prefix}antigcstatus link — link wala status delete + kick\n` +
      `${ctx.prefix}antigcstatus off — band\n\n` +
      `_Sirf is group par lagu. Link wale status par hamesha warn + foran remove. Admins / owner par nahi._`);
  }
  gs.set('antiGcStatus', map[arg]);
  const botNote = ctx.isBotAdmins ? '' : '\n\n⚠️ Bot abhi group admin nahi hai — delete / kick tabhi chalega jab bot ko admin banaoge.';
  return ctx.reply(`🚫 *Anti-GC-Status* (is group me)\n📊 ${MODE_TEXT[map[arg]]}${botNote}`);
});

module.exports = { analyzeGroupStatus, revokeGroupStatus, handleAntiGcStatus, GROUP_LINK_RE, MAX_WARN };
