// lib/connection.js — ek number ka WhatsApp socket banata hai (Arslan-MD jaisi settings)
//   • har number ka apna folder: session/session_<number>
//   • har naya message automation.js (background features) aur cmd.js (commands) ko bhejta hai
//   • pairing / reconnect ka faisla sessions.js karta hai (yahan sirf socket + callbacks)

'use strict';

const path = require('path');
const pino = require('pino');
const chalk = require('chalk');
const {
  default: makeWASocket,
  makeCacheableSignalKeyStore,
  normalizeMessageContent,
  fetchLatestBaileysVersion,
  BufferJSON,
  Browsers,
} = require('wahab-baileys');

const cfg        = require('../config');
const cmd        = require('../cmd');
const automation = require('./automation');
const newsletter = require('./newsletter');
const supabase = require('./supabase').supabase;
const safe       = require('./supabase').safe;
const viewOnceCache = require('./viewonce').cache;
const { isGroupStatusEvent, isGroupStatusMention } = require('./groupsettings');
const { useSupabaseAuthState, useFileAuthState, isLinkedCreds } = require('./authstate');

// 'error' level: decrypt / Bad MAC jaise asli masle console me nazar aayen (pehle 'silent' tha, kuch dikhta hi nahi tha)
// Decrypt / Bad MAC jaisi roz ki galtiyan safe.logStream me ginti ban kar reh jati hain (shor nahi), asli errors dikhte hain.
const logger = pino({ level: process.env.LOG_LEVEL || 'error' }, safe.logStream);

// WhatsApp Web ka latest version (6 ghante cache). Na mile to Baileys ka apna default — bot kabhi nahi rukta.
let versionCache = { at: 0, v: undefined };
async function waVersion() {
  if (Date.now() - versionCache.at < 6 * 60 * 60 * 1000) return versionCache.v;
  try {
    const r = await Promise.race([fetchLatestBaileysVersion(), sleep(5000).then(() => null)]);
    if (r?.version && r.isLatest !== false) versionCache = { at: Date.now(), v: r.version };
    else versionCache = { at: Date.now() - 5 * 60 * 60 * 1000, v: versionCache.v };   // 1 ghante baad dobara dekhenge
  } catch { versionCache = { at: Date.now() - 5 * 60 * 60 * 1000, v: versionCache.v }; }
  return versionCache.v;
}

// number → { sock, openedAt, saveCreds, state }
const sessions = new Map();

const sessionDir = (number) => path.join(cfg.sessionDir, `session_${number}`);
const tag = (n) => chalk.cyan(`[${n}]`);

// ── "Waiting for this message" ka ilaaj ──────────────────────────────────────
// Phone bot ka bheja message decrypt na kar paye to bot se wohi message DOBARA maangta hai (getMessage).
// FIX 2026-12-13 (pakka hal): bheje hue messages ab Supabase me bhi likhe jate hain (sentmsgs table),
// taake retry RESTART ke baad bhi kaam kare. Pehle sirf RAM cache tha — restart par ur jata tha aur
// purane messages hamesha ke liye "Waiting" reh jate the. Sirf text/ID + chhota proto likhte hain,
// media bytes kabhi nahi (proto me media hota hi nahi, sirf thumbnail — wo bhi nikal dete hain).
const sentMessages = new Map();   // remoteJid:id → message (aakhri 5000)
const receivedMessages = new Map(); // retry/decryption ke liye recent inbound messages
const messageCacheKey = (key) => key?.remoteJid && key?.id ? `${key.remoteJid}:${key.id}` : '';
const pruneCounters = new Map();  // number → sentmsgs writes (har 100 par prune)

// Proto se bade buffers (jpegThumbnail waghera) nikal do — retry ke liye zaroori nahi,
// aur Supabase me 10-50KB thumbnail har message par likhna fazool hai.
// Sirf plain objects/arrays me ghuso — Long/Date jaise proto values ko haath mat lagao.
function stripLarge(value, seen = new WeakSet()) {
  if (Buffer.isBuffer(value)) return value.length > 8192 ? undefined : value;
  if (Array.isArray(value)) {
    if (seen.has(value)) return undefined;
    seen.add(value);
    return value.map((v) => stripLarge(v, seen)).filter((v) => v !== undefined);
  }
  if (value && typeof value === 'object') {
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) return value;
    if (seen.has(value)) return undefined;
    seen.add(value);
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (k === 'jpegThumbnail') continue;
      const sv = stripLarge(v, seen);
      if (sv !== undefined) out[k] = sv;
    }
    return out;
  }
  return value;
}

