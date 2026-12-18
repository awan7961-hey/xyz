'use strict';
// lib/ui.js — purana button.js + carousel.js + htmlCard.js (Level 1 merging)

// ─── lib/button.js (merged) ───
const __button = (() => {
  let __exports = {};

const crypto = require('crypto');

let gifted;
try {
  gifted = require('gifted-btns');
} catch (error) {
  gifted = { error };
}

function resolveBaileys(conn) {
  const candidates = [
    () => require('wahab-baileys'),
    () => require('@itsliaaa/baileys'),
    () => require('baileys-lite'),
    () => require('@whiskeysockets/baileys'),
    () => require('baileys'),
    () => global?.baileys,
    () => conn?.baileys,
  ];

  for (const getMod of candidates) {
    try {
      const mod = getMod();
      if (mod && (mod.proto || mod.generateWAMessageFromContent)) {
        return mod;
      }
    } catch (_) {}
  }

  return {
    proto: global?.proto || conn?.proto || null,
    generateWAMessageFromContent:
      global?.generateWAMessageFromContent || conn?.generateWAMessageFromContent || null,
  };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const retryable = (error) =>
  /rate.?limit|overlimit|too many|timeout/i.test(String(error?.message || error));

async function call(fn, label) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await fn();
    } catch (error) {
      console.error(`[button] ${label} attempt ${attempt + 1}: ${error?.message || error}`);
      if (!retryable(error) || attempt === 2) break;
      await sleep([1500, 4000][attempt]);
    }
  }
  return null;
}

function normalizeNative(button, index = 0) {
  if (!button || typeof button !== 'object') return null;

  if (button.name && button.buttonParamsJson) {
    return {
      name: String(button.name),
      buttonParamsJson:
        typeof button.buttonParamsJson === 'string'
          ? button.buttonParamsJson
          : JSON.stringify(button.buttonParamsJson),
    };
  }

  const label = String(button.display_text || button.text || button.title || 'Open').trim();
  const uniqueId = String(
    button.id || `btn_${index}_${crypto.randomBytes(3).toString('hex')}`
  );

  if (button.url) {
    return {
      name: 'cta_url',
      buttonParamsJson: JSON.stringify({
        display_text: label,
        url: String(button.url).trim(),
        merchant_url: String(button.url).trim(),
      }),
    };
  }

  if (
    button.copy_code !== undefined &&
    button.copy_code !== null &&
    String(button.copy_code).length > 0
  ) {
    return {
      name: 'cta_copy',
      buttonParamsJson: JSON.stringify({
        display_text: label,
        id: uniqueId,
        copy_code: String(button.copy_code),
      }),
    };
  }

  return {
    name: 'quick_reply',
    buttonParamsJson: JSON.stringify({
      display_text: label,
      id: uniqueId,
    }),
  };
}

function normalizeLegacy(button, index = 0) {
  const label = String(button.display_text || button.text || button.title || 'Open').trim();
  const id = String(button.id || `btn_${index}_${crypto.randomBytes(3).toString('hex')}`);
  return {
    buttonId: id,
    id,
    buttonText: { displayText: label },
    displayText: label,
    type: 1,
  };
}

function buildAdditionalNodes(jid) {
  // 2026-12-15: 1:1 / self-DM me biz node buttons strip kar deta hai —
  // WhatsApp non-business sender ke native_flow ko 1:1 me render nahi karta,
  // groups me karta hai. Is liye group ke ilawa koi additionalNodes nahi.
  // Baileys khud kabhi biz/bot nodes nahi bhejta (biz_bot = 0 hits) — ye
  // nodes bot ki apni addition thi. Groups ka path bilkul waisa hi rehta hai.
  if (jid && !String(jid).endsWith('@g.us')) return [];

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
              attrs: { v: '9', name: 'mixed' },
              content: undefined,
            },
          ],
        },
      ],
    },
  ];
}

async function sendRelayNativeFlow(conn, jid, { title = '', text = '', footer = '', nativeButtons = [] }, quoted) {
  const { proto, generateWAMessageFromContent } = resolveBaileys(conn);

  if (!conn || typeof conn.relayMessage !== 'function' || !nativeButtons.length) {
    return null;
  }

  const payloadObject = {
    interactiveMessage: {
      ...(title ? { header: { title: String(title), hasMediaAttachment: false } } : {}),
      body: { text: String(text || '') },
      footer: { text: String(footer || 'AWAN-MD') },
      nativeFlowMessage: {
        buttons: nativeButtons,
        messageParamsJson: JSON.stringify({
          from: 'api',
          template_version: 3,
        }),
      },
    },
  };

  return call(async () => {
    const userJid = conn?.user?.id || jid;
    let builtMessage = null;

    if (proto?.Message && typeof generateWAMessageFromContent === 'function') {
      const extractedPayload =
        typeof proto.Message.fromObject === 'function'
          ? proto.Message.fromObject(payloadObject)
          : proto.Message.create(payloadObject);
      builtMessage = generateWAMessageFromContent(jid, extractedPayload, { userJid });
    }

    const messageContent = builtMessage?.message || payloadObject;
    const messageId =
      builtMessage?.key?.id ||
      conn?.generateMessageTag?.() ||
      crypto.randomBytes(8).toString('hex').toUpperCase();

    await conn.relayMessage(jid, messageContent, {
      messageId,
      additionalNodes: buildAdditionalNodes(jid),
      ...(quoted ? { quoted } : {}),
    });

    return builtMessage || { key: { id: messageId }, message: messageContent };
  }, 'wahab-baileys relay');
}

