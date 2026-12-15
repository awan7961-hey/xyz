// plugins/menu2.js — Styled Interactive Menu (.menu2)

'use strict';

const fs = require('fs');
const path = require('path');
const { cmd, getMenuCommands } = require('../cmd');
const { getUptime } = require('../lib/functions');
const {
  generateWAMessageFromContent,
  proto,
  prepareWAMessageMedia,
} = require('wahab-baileys');

const CHANNEL_URL = 'https://whatsapp.com/channel/0029Vb8NgQZ9hXFEVC0an42D';
const ASSETS_DIR = path.join(__dirname, '..', 'assets');
const DEFAULT_ASSET_FILE = path.join(ASSETS_DIR, 'bot.png');

const EMOJI = {
  owner: '👑',
  islamic: '🕌',
  downloader: '📥',
  ai: '🧠',
  group: '👥',
  fun: '🎪',
  settings: '⚙️',
  tools: '🛠️',
  automation: '🤖',
  general: '📌',
  dev: '🧑‍💻',
};
const ORDER = Object.keys(EMOJI);

function normalizeJid(jid, client) {
  if (!jid) return '';
  const raw = typeof jid === 'string' ? jid : String(jid);
  const decoded = typeof client?.decodeJid === 'function' ? client.decodeJid(raw) : raw;
  return decoded.replace(/:\d+@/g, '@').trim();
}

// 2026-12-15: 1:1 / self-DM me biz node buttons strip kar deta hai
// (WhatsApp non-business sender ke native_flow ko 1:1 me render nahi karta);
// groups me biz node rehta hai (proven path). Purana bot node ghalat nesting
// me tha (biz node ke content ke andar) — 1:1 ke liye ab koi node nahi bhejta.
function buildAdditionalNodes(from) {
  if (from && !String(from).endsWith('@g.us')) return [];
  return [
    {
      tag: 'biz',
      attrs: {},
      content: [
        {
          tag: 'interactive',
          attrs: { type: 'native_flow', v: '1' },
          content: [
            {
              tag: 'native_flow',
              attrs: { v: '2', name: 'mixed' },
              content: undefined,
            },
          ],
        },
      ],
    },
  ];
}

function formatRuntimeShort() {
  if (typeof getUptime === 'function') {
    return getUptime();
  }
  const uptimeSec = Math.floor(process.uptime());
  return Math.floor(uptimeSec / 60) + 'm ' + (uptimeSec % 60) + 's';
}

function getAssetImageBuffer(customB64) {
  // User ki apni bot image ho to wahi pehle
  try {
    if (customB64 && typeof customB64 === 'string') {
      const buf = Buffer.from(customB64, 'base64');
      if (buf && buf.length > 1000) return buf;
    }
  } catch { /* default lo */ }
  if (fs.existsSync(DEFAULT_ASSET_FILE)) {
    return fs.readFileSync(DEFAULT_ASSET_FILE);
  }
  if (fs.existsSync(ASSETS_DIR)) {
    const files = fs.readdirSync(ASSETS_DIR).filter((f) =>
      /\.(png|jpe?g|webp)$/i.test(f)
    );
    if (files.length > 0) {
      return fs.readFileSync(path.join(ASSETS_DIR, files[0]));
    }
  }
  return null;
}

async function fetchDpWithLoop(client, candidateJids, fallbackBuf) {
  if (typeof client?.profilePictureUrl === 'function') {
    for (const rawJid of candidateJids) {
      const target = normalizeJid(rawJid, client);
      if (!target || target.endsWith('@g.us') || target === 'status@broadcast') {
        continue;
      }
      try {
        const dpUrl = await client.profilePictureUrl(target, 'image');
        if (dpUrl) {
          const res = await fetch(dpUrl);
          if (res.ok) {
            const buf = Buffer.from(await res.arrayBuffer());
            if (buf.length > 0) return buf;
          }
        }
      } catch (_) {
        // Agla JID try karein loop me
      }
    }
  }
  return fallbackBuf || Buffer.alloc(0);
}