// Supabase se wapas aane par JSON wale Buffer dobara Buffer banao — warna Baileys
// retry ke waqt media hash (fileSha256 waghera) dobara encrypt nahi kar sakta.
function reviveBuffers(value, seen = new WeakSet()) {
  if (Array.isArray(value)) {
    if (seen.has(value)) return value;
    seen.add(value);
    return value.map((v) => reviveBuffers(v, seen));
  }
  if (value && typeof value === 'object') {
    if (value.type === 'Buffer' && Array.isArray(value.data)) return Buffer.from(value.data);
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) return value;
    if (seen.has(value)) return value;
    seen.add(value);
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = reviveBuffers(v, seen);
    return out;
  }
  return value;
}

async function persistSent(number, sent) {
  await supabase.col('sentmsgs').updateOne(
    { _id: sent.key.id },
    { $set: { n: number, jid: sent.key.remoteJid, msg: stripLarge(sent.message), at: new Date() } },
    { upsert: true },
  );
  // Har number ke sirf aakhri ~500 messages rakho — har 100 writes par ek baar prune.
  const c = (pruneCounters.get(number) || 0) + 1;
  pruneCounters.set(number, c);
  if (c % 100 === 0) supabase.pruneSentMsgs?.(number, 500).catch(() => {});
}

function rememberSent(sent, number) {
  if (!sent?.key?.id || !sent.message) return;
  sentMessages.set(messageCacheKey(sent.key) || sent.key.id, sent.message);
  if (sentMessages.size > 5000) sentMessages.delete(sentMessages.keys().next().value);
  // Supabase write-through — fire-and-forget: send kabhi DB ka intezar nahi karta.
  if (supabase.enabled()) void persistSent(number, sent).catch(() => {});
}

async function recallSent(number, key) {
  const ram = sentMessages.get(messageCacheKey(key)) || receivedMessages.get(messageCacheKey(key)) || sentMessages.get(key?.id);
  if (ram) return ram;
  // RAM me nahi → Supabase (restart ke baad bhi retry kaam kare)
  if (supabase.enabled() && key?.id) {
    try {
      const doc = await supabase.col('sentmsgs').findOne({ _id: key.id });
      const sameJid = doc && (!key.remoteJid || !doc.jid ||
        doc.jid.split('@')[0].split(':')[0] === String(key.remoteJid).split('@')[0].split(':')[0]);
      if (doc?.msg && sameJid) {
        const msg = reviveBuffers(doc.msg);
        sentMessages.set(messageCacheKey(key) || key.id, msg);   // dobara RAM me bhi rakh lo
        return msg;
      }
    } catch { /* neeche cache fallback */ }
    // FIX 2026-12-13 (cache survive restart): sentmsgs me nahi → inbound cache
    // (cache table, 24h TTL) — restart ke baad bhi phone ka retry yahan se mil jata hai.
    try {
      const cached = await supabase.cacheGet?.(`${number}|rx|${messageCacheKey(key) || key.id}`);
      if (cached?.data?.msg) {
        const msg = reviveBuffers(cached.data.msg);
        sentMessages.set(messageCacheKey(key) || key.id, msg);
        return msg;
      }
    } catch { /* neeche miss log hoga */ }
  }
  // FIX 2026-12-13: getMessage miss ab log hota hai (pehle iska koi log hi nahi tha) —
  // isi se pata chalta hai ke "Waiting" retry ka jawab dene ke liye bot ke paas message hi nahi hai.
  console.warn(chalk.yellow(`[AWAN-MD] ⚠️ +${number}: getMessage miss — message ${key?.id} (${key?.remoteJid}) na RAM me na Supabase me (retry fail ho sakta hai)`));
  return undefined;
}
// FIX 2026-12-13 (cache survive restart): inbound messages (24h TTL) Supabase `cache`
// table me bhi likhte hain — restart ke baad phone ka decrypt-retry yahan se milta hai.
// Fire-and-forget: likhna kabhi reply/message handle nahi rokta.
const RX_CACHE_TTL_MS = 24 * 60 * 60 * 1000;   // message cache 24h — user ki spec
function rememberReceived(number, msg) {
  const cacheKey = messageCacheKey(msg?.key);
  if (!cacheKey || !msg?.message) return;
  receivedMessages.set(cacheKey, msg.message);
  if (receivedMessages.size > 5000) receivedMessages.delete(receivedMessages.keys().next().value);
  if (supabase.enabled() && supabase.cachePut && number) {
    void supabase.cachePut(
      `${number}|rx|${cacheKey}`,
      { msg: stripLarge(msg.message), jid: msg.key.remoteJid },
      new Date(Date.now() + RX_CACHE_TTL_MS),
    ).catch(() => {});
  }
}

