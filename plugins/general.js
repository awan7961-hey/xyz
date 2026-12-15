// plugins/general.js — General (ping, alive, info, owner)

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const axios = require('axios');
const moment = require('moment');
const { proto, generateWAMessageFromContent } = require('wahab-baileys');

const { cmd, getPluginCount } = require('../cmd');
const { getUptime, BOT_START, getGreeting, formatBytes } = require('../lib/functions');

const BOT_ASSET_IMAGE_PATH = path.join(__dirname, '..', 'assets', 'bot.png');
const DEFAULT_CARD_IMAGE_URL = 'https://files.catbox.moe/xtcjm4.png';

// ─── Simple ASCII progress bar ─────────────────────────────────────────────────
function buildBar(current, max, width = 12) {
  const filled = Math.min(Math.round((current / max) * width), width);
  const empty  = width - filled;
  return `[${'█'.repeat(filled)}${'░'.repeat(empty)}]`;
}

// ─── Helper: Get start timestamp safely ────────────────────────────────────────
function getStartTimestamp() {
  try {
    if (fs.existsSync('uptime.json')) {
      const parsed = JSON.parse(fs.readFileSync('uptime.json', 'utf8'));
      if (parsed && Number.isFinite(Number(parsed.startMs)) && Number(parsed.startMs) > 0) {
        return Number(parsed.startMs);
      }
    }
  } catch {}
  return BOT_START;
}

// ─── Helper: Resize / crop card thumbnail via sharp or jimp ──────────────────
// customBuffer: user ki apni bot image (Buffer) ho to wahi pehle istemal hoti hai
// FIX 6 (2026-12-15): 300x168 (16:9) — location card ka header WIDE hota hai,
// square (300x300) thumbnail centre-crop hokar ZOOMED lagti thi. drama.js ke
// processThumb jaisa: sharp + jimp cover/contain, jpeg q72, fallback me sirf
// valid JPEG (isJpeg check) — non-JPEG raw kabhi jpegThumbnail me nahi bhejte.
function isJpegBuffer(buf) {
  return (
    Buffer.isBuffer(buf) &&
    buf.length > 50 &&
    buf[0] === 0xff &&
    buf[1] === 0xd8 &&
    buf[2] === 0xff
  );
}

async function getResizedCardThumbnail(customUrl, customBuffer) {
  let rawBuffer = null;

  if (customBuffer && Buffer.isBuffer(customBuffer) && customBuffer.length) {
    rawBuffer = customBuffer;
  } else if (fs.existsSync(BOT_ASSET_IMAGE_PATH)) {
    try {
      rawBuffer = fs.readFileSync(BOT_ASSET_IMAGE_PATH);
    } catch {}
  }

  if (!rawBuffer || !rawBuffer.length) {
    const targetUrl = String(customUrl || DEFAULT_CARD_IMAGE_URL).trim();
    if (targetUrl) {
      try {
        const res = await axios.get(targetUrl, {
          responseType: 'arraybuffer',
          timeout: 15000,
          maxContentLength: 8 * 1024 * 1024
        });
        const buf = Buffer.from(res.data);
        if (buf.length) rawBuffer = buf;
      } catch {}
    }
  }

  if (!rawBuffer || !rawBuffer.length) return Buffer.alloc(0);

  // 1. Try sharp first (16:9 — drama.js processThumb pattern)
  try {
    const sharp = require('sharp');
    const out = await sharp(rawBuffer)
      .resize(300, 168, { fit: 'cover', position: 'centre' })
      .jpeg({ quality: 72 })
      .toBuffer();
    if (isJpegBuffer(out)) return out;
  } catch {}

  // 2. Fallback to jimp
  try {
    const jimpModule = require('jimp');
    const Jimp = jimpModule.Jimp || jimpModule.default || jimpModule;
    if (typeof Jimp.read === 'function') {
      const img = await Jimp.read(rawBuffer);
      if (typeof img.cover === 'function') img.cover(300, 168);
      else if (typeof img.contain === 'function') img.contain(300, 168);
      if (typeof img.quality === 'function') img.quality(72);
      let out = null;
      if (typeof img.getBufferAsync === 'function') out = await img.getBufferAsync(Jimp.MIME_JPEG || 'image/jpeg');
      else if (typeof img.getBuffer === 'function') out = await img.getBuffer(Jimp.MIME_JPEG || 'image/jpeg');
      if (isJpegBuffer(out)) return out;
    }
  } catch {}

  // Fallback: raw sirf tab jab pehle se valid JPEG ho aur ≤150KB (drama.js
  // pattern) — non-JPEG (PNG/WebP) buffer jpegThumbnail me bheja to card par
  // pic nahi aati / green map dikhta hai.
  if (isJpegBuffer(rawBuffer) && rawBuffer.length <= 150 * 1024) return rawBuffer;
  return Buffer.alloc(0);
}

