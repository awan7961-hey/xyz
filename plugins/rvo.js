'use strict';

const { cmd } = require('../cmd');
const { isViewOnce, download, buildPayload } = require('../lib/viewonce').tools;
const viewOnceCache = require('../lib/viewonce').cache;

cmd({
  pattern: 'rvo',
  alias: ['replyvo', 'viewoncereturn'],
  desc: 'Download a replied view-once media into the same chat',
  category: 'owner',
  ownerOnly: true,
  filename: __filename,
}, async (conn, mek, m, { from, reply }) => {
  const context = Object.values(mek.message || {}).find((value) => value && typeof value === 'object' && value.contextInfo)?.contextInfo;
  const stanzaId = context?.stanzaId;
  if (!stanzaId) return reply('Reply to a view-once photo, video, audio, sticker, or document with .rvo');

  const key = {
    remoteJid: from,
    id: stanzaId,
    ...(context.participant ? { participant: context.participant } : {}),
    ...(mek.key.remoteJidAlt ? { remoteJidAlt: mek.key.remoteJidAlt } : {}),
  };
  const quoted = context.quotedMessage;
  const notes = [];

  try {
    // Disk cache is checked first: WhatsApp often strips the quoted media key.
    const cached = await viewOnceCache.resolve(key);
    if (cached) {
      const payload = viewOnceCache.payload(cached, '🔓 View-once downloaded with .rvo');
      if (payload) {
        await conn.sendMessage(from, payload, { quoted: mek });
        return;
      }
    }

    const sources = [];
    const stored = conn.getStoredMessage?.(key);
    if (stored) sources.push(['stored original', stored]);
    if (quoted) sources.push(['quoted copy', quoted]);

    for (const [label, source] of sources) {
      const found = isViewOnce(source);
      if (!found) {
        notes.push(`${label}: no supported view-once media`);
        continue;
      }
      const result = await download(conn, key, source, found);
      if (!result?.length) {
        notes.push(`${label}: media empty`);
        continue;
      }
      const payload = buildPayload(found.type, result, found.media, '🔓 View-once downloaded with .rvo');
      if (payload) {
        await conn.sendMessage(from, payload, { quoted: mek });
        return;
      }
    }

    await reply(`Could not download this view-once media.\n${notes.join('\n') || 'The bot must be online when the view-once arrives.'}`);
  } catch (error) {
    await reply(`.rvo failed: ${error?.message || error}`);
  }
});