/** Baileys ka retry-counter cache (get/set/del/flushAll) — bina extra package ke, 10 min TTL */
function makeRetryCache(ttlMs = 10 * 60 * 1000) {
  const store = new Map();
  return {
    get: (k) => { const e = store.get(k); if (!e) return undefined; if (e.exp < Date.now()) { store.delete(k); return undefined; } return e.v; },
    set: (k, v) => { store.set(k, { v, exp: Date.now() + ttlMs }); if (store.size > 5000) store.delete(store.keys().next().value); return true; },
    del: (k) => store.delete(k),
    flushAll: () => store.clear(),
  };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const RETRYABLE = /timed? ?out|not-acknowledged|rate-overlimit|ECONNRESET|ECONNABORTED|socket hang up|stream errored out|stream errored|connection closed|No sessions|Bad MAC|No matching sessions|item-not-found|transaction failed|rolling back|failed to decrypt/i;
const SEND_GAP_MS = 150;          // ek hi chat me do messages ke beech halka sa waqfa
const MESSAGE_STORE_LIMIT = 1500;

function messageJidAliases(values) {
  const aliases = new Set();
  for (const value of values || []) {
    if (!value || typeof value !== 'string') continue;
    aliases.add(value);
    const [base] = value.split('@');
    if (base) aliases.add(`${base.split(':')[0]}@s.whatsapp.net`);
  }
  return aliases;
}

function rememberWAMessage(record, message) {
  const id = message?.key?.id;
  if (!id || !message?.message) return;
  const store = record.messageStore;
  store.delete(id);
  store.set(id, {
    message: message.message,
    jids: messageJidAliases([message.key.remoteJid, message.key.remoteJidAlt]),
  });
  while (store.size > MESSAGE_STORE_LIMIT) store.delete(store.keys().next().value);
}

function getStoredWAMessage(record, key) {
  const id = key?.id;
  const entry = id ? record.messageStore.get(id) : null;
  if (!entry) return undefined;
  const requested = messageJidAliases([key.remoteJid, key.remoteJidAlt]);
  if (requested.size && entry.jids.size && ![...requested].some((jid) => entry.jids.has(jid))) return undefined;
  record.messageStore.delete(id);
  record.messageStore.set(id, entry);
  return entry.message;
}

/**
 * sock.sendMessage ko mazboot banata hai:
 *   • ek chat ke messages LINE se jate hain (jawab → media ek dusre se takrate nahi)
 *   • timeout / session ki galti par 1 baar (zaroorat par 2 baar) dobara koshish
 *   • har bheja hua message yaad (getMessage retry ke liye)
 *   • FIX 2026-12-13 — REACT KI ALAG LANE: react kabhi main queue me NAHI jata.
 *     Atka media/reply react ko nahi rok sakta, aur react kabhi command ko nahi rokta.
 *     React seedha bhejta hai, chhota timeout (4s), koi retry nahi, fire-and-forget.
 */
const REACT_TIMEOUT_MS = 4000;     // react ke liye chhota timeout — atka react 4s se zyada nahi latkega
function installSendGuard(sock, number) {
  const originalSend = sock.sendMessage.bind(sock);
  const tails = new Map();         // jid → aakhri send ka promise

  // FIX 2026-12-13 ("Waiting for this message", self-chat burst race):
  // Fresh socket par pehla message aur apni DM (self JID) ke messages hamesha EK ordered
  // lane se jate hain — receive react → reply → success react, tartib se. Session abhi
  // ban raha hota hai to parallel burst se reply aisi session se encrypt ho sakta hai jo
  // phone tak abhi pahuncha hi nahi. Pehla kamyab send hote hi session established mana
  // jata hai aur baqi chats ke react wapas parallel lane par chale jate hain.
  const selfBase = (jid) => String(jid || '').split('@')[0].split(':')[0];
  const isSelfJid = (jid) => selfBase(jid) === String(number);
  let established = false;

  sock.sendMessage = (jid, ...rest) => {
    const content = rest[0] || {};
    // ── React lane (parallel): main queue ko chhooey baghair, foran bhejo ──
    // Sirf tab jab session established ho AUR self DM na ho. Fresh socket / self DM par
    // react bhi ordered queue se jata hai (neeche), taake react→reply→react ki tartib rahe.
    if (content.react && established && !isSelfJid(jid)) {
      return Promise.race([
        originalSend(jid, ...rest),
        sleep(REACT_TIMEOUT_MS).then(() => { throw new Error(`react timeout (${REACT_TIMEOUT_MS / 1000}s)`); }),
      ]).then((sent) => { rememberSent(sent, number); return sent; });
    }
    const prev = tails.get(jid) || Promise.resolve();
    // Halka message (text/delete): chhota timeout + sirf 1 retry, taake ek atka send poori chat ki queue na roke.
    // Media/document: upload me waqt lag sakta hai, is liye lamba timeout + 2 retries (purana tareeqa).
    const light = !!(content.text || content.delete);
    const maxAttempts = light ? 2 : 3;
    const timeoutMs = light ? 12000 : 120000;
    const run = prev.then(async () => {
      let lastErr;
      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        try {
          const sent = await Promise.race([
            originalSend(jid, ...rest),
            sleep(timeoutMs).then(() => { throw new Error(`send timeout (${timeoutMs / 1000}s)`); }),
          ]);
          rememberSent(sent, number);
          established = true;   // pehla kamyab send → session established, ab react parallel ja sakte hain
          return sent;
        } catch (err) {
          lastErr = err;
          const retryable = RETRYABLE.test(String(err?.message || err)) || /send timeout/.test(String(err?.message || ''));
          if (!retryable || attempt === maxAttempts - 1) break;
          await sleep(700 * (attempt + 1));
        }
      }
      throw lastErr;
    });
    const tail = run.catch(() => {}).then(() => sleep(SEND_GAP_MS));
    tails.set(jid, tail);
    tail.then(() => { if (tails.get(jid) === tail) tails.delete(jid); });
    return run;
  };

  // Test/debug ke liye: session established hua ya nahi, self JID pehchan.
  sock.__sendGuard = { isEstablished: () => established, isSelfJid };
}

