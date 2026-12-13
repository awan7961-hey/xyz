'use strict';
const { cmd } = require('../cmd');
const fs = require('fs');
const path = require('path');
const ffmpeg = require('fluent-ffmpeg');
const { PassThrough } = require('stream');
const { downloadContentFromMessage, generateMessageIDV2 } = require('wahab-baileys');

let isOwnerOrSudo = null;
// (purana lib/isOwner tha hi nahi — dead path hataya; owner check ctx.isOwner se hota hai)

// ── Config ────────────────────────────────────────────────────────────────────
const CONFIG_PATH = path.join(__dirname, '../data/gcstatus.json');
const GROUPS_CACHE_FILE = path.join(__dirname, '../data/gcstatus_list.json');
const MEMORY_GROUP_CACHE = new Map();
const CACHE_TTL_MS = 10 * 60 * 1000;

// FIX 2026-12-13: pehle config + groups list local files me save hote the
// (data/gcstatus.json, data/gcstatus_list.json) — Heroku restart/redeploy par ur jate the.
// Ab dono is bot session ki Supabase settings me hain (settings table, 'gcstatus' /
// 'gcstatusGroups' keys, baqi per-user settings jaisa hi pattern). Status ka CONTENT
// kahin save nahi hota — WhatsApp use officially 24h rakhta hai.
// Command ka behaviour bilkul waisa hi hai — sirf storage badla hai.
// Purani local file ho to ek dafa Supabase me migrate ho jati hai, phir file ignore hoti hai.
const { database } = require('../lib/supabase');

async function gcScope(sock) {
    const id = sock?.sessionId || '';
    await database.load(id);
    return database.scope(id);
}
async function migrateGcOnce(sock) {
    try {
        const scope = await gcScope(sock);
        if (scope.peek('gcstatusMigrated')) return;
        let imported = false;
        try {
            if (fs.existsSync(CONFIG_PATH)) {
                const fileCfg = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')) || {};
                if (Object.keys(fileCfg).length) { scope.set('gcstatus', fileCfg); imported = true; }
            }
        } catch { }
        try {
            if (fs.existsSync(GROUPS_CACHE_FILE)) {
                const fileGroups = JSON.parse(fs.readFileSync(GROUPS_CACHE_FILE, 'utf8')) || {};
                if (Object.keys(fileGroups).length) { scope.set('gcstatusGroups', fileGroups); imported = true; }
            }
        } catch { }
        scope.set('gcstatusMigrated', true);   // file na bhi ho to dobara koshish nahi
        if (imported) console.log('[AWAN-MD] gcstatus config local file se Supabase me migrate ho gayi');
    } catch { }
}
async function loadConfig(sock) {
    await migrateGcOnce(sock);
    const scope = await gcScope(sock);
    const saved = scope.peek('gcstatus');
    return saved && typeof saved === 'object' ? saved : {};
}
async function saveConfig(sock, cfg) {
    const scope = await gcScope(sock);
    scope.set('gcstatus', cfg);
}
async function getGroupSettings(sock, groupId) {
    const raw = (await loadConfig(sock))[groupId];
    if (raw === undefined || raw === null) return { color: null, audience: 'all' };
    if (typeof raw === 'string') return { color: raw, audience: 'all' };
    return { color: raw.color ?? null, audience: raw.audience ?? 'all' };
}
async function setGroupColor(sock, groupId, value) {
    const cfg = await loadConfig(sock);
    cfg[groupId] = { ...(await getGroupSettings(sock, groupId)), color: value };
    await saveConfig(sock, cfg);
}
async function resetGroupColor(sock, groupId) {
    const cfg = await loadConfig(sock);
    cfg[groupId] = { ...(await getGroupSettings(sock, groupId)), color: null };
    await saveConfig(sock, cfg);
}
async function setGroupAudience(sock, groupId, value) {
    const cfg = await loadConfig(sock);
    cfg[groupId] = { ...(await getGroupSettings(sock, groupId)), audience: value };
    await saveConfig(sock, cfg);
}
async function loadGroupsCache(sock) {
    await migrateGcOnce(sock);
    const scope = await gcScope(sock);
    const saved = scope.peek('gcstatusGroups');
    return saved && typeof saved === 'object' ? saved : {};
}
async function saveGroupsCache(sock, data) {
    const scope = await gcScope(sock);
    scope.set('gcstatusGroups', data);
}

