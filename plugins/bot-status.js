// plugins/bot-status.js — Public .pair & .server / .botstatus / .status Commands

'use strict';

const axios = require('axios');
const { cmd } = require('../cmd');
const config = require('../config');
const { sendBtns } = require('../lib/ui');

const BOT_NAME = config?.botName || '𝐀ꪝ𝛂͜η̽ 𝐌ᴅ࿐🌷';
const OWNER_NAME = config?.ownerName || '𝐙αнι∂ 𝐓є¢н𝐗';
const WEB_URL = 'https://awan-md.vercel.app';
const CHANNEL_URL = 'https://whatsapp.com/channel/0029Vb8NgQZ9hXFEVC0an42D';
// Server lists ab lib/serverlink.js me hain (EK HI JAGAH) — yahan kuch nahi
// badlo. Server add/change karna ho to sirf lib/serverlink.js me karo.
// ALL_SERVERS = saare servers (status dikhane ke liye), PAIR_ONLY_SERVERS =
// sirf wo servers jin par .pair jata hai (srv3 + srv4).
const { SERVERS: ALL_SERVERS, PAIR_ONLY_SERVERS, DEFAULT_SERVER_LIMIT } = require('../lib/serverlink');

const pendingPairUsers = new Map();

function cleanUrl(u) {
  return String(u || '').trim().replace(/\/+$/, '');
}

function cleanPhoneNumber(raw) {
  return String(raw || '').replace(/[^0-9]/g, '');
}

function extractPhoneFromJid(jid) {
  return cleanPhoneNumber(String(jid || '').split('@')[0].split(':')[0]);
}

function pickRandomPairServer() {
  const idx = Math.floor(Math.random() * PAIR_ONLY_SERVERS.length);
  return PAIR_ONLY_SERVERS[idx];
}

function getLoadIndicator(users, limit = DEFAULT_SERVER_LIMIT, online = true) {
  if (!online) {
    return { badge: '🔴🩷', level: 'Offline' };
  }
  const safeLimit = limit > 0 ? limit : DEFAULT_SERVER_LIMIT;
  const ratio = users / safeLimit;

  if (ratio >= 0.7) {
    return { badge: '🔴', level: 'High' };
  }
  if (ratio >= 0.35) {
    return { badge: '🟡', level: 'Medium' };
  }
  return { badge: '🟢🩷', level: 'Low' };
}

async function fetchJsonWithTimeout(url, timeoutMs = 15000, headers = {}) {
  const res = await axios.get(url, { timeout: timeoutMs, headers });
  return { status: res.status, data: res.data };
}

async function requestPairCode(phoneNumber) {
  const cleanNum = cleanPhoneNumber(phoneNumber);
  if (!/^\d{8,15}$/.test(cleanNum)) {
    throw new Error('Valid phone number country code ke sath dein (jaise 923001234567).');
  }

  // Pick one of the two pair servers randomly first, fallback to the other if needed
  const first = pickRandomPairServer();
  const second = PAIR_ONLY_SERVERS.find((s) => cleanUrl(s.url) !== cleanUrl(first.url)) || first;
  const order = [first, second];

  let lastErr = null;
  for (const srv of order) {
    const base = cleanUrl(srv.url);
    const endpoints = [
      `${base}/api/code?number=${encodeURIComponent(cleanNum)}`,
      `${base}/pair?number=${encodeURIComponent(cleanNum)}`,
      `${base}/code?number=${encodeURIComponent(cleanNum)}`,
    ];

    for (const endpoint of endpoints) {
      try {
        const { data } = await fetchJsonWithTimeout(endpoint, 28000);
        const code =
          data?.code ||
          data?.pairCode ||
          data?.pairingCode ||
          data?.result?.code ||
          data?.data?.code ||
          (typeof data === 'string' && data.trim().length <= 16 ? data.trim() : null);

        if (code) {
          return { code: String(code).trim(), serverName: srv.label };
        }
        if (data?.error || data?.message) {
          lastErr = new Error(String(data.error || data.message));
        }
      } catch (e) {
        lastErr = e;
      }
    }
  }

  throw new Error(
    lastErr?.response?.data?.error ||
      lastErr?.response?.data?.message ||
      lastErr?.message ||
      'Pair code fetch nahi ho saka. Thori dair baad dobara try karein.'
  );
}

