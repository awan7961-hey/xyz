'use strict';

const axios = require('axios');
const { cmd } = require('../cmd');
const { downloadContentFromMessage, jidNormalizedUser } = require('wahab-baileys');

function unwrap(message) {
  let current = message || {};
  for (let i = 0; i < 10; i++) {
    const inner =
      current.ephemeralMessage?.message ||
      current.viewOnceMessage?.message ||
      current.viewOnceMessageV2?.message ||
      current.viewOnceMessageV2Extension?.message ||
      current.documentWithCaptionMessage?.message;
    if (!inner) break;
    current = inner;
  }
  return current;
}

function findImage(mek) {
  // Unwrap main message
  const current = unwrap(mek?.message || mek);

  // Try direct image in current message
  if (current?.imageMessage) return current.imageMessage;

  // Try quoted image
  const ctx =
    current?.extendedTextMessage?.contextInfo ||
    current?.imageMessage?.contextInfo ||
    current?.videoMessage?.contextInfo ||
    current?.documentMessage?.contextInfo ||
    current?.audioMessage?.contextInfo ||
    current?.stickerMessage?.contextInfo ||
    Object.values(current).find(v => v?.contextInfo)?.contextInfo;

  if (ctx?.quotedMessage) {
    const quoted = unwrap(ctx.quotedMessage);
    if (quoted?.imageMessage) return quoted.imageMessage;
    // nested (viewOnce etc.)
    if (quoted?.viewOnceMessage?.message?.imageMessage)
      return quoted.viewOnceMessage.message.imageMessage;
    if (quoted?.viewOnceMessageV2?.message?.imageMessage)
      return quoted.viewOnceMessageV2.message.imageMessage;
    if (quoted?.ephemeralMessage?.message?.imageMessage)
      return quoted.ephemeralMessage.message.imageMessage;
  }

  return null;
}

async function toBuffer(stream) {
  const chunks = [];
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.length;
    if (size > 20 * 1024 * 1024) throw new Error('Maximum image size is 20 MB.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

cmd({
  pattern: 'setfullpfp',
  alias: ['fullpp', 'setfullpp'],
  desc: 'Set bot profile picture from a replied image',
  category: 'owner',
  react: '🖼️',
  filename: __filename,
}, async (sock, mek, m, { isOwner, isCreator, reply }) => {
  if (!(isOwner || isCreator)) return reply('👑 Owner only.');
  let uploaded = false;
  try {
    const image = findImage(mek);
    if (!image) return reply('🖼️ Reply to an image with .setfullpfp');

    const sharp = require('sharp');
    const original = await toBuffer(await downloadContentFromMessage(image, 'image'));

    const result = await sharp(original, { limitInputPixels: 40000000 })
      .rotate()
      .resize({ width: 720, height: 720, fit: 'inside' })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: 95 })
      .toBuffer({ resolveWithObject: true });

    await sock.query({
      tag: 'iq',
      attrs: {
        to: 's.whatsapp.net',
        type: 'set',
        xmlns: 'w:profile:picture',
      },
      content: [
        {
          tag: 'picture',
          attrs: { type: 'image' },
          content: result.data,
        },
      ],
    });

    uploaded = true;
    return reply(
      `✅ Profile photo updated successfully.\nSent: ${result.info.width} × ${result.info.height}`
    );
  } catch (error) {
    console.error('[setfullpfp]', error);
    return reply(
      uploaded
        ? `⚠️ Upload accepted, but verification failed: ${error.message}`
        : `❌ Profile-photo update failed: ${error.message}`
    );
  }
});

module.exports = { unwrap, findImage };
