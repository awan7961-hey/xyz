'use strict';

const { cmd } = require('../cmd');
const { digits } = require('../lib/functions');
const { isViewOnce, download, buildPayload } = require('../lib/viewonce').tools;

const SHORT_WORDS = new Set(['ok', 'theek', 'nice', 'good', 'acha', 'sahi', 'thanks']);
const ownerJid = (conn) => {
  const id = conn.user?.id || conn.user?.lid || '';
  const number = digits(String(id).split(':')[0]);
  return number ? `${number}@s.whatsapp.net` : null;
};
const prettyFrom = (m, mek, from) => {
  const participant = m.quoted?.sender || m.quoted?.participant || mek?.key?.participant || '';
  const number = digits(participant || from);
  return from.endsWith('@g.us') ? `${number || 'unknown'} (group)` : (number || 'unknown');
};

cmd({
  pattern: 'vv',
  alias: ['viewonce', 'view', ...SHORT_WORDS],
  desc: 'Retrieve view-once media into your own DM (Owner only)',
  category: 'owner',
  filename: __filename,
}, async (conn, mek, m, { from, isCreator, reply, command }) => {
  const word = String(command || 'vv').toLowerCase();
  const quiet = SHORT_WORDS.has(word);
  const destination = ownerJid(conn);
  const tell = (text) => destination ? conn.sendMessage(destination, { text }).catch(() => {}) : Promise.resolve();
  if (!isCreator) return quiet ? undefined : reply('*YEH COMMAND SIRF BOT OWNER KE LIYE HAI 😎*');

  const info = Object.values(mek.message || {}).find((v) => v && typeof v === 'object' && v.contextInfo)?.contextInfo;
  if (!info?.stanzaId) {
    if (!quiet) await reply('*🥺 KISI VIEW ONCE MEDIA KO REPLY KARO*');
    return;
  }

  const key = {
    remoteJid: from,
    id: info.stanzaId,
    ...(info.participant ? { participant: info.participant } : {}),
    ...(mek.key.remoteJidAlt ? { remoteJidAlt: mek.key.remoteJidAlt } : {}),
  };
  const sources = [];
  const stored = conn.getStoredMessage?.(key);
  if (stored) sources.push(['stored original copy', stored]);
  if (info.quotedMessage) sources.push(['quoted copy', info.quotedMessage]);
  const notes = [];
  let result = null;

  try {
    for (const [label, source] of sources) {
      const found = isViewOnce(source);
      if (!found) { notes.push(`${label}: no supported view-once media`); continue; }
      notes.push(`${label}: ${found.type}, mediaKey ${found.media.mediaKey ? 'yes' : 'NO'}, directPath ${found.media.directPath ? 'yes' : 'NO'}`);
      const downloaded = await download(conn, key, source, found);
      if (downloaded.buffer) { result = { found, buffer: downloaded.buffer }; break; }
      notes.push(`${label}: download failed — ${downloaded.error?.message || downloaded.error}`);
    }
    if (!result) {
      notes.push(sources.length ? 'All available copies failed.' : 'No stored/quoted copy; message may have arrived before the bot started.');
      await tell(`❌ .${word} failed\n💬 Chat: ${String(from).split('@')[0]}\n\n🔎 ${notes.join('\n')}`);
      return;
    }

    const caption = `${result.found.media.caption || ''}\n\n👁️ From: ${prettyFrom(m, mek, from)}`.trim();
    const payload = buildPayload(result.found.type, result.buffer, result.found.media, caption);
    if (!payload || !destination) throw new Error('OWNER_DM_UNAVAILABLE');
    await conn.sendMessage(destination, payload);
    if (result.found.type === 'audioMessage') await conn.sendMessage(destination, { text: `👁️ Voice/audio from: ${prettyFrom(m, mek, from)}` });
  } catch (error) {
    await tell(`❌ .${word} failed\n💬 Chat: ${String(from).split('@')[0]}\n⚠️ ${error?.message || error}\n\n🔎 Details:\n${notes.join('\n') || '(none)'}`);
  }
});