async function sendPairingResult(sock, jid, mek, m, phoneNumber) {
  const { code, serverName } = await requestPairCode(phoneNumber);

  // 2026-12-18: private chat / self-DM fallback (Zahid's order — buttons never
  // render in 1:1, so the code must go as plain text). TWO messages: first the
  // pairing card, then the code ALONE in its own message so the user can copy
  // it with one tap.
  if (jid && !String(jid).endsWith('@g.us')) {
    const card =
      `╭━━━〔 🔐 *AWAN-MD PAIR CODE* 〕━━━┈⊷\n` +
      `┃\n` +
      `┃ 📱 *Number:* +${phoneNumber}\n` +
      `┃ 🖥️ *Assigned:* ${serverName}\n` +
      `┃\n` +
      `┃ 🔑 *Pair code is in the next message — copy it from there.*\n` +
      `┃\n` +
      `┃ 📌 *How to link:*\n` +
      `┃ Open WhatsApp > *Linked Devices* > *Link with phone number* > Enter the code *quickly* before it expires.\n` +
      `┃\n` +
      `╰━━━━━━━━━━━━━━━━━━━━━━━━┈⊷\n` +
      `> *${BOT_NAME}* | *${OWNER_NAME}*`;
    await sock.sendMessage(jid, { text: card }, { quoted: mek || m });
    await sock.sendMessage(jid, { text: String(code) }, { quoted: mek || m });
    return;
  }

  const codeMsg =
    `╭━━━〔 🔐 *AWAN-MD PAIR CODE* 〕━━━┈⊷\n` +
    `┃\n` +
    `┃ 📱 *Number:* +${phoneNumber}\n` +
    `┃ 🔑 *Pair Code:* *${code}*\n` +
    `┃ 🖥️ *Assigned:* ${serverName}\n` +
    `┃\n` +
    `┃ 📌 *How to link:*\n` +
    `┃ Open WhatsApp > *Linked Devices* > *Link with phone number* > Enter this code *quickly* before it expires.\n` +
    `┃\n` +
    `╰━━━━━━━━━━━━━━━━━━━━━━━━┈⊷\n` +
    `> *${BOT_NAME}* | *${OWNER_NAME}*`;

  try {
    await sendBtns(
      sock,
      jid,
      {
        text: codeMsg,
        buttons: [
          { display_text: '📋 Copy Code', copy_code: String(code) },
          { display_text: '🌐 Website', url: WEB_URL },
        ],
      },
      mek || m
    );
  } catch (_) {
    await sock.sendMessage(jid, { text: codeMsg }, { quoted: mek || m });
  }
}

async function pingSingleServer(srv) {
  const base = cleanUrl(srv.url);
  const fallbackLimit = srv.limit || DEFAULT_SERVER_LIMIT;
  if (!base) return { online: false, count: 0, limit: fallbackLimit };

  try {
    const { status, data } = await fetchJsonWithTimeout(`${base}/api/active`, 8000);
    if (status === 200 && typeof data?.count === 'number') {
      return {
        online: true,
        count: Number(data.count || 0),
        limit: Number(data.limit || fallbackLimit),
      };
    }
  } catch (_) {}

  try {
    const { status, data } = await fetchJsonWithTimeout(
      `${cleanUrl(WEB_URL)}/api/ping?url=${encodeURIComponent(base)}`,
      8000
    );
    if (status === 200 && data) {
      return {
        online: Boolean(data.online),
        count: Number(data.count || 0),
        limit: Number(data.limit || fallbackLimit),
      };
    }
  } catch (_) {}

  return { online: false, count: 0, limit: fallbackLimit };
}

async function fetchServersAndSessions() {
  const results = await Promise.all(
    ALL_SERVERS.map(async (srv, idx) => {
      const ping = await pingSingleServer(srv);
      const load = getLoadIndicator(ping.count, ping.limit, ping.online);
      return {
        name: `Server ${idx + 1}`,
        online: ping.online,
        users: ping.count,
        limit: ping.limit || DEFAULT_SERVER_LIMIT,
        badge: load.badge,
        level: load.level,
      };
    })
  );

  const onlineSessions = results.filter((r) => r.online).length;
  const activeSessions = results.reduce((sum, r) => sum + (r.online ? r.users : 0), 0);
  const inactiveSessions = results.filter((r) => !r.online).length;

  return {
    servers: results,
    onlineSessions,
    activeSessions,
    inactiveSessions,
  };
}

