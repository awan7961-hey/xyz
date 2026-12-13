'use strict';

const fs = require('fs');
const path = require('path');
const { cmd } = require('../cmd');

// Baileys newsletter media upload compatibility patch
function ensureNewsletterUploadSupport() {
    try {
        const mediaFile = require.resolve('wahab-baileys/lib/Utils/messages-media.js');
        const messagesFile = require.resolve('wahab-baileys/lib/Utils/messages.js');
        let media = fs.readFileSync(mediaFile, 'utf8');
        let messages = fs.readFileSync(messagesFile, 'utf8');
        if (!media.includes('const NEWSLETTER_MEDIA_PATH_MAP')) {
            media = media.replace(
                /(from ['"]\.\.\/Defaults\/index\.js['"];)/,
                '$1\nconst NEWSLETTER_MEDIA_PATH_MAP = { image: \'/newsletter/newsletter-image\', video: \'/newsletter/newsletter-video\', document: \'/newsletter/newsletter-document\', audio: \'/newsletter/newsletter-audio\', sticker: \'/newsletter/newsletter-image\' };'
            );
        }
        media = media.replace(/\{ mediaType, fileEncSha256B64, timeoutMs \}/g, '{ mediaType, fileEncSha256B64, timeoutMs, newsletter }');
        if (!media.includes('const mediaPath = (newsletter && NEWSLETTER_MEDIA_PATH_MAP[mediaType])')) {
            media = media.replace(
                /const url = `https:\/\/\$\{hostname\}\$\{MEDIA_PATH_MAP\[mediaType\]\}\/\$\{fileEncSha256B64\}\?auth=\$\{auth\}&token=\$\{fileEncSha256B64\}`;/,
                "const mediaPath = (newsletter && NEWSLETTER_MEDIA_PATH_MAP[mediaType]) || MEDIA_PATH_MAP[mediaType];\n\t\t\tconst url = `https://${hostname}${mediaPath}/${fileEncSha256B64}?auth=${auth}&token=${fileEncSha256B64}${newsletter ? '&server_thumb_gen=1' : ''}`;"
            );
        }
        messages = messages.replace(
            /timeoutMs: options\.mediaUploadTimeoutMs\s*\n?\s*}\)/g,
            'timeoutMs: options.mediaUploadTimeoutMs, newsletter: true\n\t\t})'
        );
        fs.writeFileSync(mediaFile, media);
        fs.writeFileSync(messagesFile, messages);
    } catch (error) {
        console.warn('[channelstatus] newsletter upload compatibility skipped:', error?.message || error);
    }
}
ensureNewsletterUploadSupport();

const {
    downloadMediaMessage,
    generateMessageIDV2,
    generateWAMessageContent,
    normalizeMessageContent,
    proto,
} = require('wahab-baileys');
const { executeWMexQuery } = require('wahab-baileys/lib/Socket/mex.js');

const CHANNEL_JID_RE = /^\d{10,24}@newsletter$/;
const MAX_MEDIA_BYTES = 50 * 1024 * 1024;
const CONFIG_PATH = path.join(__dirname, '../data/channelstatus.json');
const WRAPPER_KEYS = ['ephemeralMessage', 'viewOnceMessage', 'viewOnceMessageV2', 'viewOnceMessageV2Extension'];
const COLOR_MAP = {
    purple: '#9C27B0', violet: '#7B1FA2', pink: '#E91E63', hotpink: '#FF4081', red: '#F44336',
    orange: '#FF5722', amber: '#FF8F00', yellow: '#FFC107', lime: '#8BC34A', green: '#4CAF50',
    teal: '#009688', cyan: '#00BCD4', blue: '#2196F3', navy: '#1565C0', indigo: '#3F51B5',
    black: '#212121', dark: '#263238', grey: '#607D8B', white: '#FAFAFA', brown: '#795548',
    gold: '#F9A825', maroon: '#880E4F',
};
const COLOR_NAMES = Object.keys(COLOR_MAP).join(', ');