// ── Colors ────────────────────────────────────────────────────────────────────
const COLOR_MAP = {
    purple: '#9C27B0', violet: '#7B1FA2', pink: '#E91E63', hotpink: '#FF4081',
    red: '#F44336', orange: '#FF5722', amber: '#FF8F00', yellow: '#FFC107',
    lime: '#8BC34A', green: '#4CAF50', teal: '#009688', cyan: '#00BCD4',
    blue: '#2196F3', navy: '#1565C0', indigo: '#3F51B5', black: '#212121',
    dark: '#263238', grey: '#607D8B', white: '#FAFAFA', brown: '#795548',
    gold: '#F9A825', maroon: '#880E4F',
};
const COLOR_NAMES = Object.keys(COLOR_MAP).join(', ');
const DEFAULT_COLOR = COLOR_MAP.purple;

function resolveColor(name) {
    const lower = (name || '').toLowerCase().trim();
    if (COLOR_MAP[lower]) return COLOR_MAP[lower];
    const hex = lower.replace('#', '');
    if (/^[0-9a-f]{6}$/.test(hex)) return `#${hex}`;
    return null;
}
async function pickColor(sock, groupId, inlineColor) {
    if (inlineColor) return inlineColor;
    const saved = (await getGroupSettings(sock, groupId)).color;
    if (saved === 'random' || !saved) {
        return `#${Math.floor(Math.random() * 0xFFFFFF).toString(16).padStart(6, '0')}`;
    }
    return resolveColor(saved) || DEFAULT_COLOR;
}

// ── Helpers ───────────────────────────────────────────────────────────────────
function normalizeJid(jid) { return jid ? String(jid).trim().replace(/:[^@]*/, '') : ''; }
function extractDigits(jid) {
    if (!jid) return '';
    const clean = normalizeJid(jid).split('@')[0];
    return clean.replace(/\D/g, '') || clean;
}
function normalizeGroupJid(raw) {
    if (!raw || typeof raw !== 'string') return null;
    const s = raw.trim();
    if (s.endsWith('@g.us')) return s;
    if (s.includes('@')) return null;
    if (/^\d+(?:-\d+)?$/.test(s) && s.length >= 10) return `${s}@g.us`;
    return null;
}

async function fetchUserGroups(sock, senderId, forceRefresh = false) {
    const senderKey = extractDigits(senderId) || 'default';
    if (!forceRefresh) {
        const cached = MEMORY_GROUP_CACHE.get(senderKey);
        if (cached && (Date.now() - cached.ts) < CACHE_TTL_MS) return cached.list;
        const supaCache = await loadGroupsCache(sock);
        if (supaCache[senderKey]?.length) {
            MEMORY_GROUP_CACHE.set(senderKey, { list: supaCache[senderKey], ts: Date.now() });
            return supaCache[senderKey];
        }
    }
    let rawMap = {};
    try {
        if (typeof sock.groupFetchAllParticipating === 'function') rawMap = await sock.groupFetchAllParticipating();
    } catch { }
    if (!rawMap || !Object.keys(rawMap).length) {
        if (sock?.chats) {
            for (const [jid, chat] of Object.entries(sock.chats)) {
                if (jid.endsWith('@g.us')) rawMap[jid] = { id: jid, subject: chat.name || chat.subject || jid };
            }
        }
    }
    let isOwner = false;
    try { if (typeof isOwnerOrSudo === 'function') isOwner = await isOwnerOrSudo(senderId, sock); } catch { }
    const botJid = sock.user?.id || sock.user?.jid || '';
    const isBotSender = botJid && extractDigits(botJid) === extractDigits(senderId);
    const entries = Object.values(rawMap || {});
    let userGroups = [];
    if (isOwner || isBotSender) userGroups = entries;
    else {
        userGroups = entries.filter(g => {
            if (!g.participants?.length) return true;
            return g.participants.some(p => {
                const pc = extractDigits(p.id), sc = extractDigits(senderId);
                if (pc && sc && pc === sc) return true;
                if (p.lid && extractDigits(p.lid) === sc) return true;
                return false;
            });
        });
    }
    if (!userGroups.length && entries.length) userGroups = entries;
    userGroups.sort((a, b) => (a.subject || a.id || '').toLowerCase().localeCompare((b.subject || b.id || '').toLowerCase()));
    const list = userGroups.map((g, i) => ({ index: i + 1, jid: g.id, name: g.subject || g.id.replace(/@g\.us$/, '') }));
    if (list.length) {
        MEMORY_GROUP_CACHE.set(senderKey, { list, ts: Date.now() });
        const supa = await loadGroupsCache(sock);
        supa[senderKey] = list;
        await saveGroupsCache(sock, supa);
    }
    return list;
}