/** Plain-text version of a button message (numbered options, copy values inline). */
function textFallbackBody({ title = '', text = '', footer = '', buttons = [] }) {
  const fallback = buttons
    .map((b, i) => {
      const label = b.display_text || b.text || b.name || `Option ${i + 1}`;
      const extra = b.copy_code ? `\n   ${b.copy_code}` : b.url ? `\n   ${b.url}` : '';
      return `${i + 1}. ${label}${extra}`;
    })
    .join('\n');

  return `${title ? `*${title}*\n\n` : ''}${text}\n\n${fallback}${footer ? `\n\n${footer}` : ''}`;
}

async function sendBtns(conn, jid, { title = '', text = '', footer = '', buttons = [] } = {}, quoted) {
  if (!Array.isArray(buttons) || !buttons.length) {
    throw new Error('buttons required');
  }

  // 2026-12-18: WhatsApp strips interactive native_flow from a non-business
  // sender in 1:1 / self-DM — the relay call "succeeds" but nothing renders,
  // so the old code never reached the text fallback below (the .pair command
  // only left its reaction behind). In a private chat or self-DM, send plain
  // text FIRST. Groups keep the button flow untouched.
  if (jid && !String(jid).endsWith('@g.us')) {
    return conn.sendMessage(
      jid,
      { text: textFallbackBody({ title, text, footer, buttons }) },
      quoted ? { quoted } : {}
    );
  }

  const native = buttons.map((b, idx) => normalizeNative(b, idx)).filter(Boolean);
  const legacy = buttons.map((b, idx) => normalizeLegacy(b, idx)).filter(Boolean);

  // 1. Direct relay via wahab-baileys / Baileys internals (avoids gifted-btns missing @whiskeysockets/baileys)
  const relayed = await sendRelayNativeFlow(
    conn,
    jid,
    { title, text, footer, nativeButtons: native },
    quoted
  );
  if (relayed) return relayed;

  // 2. Fallback to gifted.sendButtons with normalized legacy button schema
  if (gifted && typeof gifted.sendButtons === 'function') {
    const sent = await call(
      () =>
        gifted.sendButtons(conn, jid, {
          ...(title ? { title } : {}),
          text,
          ...(footer ? { footer } : {}),
          buttons: legacy,
        }),
      'buttons'
    );
    if (sent) return sent;
  }

  // 3. Final text fallback (groups only reach here — 1:1 / self-DM already
  // returned the plain-text version above).
  return conn.sendMessage(
    jid,
    {
      text: textFallbackBody({ title, text, footer, buttons }),
    },
    quoted ? { quoted } : {}
  );
}

