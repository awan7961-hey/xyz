// plugins/channeljid.js — Fetch Channel & Group JID + LID with Copy Buttons

'use strict';

const { cmd } = require('../cmd');
const { sendBtns } = require('../lib/ui');

const parseChannel = (input) => {
  const s = String(input || '').trim();
  const link = s.match(/whatsapp\.com\/channel\/([A-Za-z0-9_-]+)/i);
  if (link) return { code: link[1] };
  const jid = s.match(/(\d+@newsletter)/i);
  if (jid) return { jid: jid[1] };
  return null;
};

const parseGroupInvite = (input) => {
  const s = String(input || '').trim();
  const inv = s.match(/chat\.whatsapp\.com\/([A-Za-z0-9_-]+)/i);
  return inv ? inv[1] : null;
};

function metaLid(m) {
  return (
    m?.msg?.contextInfo?.participantLid ||
    m?.message?.extendedTextMessage?.contextInfo?.participantLid ||
    null
  );
}

cmd(
  {
    pattern: 'channeljid',
    alias: ['chid', 'chjid', 'newsletterjid', 'channelid', 'jid', 'lid'],
    desc: 'Channel ya Group ka JID aur LID nikale',
    category: 'tools',
    filename: __filename,
  },
  async (conn, mek, m, ctx = {}) => {
    const sock = ctx.sock || conn;
    const jid = ctx.jid || ctx.from || m?.chat || m?.key?.remoteJid;
    const rawInput = String(ctx.text || (ctx.args && ctx.args.join(' ')) || '').trim();
    const quoted = ctx.msg || mek;

    try {
      const chParsed = parseChannel(rawInput);
      const grpCode = parseGroupInvite(rawInput);

      // 1. Channel by link/JID OR current chat is a @newsletter channel
      if (chParsed || (jid && String(jid).endsWith('@newsletter') && !rawInput)) {
        const target = chParsed || { jid };
        const meta = target.jid
          ? await sock.newsletterMetadata('jid', target.jid)
          : await sock.newsletterMetadata('invite', target.code);

        const chJid = meta?.id || target.jid;
        if (!chJid) throw new Error('Channel metadata nahi mili.');

        const name = meta?.name || meta?.thread_metadata?.name?.text || 'Unknown Channel';
        const chLid =
          meta?.viewer_metadata?.id ||
          meta?.thread_metadata?.lid ||
          meta?.lid ||
          'Not provided by WhatsApp';

        const text =
          `📰 *CHANNEL DETAILS*\n\n` +
          `📛 *Name:* ${name}\n` +
          `🆔 *JID:* ${chJid}\n` +
          `🔐 *LID:* ${chLid}`;

        const buttons = [{ display_text: '📋 Copy JID', copy_code: String(chJid) }];
        if (chLid && chLid !== 'Not provided by WhatsApp') {
          buttons.push({ display_text: '📋 Copy LID', copy_code: String(chLid) });
        }

        await sendBtns(sock, jid, { text, buttons }, quoted);
        return;
      }

      // 2. Group by invite link OR current chat is a @g.us group
      if (grpCode || (jid && String(jid).endsWith('@g.us') && !rawInput)) {
        let groupJid = '';
        let meta = null;

        if (grpCode) {
          if (typeof sock.groupGetInviteInfo !== 'function') {
            throw new Error('Is WhatsApp connection par group invite lookup available nahi hai.');
          }
          const info = await sock.groupGetInviteInfo(grpCode);
          groupJid = info?.id || info?.jid || '';
          meta = info;
        } else {
          groupJid = jid;
        }

        if (!groupJid || !String(groupJid).endsWith('@g.us')) {
          throw new Error('Group invite se valid group JID nahi mili. Link check karein.');
        }

        if (typeof sock.groupMetadata === 'function') {
          try {
            const details = await sock.groupMetadata(groupJid);
            meta = { ...(meta || {}), ...(details || {}) };
          } catch (_) {}
        }

        const subject = meta?.subject || 'Unknown Group';
        const groupLid =
          meta?.groupLid ||
          meta?.lid ||
          (Array.isArray(meta?.participants)
            ? meta.participants.find((p) => p?.lid && (p?.admin || p?.isSuperAdmin))?.lid
            : null) ||
          'Not available';

        const text =
          `👥 *GROUP DETAILS*\n\n` +
          `📛 *Name:* ${subject}\n` +
          `🆔 *JID:* ${groupJid}\n` +
          `🔐 *LID:* ${groupLid}`;

        const buttons = [{ display_text: '📋 Copy JID', copy_code: String(groupJid) }];
        if (groupLid && groupLid !== 'Not available') {
          buttons.push({ display_text: '📋 Copy LID', copy_code: String(groupLid) });
        }

        await sendBtns(sock, jid, { text, buttons }, quoted);
        return;
      }

      // 3. Fallback for user/private chat JID & LID
      const userJid = m?.sender || ctx.sender || jid;
      const userLid = m?.key?.participantLid || metaLid(m) || 'Not available';
      const fallbackText =
        `👤 *CHAT DETAILS*\n\n` +
        `🆔 *JID:* ${userJid}\n` +
        `🔐 *LID:* ${userLid}`;

      const buttons = [{ display_text: '📋 Copy JID', copy_code: String(userJid) }];
      if (userLid && userLid !== 'Not available') {
        buttons.push({ display_text: '📋 Copy LID', copy_code: String(userLid) });
      }

      await sendBtns(sock, jid, { text: fallbackText, buttons }, quoted);
    } catch (error) {
      await sock.sendMessage(
        jid,
        { text: `❌ ${error.message || 'JID / LID fetch nahi ho saka.'}` },
        { quoted }
      );
    }
  }
);