function extractFlags(input) {
    let text = (input || '').trim(), color = null, audience = null;
    const cm = text.match(/(?:^|\s)(?:--?color)(?:=|\s+)([^\s]+)/i);
    if (cm && resolveColor(cm[1])) { color = resolveColor(cm[1]); text = text.replace(cm[0], ' ').trim(); }
    const am = text.match(/(?:^|\s)(?:--?audience)(?:=|\s+)([^\s]+)/i);
    if (am) {
        const a = am[1].toLowerCase();
        if (['close', 'closefriends', 'cf'].includes(a)) { audience = 'close'; text = text.replace(am[0], ' ').trim(); }
        else if (['all', 'everyone', 'reset'].includes(a)) { audience = 'all'; text = text.replace(am[0], ' ').trim(); }
    }
    return { cleanText: text.trim(), color, audience };
}

function parseTargetItem(item) {
    item = (item || '').trim().replace(/^#/, '');
    if (!item) return null;
    const range = item.match(/^(\d+)\s*-\s*(\d+)$/);
    if (range) {
        const [, a, b] = range;
        const start = parseInt(a, 10), end = parseInt(b, 10);
        if (start > 0 && end > 0 && start < 10000 && end < 10000) {
            const [min, max] = start <= end ? [start, end] : [end, start];
            const list = [];
            for (let i = min; i <= max && (i - min) <= 100; i++) list.push({ type: 'index', value: i });
            return list;
        }
    }
    if (/^\d+$/.test(item)) {
        const n = parseInt(item, 10);
        if (n > 0 && n < 10000) return [{ type: 'index', value: n }];
        if (item.length >= 10) return [{ type: 'jid', value: `${item}@g.us` }];
    }
    if (item.endsWith('@g.us')) return [{ type: 'jid', value: item }];
    return null;
}

function parseTargetsToken(token) {
    if (!token || typeof token !== 'string') return null;
    const lower = token.trim().toLowerCase();
    if (lower === 'all' || lower === '*') return [{ type: 'all' }];
    const parts = token.split(',').map(p => p.trim()).filter(Boolean);
    if (!parts.length) return null;
    const items = [];
    for (const p of parts) {
        const r = parseTargetItem(p);
        if (!r) return null;
        items.push(...r);
    }
    return items.length ? items : null;
}

function extractTargets(rawText, defaultChatId) {
    const text = (rawText || '').trim();
    if (text.toLowerCase().startsWith('--jid=') || text.toLowerCase().startsWith('jid=')) {
        const eq = text.indexOf('=');
        const token = text.slice(eq + 1).split(/\s+/)[0];
        const parsed = parseTargetsToken(token);
        if (parsed) return { targetSpecs: parsed, remainingContent: text.slice(eq + 1 + token.length).trim() };
    }
    const m = text.match(/^((?:(?:[\w@#.-]+|\d+\s*-\s*\d+)\s*,\s*)*(?:[\w@#.-]+|\d+\s*-\s*\d+))(?:\s+([\s\S]*))?$/);
    if (m) {
        const parsed = parseTargetsToken(m[1]);
        if (parsed) return { targetSpecs: parsed, remainingContent: (m[2] || '').trim() };
    }
    return {
        targetSpecs: defaultChatId.endsWith('@g.us') ? [{ type: 'jid', value: defaultChatId }] : [],
        remainingContent: text
    };
}

// Naya tareeqa: "text, 1,2" — aakhri comma ke baad numbers/range/all hi targets.
// Sirf numbers hon (media reply) to text khali. Warna purana tareeqa (target
// pehle) ya current-group default — extractTargets waisa hi karta hai.
function parseGcPost(cleanText, chatId) {
    const text = (cleanText || '').trim();
    const tail = text.match(/^([\s\S]*?),\s*([\d\s,\-]+|all)$/i);
    if (tail) {
        const specs = parseTargetsToken(tail[2].trim());
        if (specs) return { targetSpecs: specs, remainingContent: tail[1].trim() };
    }
    if (/^[\d\s,\-]+$/.test(text) || /^all$/i.test(text)) {
        const specs = parseTargetsToken(text);
        if (specs) return { targetSpecs: specs, remainingContent: '' };
    }
    return extractTargets(text, chatId);
}

async function resolveTargetJids(sock, senderId, targetSpecs) {
    if (!targetSpecs?.length) return { jids: [], missingIndices: [], totalGroups: 0 };
    const needsGroups = targetSpecs.some(s => s.type === 'index' || s.type === 'all');
    const userGroups = needsGroups ? await fetchUserGroups(sock, senderId) : null;
    const jids = [], missing = [];
    for (const s of targetSpecs) {
        if (s.type === 'jid') { if (!jids.includes(s.value)) jids.push(s.value); }
        else if (s.type === 'all') {
            if (userGroups) for (const g of userGroups) if (!jids.includes(g.jid)) jids.push(g.jid);
        } else if (s.type === 'index') {
            const found = userGroups?.find(g => g.index === s.value);
            if (found) { if (!jids.includes(found.jid)) jids.push(found.jid); }
            else missing.push(s.value);
        }
    }
    return { jids, missingIndices: missing, totalGroups: userGroups?.length || 0 };
}

// ── Group name ────────────────────────────────────────────────────────────────
let getGroupMetadataCached = null;
// (purana lib/isAdmin tha hi nahi — dead path hataya; groupMetadata seedha sock se aata hai)

async function getGroupName(sock, jid) {
    if (!jid || !jid.endsWith('@g.us')) return jid || 'Unknown Group';
    try { if (sock?.chats?.[jid]?.subject) return sock.chats[jid].subject; } catch { }
    try { if (sock?.chats?.[jid]?.name) return sock.chats[jid].name; } catch { }
    try {
        if (typeof getGroupMetadataCached === 'function') {
            const meta = await getGroupMetadataCached(sock, jid);
            if (meta?.subject) return meta.subject;
        }
    } catch { }
    try {
        if (typeof sock?.groupMetadata === 'function') {
            const meta = await sock.groupMetadata(jid);
            if (meta?.subject) return meta.subject;
        }
    } catch { }
    return jid.replace(/@g\.us$/, '');
}

// ── Media helpers ─────────────────────────────────────────────────────────────
function detectMediaType(msg) {
    if (!msg) return null;
    if (msg.imageMessage) return 'image';
    if (msg.videoMessage) return 'video';
    if (msg.audioMessage) return 'audio';
    if (msg.stickerMessage) return 'sticker';
    return null;
}
function getMediaCaption(msg, type) { return msg?.[`${type}Message`]?.caption?.trim() || null; }
function extractQuotedText(msg) {
    if (!msg) return null;
    const t = msg.conversation || msg.extendedTextMessage?.text || null;
    return t?.trim() || null;
}
function unwrapQuotedMessage(msg) {
    let cur = msg;
    for (let i = 0; i < 4; i++) {
        const w = cur?.viewOnceMessageV2 || cur?.viewOnceMessage || cur?.viewOnceMessageV2Extension || cur?.documentWithCaptionMessage;
        if (!w?.message) break;
        cur = w.message;
    }
    return cur;
}
async function downloadMedia(msg, type) {
    const media = msg[`${type}Message`];
    if (!media) throw new Error(`Missing ${type} payload.`);
    const stream = await downloadContentFromMessage(media, type);
    const chunks = [];
    for await (const c of stream) chunks.push(c);
    return Buffer.concat(chunks);
}
async function convertToVoiceNote(buffer) {
    return new Promise((resolve, reject) => {
        const input = new PassThrough(); input.end(buffer);
        const output = new PassThrough(); const chunks = [];
        output.on('data', c => chunks.push(c));
        output.on('end', () => resolve(Buffer.concat(chunks)));
        output.on('error', reject);
        ffmpeg(input).audioCodec('libopus').audioChannels(1).audioFrequency(48000).format('ogg')
            .addOutputOptions(['-avoid_negative_ts make_zero']).on('error', reject).pipe(output);
    });
}
async function generateWaveform(buffer, bars = 64) {
    return new Promise(resolve => {
        const input = new PassThrough(); input.end(buffer);
        const output = new PassThrough(); const chunks = [];
        output.on('data', c => chunks.push(c));
        output.on('end', () => {
            try {
                const pcm = Buffer.concat(chunks);
                const count = Math.floor(pcm.length / 2);
                if (!count) return resolve(undefined);
                const amps = [];
                for (let i = 0; i < count; i++) amps.push(Math.abs(pcm.readInt16LE(i * 2)));
                const size = Math.floor(amps.length / bars);
                if (!size) return resolve(undefined);
                const avg = Array.from({ length: bars }, (_, i) => {
                    const s = amps.slice(i * size, (i + 1) * size);
                    return s.reduce((a, b) => a + b, 0) / s.length;
                });
                const max = Math.max(...avg);
                if (!max) return resolve(undefined);
                resolve(Buffer.from(avg.map(v => Math.floor((v / max) * 100))).toString('base64'));
            } catch { resolve(undefined); }
        });
        ffmpeg(input).audioChannels(1).audioFrequency(16000).format('s16le').on('error', () => resolve(undefined)).pipe(output);
    });
}

// ── Channel reshare detector ─────────────────────────────────────────────────
function extractChannelReshare(quotedMsg, mediaPayload, message) {
    const candidates = [
        [mediaPayload?.imageMessage?.contextInfo, mediaPayload],
        [mediaPayload?.videoMessage?.contextInfo, mediaPayload],
        [mediaPayload?.extendedTextMessage?.contextInfo, mediaPayload],
        [mediaPayload?.audioMessage?.contextInfo, mediaPayload],
        [mediaPayload?.contextInfo, mediaPayload],
        [quotedMsg?.imageMessage?.contextInfo, quotedMsg],
        [quotedMsg?.videoMessage?.contextInfo, quotedMsg],
        [quotedMsg?.extendedTextMessage?.contextInfo, quotedMsg],
        [quotedMsg?.audioMessage?.contextInfo, quotedMsg],
        [quotedMsg?.contextInfo, quotedMsg],
        [message?.message?.extendedTextMessage?.contextInfo, message?.message],
    ].filter(([c]) => !!c);

    for (const [ctx, raw] of candidates) {
        if (Array.isArray(ctx.statusAttributions)) {
            for (const attr of ctx.statusAttributions) {
                const isReshare = attr.type === 'RESHARE' || attr.type === 2;
                const source = attr.statusReshare?.source;
                const meta = attr.statusReshare?.metadata;
                if (source === 'CHANNEL_RESHARE' || meta?.channelJid || (isReshare && meta)) {
                    return {
                        isChannelPost: true,
                        rawQuotedPayload: raw,
                        statusAttributions: ctx.statusAttributions,
                        statusSourceType: ctx.statusSourceType || 'TEXT',
                        pairedMediaType: ctx.pairedMediaType || 'NOT_PAIRED_MEDIA',
                        featureEligibilities: ctx.featureEligibilities || { canReceiveMultiReact: true },
                        channelJid: meta?.channelJid || null,
                        channelMessageId: meta?.channelMessageId || null,
                    };
                }
            }
        }
        if (ctx.forwardedNewsletterMessageInfo) {
            const fwd = ctx.forwardedNewsletterMessageInfo;
            return {
                isChannelPost: true,
                rawQuotedPayload: raw,
                statusAttributions: [{
                    type: 'RESHARE',
                    statusReshare: {
                        source: 'CHANNEL_RESHARE',
                        metadata: {
                            duration: 0,
                            channelJid: fwd.newsletterJid || '',
                            channelMessageId: fwd.serverMessageId || 0,
                            hasMultipleReshares: false,
                        }
                    }
                }],
                statusSourceType: ctx.statusSourceType || 'TEXT',
                pairedMediaType: ctx.pairedMediaType || 'NOT_PAIRED_MEDIA',
                featureEligibilities: ctx.featureEligibilities || { canReceiveMultiReact: true },
                channelJid: fwd.newsletterJid,
                channelMessageId: fwd.serverMessageId,
                channelName: fwd.newsletterName || null,
            };
        }
    }
    return null;
}

// ── Core post ─────────────────────────────────────────────────────────────────
async function postGroupStatus(sock, jid, content, audience) {
    const cr = content.channelReshareInfo;
    const isChannelPost = !!cr?.isChannelPost;

    if (isChannelPost && cr.rawQuotedPayload) {
        const raw = cr.rawQuotedPayload;
        const key = ['imageMessage', 'videoMessage', 'audioMessage', 'extendedTextMessage', 'conversation'].find(k => raw[k]);
        if (key) {
            const inner = JSON.parse(JSON.stringify(raw[key]));
            const ctx = {
                ...(inner.contextInfo || {}),
                isGroupStatus: true,
                statusSourceType: cr.statusSourceType || 'TEXT',
                statusAttributions: cr.statusAttributions,
            };
            if (cr.pairedMediaType) ctx.pairedMediaType = cr.pairedMediaType;
            if (cr.featureEligibilities) ctx.featureEligibilities = cr.featureEligibilities;
            if (audience === 'close') ctx.statusAudienceMetadata = { audienceType: 'CLOSE_FRIENDS' };
            inner.contextInfo = ctx;
            try {
                return await sock.relayMessage(jid, { [key]: inner }, { messageId: generateMessageIDV2(), statusJidList: [] });
            } catch { }
        }
    }

    const statusSourceType = content.text ? 'TEXT'
        : content.image ? 'IMAGE'
        : content.video ? 'VIDEO'
        : content.audio ? 'AUDIO'
        : content.sticker ? 'IMAGE'
        : 'TEXT';

    const contextInfo = {
        ...(content.contextInfo || {}),
        isGroupStatus: true,
        statusSourceType,
        statusAttributions: [{ type: 10 }],
    };
    if (audience === 'close') contextInfo.statusAudienceMetadata = { audienceType: 'CLOSE_FRIENDS' };

    const { backgroundColor, font, channelReshareInfo, ...rest } = content;
    const options = {};
    if (backgroundColor) options.backgroundColor = backgroundColor;
    if (font) options.font = font;

    return sock.sendMessage(jid, { ...rest, contextInfo }, options);
}

// ── Broadcast helper ──────────────────────────────────────────────────────────
async function broadcastStatus(sock, chatId, message, targetJids, getPayload, label, audienceOverride) {
    await sock.sendMessage(chatId, { react: { text: '⏳', key: message.key } });
    const results = [];
    for (const jid of targetJids) {
        const audience = audienceOverride || (await getGroupSettings(sock, jid)).audience;
        let name = jid.replace(/@g\.us$/, '');
        try { name = await getGroupName(sock, jid); } catch { }
        try {
            const payload = typeof getPayload === 'function' ? await getPayload(jid, audience) : getPayload;
            await postGroupStatus(sock, jid, payload, audience);
            results.push({ jid, name, success: true });
        } catch (e) {
            results.push({ jid, name, success: false, error: e.message });
        }
    }
    const ok = results.filter(r => r.success).length;
    await sock.sendMessage(chatId, { react: { text: ok > 0 ? '✅' : '❌', key: message.key } });

    if (targetJids.length === 1) {
        const r = results[0];
        return sock.sendMessage(chatId, {
            text: r.success
                ? `✅ ${label} status posted to ${r.name}.`
                : `❌ Failed to post ${label.toLowerCase()} status to ${r.name}.\n${r.error || 'Unknown error'}`
        }, { quoted: message });
    }

    const lines = results.map(r =>
        r.success ? `✅ ${r.name}` : `❌ ${r.name} — ${r.error || 'Failed'}`
    ).join('\n');

    return sock.sendMessage(chatId, {
        text: `Group status sent to ${ok}/${targetJids.length} groups:\n\n${lines}`
    });
}

// ── Main command ──────────────────────────────────────────────────────────────
// FIX 2026-12-13 (gcstatus flow): user ka tareeqa — PEHLE text, phir comma,
// phir group numbers: `.gcstatus Eid Mubarak, 1,2`. Text jitna lamba ho, aakhri
// comma ke baad wale numbers hi targets hain. Media reply me sirf number bhi
// chalta hai. Purana tareeqa (target pehle) fallback ke tor par bhi chalta hai.
// argsText = cmd.js ka ctx.text (command ke baad wala hissa); na ho to raw se
// command ka lafz kaat kar lo (seedha call / test ke liye).
async function gcstatusCommand(sock, chatId, senderId, message, argsText) {
    const raw = (
        message.message?.conversation ||
        message.message?.extendedTextMessage?.text ||
        message.message?.imageMessage?.caption ||
        message.message?.videoMessage?.caption ||
        ''
    ).trim();
    const body = (typeof argsText === 'string' ? argsText : raw.replace(/^[^\s]+\s*/i, '')).trim();
    const args = body.split(/\s+/).filter(Boolean);
    const first = (args[0] || '').toLowerCase();
    const quotedMsg = message.message?.extendedTextMessage?.contextInfo?.quotedMessage || null;

    // Khali args = groups ki list (name + number).
    if ((!body && !quotedMsg) || first === '-list' || first === '--list' || (first === 'list' && args.length === 1 && !quotedMsg)) {
        await sock.sendMessage(chatId, { react: { text: '⏳', key: message.key } });
        try {
            const list = await fetchUserGroups(sock, senderId, true);
            if (!list.length) {
                await sock.sendMessage(chatId, { react: { text: '❌', key: message.key } });
                return sock.sendMessage(chatId, { text: 'No participating groups found.' }, { quoted: message });
            }
            await sock.sendMessage(chatId, { react: { text: '📋', key: message.key } });
            const text = `Your groups (${list.length}):\n\n` +
                list.map(g => `${g.index}. ${g.name}`).join('\n') +
                `\n\nUsage: gcstatus <text>, <number> — masalan: gcstatus Eid Mubarak, 1,2\nYa media ko reply karke: gcstatus 1`;
            return sock.sendMessage(chatId, { text }, { quoted: message });
        } catch (err) {
            await sock.sendMessage(chatId, { react: { text: '❌', key: message.key } });
            return sock.sendMessage(chatId, { text: `Failed: ${err.message}` }, { quoted: message });
        }
    }

    if (first === '-color' || first === '--color') {
        const val = args[1]?.toLowerCase();
        const isConfig = !val || val === 'reset' || val === 'random' || (resolveColor(val) && args.length <= 3);
        if (isConfig && !quotedMsg) {
            let target = null;
            if (args[2]) {
                target = normalizeGroupJid(args[2]);
                if (!target && /^\d+$/.test(args[2])) {
                    const list = await fetchUserGroups(sock, senderId);
                    target = list.find(g => g.index === parseInt(args[2], 10))?.jid || null;
                }
            } else if (chatId.endsWith('@g.us')) target = chatId;

            if (!target && val) return sock.sendMessage(chatId, {
                text: `Specify group number or JID.\nUsage: gcstatus -color ${val} <num|jid>`
            }, { quoted: message });

            const name = target ? await getGroupName(sock, target) : 'Current Group';

            if (!val) {
                const saved = target ? (await getGroupSettings(sock, target)).color : null;
                const cur = saved === 'random' ? 'random' : (saved || 'purple');
                return sock.sendMessage(chatId, {
                    text: `GC status color for ${name}: ${cur}\nAvailable colors: ${COLOR_NAMES}`
                }, { quoted: message });
            }
            if (val === 'reset') {
                await resetGroupColor(sock, target);
                return sock.sendMessage(chatId, { text: `Color reset to default purple for ${name}.` }, { quoted: message });
            }
            if (val === 'random') {
                await setGroupColor(sock, target, 'random');
                return sock.sendMessage(chatId, { text: `Color set to random for ${name}.` }, { quoted: message });
            }
            if (!resolveColor(val)) {
                return sock.sendMessage(chatId, { text: `Unknown color "${val}". Available: ${COLOR_NAMES}` }, { quoted: message });
            }
            await setGroupColor(sock, target, val);
            return sock.sendMessage(chatId, { text: `Color set to ${val} for ${name}.` }, { quoted: message });
        }
    }

    if (first === '-audience' || first === '--audience') {
        const val = args[1]?.toLowerCase();
        const isAct = !val || ['close', 'closefriends', 'all', 'everyone', 'reset'].includes(val);
        if (isAct && args.length <= 3 && !quotedMsg) {
            let target = null;
            if (args[2]) {
                target = normalizeGroupJid(args[2]);
                if (!target && /^\d+$/.test(args[2])) {
                    const list = await fetchUserGroups(sock, senderId);
                    target = list.find(g => g.index === parseInt(args[2], 10))?.jid || null;
                }
            } else if (chatId.endsWith('@g.us')) target = chatId;

            if (!target && val) return sock.sendMessage(chatId, {
                text: `Specify group number or JID.\nUsage: gcstatus -audience ${val} <num|jid>`
            }, { quoted: message });

            const name = target ? await getGroupName(sock, target) : 'Current Group';

            if (!val) {
                const cur = target ? (await getGroupSettings(sock, target)).audience : 'all';
                return sock.sendMessage(chatId, {
                    text: `GC status audience for ${name}: ${cur === 'close' ? 'Close Friends' : 'Everyone'}`
                }, { quoted: message });
            }
            if (val === 'close' || val === 'closefriends') {
                await setGroupAudience(sock, target, 'close');
                return sock.sendMessage(chatId, { text: `Audience set to Close Friends for ${name}.` }, { quoted: message });
            }
            if (val === 'all' || val === 'reset' || val === 'everyone') {
                await setGroupAudience(sock, target, 'all');
                return sock.sendMessage(chatId, { text: `Audience set to Everyone for ${name}.` }, { quoted: message });
            }
            return sock.sendMessage(chatId, { text: `Unknown audience "${val}". Use close or all.` }, { quoted: message });
        }
    }

    const { cleanText, color: flagColor, audience: flagAudience } = extractFlags(body);
    const { targetSpecs, remainingContent } = parseGcPost(cleanText, chatId);
    const { jids: targetJids, missingIndices, totalGroups } = await resolveTargetJids(sock, senderId, targetSpecs);

    if (missingIndices.length && !targetJids.length) {
        return sock.sendMessage(chatId, {
            text: `Group #${missingIndices.join(', #')} not found.\n\nYou have ${totalGroups} groups (1-${totalGroups}).\nUse gcstatus -list.`
        }, { quoted: message });
    }

    if (!targetJids.length) {
        return sock.sendMessage(chatId, {
            text: `Group Status usage:\n\n` +
                `gcstatus — list groups (khali command)\n` +
                `gcstatus -list — list groups\n` +
                `gcstatus <msg>, 1 — post to group 1\n` +
                `gcstatus <msg>, 1,3,5 — multiple\n` +
                `gcstatus <msg>, 1-4 — range\n` +
                `gcstatus <msg>, all — all groups\n` +
                `Reply to media: gcstatus 1,3 [caption]\n\n` +
                `gcstatus -color <name|random|reset> [num]\n` +
                `gcstatus -audience <close|all> [num]\n\n` +
                `Colors: ${COLOR_NAMES}`
        }, { quoted: message });
    }

    if (!quotedMsg) {
        if (!remainingContent) {
            return sock.sendMessage(chatId, { text: 'Provide text or reply to media.\nUsage: gcstatus Hello, 1,2' }, { quoted: message });
        }
        let statusText = remainingContent;
        let inlineColor = flagColor;
        if (!inlineColor && statusText.includes(',')) {
            const c = statusText.lastIndexOf(',');
            const maybe = statusText.slice(c + 1).trim();
            const r = resolveColor(maybe);
            if (r !== null) { statusText = statusText.slice(0, c).trim(); inlineColor = r; }
        }
        return broadcastStatus(
            sock, chatId, message, targetJids,
            async jid => ({ text: statusText, backgroundColor: await pickColor(sock, jid, inlineColor) }),
            'Text', flagAudience
        );
    }

    const mediaPayload = unwrapQuotedMessage(quotedMsg);
    const mediaType = detectMediaType(mediaPayload);
    const channelReshare = extractChannelReshare(quotedMsg, mediaPayload, message);
    const isChannel = !!channelReshare?.isChannelPost;
    const label = isChannel ? 'Channel Post' : mediaType ? mediaType[0].toUpperCase() + mediaType.slice(1) : 'Text';

    if (!mediaType) {
        const quotedText = extractQuotedText(mediaPayload) || extractQuotedText(quotedMsg);
        if (quotedText) {
            const inlineColor = flagColor || resolveColor(remainingContent);
            return broadcastStatus(
                sock, chatId, message, targetJids,
                async jid => ({
                    text: quotedText,
                    backgroundColor: await pickColor(sock, jid, inlineColor),
                    channelReshareInfo: channelReshare,
                }),
                label, flagAudience
            );
        }
        return sock.sendMessage(chatId, { text: 'Unsupported message type.' }, { quoted: message });
    }

    await sock.sendMessage(chatId, { react: { text: '⏳', key: message.key } });

    try {
        const buffer = await downloadMedia(mediaPayload, mediaType);
        if (!buffer?.length) throw new Error('Media download failed.');

        if (mediaType === 'audio') {
            const voice = await convertToVoiceNote(buffer);
            const waveform = await generateWaveform(buffer).catch(() => undefined);
            return broadcastStatus(
                sock, chatId, message, targetJids,
                () => ({ audio: voice, mimetype: 'audio/ogg; codecs=opus', ptt: true, waveform, channelReshareInfo: channelReshare }),
                label, flagAudience
            );
        }
        if (mediaType === 'sticker') {
            return broadcastStatus(
                sock, chatId, message, targetJids,
                () => ({ sticker: buffer, channelReshareInfo: channelReshare }),
                label, flagAudience
            );
        }
        const original = getMediaCaption(mediaPayload, mediaType);
        const caption = remainingContent || original || '';
        return broadcastStatus(
            sock, chatId, message, targetJids,
            () => ({ [mediaType]: buffer, caption, channelReshareInfo: channelReshare }),
            label, flagAudience
        );
    } catch (err) {
        await sock.sendMessage(chatId, { react: { text: '❌', key: message.key } });
        return sock.sendMessage(chatId, { text: err.message }, { quoted: message });
    }
}

// FIX 2026-12-13 (gcstatus flow): saare aliases HATA DIYE — sirf `.gcstatus` hai.
// Permission: bot owner/DEV_NUMBER YA is group ka admin (pehle sirf owner tha).
cmd({
    pattern: 'gcstatus',
    desc: 'Post text or media to group statuses',
    category: 'group',
    react: '📢',
    filename: __filename
}, async (sock, mek, m, ctx) => {
    if (!(ctx.isOwner || ctx.isAdmins)) return ctx.reply('❌ Owner ya group admin only — yeh command sirf bot owner ya is group ke admin chala sakte hain.');
    return gcstatusCommand(sock, ctx.from, ctx.sender, mek, ctx.text);
});

module.exports = { gcstatusCommand, fetchUserGroups, postGroupStatus, broadcastStatus, parseGcPost, parseTargetsToken, extractTargets };