// FIX 2026-12-13: channel config pehle local file (data/channelstatus.json) me save hoti thi —
// Heroku restart/redeploy par ur jati thi. Ab is bot session ki Supabase settings me hai
// (settings table, 'chstatus' key, baqi per-user settings jaisa hi pattern). Purani local
// file ho to ek dafa migrate ho jati hai, phir file ignore hoti hai. Behaviour waisa hi hai.
const { database } = require('../lib/supabase');
async function chScope(sock) {
    const id = sock?.sessionId || '';
    await database.load(id);
    return database.scope(id);
}
async function migrateChOnce(sock) {
    try {
        const scope = await chScope(sock);
        if (scope.peek('chstatusMigrated')) return;
        try {
            if (fs.existsSync(CONFIG_PATH)) {
                const fileCfg = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')) || {};
                if (Object.keys(fileCfg).length) scope.set('chstatus', fileCfg);
            }
        } catch { }
        scope.set('chstatusMigrated', true);
    } catch { }
}
async function readConfig(sock) {
    await migrateChOnce(sock);
    const scope = await chScope(sock);
    const saved = scope.peek('chstatus');
    return saved && typeof saved === 'object' ? saved : {};
}
async function writeConfig(sock, config) {
    const scope = await chScope(sock);
    scope.set('chstatus', config);
}
function normalizeColor(value) {
    const name = String(value || '').trim().toLowerCase();
    if (COLOR_MAP[name]) return COLOR_MAP[name];
    const hex = name.replace(/^#/, '');
    return /^[0-9a-f]{6}$/i.test(hex) ? `#${hex}` : null;
}
async function channelSettings(sock, jid) {
    const value = (await readConfig(sock))[jid];
    return typeof value === 'string' ? { name: jid, color: value } : { name: value?.name || jid, color: value?.color || null };
}
async function saveChannel(sock, jid) {
    const config = await readConfig(sock);
    const cur = await channelSettings(sock, jid);
    config[jid] = { ...cur, name: cur.name || jid };
    await writeConfig(sock, config);
}
async function saveColor(sock, jid, color) {
    const config = await readConfig(sock);
    config[jid] = { ...(await channelSettings(sock, jid)), color };
    await writeConfig(sock, config);
}
async function savedChannels(sock) {
    return Object.entries(await readConfig(sock)).map(([jid, value], index) => ({
        index: index + 1,
        jid,
        name: typeof value === 'string' ? jid : value?.name || jid,
        color: typeof value === 'string' ? value : value?.color || null,
    }));
}
function collectAdminChannels(value, output = new Map()) {
    if (Array.isArray(value)) {
        for (const item of value) collectAdminChannels(item, output);
        return output;
    }
    if (!value || typeof value !== 'object') return output;
    const jid = value.jid || value.newsletter_jid || value.newsletter_id || value.id;
    const role = String(value.role || value.viewer_metadata?.role || '').toUpperCase();
    if (typeof jid === 'string' && (jid.endsWith('@newsletter') || /^\d{10,24}$/.test(jid)) && ['ADMIN', 'OWNER'].includes(role)) {
        const normalized = jid.endsWith('@newsletter') ? jid : `${jid}@newsletter`;
        output.set(normalized, {
            jid: normalized,
            name: value.name?.text || value.name || value.thread_metadata?.name?.text || normalized,
        });
    }
    for (const [key, child] of Object.entries(value)) {
        if (key !== 'viewer_metadata') collectAdminChannels(child, output);
    }
    return output;
}
// FIX 2026-12-13 (chstatus flow): list me woh channels bhi hon jahan bot admin/owner
// hai — live WMex subscribed list pehle, phir newsletter follow system wale apne
// channels (lib/newsletter.js → FollowChannelJids, user ke apne channels) jo live
// list me na hon, "OWNER (config)" mark ke saath. Admin/owner ka pata na chale to
// bhi channel list hota hai, saaf mark ke saath.
async function fetchAdminChannels(sock) {
    let live = [];
    try {
        const response = await executeWMexQuery(
            {},
            '6388546374527196',
            'xwa2_newsletter_subscribed',
            sock.query,
            sock.generateMessageTag,
        );
        live = [...collectAdminChannels(response).values()]
            .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
    } catch (error) {
        console.warn('[chstatus/-list] live channel query failed:', error?.message || error);
    }
    const merged = [];
    for (let i = 0; i < live.length; i++) {
        merged.push({ ...(await channelSettings(sock, live[i].jid)), ...live[i], index: i + 1, role: 'ADMIN/OWNER' });
    }
    // Apne channels (newsletter follow list) — live list me na hon to bhi dikhao.
    try {
        const { FollowChannelJids } = require('../lib/newsletter');
        const seen = new Set(merged.map((c) => c.jid));
        for (const raw of Array.isArray(FollowChannelJids) ? FollowChannelJids : []) {
            const jid = String(raw || '').trim();
            if (!jid.endsWith('@newsletter') || seen.has(jid)) continue;
            const saved = await channelSettings(sock, jid);
            merged.push({ jid, name: saved?.name || jid, color: saved?.color || null, index: merged.length + 1, role: 'OWNER (config)' });
            seen.add(jid);
        }
    } catch { /* newsletter list na mile to live list hi kafi hai */ }
    if (merged.length) return merged;
    return savedChannels(sock);
}
async function colorFor(sock, jid, inline) {
    if (inline) return inline === 'random' ? randomColor() : inline;
    const saved = (await channelSettings(sock, jid)).color;
    if (saved === 'random' || !saved) return randomColor();
    return normalizeColor(saved) || COLOR_MAP.purple;
}
function randomColor() { return `#${Math.floor(Math.random() * 0xFFFFFF).toString(16).padStart(6, '0')}`; }
function unwrap(content) {
    if (!content || typeof content !== 'object') return {};
    if (typeof normalizeMessageContent === 'function') {
        try { return normalizeMessageContent(content) || content; } catch (_) {}
    }
    let current = content;
    while (current && typeof current === 'object') {
        const key = WRAPPER_KEYS.find(candidate => current[candidate]?.message);
        if (!key) break;
        current = current[key].message;
    }
    return current || {};
}
function messageText(message) {
    const content = unwrap(message?.message);
    return String(content.conversation || content.extendedTextMessage?.text || content.imageMessage?.caption || content.videoMessage?.caption || '');
}
function isPrivate(jid) { return typeof jid === 'string' && (jid.endsWith('@s.whatsapp.net') || jid.endsWith('@lid')); }
function findMedia(content) {
    const normalized = unwrap(content);
    for (const [kind, key] of [['image', 'imageMessage'], ['video', 'videoMessage'], ['audio', 'audioMessage']]) {
        if (normalized[key]) return { kind, media: normalized[key] };
    }
    return null;
}
function quotedContext(content) {
    const normalized = unwrap(content);
    return Object.values(normalized).find(value => value?.contextInfo?.quotedMessage)?.contextInfo || null;
}
function originalCaption(media, isDirectCommand = false) {
    const caption = typeof media?.media?.caption === 'string' ? media.media.caption.trim() : '';
    if (!caption || (isDirectCommand && /^[$!/.]?chstatus(?:\s|$)/i.test(caption))) return '';
    return caption;
}
function extractFlags(text) {
    let cleanText = String(text || '').trim();
    let color = null;
    const match = cleanText.match(/(?:^|\s)--?color(?:=|\s+)([^\s]+)/i);
    if (match) {
        color = match[1].toLowerCase() === 'random' ? 'random' : normalizeColor(match[1]);
        cleanText = cleanText.replace(match[0], ' ').trim();
    }
    return { cleanText, color };
}
// FIX 2026-12-13 (chstatus flow): user ka tareeqa — PEHLE text, phir comma,
// phir channel numbers: `.chstatus Eid Mubarak, 1,2`. Text jitna lamba / jitni
// lines ka ho, aakhri comma ke baad wale numbers hi targets hain (greedy match
// aakhri comma pakarta hai). Media reply me sirf number bhi chalta hai.
// Purana tareeqa (target pehle: `.chstatus 1 Hello`) fallback ke tor par bhi
// chalta hai, taake purani aadat na toote.
function resolveTargetItems(items, channels) {
    const targets = [];
    for (const item of items) {
        const v = String(item || '').trim();
        if (!v) continue;
        if (/^\d+$/.test(v) && v.length < 10) {
            const channel = channels[Number(v) - 1];
            if (channel) targets.push(channel.jid);
            else return { targets: [], invalid: v };
        } else if (/^\d{10,24}$/.test(v)) targets.push(`${v}@newsletter`);
        else if (CHANNEL_JID_RE.test(v)) targets.push(v);
        else return { targets: [], invalid: v };
    }
    return { targets: [...new Set(targets)] };
}
function targetsAndText(text, channels) {
    const input = String(text || '').trim();
    if (!input) return { targets: [], text: '' };
    const low = input.toLowerCase();
    if (low === 'all') return { targets: channels.map((c) => c.jid), text: '' };
    // Naya tareeqa: "text, 1,2" — aakhri comma ke baad sirf numbers / all.
    const tail = input.match(/^([\s\S]*?),\s*([\d\s,]+|all)$/i);
    if (tail) {
        const body = tail[1].trim();
        const tailPart = tail[2].trim().toLowerCase();
        if (tailPart === 'all') return { targets: channels.map((c) => c.jid), text: body };
        const resolved = resolveTargetItems(tailPart.split(','), channels);
        if (!resolved.invalid && resolved.targets.length) return { targets: resolved.targets, text: body };
        if (resolved.invalid) return { targets: [], text: input, invalid: resolved.invalid };
    }
    // Media reply: sirf "1" ya "1,2" (text khali).
    if (/^[\d\s,]+$/.test(input)) {
        const resolved = resolveTargetItems(input.split(','), channels);
        if (!resolved.invalid && resolved.targets.length) return { targets: resolved.targets, text: '' };
    }
    // Purana tareeqa (fallback): pehla token target, baqi text.
    const match = input.match(/^(\S+)(?:\s+([\s\S]*))?$/);
    if (!match) return { targets: [], text: '' };
    const token = match[1];
    const remainder = (match[2] || '').trim();
    if (token.toLowerCase() === 'all') return { targets: channels.map((channel) => channel.jid), text: remainder };
    const resolved = resolveTargetItems(token.split(','), channels);
    if (resolved.invalid) return { targets: [], text: input, invalid: resolved.invalid };
    return { targets: resolved.targets, text: remainder };
}

function usageText() {
    return [
        '📣 *𝐀ꪝ𝛂͜η̽ 𝐌ᴅ — CHANNEL STATUS*',
        'WhatsApp Channels par temporary status (24h story) post karein.',
        '',
        '*Commands:*',
        '▸ .chstatus — channels ki list (name + number)',
        '▸ .chstatus -list',
        '▸ .chstatus <text>, <number> — masalan: .chstatus Eid Mubarak, 1,2',
        '▸ .chstatus <text>, all',
        '▸ .chstatus --color <name|random> <target> <text>',
        '▸ .chstatus -color reset <target>',
        '',
        '*Media:*',
        '▸ Image, video ya audio ko reply karke `.chstatus <number>` likhein —',
        '  media us channel ki story par lagega, audio voice note ban kar jayega.',
        '',
        `*Colors:* ${COLOR_NAMES}`,
        '> *POWERED BY 𝐀ꪝ𝛂͜η̽ 𝐌ᴅ࿐*',
    ].join('\n');
}

async function sendChannelStatus(sock, channelJid, content, options = {}) {
    if (!CHANNEL_JID_RE.test(channelJid)) throw new Error('Target must be a channel JID ending in @newsletter.');
    if (typeof sock?.sendNode !== 'function' || typeof sock?.waUploadToServer !== 'function') throw new Error('This WhatsApp runtime does not expose the Channel Status sender.');
    const userJid = sock.user?.id || sock.user?.jid;
    if (!userJid) throw new Error('The WhatsApp session is not ready.');
    const message = await generateWAMessageContent(content, { ...options, jid: channelJid, upload: sock.waUploadToServer });
    const id = generateMessageIDV2(userJid);
    const plaintext = proto.Message.encode(message).finish();
    await sock.sendNode({ tag: 'status', attrs: { to: channelJid, id, type: 'text' }, content: [{ tag: 'plaintext', attrs: {}, content: plaintext }] });
    return { id, channelJid, message };
}

async function getMediaSource(chatId, message) {
    const direct = findMedia(message?.message);
    if (direct) return { sourceMessage: message, ...direct };
    const context = quotedContext(message?.message);
    const quoted = findMedia(context?.quotedMessage);
    if (!quoted) return null;
    return { sourceMessage: { key: { remoteJid: chatId, id: context.stanzaId, fromMe: false, participant: context.participant }, message: context.quotedMessage }, ...quoted };
}

async function showList(sock, chatId, message) {
    const channels = await fetchAdminChannels(sock);
    const text = channels.length
        ? ['📋 *CHANNEL STATUS LIST*', `Total: *${channels.length}*`, '', ...channels.map(c => `*${c.index}.* ${c.name}${c.role ? ` (${c.role})` : ''}\n   ${c.jid}`), '', 'Status lagane ke liye: `.chstatus <text>, <number>` — masalan: `.chstatus Eid Mubarak, 1,2`', '> *POWERED BY 𝐀ꪝ𝛂͜η̽ 𝐌ᴅ࿐*'].join('\n')
        : '📋 *CHANNEL STATUS LIST*\n\nKoi aisa channel nahi mila jahan bot admin/owner ho.\n\n> *POWERED BY 𝐀ꪝ𝛂͜η̽ 𝐌ᴅ࿐*';
    return sock.sendMessage(chatId, { text }, { quoted: message });
}

// FIX 2026-12-13 (chstatus flow): `.channelstatus` alias/command HATA DIYA gaya —
// ab sirf `.chstatus` hai, owner-only, koi alias nahi. `.chstatus` khali ho to
// channels ki list (name + number) aati hai. Text pehle, comma, phir numbers.
cmd(
    {
        pattern: 'chstatus',
        desc: 'Post status to WhatsApp channels',
        category: 'owner',
        ownerOnly: true,
        filename: __filename
    },
    async (c, mk, m, ctx) => {
        const chatId = m.chat;
        if (!isPrivate(chatId)) return ctx.reply('✪ Baraye meherbani yeh command bot ke sath private chat (DM) mein use karein.');

        try {
            // ctx.text me command ka lafz pehle se nahi hota (cmd.js text = command
            // ke baad wala hissa deta hai). ctx.text ho to use seedha lo; khali ho
            // (media caption wala case) to poore message se command ka lafz kaato.
            const args = String(ctx.text || '').trim()
                || messageText(m).replace(/^\S+\s*/, '').trim();
            // Khali args = channels ki list (name + number).
            if (!args) return showList(c, chatId, m);

            if (/^-list$/i.test(args)) return showList(c, chatId, m);

            const channels = await fetchAdminChannels(c);
            const colorCommand = args.match(/^--?color\s+(\S+)(?:\s+(\S+))?$/i);
            if (colorCommand) {
                const value = colorCommand[1].toLowerCase();
                const parsed = targetsAndText(colorCommand[2] || '', channels);
                const jid = parsed.targets[0];
                if (!jid || (value !== 'random' && value !== 'reset' && !normalizeColor(value))) {
                    return ctx.reply(`❌ Usage: .chstatus -color <name|random|reset> <channel number|jid>\n\nAvailable: ${COLOR_NAMES}`);
                }
                await saveColor(c, jid, value === 'reset' ? null : value);
                return ctx.reply(`✅ Channel status color ${value === 'reset' ? 'reset ho gaya hai' : `${value} set ho gaya hai`} (${jid}).`);
            }

            const { cleanText, color: inlineColor } = extractFlags(args);
            const parsed = targetsAndText(cleanText, channels);
            if (parsed.invalid || !parsed.targets.length || (!parsed.text && !findMedia(m?.message) && !quotedContext(m?.message))) {
                return ctx.reply(usageText());
            }

            const media = await getMediaSource(chatId, m);
            let content;
            let sendOptions = {};

            if (media) {
                const buffer = await downloadMediaMessage(media.sourceMessage, 'buffer', {}, { reuploadRequest: c.updateMediaMessage });
                if (!Buffer.isBuffer(buffer) || !buffer.length) throw new Error('Media download nahi ho saka.');
                if (buffer.length > MAX_MEDIA_BYTES) throw new Error('Media ka size bohot bara hai (max 50 MB).');
                const mimetype = media.media.mimetype || (media.kind === 'image' ? 'image/jpeg' : media.kind === 'video' ? 'video/mp4' : 'audio/ogg; codecs=opus');
                const caption = parsed.text || originalCaption(media, media.sourceMessage === m);
                if (media.kind === 'image') content = { image: buffer, mimetype, ...(caption ? { caption } : {}) };
                else if (media.kind === 'video') content = { video: buffer, mimetype, ...(caption ? { caption } : {}) };
                // Audio hamesha VOICE NOTE (ptt:true) ban kar status par jata hai.
                else content = { audio: buffer, mimetype, ptt: true };
            } else {
                content = { text: parsed.text };
            }

            const results = [];
            for (const jid of parsed.targets) {
                try {
                    await saveChannel(c, jid);
                    sendOptions = media ? {} : { backgroundColor: await colorFor(c, jid, inlineColor) };
                    await sendChannelStatus(c, jid, content, sendOptions);
                    results.push(`✅ ${jid} — Posted`);
                } catch (error) {
                    results.push(`❌ ${jid} — ${String(error.message || error).slice(0, 180)}`);
                }
            }

            const success = results.filter(line => line.startsWith('✅')).length;
            return ctx.reply([
                `📣 *CHANNEL STATUS RESULTS*`,
                `Sent to *${success}/${parsed.targets.length}* channels:`,
                '',
                ...results,
                '',
                '> *POWERED BY 𝐀ꪝ𝛂͜η̽ 𝐌ᴅ࿐*'
            ].join('\n'));

        } catch (error) {
            console.error('[channelstatus] send failed:', error?.message || error);
            return ctx.reply(`❌ Channel Status fail ho gaya.\n\n_${String(error?.message || 'Unknown error').slice(0, 400)}_`);
        }
    }
);

// Storage + parse helpers export (test ke liye; command behaviour waisa hi hai)
module.exports = { channelSettings, saveChannel, saveColor, savedChannels, readConfig, writeConfig, targetsAndText, fetchAdminChannels, sendChannelStatus, usageText };