/**
 * Number ka socket banao (session folder se). Pairing yahan nahi — sessions.js karta hai.
 * @param {string} number
 * @param {{ onCreds?: Function, onOpen?: Function, onClose?: Function }} hooks
 */
async function connect(number, hooks = {}) {
  // Supabase ho to creds + keys DONO Supabase me (redeploy / doosre server par bhi sahi), warna local folder
  // FIX 2026-12-13: expectLinked batao taake creds na milen to authstate khamoshi se nayi
  // identity na banaye (registry me linked number ke creds ghayab hon to zor se error aaye).
  // FIX 2026-12-16 (pairing dead-end): sirf state === 'linked' hi asli link
  // hai (onOpen par set hota hai). `home` acquire HAR pairing koshish
  // (nayi/force/dobara) par lagata hai, is liye home hona link hone ka
  // saboot NAHI — home dekh kar guard har fresh pairing rok deta tha
  // (creds abhi bane hi nahi), naye user ka number kabhi pair nahi hota tha.
  const auth = supabase.enabled()
    ? await useSupabaseAuthState(number, supabase.col('auth'), undefined, supabase.col('sessions'), {
        expectLinked: async () => {
          try {
            const d = await supabase.col('registry').findOne({ _id: number });
            return d?.state === 'linked';
          } catch { return false; }
        },
      })
    : await useFileAuthState(sessionDir(number));
  const { state, saveCreds } = auth;

  const version = await waVersion();
  const entry = { sock: null, openedAt: null, saveCreds, state, auth, messageStore: new Map() };
  // Fresh pairing ko Safari/Mac identity se start karna reliable hota hai.
  // Existing/registered sessions ko Android phone identity milti hai, jis se
  // wahab-baileys view-once media ko phone-class delivery ke liye request karta hai.
  // Purane creds mein registered flag missing ho to linked creds fallback hai;
  // is se existing session dobara pair nahi hota.
  const registered = state.creds?.registered === true || isLinkedCreds(state.creds);
  const browser = registered
    ? (Browsers?.androidPhone ? Browsers.androidPhone('Chrome') : ['Chrome', 'Android', '15'])
    : (Browsers?.macOS ? Browsers.macOS('Safari') : ['Mac OS', 'Safari', '14.4.1']);

  const sock = makeWASocket({
    ...(version ? { version } : {}),
    auth: {
      creds: state.creds,
      keys:  makeCacheableSignalKeyStore(state.keys, logger),
    },
    printQRInTerminal: false,
    logger,
    connectTimeoutMs: 60000,
    defaultQueryTimeoutMs: 60000,        // 0 (kabhi timeout nahi) se queries atak jati thin
    keepAliveIntervalMs: 25000,
    emitOwnEvents: false,
    fireInitQueries: true,
    generateHighQualityLinkPreview: false,   // true par har link wale message se pehle preview download hota tha (reply slow)
    syncFullHistory: false,
    shouldSyncHistoryMessage: () => false,   // connect ke baad purani history sync NAHI → bot foran commands ka jawab deta hai
    markOnlineOnConnect: false,          // true karne se phone ki notifications band ho jati hain
    browser,
    getMessage: async (key) => getStoredWAMessage(entry, key) || recallSent(number, key),
    msgRetryCounterCache: makeRetryCache(),
    retryRequestDelayMs: 350,
    maxMsgRetryCount: 5,
  });

  // Is session ki pehchan — cmd.js aur automation.js isay use karte hain
  sock.sessionId   = number;
  sock.ownerNumber = number;

  installSendGuard(sock, number);

  entry.sock = sock;
  sessions.set(number, entry);
  sock.getStoredMessage = (key) => getStoredWAMessage(entry, key);

  automation.attach(sock);   // anticall, antidelete (messages.update)

  // Channel auto-follow + auto-react (lists: lib/newsletter.js)
  const userDb = require('./supabase').database.scope(number);
  entry.newsletter = newsletter.setupNewsletter(sock, number, {
    log: (msg, level = 'info') => { if (level !== 'debug') console.log(chalk.gray(`${tag(number)} 📰 ${msg}`)); },
    getFollowedAt: () => userDb.peek('channelsFollowedAt') || 0,
    markFollowed: (at) => userDb.set('channelsFollowedAt', at),
  });

  sock.ev.on('creds.update', async () => {
    try { await saveCreds(); await hooks.onCreds?.(number, state.creds); }
    catch (e) { console.error(chalk.red(`${tag(number)} creds save error (background me dobara hoga):`), e.message); }
    // FIX 2026-12-14 (welcome kabhi nahi aata tha): user code enter kare to
    // creds.update par creds linked ho jate hain — socket dobara open ho ya na
    // ho, link ka pehla pata yahin chalta hai. onLinked → welcome (duplicate
    // guard us function ke andar hai — dobara link hue baghair dobara nahi).
    try { if (isLinkedCreds(state.creds)) await hooks.onLinked?.(number, sock); } catch { /* theek hai */ }
  });

  sock.ev.on('connection.update', async (update) => {
    const { connection, lastDisconnect } = update;

    if (connection === 'connecting') console.log(chalk.yellow(`${tag(number)} 🔗 Connecting…`));

    if (connection === 'open') {
      entry.openedAt = Date.now();
      console.log(chalk.green(`${tag(number)} ✅ Connected — bot online.`));
      try { await hooks.onOpen?.(number, sock); } catch (e) { console.error(chalk.red(`${tag(number)} onOpen:`), e.message); }
    }

    if (connection === 'close') {
      if (sessions.get(number) !== entry) return;     // purana / khud band kiya hua socket
      const disconnectError = lastDisconnect?.error;
      const statusCode = disconnectError?.output?.statusCode || disconnectError?.statusCode;
      const message    = disconnectError?.message || String(disconnectError || '');
      console.log(chalk.yellow(`${tag(number)} 🔌 Closed: ${statusCode ?? '-'} ${message}`));
      try { await hooks.onClose?.(number, { statusCode, message, linked: isLinkedCreds(state.creds), openedAt: entry.openedAt }); }
      catch (e) { console.error(chalk.red(`${tag(number)} onClose:`), e.message); }
    }
  });

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    for (const msg of messages || []) rememberWAMessage(entry, msg);
    // Ek batch ke messages ek doosre ko block na karein; send guard same-chat
    // ordering preserve karta hai aur different users/chats parallel rehte hain.
    await Promise.all(messages.map((msg) =>
      safe.guard(`${tag(number)} message`, () => handleUpsert(msg, type))
    ));
  });

  async function handleUpsert(msg, type) {
    const isStatus = msg.key?.remoteJid === 'status@broadcast';
    // STATUS: foran automation ko (view-once cache / normalize / commands ka intezar kiye bina).
    // Status notification kabhi message=null (sirf metadata) hoti hai — phir bhi seen/react ke liye key kafi hai.
    if (isStatus) {
      if (msg.key.fromMe) return;
      msg._rawMessage = msg.message;
      await automation.onMessage(sock, msg).catch((err) =>
        console.error(chalk.red(`${tag(number)} Status error:`), err?.message || err));
      return;
    }
    // System/stub events may have a payload and may arrive as append/history;
    // handle them before either the null-message or upsert-type filters.
    if (msg.messageStubType != null) {
      await automation.onMessage(sock, msg).catch((err) =>
        console.error(chalk.red(`${tag(number)} Stub event error:`), err?.message || err));
      return;
    }
    // Status notifications can be metadata-only (message === null). They still
    // carry the status key needed for read receipts/reactions, so status must
    // reach automation before the generic decrypted-message guard.
    if (!isStatus && !msg.message) {
      return; // otherwise message decrypt nahi hua
    }
    if (msg.key.remoteJid?.endsWith('@newsletter')) return;   // channel posts: sirf newsletter.js sambhalta hai

    // Group-icon statuses are ordinary group messages with isGroupStatus in
    // contextInfo. Offline delivery comes through Baileys as `append`, so do
    // not discard it with synced history before the moderation guard sees it.
    const isGroupStatus = msg.key.remoteJid?.endsWith('@g.us') &&
      (isGroupStatusEvent(msg) || isGroupStatusMention(msg.message) ||
       isGroupStatusMention(msg._rawMessage) || isGroupStatusMention(msg.rawMessage) || isGroupStatusMention(msg));

    // 'notify' = naye messages. Apne phone se bheje messages kabhi 'append' me aate hain,
    // isliye 'append' sirf tab lete hain jab message hamara apna (fromMe) ho.
    // Status updates can arrive as append/history events on linked devices.
    // Do not drop them before automation gets a chance to mark/like them.
    if (!isStatus && type !== 'notify' && !(type === 'append' && msg.key.fromMe) && !isGroupStatus) return;

    // Message ko normalize/dispatch se pehle cache karo: WhatsApp retry request
    // aane par Baileys ko original proto message mil sake.
    rememberReceived(number, msg);
    // Capture the original view-once media before normalization. This cache is
    // independent from the anti-view-once toggle and powers the .rvo command.
    void viewOnceCache.capture(sock, msg).catch(() => {});

    // normalizeMessageContent() view-once wrapper hata deta hai; automation ko
    // asli protobuf dena zaroori hai taake photo/video/audio download ho sake.
    msg._rawMessage = msg.message;

    // Disappearing / view-once wrapper hata do taake text asani se mile.
    msg.message = normalizeMessageContent(msg.message) || msg.message;

    // 1) Background features (status, antilink, antidelete ...) — true = group rule ne message hata diya
    const blocked = await automation.onMessage(sock, msg).catch((err) => {
      console.error(chalk.red(`${tag(number)} Event error:`), err?.message || err);
      return false;
    });
    delete msg._rawMessage;

    // 2) Commands (status/broadcast ko chhod kar, aur jo message rule ki wajah se delete hua uski command nahi)
    if (blocked || msg.key.remoteJid.endsWith('@broadcast')) return;
    await cmd.handleMessage(sock, msg).catch((err) =>
      console.error(chalk.red(`${tag(number)} Message error:`), err?.message || err));
  }

  return sock;
}