// ==========================================
// 1. PUBLIC COMMAND: .pair
// ==========================================
cmd(
  {
    pattern: 'pair',
    alias: ['getpair', 'pairbot'],
    desc: 'Pair AWAN-MD bot on your number',
    category: 'main',
    react: '🔗',
    filename: __filename,
  },
  async (conn, mek, m, ctx = {}) => {
    const sock = ctx.sock || conn;
    const jid = ctx.jid || ctx.from || m?.chat || m?.key?.remoteJid;
    const prefix = (ctx.config && ctx.config.prefix) || config?.prefix || '.';
    const rawArg = String(ctx.text || (ctx.args && ctx.args.join(' ')) || '').trim();
    const senderJid = m?.sender || ctx.sender || m?.key?.participant || jid;
    const senderNum = extractPhoneFromJid(senderJid);

    const pairCardText =
      `╭━━━〔 🤖 *${BOT_NAME}* 〕━━━┈⊷\n` +
      `┃\n` +
      `┃ 👑 *Owner:* ${OWNER_NAME}\n` +
      `┃ 🌐 *Website:* ${WEB_URL}\n` +
      `┃\n` +
      `┃ ✨ *Why You Connect Our Bot:*\n` +
      `┃ 🔹 Auto React & Auto Sticker React\n` +
      `┃ 🔹 Media Downloader (YouTube, TikTok, etc.)\n` +
      `┃ 🔹 View Once Media Extract\n` +
      `┃ 🔹 Group Management & Group Protection\n` +
      `┃ 🔹 Exclusive Owner Features\n` +
      `┃ 🔹 Full Islamic Zone (Quran, Urdu & Qari Audio/Voice, Hadith)\n` +
      `┃ 🔹 24/7 Cloud Uptime & Instant Pairing\n` +
      `┃\n` +
      `┃ 💡 *Tip:* Tap *Pair Now* or type *${prefix}pair 923XXXXXXXXX*\n` +
      `┃\n` +
      `╰━━━━━━━━━━━━━━━━━━━━━━━━┈⊷\n` +
      `> *${BOT_NAME}* | *${OWNER_NAME}*`;

    const directNum = cleanPhoneNumber(rawArg);
    if (directNum && /^\d{8,15}$/.test(directNum)) {
      try {
        await sendPairingResult(sock, jid, ctx.msg || mek, m, directNum);
      } catch (err) {
        await sock.sendMessage(jid, { text: `❌ ${err.message}` }, { quoted: ctx.msg || mek });
      }
      return;
    }

    if (senderJid) {
      pendingPairUsers.set(senderJid, {
        defaultNumber: senderNum,
        timestamp: Date.now(),
      });
    }

    try {
      await sendBtns(
        sock,
        jid,
        {
          text: pairCardText,
          buttons: [
            {
              display_text: '⚡ Pair Now',
              id: `pair_now_${senderNum || 'user'}`,
            },
            {
              display_text: '🌐 Website',
              url: WEB_URL,
            },
            {
              display_text: '📢 Channel',
              url: CHANNEL_URL,
            },
          ],
        },
        ctx.msg || mek
      );
    } catch (_) {
      await sock.sendMessage(
        jid,
        {
          text:
            `${pairCardText}\n\n` +
            `1️⃣ *Pair Now:* Reply *"Pair Now"* or type *${prefix}pair ${senderNum || '923001234567'}*\n` +
            `2️⃣ *Website:* ${WEB_URL}\n` +
            `3️⃣ *Channel:* ${CHANNEL_URL}`,
        },
        { quoted: ctx.msg || mek }
      );
    }
  }
);