// ═══════════════════════════════════════════════════════════════
// PING COMMAND BLOCK — Interactive Card Matching Screenshot Format
// ═══════════════════════════════════════════════════════════════
cmd({
    pattern:  'ping',
    alias:    ['speed'],
    desc:     'Check bot response speed and identity',
    category: 'general',
    filename: __filename,
}, async (conn, mek, m, { config, sock, jid, msg }) => {
    const from = jid;
    const targetMsg = msg || mek || m;
    const startTime = Date.now();
    const botName = String(config?.botName || 'AWAN-MD').trim();

    // FIX 2026-12-13: pehle ms message ki UMAR naap raha tha (Date.now() - messageTimestamp),
    // is liye delivery me der ho to reply foran bhi aaye to "Slow" likhta tha. Ab ms sirf
    // handler ki raftaar naapta hai (command milne se jawab banne tak).
    const ms = Math.max(1, Date.now() - startTime);

    const excellent = config?.pingTiers?.excellent ?? 500;
    const good = config?.pingTiers?.good ?? 1500;
    const rating = ms < excellent ? '🟢 Excellent' : ms < good ? '🟡 Good' : '🔴 Slow';
    const filled = Math.min(Math.round((ms / Math.max(good * 2, 1)) * 10), 10);
    const bar = '▰'.repeat(filled) + '▱'.repeat(10 - filled);

    const cardText =
      `🏓 *𝐀ꪝ𝛂͜η̽ 𝐌ᴅ࿐🌷 — PONG!*\n` +
      `⚡ *Response:* ${ms} ms\n` +
      `📶 *Status:* ${rating}\n` +
      `${bar}\n` +
      `🤖 *System:* ${botName}\n` +
      `✅ *Bot:* Online\n\n` +
      `> 𝐏σєωяє∂ 𝐁у 𝐀ꪝ𝛂͜η̽ 𝐌ᴅ࿐🌹`;

    // Private chats get plain text only; keep the current interactive card in groups.
    if (!String(jid || '').endsWith('@g.us')) {
      await conn.sendMessage(jid, { text: cardText }, { quoted: targetMsg });
      return;
    }

    const payloadObject = {
        messageContextInfo: {
            messageSecret: "ArBiIrJiOWzc6U/s4ql+wMs2k/ESKtJd4eHXajwt6jM="
        },
        interactiveMessage: {
            header: {
                title: "AWAN-MD BOT"
            },
            body: {
                text: cardText
            },
            nativeFlowMessage: {
                buttons: [
                    {
                        name: "inapp_signup",
                        buttonParamsJson: JSON.stringify({
                            signup_id: "256727476291",
                            subscription_timestamp: String(Math.floor(Date.now() / 1000)),
                            promo_code: "AWAN-MD"
                        })
                    }
                ],
                messageParamsJson: "{}"
            }
        }
    };

    const additionalNodes = [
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
                            attrs: { v: '9', name: 'mixed' }
                        }
                    ]
                }
            ]
        }
    ];

    if (!from.endsWith('@g.us')) {
        additionalNodes.push({
            tag: 'bot',
            attrs: { biz_bot: '1' }
        });
    }

    const waMessage = generateWAMessageFromContent(
        from,
        proto.Message.fromObject(payloadObject),
        { userJid: sock.user?.id, quoted: targetMsg }
    );

    await sock.relayMessage(from, waMessage.message, {
        messageId: waMessage.key.id,
        additionalNodes
    });
});