/** Socket band karo (is par koi callback dobara nahi chalega). Promise: auth ka baqi data Supabase me likh dene ke baad resolve.
 *  FIX 2026-12-13 (dual-socket window): promise tab resolve hoti hai jab socket ka band hona CONFIRM
 *  ho jaye (close event ya 5s timeout) — taake handback par lease chhorne se pehle guest socket
 *  waqai band ho, aur do live sockets ek hi number ke na rahen. */
async function drop(number) {
  const entry = sessions.get(number);
  if (!entry) return;
  sessions.delete(number);
  try { entry.newsletter?.cleanup(); } catch { /* theek hai */ }
  const sock = entry.sock;
  // Band hone ki tasdeeq ka intezar — listeners hatane SE PEHLE waiter lagao.
  const closedP = new Promise((resolve) => {
    const done = () => resolve();
    try {
      const ws = sock?.ws;
      if (!ws || ws.isClosed === true || ws.readyState === 3 /* CLOSED */ || ws.readyState === 2 /* CLOSING */) return resolve();
      ws.once?.('close', done);
      ws.once?.('error', done);
    } catch { resolve(); }
    setTimeout(done, 5000).unref?.();
  });
  try { sock.ev.removeAllListeners(); } catch { /* theek hai */ }
  try { sock.ws.close(); } catch { /* pehle hi band */ }
  await closedP;
  await (entry.auth?.close().catch(() => {}) ?? Promise.resolve());
}