function buildCommandsSection(prefix) {
  const list = getMenuCommands();
  const byCat = new Map();
  for (const c of list) {
    if (!byCat.has(c.category)) byCat.set(c.category, []);
    byCat.get(c.category).push(c.pattern);
  }

  const cats = [...byCat.keys()].sort((a, b) => {
    const ia = ORDER.indexOf(a);
    const ib = ORDER.indexOf(b);
    if (ia !== -1 && ib !== -1) return ia - ib;
    if (ia !== -1) return -1;
    if (ib !== -1) return 1;
    return a.localeCompare(b);
  });

  const blocks = cats.map((cat) => {
    const names = byCat.get(cat).sort((a, b) => a.localeCompare(b));
    return (
      `${EMOJI[cat] || '📁'} *${cat.toUpperCase()}* (${names.length})\n` +
      names.map((n) => `➥ ${prefix}${n}`).join('\n')
    );
  });

  return {
    totalCmds: list.length,
    text: blocks.join('\n\n'),
  };
}

// Handler naam se (lib/menuStyles.js catalog style ke liye export karta hai).
async function menu2Handler(conn, mek, m, ctx = {}) {
  const client = ctx.sock || conn;
  const cfg = ctx.config || require('../config') || {};

  const from = normalizeJid(
    ctx.jid ||
      ctx.from ||
      m?.chat ||
      m?.key?.remoteJid ||
      mek?.key?.remoteJid ||
      client?.user?.id ||
      '',
    client
  );

  if (!from) {
    if (typeof ctx.reply === 'function') await ctx.reply('❌ Chat JID nahi mila.');
    return;
  }

  const senderJid = normalizeJid(
    ctx.sender ||
      m?.sender ||
      mek?.key?.participant ||
      m?.key?.participant ||
      (m?.key?.fromMe || mek?.key?.fromMe ? client?.user?.id : from) ||
      '',
    client
  );

  const senderTag = senderJid ? `@${senderJid.split('@')[0]}` : '';
  const senderName =
    ctx.pushName ||
    m?.pushName ||
    mek?.pushName ||
    (senderJid ? senderJid.split('@')[0] : 'user');

  const botName = cfg.botName || '𝐀ꪝ𝛂͜η̽ 𝐌ᴅ࿐🌷';
  const ownerName = cfg.ownerName || '𝐙αнι∂ 𝐓є¢н𝐗';
  const version = cfg.botVersion || '1.0.0';
  const mode = cfg.mode || (cfg.public === false ? 'Private' : 'Public');
  const prefix = cfg.prefix || '.';
  const up = formatRuntimeShort();
  const { totalCmds, text: cmdsText } = buildCommandsSection(prefix);

  const rawMe = String(client?.user?.id || '');
  const meNoDevice = rawMe.split(':')[0];
  const meJid = meNoDevice.includes('@')
    ? meNoDevice
    : meNoDevice
      ? meNoDevice + '@s.whatsapp.net'
      : '';
  const meNum = meJid.split('@')[0] || '';

  const bannerBuf = getAssetImageBuffer(cfg.botImage);
  let banner16x9 = bannerBuf;
  let thumbBuf = Buffer.alloc(0);

  if (bannerBuf) {
    try {
      const jimpMod = require('jimp');
      const Jimp = jimpMod.Jimp || jimpMod.default || jimpMod;

      const img = await Jimp.read(bannerBuf);
      if (typeof img.cover === 'function') {
        img.cover({ w: 1280, h: 720 });
      } else if (typeof img.resize === 'function') {
        img.resize(1280, 720);
      }
      banner16x9 = await img.getBuffer('image/jpeg');

      const dpSourceBuf = await fetchDpWithLoop(
        client,
        [senderJid, meJid],
        bannerBuf
      );

      const t = await Jimp.read(dpSourceBuf);
      if (typeof t.cover === 'function') {
        t.cover({ w: 120, h: 120 });
      } else if (typeof t.resize === 'function') {
        t.resize(120, 120);
      }
      thumbBuf = await t.getBuffer('image/jpeg');
    } catch (e) {
      console.error('[menu2 jimp error]:', e && e.message);
      if (typeof ctx.reply === 'function') {
        await ctx.reply('jimp failed: ' + (e && e.message));
      }
      return;
    }
  }

  const greetingLine = senderTag
    ? `Hallo ${senderTag} (*${senderName}*), ${ownerName} 🍵`
    : `Hallo *${senderName}*, ${ownerName} 🍵`;

  const infoBlock =
    `${greetingLine}\n` +
    `i am a WhatsApp bot developed By *${ownerName}*, The latest generation of script 2027!\n\n` +
    `『 ボット情報 • 𝐖𝐇𝐀𝐓𝐒𝐀𝐏𝐏 𝐁𝐎𝐓 』\n` +
    `◦ Name : ${botName}\n` +
    `◦ Owner : ${ownerName}\n` +
    `◦ Version : ${version}\n` +
    `◦ Mode : ${mode}\n` +
    `◦ Prefix : [ ${prefix} ]\n` +
    `◦ Total Cmds : ${totalCmds}\n` +
    `◦ Runtime : NodeJS (${up})\n` +
    `◦ SMOOTH, FAST , WHATSAPP BOT`;

  const footerText = `${infoBlock}\n\n${cmdsText}\n\n© 2027 ${botName}`;

  try {
    let headerPayload = {
      hasMediaAttachment: false,
      title: botName,
    };

    if (banner16x9) {
      const media = await prepareWAMessageMedia(
        { image: banner16x9 },
        { upload: client.waUploadToServer }
      );
      headerPayload = {
        hasMediaAttachment: true,
        ...media,
      };
    }

    const fakeQuoted = {
      key: {
        fromMe: false,
        participant: '0@s.whatsapp.net',
        remoteJid: 'status@broadcast',
      },
      message: {
        orderMessage: {
          itemCount: 2027,
          status: 1,
          surface: 1,
          message: botName,
          orderTitle: 'WhatsApp • Status',
          thumbnail: thumbBuf,
          sellerJid: '0@s.whatsapp.net',
        },
      },
    };

    const offerParams = JSON.stringify({
      limited_time_offer: {
        text: botName,
        url: meNum ? 'https://wa.me/' + meNum : CHANNEL_URL,
        copy_code: botName + ' | ' + botName,
        expiration_time: Date.now() + 6 * 3600 * 1000,
      },
    });

    const contextInfo = senderJid
      ? { mentionedJid: [senderJid] }
      : undefined;

    const generated = generateWAMessageFromContent(
      from,
      {
        messageContextInfo: {
          deviceListMetadata: {},
          deviceListMetadataVersion: 2,
        },
        interactiveMessage: proto.Message.InteractiveMessage.create({
          header: proto.Message.InteractiveMessage.Header.create(headerPayload),
          body: proto.Message.InteractiveMessage.Body.create({
            text: senderTag ? `${senderTag} ` : ' ',
          }),
          footer: proto.Message.InteractiveMessage.Footer.create({
            text: footerText,
          }),
          contextInfo,
          nativeFlowMessage: proto.Message.InteractiveMessage.NativeFlowMessage.create({
            buttons: [
              {
                name: 'quick_reply',
                buttonParamsJson: JSON.stringify({
                  display_text: '📜 𝐅𝐔𝐋𝐋 𝐌𝐄𝐍𝐔',
                  id: `${prefix}menu`,
                }),
              },
              {
                name: 'quick_reply',
                buttonParamsJson: JSON.stringify({
                  display_text: '❤️‍🔥 𝐏ιηg',
                  id: `${prefix}ping`,
                }),
              },
              {
                name: 'cta_url',
                buttonParamsJson: JSON.stringify({
                  display_text: '💠 𝐁σт 𝐂нαηηєℓ',
                  url: CHANNEL_URL,
                  merchant_url: CHANNEL_URL,
                }),
              },
            ],
            messageParamsJson: offerParams,
          }),
        }),
      },
      {
        quoted: fakeQuoted,
        userJid: client?.user?.id,
      }
    );

    const additionalNodes = buildAdditionalNodes(from);

    await client.relayMessage(from, generated.message, {
      messageId: generated.key.id,
      additionalNodes,
    });
  } catch (err) {
    console.error('[menu2 relay error]:', err);
    if (typeof ctx.reply === 'function') {
      await ctx.reply(`❌ menu2 error: ${err.message}`);
    }
  }
}

cmd({
  pattern: 'menu2',
  desc: 'Show styled interactive menu',
  category: 'general',
  filename: __filename,
}, menu2Handler);

// lib/menuStyles.js (catalog style) ke liye export — .menu router isay bulata hai.
module.exports = { menu2Handler };