// ═══════════════════════════════════════════════════════════════
// ALIVE COMMAND BLOCK — Location Card + 3 Buttons (Uptime / Ping / Full Menu)
// ═══════════════════════════════════════════════════════════════
cmd({
    pattern:  'alive',
    desc:     'Check if bot is alive via location card',
    category: 'general',
    filename: __filename,
}, async (conn, mek, m, { sock, jid, msg, config, db, pushName }) => {
    const from = jid;
    const targetMsg = msg || mek || m;
    const botName = String(config?.botName || 'AWAN-MD').trim();
    const prefix = String(config?.prefix || '.').trim();
    const ownerName = String(config?.ownerName || 'Owner').trim();
    const mode = typeof db?.get === 'function' ? db.get('mode') : (config?.mode || 'private');
    const footer = String(config?.footer || '').trim();

    const startMs = getStartTimestamp();
    const uptimeSec = Math.max(0, Math.floor((Date.now() - startMs) / 1000));
    const uptimeFmt = `${Math.floor(uptimeSec / 3600)}h ${Math.floor((uptimeSec % 3600) / 60)}m ${Math.floor(uptimeSec % 60)}s`;

    // User ki apni bot image ho to wahi thumbnail bane, warna default
    const myImgBuf = config?.botImage ? Buffer.from(String(config.botImage), 'base64') : null;
    const thumbnail = await getResizedCardThumbnail(config?.aliveImage, (myImgBuf && myImgBuf.length > 1000) ? myImgBuf : null);

    const caption =
      `${getGreeting()}, *${pushName || 'User'}!*\n\n` +
      `🤖 *${botName}* is online ✅\n\n` +
      `⏱️ Uptime  : ${getUptime()} (${uptimeFmt})\n` +
      `⚙️ Mode    : ${mode}\n` +
      `🔖 Prefix  : ${prefix}\n` +
      `📦 Commands: ${getPluginCount()}\n` +
      `🧠 RAM     : ${formatBytes(process.memoryUsage().rss)}\n` +
      `👑 Owner   : ${ownerName}\n\n` +
      `${footer}`;

    const payload = proto.Message.fromObject({
        buttonsMessage: {
            buttons: [
                {
                    buttonId: `${prefix}up`,
                    buttonText: { displayText: '⏱️ Uptime' },
                    type: 1
                },
                {
                    buttonId: `${prefix}ping`,
                    buttonText: { displayText: '⚡ Ping' },
                    type: 1
                },
                {
                    buttonId: `${prefix}menu`,
                    buttonText: { displayText: '📜 Full Menu' },
                    type: 1
                }
            ],
            locationMessage: {
                degreesLatitude: 0,
                degreesLongitude: 0,
                name: botName,
                address: `© POWERED BY ${botName}`,
                ...(thumbnail.length ? { jpegThumbnail: thumbnail } : {})
            },
            contentText: caption,
            footerText: botName,
            headerType: 6
        }
    });

    const generatedMessage = generateWAMessageFromContent(from, payload, {
        userJid: sock.user?.id,
        quoted: targetMsg
    });

    const additionalNodes = [
        {
            tag: 'biz',
            attrs: {},
            content: [
                {
                    tag: 'interactive',
                    attrs: { type: 'native_flow', v: '1' },
                    content: [{ tag: 'native_flow', attrs: { v: '9', name: 'mixed' } }]
                }
            ]
        }
    ];

    await sock.relayMessage(from, generatedMessage.message, {
        messageId: generatedMessage.key.id,
        additionalNodes
    });
});

cmd({
    pattern:  'info',
    alias:    ['botinfo', 'about'],
    desc:     'Show bot statistics and system info',
    category: 'general',
    filename: __filename,
}, async (conn, mek, m, { reply, react, config }) => {
    await react('ℹ️');

    const mem      = process.memoryUsage();
    const cpus     = os.cpus();
    const cpuModel = cpus[0]?.model?.trim() || 'Unknown';
    const cpuCount = cpus.length;
    const platform = os.platform();
    const arch     = os.arch();

    const text =
      `╔══════════════════════════╗\n` +
      `║   ℹ️  *BOT INFORMATION*   ║\n` +
      `╚══════════════════════════╝\n\n` +
      `🤖 *Name     :* ${config.botName}\n` +
      `📦 *Version  :* v${config.botVersion}\n` +
      `👑 *Owner    :* ${config.ownerName}\n` +
      `🔖 *Prefix   :* ${config.prefix}\n\n` +
      `━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
      `*💻 SYSTEM*\n` +
      `🖥️  *Platform :* ${platform} (${arch})\n` +
      `🟢 *Node.js  :* ${process.version}\n` +
      `🧠 *RAM Used :* ${formatBytes(mem.heapUsed)} / ${formatBytes(mem.heapTotal)}\n` +
      `📊 *RSS      :* ${formatBytes(mem.rss)}\n` +
      `🔲 *CPU      :* ${cpuModel} ×${cpuCount}\n` +
      `⏱️  *Uptime   :* ${getUptime()}\n\n` +
      `${config.footer}`;

    await reply(text);
});

cmd({
    pattern:  'owner',
    alias:    ['creator', 'dev'],
    desc:     'Get bot owner contact',
    category: 'general',
    filename: __filename,
}, async (conn, mek, m, { reply, react, sock, jid, config }) => {
    await react('👑');

    const text =
      `👑 *BOT OWNER*\n\n` +
      `📛 *Name     :* ${config.ownerName}\n` +
      `🤖 *Bot      :* ${config.botName} v${config.botVersion}\n` +
      `📞 *Number   :* +${config.ownerNumber}\n\n` +
      `${config.footer}\n\n` +
      `_Tap the contact card below to message the owner._`;

    await reply(text);

    // ── WhatsApp vCard contact card ───────────────────────────────────────────
    const num   = config.ownerNumber.replace(/\D/g, '');
    const vcard =
      `BEGIN:VCARD\n` +
      `VERSION:3.0\n` +
      `FN:${config.ownerName} | ${config.botName}\n` +
      `ORG:${config.poweredBy};\n` +
      `TEL;type=CELL;type=VOICE;waid=${num}:+${num}\n` +
      `END:VCARD`;

    await sock.sendMessage(jid, {
      contacts: {
        displayName: `${config.ownerName} | ${config.botName}`,
        contacts:    [{ vcard }],
      },
    });
});