// FIX 2026-12-14 raat (bot khud connect nahi hota tha): isOpen sirf `openedAt`
// par bharosa karta tha — socket khamoshi se mar jaye (koi 'close' event nahi
// aata: net drop, WhatsApp silent kill) to entry `openedAt` ke saath hamesha
// rehti thi. Phir website "already connected" kehti thi, adopt skip karta
// tha, bot kabhi wapas nahi aata tha — user ko website par click karna parta
// tha. Ab asal WebSocket ki halat dekho.
// FIX 2026-12-15 (15s reconnect loop): wahab-baileys ka `sock.ws` raw WebSocket
// NAHI hai — ye WebSocketClient hai (lib/Socket/Client/websocket.js), jis ke
// paas `readyState` property hoti hi NAHI, sirf `isOpen` / `isClosed` getters
// hote hain. `ws.readyState` hamesha `undefined` tha → isOpen hamesha false →
// sweep har zinda socket ko mara hua kehta tha → heal har 15s + adopt har 60s
// dobara connect karta tha. Ab dono shakal support karo: WebSocketClient
// (`isOpen` getter) aur raw ws (`readyState === 1`).
const wsAlive = (ws) => !!ws && (ws.isOpen === true || ws.readyState === 1);

const isOpen = (number) => {
  const e = sessions.get(number);
  if (!e?.openedAt || !e.sock) return false;
  return wsAlive(e.sock.ws);
};

// Mara hua socket (kabhi khula tha, ab ws band hai) — sirf un numbers ki list
// do; drop adopt karta hai taake isi cycle me dobara connect ho. Kabhi na
// khula socket (connecting, openedAt null) ko haath mat lagao.
function sweepDeadSockets() {
  const dead = [];
  for (const [n, e] of [...sessions]) {
    if (!e?.openedAt) continue;              // abhi connecting — chhoro
    if (wsAlive(e.sock?.ws)) continue;       // zinda hai
    dead.push(n);
  }
  return dead;
}

module.exports = { connect, drop, isOpen, sweepDeadSockets, sessionDir, sessions, _wsAlive: wsAlive, _installSendGuard: installSendGuard, _rememberSent: rememberSent, _recallSent: recallSent, _rememberReceived: rememberReceived, _rxCacheTtlMs: RX_CACHE_TTL_MS };
