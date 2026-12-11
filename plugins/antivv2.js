'use strict';

const { noPrefix } = require('../lib/noprefix');
const { digits } = require('../lib/functions');
const { isViewOnce, download, buildPayload, unwrap } = require('../lib/viewonce').tools;

function ownerSelfJid(sock) {
  const id = sock.user?.id || sock.user?.lid || '';
  const number = digits(String(id).split(':')[0]);
  return number ? `${number}@s.whatsapp.net` : null;
}

const WORDS = [
  'nice', 'oh', 'good', 'cute', 'ok', 'wow', 'super', '🌝', '🥵', '💋', '👍', '🌚', '😘', '❤️', '😍', '🔥', '👀', '🙂', '😩',
  'save', 'send', 'sendme', 'send me', 'okay', 'achha', 'acha', 'theek', 'theek hai', 'zabardast', 'beautiful', 'op', 'cool', 'great', 'done', 'yes',
  'han', 'haan', 'ji', 'jee', 'bhejo', 'bhej do', 'bhejdo', 'bhejo na', 'save kro', 'save kr', 'send kro', 'send kr', 'dm', 'le lo', 'de do',
  '📸', '💾', '✨', '💖', '✅', '💯', '👌', '⚡',
];

noPrefix({ name: 'antivv2', words: WORDS, ownerOnly: true, replyOnly: true, filename: __filename }, async (sock, mek, m, ctx) => {
  const info = ctx.contextInfo;
  if (!info?.quotedMessage || !info.stanzaId || !ctx.jid) return;
  const key = {
    remoteJid: ctx.jid,
    id: info.stanzaId,
    ...(info.participant ? { participant: info.participant } : {}),
    ...(mek.key.remoteJidAlt ? { remoteJidAlt: mek.key.remoteJidAlt } : {}),
  };
  const sources = [];
  const stored = sock.getStoredMessage?.(key);
  if (stored) sources.push(['stored original copy', stored]);
  sources.push(['quoted copy', info.quotedMessage]);
  const notes = [];
  const destination = ownerSelfJid(sock);

  try {
    let result = null;
    for (const [label, source] of sources) {
      const found = isViewOnce(source);
      if (!found) { notes.push(`${label}: no supported view-once media`); continue; }
      notes.push(`${label}: ${found.type}, mediaKey ${found.media.mediaKey ? 'yes' : 'NO'}, directPath ${found.media.directPath ? 'yes' : 'NO'}`);
      const downloaded = await download(sock, key, source, found);
      if (downloaded.buffer) { result = { found, buffer: downloaded.buffer }; break; }
      notes.push(`${label}: download failed — ${downloaded.error?.message || downloaded.error}`);
    }
    if (!result || !destination) {
      console.error('[AWAN-MD][antivv2]', notes.join(' | ') || 'OWNER_DM_UNAVAILABLE');
      return;
    }
    const caption = `${result.found.media.caption || ''}\n\n👁️ From: ${String(ctx.jid).split('@')[0]}`.trim();
    const payload = buildPayload(result.found.type, result.buffer, result.found.media, caption);
    if (payload) await sock.sendMessage(destination, payload);
    if (result.found.type === 'audioMessage') await sock.sendMessage(destination, { text: `👁️ Voice/audio from: ${String(ctx.jid).split('@')[0]}` });
  } catch (error) {
    // Failure details console/private path only; never leak into source chat.
    console.error('[AWAN-MD][antivv2]', error?.message || error, notes.join(' | '));
  }
});

module.exports = { unwrap, getViewOnceInfo: isViewOnce, buildPayload };
