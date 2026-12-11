// plugins/statussave.js — status par reply me text ya selected emoji se status owner DM me bhejna

'use strict';

const { downloadMediaMessage } = require('wahab-baileys');
const { noPrefix } = require('../lib/noprefix');
const { digits } = require('../lib/functions');

// Text triggers keep their existing behavior: send the status to its poster.
const WORDS = [
  'save', 'send', 'sendme', 'send me', 'bhejo', 'bhej do', 'bhejdo',
  'sendkro', 'send kro', 'sendkr', 'send kr',
  'savekro', 'save kro', 'savekr', 'save kr',
  'dm', 'status save', 'save status',
];

// Emoji triggers instead send the status to the bot owner's self-chat.
const SELF_DM_EMOJIS = ['📸', '💾', '✨', '💖', '✅'];
const TRIGGERS = [...WORDS, ...SELF_DM_EMOJIS];

const TYPES = [
  'imageMessage', 'videoMessage', 'audioMessage',
  'extendedTextMessage', 'conversation', 'documentMessage',
];

const unwrap = (q) =>
  q?.viewOnceMessageV2?.message ||
  q?.viewOnceMessage?.message ||
  q?.viewOnceMessageV2Extension?.message ||
  q;

noPrefix(
  { name: 'statussave', words: TRIGGERS, ownerOnly: true, statusReply: true, filename: __filename },
  async (sock, mek, m, ctx) => {
    const info = ctx.contextInfo;
    const q = unwrap(info.quotedMessage);
    const type = TYPES.find((t) => q?.[t]);
    if (!type) return;

    const statusOwner = info.participantPn || info.participantAlt || info.participant || info.remoteJid;
    const owner = digits(sock.user?.id);
    const selfDm = SELF_DM_EMOJIS.includes(ctx.word);
    const dest = selfDm ? `${owner}@s.whatsapp.net` : statusOwner;
    if (!dest || typeof dest !== 'string' || (selfDm && !owner)) return;

    const who = statusOwner ? `@${digits(statusOwner)}` : '';

    try {
      if (type === 'conversation' || type === 'extendedTextMessage') {
        const text = q.conversation || q.extendedTextMessage?.text || '';
        await sock.sendMessage(dest, {
          text: `${text}${who ? `\n\n— status by ${who}` : ''}`,
          mentions: statusOwner ? [statusOwner] : [],
        });
      } else {
        const fake = {
          key: {
            remoteJid: 'status@broadcast',
            id: info.stanzaId || ctx.msg.message?.extendedTextMessage?.contextInfo?.stanzaId,
            participant: statusOwner,
            fromMe: false,
          },
          message: q,
        };

        const buffer = await downloadMediaMessage(
          fake,
          'buffer',
          {},
          { reuploadRequest: sock.updateMediaMessage }
        );

        const x = q[type];
        const caption = x.caption || '';
        const content =
          type === 'imageMessage'
            ? { image: buffer, caption }
            : type === 'videoMessage'
            ? { video: buffer, caption, gifPlayback: !!x.gifPlayback, mimetype: x.mimetype || 'video/mp4' }
            : type === 'audioMessage'
            ? { audio: buffer, mimetype: x.mimetype || 'audio/mpeg', ptt: !!x.ptt }
            : { document: buffer, mimetype: x.mimetype, fileName: x.fileName || 'status', caption };

        await sock.sendMessage(dest, content);
      }

      await sock.sendMessage(ctx.jid, { react: { text: '✅', key: ctx.msg.key } });
    } catch (err) {
      console.error('[statussave]', err.message);
      await sock.sendMessage(ctx.jid, { react: { text: '❌', key: ctx.msg.key } });
      await sock.sendMessage(dest, {
        text: `❌ Status save nahi ho saka: ${err.message}\n_Status expire to nahi ho gaya?_`,
      }).catch(() => {});
    }
  }
);