__exports = {
  sendBtns,
  buttonsAvailable: () => Boolean(gifted && typeof gifted.sendButtons === 'function'),
  nativeFlowAvailable: () => Boolean(gifted && typeof gifted.sendInteractiveMessage === 'function'),
  buttonsLoadError: () => (gifted && gifted.error) || null,
};
                                  

  return __exports;
})();
// ─── lib/carousel.js (merged) ───
const __carousel = (() => {
  let __exports = {};

const axios = require('axios');
const {
  proto,
  prepareWAMessageMedia,
  generateWAMessageFromContent,
} = require('wahab-baileys');

const MAX_CARDS = 10;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;

async function prepareCardImage(conn, image) {
  if (!image) return null;

  try {
    let buffer;
    if (Buffer.isBuffer(image)) {
      buffer = image;
    } else if (typeof image === 'string' && /^https?:\/\//i.test(image)) {
      const response = await axios.get(image, {
        responseType: 'arraybuffer',
        timeout: 10000,
        maxContentLength: MAX_IMAGE_BYTES,
        maxBodyLength: MAX_IMAGE_BYTES,
        headers: { 'User-Agent': 'Mozilla/5.0' },
      });
      buffer = Buffer.from(response.data);
    } else {
      return null;
    }

    if (!buffer?.length || buffer.length > MAX_IMAGE_BYTES) return null;
    const media = await prepareWAMessageMedia(
      { image: buffer },
      { upload: conn.waUploadToServer }
    );
    return media?.imageMessage || null;
  } catch (error) {
    console.warn('[carousel] Thumbnail skipped:', error.message);
    return null;
  }
}

async function sendCarousel(conn, jid, cards, {
  title = '',
  body = '',
  quoted,
  mentions = [],
} = {}) {
  if (!Array.isArray(cards) || cards.length === 0) {
    throw new Error('Carousel me koi result nahi.');
  }

  const selected = cards.slice(0, MAX_CARDS);

  try {
    const builtCards = [];

    for (const card of selected) {
      const imageMessage = await prepareCardImage(conn, card.image);
      const buttons = (Array.isArray(card.buttons) ? card.buttons : []).map((button) => ({
        name: 'quick_reply',
        buttonParamsJson: JSON.stringify({
          display_text: String(button.text || button.display_text || 'Open').slice(0, 40),
          id: String(button.id || button.text || 'Open'),
        }),
      }));

      builtCards.push(proto.Message.InteractiveMessage.create({
        body: proto.Message.InteractiveMessage.Body.create({
          text: String(card.text || ''),
        }),
        header: proto.Message.InteractiveMessage.Header.create({
          title: String(card.title || 'Result').slice(0, 60),
          hasMediaAttachment: Boolean(imageMessage),
          ...(imageMessage ? { imageMessage } : {}),
        }),
        nativeFlowMessage: proto.Message.InteractiveMessage.NativeFlowMessage.create({
          buttons,
        }),
      }));
    }

    const interactive = proto.Message.InteractiveMessage.create({
      body: proto.Message.InteractiveMessage.Body.create({
        text: String(body || title || ''),
      }),
      carouselMessage: proto.Message.InteractiveMessage.CarouselMessage.create({
        cards: builtCards,
        messageVersion: 1,
      }),
    });

    const message = generateWAMessageFromContent(jid, {
      messageContextInfo: {
        deviceListMetadata: {},
        deviceListMetadataVersion: 2,
      },
      interactiveMessage: interactive,
    }, {
      quoted,
      userJid: conn.user?.id,
      ...(mentions.length ? { mentions } : {}),
    });

    // 2026-12-15: 1:1 / self-DM me koi additionalNodes nahi (biz node buttons
    // strip kar deta hai — buildAdditionalNodes wala hi rule); groups me biz
    // node waisa hi rehta hai. Carousel ka apna inline block hai is liye
    // rule yahan repeat hai (ye __carousel IIFE hai, __button ka helper nahi dikhta).
    const additionalNodes = (jid && !String(jid).endsWith('@g.us')) ? [] : [{
      tag: 'biz',
      attrs: {},
      content: [{
        tag: 'interactive',
        attrs: { type: 'native_flow', v: '1' },
        content: [{
          tag: 'native_flow',
          attrs: { v: '2', name: 'mixed' },
          content: undefined,
        }],
      }],
    }];

    await conn.relayMessage(jid, message.message, {
      messageId: message.key.id,
      additionalNodes,
    });

    return message;
  } catch (error) {
    console.error('[carousel] Native carousel failed:', error.message);

    const fallbackText = [
      title ? `*${title}*` : '',
      body,
      ...selected.map((card, index) => {
        const actions = (card.buttons || [])
          .map((button) => `• ${button.text || button.display_text}: ${button.id}`)
          .join('\n');
        return `*${card.title || `Result ${index + 1}`}*\n${card.text || ''}${actions ? `\n${actions}` : ''}`;
      }),
    ].filter(Boolean).join('\n\n');

    return conn.sendMessage(
      jid,
      { text: fallbackText, ...(mentions.length ? { mentions } : {}) },
      quoted ? { quoted } : {}
    );
  }
}

__exports = { sendCarousel };

  return __exports;
})();
// ─── lib/htmlCard.js (merged) ───
const __html = (() => {
  let __exports = {};

const MAX_HTML_CHARS = 6000;
const MAX_LINES = 24;

function decodeEntities(value) {
  const named = {
    '&nbsp;': ' ', '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"',
    '&#39;': "'", '&apos;': "'", '&ndash;': '–', '&mdash;': '—', '&hellip;': '…',
  };
  return String(value || '')
    .replace(/&(?:nbsp|amp|lt|gt|quot|#39|apos|ndash|mdash|hellip);/gi, (entity) => named[entity.toLowerCase()] || entity)
    .replace(/&#x([0-9a-f]{1,6});?/gi, (_, hex) => {
      const code = parseInt(hex, 16);
      return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#([0-9]{1,7});?/g, (_, dec) => {
      const code = parseInt(dec, 10);
      return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : '';
    });
}

/** Extract display text from a small HTML fragment. No HTML is executed or loaded. */
function htmlToText(input) {
  let text = String(input || '').slice(0, MAX_HTML_CHARS);
  text = text
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|iframe|object|embed|svg|math|form|textarea|button|noscript)\b[^>]*>[\s\S]*?<\/\s*\1\s*>/gi, ' ')
    .replace(/<(script|style|iframe|object|embed|svg|math|form|textarea|button|noscript)\b[^>]*\/\s*>/gi, ' ')
    .replace(/<\s*br\b[^>]*\/?\s*>/gi, '\n')
    .replace(/<\s*hr\b[^>]*\/?\s*>/gi, '\n──────────\n')
    .replace(/<\s*li\b[^>]*>/gi, '\n• ')
    .replace(/<\s*\/?\s*(p|div|h[1-6]|section|article|blockquote|ul|ol|li|tr|table)\b[^>]*>/gi, '\n')
    .replace(/<[^>]*>/g, ' ');
  text = decodeEntities(text)
    .replace(/[\t\f\v ]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return text.slice(0, 3500);
}

function wrapText(ctx, text, maxWidth, font) {
  ctx.font = font;
  const lines = [];
  for (const paragraph of String(text || '').split('\n')) {
    if (!paragraph.trim()) {
      if (lines.length && lines[lines.length - 1] !== '') lines.push('');
      continue;
    }
    let line = '';
    for (const word of paragraph.split(/\s+/)) {
      const candidate = line ? `${line} ${word}` : word;
      if (ctx.measureText(candidate).width <= maxWidth) {
        line = candidate;
        continue;
      }
      if (line) lines.push(line);
      line = '';
      for (const character of Array.from(word)) {
        const candidateChar = line + character;
        if (line && ctx.measureText(candidateChar).width > maxWidth) {
          lines.push(line);
          line = character;
        } else {
          line = candidateChar;
        }
      }
    }
    if (line) lines.push(line);
  }
  return lines;
}

function roundedRect(ctx, x, y, width, height, radius) {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

function renderHtmlCard({ title = 'AWAN-MD Card', html = '' } = {}) {
  const { createCanvas } = require('canvas');
  const safeTitle = htmlToText(title).replace(/\n/g, ' ').slice(0, 90) || 'AWAN-MD Card';
  const body = htmlToText(html);
  const width = 1080;
  const margin = 72;
  const bodyFont = '30px sans-serif';
  const measureCanvas = createCanvas(1, 1);
  const measure = measureCanvas.getContext('2d');
  const allLines = wrapText(measure, body, width - margin * 2 - 48, bodyFont);
  const lines = allLines.slice(0, MAX_LINES);
  if (allLines.length > MAX_LINES) lines[MAX_LINES - 1] = `${lines[MAX_LINES - 1].replace(/[.…]+$/, '')}…`;

  const lineHeight = 46;
  const bodyHeight = Math.max(1, lines.length) * lineHeight;
  const height = Math.max(420, 325 + bodyHeight + 100);
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');

  const background = ctx.createLinearGradient(0, 0, width, height);
  background.addColorStop(0, '#0b1220');
  background.addColorStop(1, '#172744');
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, width, height);

  const cardX = 42, cardY = 42, cardW = width - 84, cardH = height - 84;
  roundedRect(ctx, cardX, cardY, cardW, cardH, 36);
  ctx.fillStyle = 'rgba(255,255,255,0.06)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(183,225,255,0.27)';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.fillStyle = '#80e0c1';
  ctx.font = 'bold 26px sans-serif';
  ctx.fillText('AWAN-MD  •  HTML CARD', margin, 112);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 44px sans-serif';
  const titleLines = wrapText(ctx, safeTitle, width - margin * 2, 'bold 44px sans-serif').slice(0, 2);
  titleLines.forEach((line, i) => ctx.fillText(line, margin, 178 + i * 54));

  const bodyStartY = 235 + Math.max(0, titleLines.length - 1) * 54;
  ctx.fillStyle = '#e8eef7';
  ctx.font = bodyFont;
  if (!lines.length) {
    ctx.fillText('(empty card)', margin, bodyStartY);
  } else {
    lines.forEach((line, i) => {
      if (line) ctx.fillText(line, margin, bodyStartY + i * lineHeight);
    });
  }

  const footerY = height - 74;
  ctx.fillStyle = 'rgba(225,238,255,0.68)';
  ctx.font = '20px sans-serif';
  ctx.fillText('Locally rendered by AWAN-MD • HTML is shown as text; scripts and remote resources are not run.', margin, footerY);

  return { buffer: canvas.toBuffer('image/png'), text: body, title: safeTitle };
}

__exports = { htmlToText, wrapText, renderHtmlCard };

  return __exports;
})();

module.exports = { ...__button, ...__carousel, ...__html };