// ==========================================
// 2. SERVER & SESSION STATUS: .server / .botstatus / .status
// ==========================================
cmd(
  {
    pattern: 'server',
    alias: ['botstatus', 'status', 'servers'],
    desc: 'Show all bot servers, active users count list, and session stats',
    category: 'main',
    react: '🖥️',
    filename: __filename,
  },
  async (conn, mek, m, ctx = {}) => {
    const sock = ctx.sock || conn;
    const jid = ctx.jid || ctx.from || m?.chat || m?.key?.remoteJid;

    try {
      const stats = await fetchServersAndSessions();
      const serverLines = stats.servers
        .map(
          (srv) =>
            `┃ ${srv.badge} *${srv.name}* — Active Users: *${srv.users}/${srv.limit}* (${srv.level})`
        )
        .join('\n');

      const statusText =
        `╭━━━〔 📊 *BOT SERVER & SESSION STATUS* 〕━━━┈⊷\n` +
        `┃\n` +
        `┃ 🌐 *SERVERS COUNT LIST (Limit: ${DEFAULT_SERVER_LIMIT}/Server):*\n` +
        `${serverLines}\n` +
        `┃\n` +
        `┃ 🎨 *LOAD GUIDE:* 🟢🩷 Low | 🟡 Medium | 🔴 High/Offline\n` +
        `┃\n` +
        `┃ 📈 *SESSIONS OVERVIEW:*\n` +
        `┃ 🟢 *Online Servers/Sessions:* ${stats.onlineSessions}\n` +
        `┃ ⚡ *Active Users/Sessions:* ${stats.activeSessions}\n` +
        `┃ 🩷 *Inactive Servers/Sessions:* ${stats.inactiveSessions}\n` +
        `┃\n` +
        `╰━━━━━━━━━━━━━━━━━━━━━━━━┈⊷\n` +
        `> *${BOT_NAME}* | *${OWNER_NAME}*`;

      await sock.sendMessage(jid, { text: statusText }, { quoted: ctx.msg || mek });
    } catch (e) {
      await sock.sendMessage(
        jid,
        { text: `❌ Server status fetch karne me masla aaya: ${e.message}` },
        { quoted: ctx.msg || mek }
      );
    }
  }
);

// ==========================================
// 3. INTERACTIVE PAIR NOW HANDLER (Button ID / Reply / Number)
// ==========================================
cmd(
  {
    on: 'body',
    dontAddCommandList: true,
    filename: __filename,
  },
  async (conn, mek, m, ctx = {}) => {
    const sock = ctx.sock || conn;
    const jid = ctx.jid || ctx.from || m?.chat || m?.key?.remoteJid;
    const senderJid = m?.sender || ctx.sender || m?.key?.participant || jid;
    const body = String(ctx.body || ctx.text || '').trim();

    const selectedBtnId = mek?.message?.interactiveResponseMessage?.nativeFlowResponseMessage?.paramsJson
      ? (() => {
          try {
            const p = JSON.parse(
              mek.message.interactiveResponseMessage.nativeFlowResponseMessage.paramsJson
            );
            return p.id || '';
          } catch (_) {
            return '';
          }
        })()
      : mek?.message?.templateButtonReplyMessage?.selectedId ||
        mek?.message?.buttonsResponseMessage?.selectedButtonId ||
        '';

    const isPairNowClick =
      selectedBtnId.startsWith('pair_now_') || body.toLowerCase() === 'pair now';

    const pending = senderJid ? pendingPairUsers.get(senderJid) : null;
    const isFreshPending = pending && Date.now() - pending.timestamp < 5 * 60 * 1000;

    if (!isPairNowClick && !isFreshPending) return;

    if (isPairNowClick) {
      const targetNum = pending?.defaultNumber || extractPhoneFromJid(senderJid);

      if (!targetNum || !/^\d{8,15}$/.test(targetNum)) {
        if (senderJid) {
          pendingPairUsers.set(senderJid, {
            defaultNumber: '',
            awaitingNumber: true,
            timestamp: Date.now(),
          });
        }
        await sock.sendMessage(
          jid,
          {
            text:
              `📱 Apna WhatsApp number country code ke sath bhejein (jaise *923001234567*):\n\n` +
              `> *${BOT_NAME}* | *${OWNER_NAME}*`,
          },
          { quoted: ctx.msg || mek }
        );
        return;
      }

      if (senderJid) pendingPairUsers.delete(senderJid);
      try {
        await sendPairingResult(sock, jid, ctx.msg || mek, m, targetNum);
      } catch (err) {
        await sock.sendMessage(jid, { text: `❌ ${err.message}` }, { quoted: ctx.msg || mek });
      }
      return;
    }

    if (pending?.awaitingNumber) {
      const num = cleanPhoneNumber(body);
      if (/^\d{8,15}$/.test(num)) {
        pendingPairUsers.delete(senderJid);
        try {
          await sendPairingResult(sock, jid, ctx.msg || mek, m, num);
        } catch (err) {
          await sock.sendMessage(jid, { text: `❌ ${err.message}` }, { quoted: ctx.msg || mek });
        }
      }
    }
  }
);
   
