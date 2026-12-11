'use strict';

const { cmd } = require('../cmd');

// ⚠️ Yahan wahab-baileys use kiya gaya hai kyunki AWAN-MD isi par chalta hai
let baileys;
try {
    baileys = require('wahab-baileys');
} catch (e) {
    console.error('[AWAN-MD THEME] ❌ wahab-baileys load nahi hua:', e.message);
    throw e;
}

const { proto, downloadMediaMessage, encryptedStream } = baileys;
const fs = require('fs');
const path = require('path');

// ==========================================
// 1. PROTO PATCH (Field 30, Tag 242)
// ==========================================
function __stThemePatchProto() {
    try {
        const M = proto && proto.Message;
        if (!M || M.__stThemePatched) return;
        const PM = M.ProtocolMessage;
        if (PM) {
            if (PM.Type && PM.Type.CHAT_THEME_SETTING == null) {
                PM.Type.CHAT_THEME_SETTING = 34;
                PM.Type[34] = 'CHAT_THEME_SETTING';
            }
            if (typeof PM.encode === 'function') {
                const prevPMEncode = PM.encode;
                PM.encode = function (message, writer) {
                    const cts = message && message.chatThemeSetting;
                    if (cts && Object.prototype.hasOwnProperty.call(message, 'chatThemeSetting')) delete message.chatThemeSetting;
                    const w = prevPMEncode.call(this, message, writer);
                    if (cts) {
                        message.chatThemeSetting = cts;
                        const sub = w.uint32(242).fork();
                        if (cts.settingTimestampMs != null) sub.uint32(8).int64(cts.settingTimestampMs);
                        if (cts.clearTheme) sub.uint32(16).bool(true);
                        if (cts.colorSchemeId) sub.uint32(26).string(cts.colorSchemeId);
                        if (cts.solidColor) {
                            const sc = sub.uint32(90).fork();
                            if (cts.solidColor.backgroundLightArgb != null) sc.uint32(13).fixed32(cts.solidColor.backgroundLightArgb >>> 0);
                            if (cts.solidColor.backgroundDarkArgb != null) sc.uint32(21).fixed32(cts.solidColor.backgroundDarkArgb >>> 0);
                            if (cts.solidColor.isDoodleEnabled != null) sc.uint32(24).bool(!!cts.solidColor.isDoodleEnabled);
                            sc.ldelim();
                        }
                        if (cts.customImage) {
                            const ci = sub.uint32(106).fork();
                            if (cts.customImage.directPath) ci.uint32(10).string(cts.customImage.directPath);
                            if (cts.customImage.mediaKey) ci.uint32(18).bytes(cts.customImage.mediaKey);
                            if (cts.customImage.fileEncSha256) ci.uint32(26).bytes(cts.customImage.fileEncSha256);
                            if (cts.customImage.fileSha256) ci.uint32(34).bytes(cts.customImage.fileSha256);
                            if (cts.customImage.dimLevel != null) ci.uint32(45).float(cts.customImage.dimLevel);
                            ci.ldelim();
                        }
                        sub.ldelim();
                    }
                    return w;
                };
            }
            if (typeof PM.fromObject === 'function') {
                const prevPMFromObj = PM.fromObject;
                PM.fromObject = function (object) {
                    const msg = prevPMFromObj.call(this, object);
                    if (object && object.chatThemeSetting) msg.chatThemeSetting = object.chatThemeSetting;
                    return msg;
                };
            }
        }
        M.__stThemePatched = true;
    } catch (e) { console.error('[THEME PATCH PROTO]', e); }
}
__stThemePatchProto();

// The dependency source is patched by npm postinstall before the bot starts.
// Do not edit node_modules or terminate the process from a chat command.
function __stThemeServerPatchStatus() {
    try {
        const main = require.resolve('wahab-baileys');
        const sendFile = path.join(path.dirname(main), 'Socket', 'messages-send.js');
        if (!fs.existsSync(sendFile)) return 'missing: messages-send.js not found';
        return fs.readFileSync(sendFile, 'utf8').includes("return 'chat_theme';")
            ? 'present'
            : 'missing: rebuild/redeploy so npm postinstall can apply the theme route';
    } catch (e) { return 'missing: ' + (e.message || e); }
}
globalThis.__stThemeServerPatch = __stThemeServerPatchStatus();

// ==========================================
// 3. WALLPAPER MAPPINGS FIX (HKDF)
// ==========================================
function __stWallpaperFixMappings() {
    try {
        if (baileys.MEDIA_HKDF_KEY_MAPPING && baileys.MEDIA_HKDF_KEY_MAPPING['chat-wallpaper-image'] == null) {
            baileys.MEDIA_HKDF_KEY_MAPPING['chat-wallpaper-image'] = 'Chat Wallpaper';
        }
        if (baileys.MEDIA_PATH_MAP && baileys.MEDIA_PATH_MAP['chat-wallpaper-image'] == null) {
            baileys.MEDIA_PATH_MAP['chat-wallpaper-image'] = '/mms/image';
        }
    } catch (e) { console.error('[WALLPAPER FIX]', e); }
}

// ==========================================
// 4. HELPER FUNCTIONS
// ==========================================
const _stNormHex = h => {
    const COLORS = { red:'FF0000', green:'00FF00', blue:'0000FF', yellow:'FFFF00', orange:'FF8000', pink:'FF69B4', purple:'800080', black:'000000', white:'FFFFFF', brown:'A52A2A', grey:'808080', gray:'808080', cyan:'00FFFF', lime:'00FF00', gold:'FFD700', silver:'C0C0C0', maroon:'800000', navy:'000080', teal:'008080', magenta:'FF00FF', violet:'8A2BE2', indigo:'4B0082', peach:'FFDAB9', sky:'87CEEB', mint:'98FF98', coral:'FF7F50', lavender:'E6E6FA', crimson:'DC143C', turquoise:'40E0D0' };
    const name = String(h || '').trim().toLowerCase();
    if (COLORS[name]) return '#' + COLORS[name] + 'FF';
    const s = name.replace(/^#/, '').toUpperCase();
    if (/^[0-9A-F]{6}$/.test(s)) return '#' + s + 'FF';
    if (/^[0-9A-F]{8}$/.test(s)) return '#' + s;
    return null;
};
const __stThemeArgb = (name) => {
    const h = _stNormHex(name);
    return h ? (0xFF000000 | parseInt(h.slice(1, 7), 16)) >>> 0 : null;
};

const __stThemeSend = async (sock, jid, setting, reply, cmdText) => {
    if (globalThis.__stThemeServerPatch !== 'present') {
        if (reply) await reply('❌ Chat-theme route is not installed (' + globalThis.__stThemeServerPatch + '). Rebuild/redeploy the bot so npm postinstall runs, then retry.');
        return 'failed';
    }
    await sock.relayMessage(jid, {
        protocolMessage: { type: 34, chatThemeSetting: Object.assign({ settingTimestampMs: Date.now() }, setting) }
    }, { additionalAttributes: { type: 'media' } });
    return 'sent';
};

// ==========================================
// 5. COMMANDS
// ==========================================
cmd({
    pattern: 'theme',
    alias: ['chattheme', 'wallcolor', 'changetheme'],
    desc: 'Change shared chat theme (group admins)',
    category: 'group',
    groupOnly: true,
    adminOnly: true,
    react: '🎨',
    filename: __filename
}, async (conn, mek, m, { from, reply, q, isGroup }) => {

    const sub = (q || '').toLowerCase().trim();
    if (!sub || sub === 'list' || sub === 'help') {
        return reply(`🎨 *SHARED GROUP CHAT THEME*\n\n*Usage:*\n.theme <color> — Set solid background color\n.changetheme <color> — Same command/alias\n.theme off — Remove theme (back to default)\n\n*Colors:* red, blue, green, yellow, orange, pink, purple, black, white, brown, grey/gray, cyan, lime, gold, silver, maroon, navy, teal, magenta, violet, indigo, peach, sky, mint, coral, lavender, crimson, turquoise\n*Hex:* FF0000 (6-digit) or #RRGGBB\n\nBubble palettes: .bubblecolor list\nCustom wallpaper: reply to an image with .wallpaper\n\nOnly group admins can use these commands. Wallpaper images and theme rendering depend on WhatsApp client/protocol support; built-in WhatsApp wallpaper preset names are not exposed by this command.`);
    }

    if (sub === 'off' || sub === 'clear' || sub === 'default') {
        const res = await __stThemeSend(conn, from, { clearTheme: true }, reply, '.theme off');
        if (res !== 'sent') return;
        return reply('✅ Theme cleared. Background default par wapas aa gaya.');
    }

    const argb = __stThemeArgb(sub);
    if (argb == null) return reply('❌ Unknown color. Use .theme list for valid names.');

    const res = await __stThemeSend(conn, from, { solidColor: { backgroundLightArgb: argb, backgroundDarkArgb: argb, isDoodleEnabled: false } }, reply, '.theme ' + sub);
    if (res !== 'sent') return;
    return reply(`✅ Background *${sub}* set for everyone in this ${isGroup ? 'group' : 'chat'}.`);
});

cmd({
    pattern: 'bubblecolor',
    alias: ['chatbubble', 'bubblecolour'],
    desc: 'Change bubble color for everyone',
    category: 'group',
    groupOnly: true,
    adminOnly: true,
    react: '💬',
    filename: __filename
}, async (conn, mek, m, { from, reply, q, isGroup }) => {

    const BUBBLES = { blue:'Default-Blue@Minimal', tonal:'Default-Blue@Tonal@Minimal', emerald:'Emerald@Minimal', emeraldtonal:'Emerald@Tonal@Minimal', pink:'Pink@Minimal', red:'Red@Minimal', royal:'Royal-Blue@Minimal', purple:'Tyrian-Purple@Minimal', green:'WhatsApp-Green@Minimal' };
    const sub = (q || '').toLowerCase().trim();

    if (!sub || sub === 'list' || sub === 'help') {
        return reply('💬 *GROUP BUBBLE COLOR*\n\n.bubblecolor <name>\n\n*Available:* blue, tonal, emerald, emeraldtonal, pink, red, royal, purple, green');
    }

    const id = BUBBLES[sub];
    if (!id) return reply('❌ Unknown bubble. Use .bubblecolor list');

    const res = await __stThemeSend(conn, from, { colorSchemeId: id }, reply, '.bubblecolor ' + sub);
    if (res !== 'sent') return;
    return reply(`✅ Bubble color *${sub}* set for everyone in this ${isGroup ? 'group' : 'chat'}.`);
});

cmd({
    pattern: 'wallpaper',
    alias: ['wall', 'setwallpaper', 'chatwallpaper'],
    desc: 'Set custom wallpaper for everyone',
    category: 'group',
    groupOnly: true,
    adminOnly: true,
    react: '🖼️',
    filename: __filename
}, async (conn, mek, m, { from, reply, q, isGroup }) => {

    if (globalThis.__stThemeServerPatch !== 'present') {
        return reply('❌ Chat-theme route is not installed (' + globalThis.__stThemeServerPatch + '). Rebuild/redeploy the bot so npm postinstall runs, then retry.');
    }

    try {
        const _ctx = (m.message && m.message.extendedTextMessage && m.message.extendedTextMessage.contextInfo) || (m.message && m.message.imageMessage && m.message.imageMessage.contextInfo);
        const _qm = _ctx && _ctx.quotedMessage;
        let _media = null;

        if (_qm && _qm.imageMessage) {
            const _quoted = { key: { remoteJid: from, id: _ctx.stanzaId, ...(_ctx.participant ? { participant: _ctx.participant } : {}) }, message: _qm };
            _media = await downloadMediaMessage(_quoted, 'buffer', {}, { logger: conn.logger });
            if (!Buffer.isBuffer(_media) || _media.length === 0) return reply('❌ Image download failed.');
        } else if (q && /^https?:\/\//i.test(q)) {
            _media = { url: q };
        } else {
            return reply('🖼️ *GROUP WALLPAPER*\n\nReply to an image with .wallpaper\nOR\n.wallpaper <image-url>\n\nOnly group admins can use this. Availability depends on WhatsApp client support.');
        }

        __stWallpaperFixMappings();
        if (typeof encryptedStream !== 'function') return reply('❌ encryptedStream not available.');

        const _enc = await encryptedStream(_media, 'chat-wallpaper-image', { logger: conn.logger });
        let _directPath = null;
        try {
            const _up = await conn.waUploadToServer(_enc.encFilePath, { mediaType: 'chat-wallpaper-image', fileEncSha256B64: _enc.fileEncSha256.toString('base64') });
            _directPath = _up && _up.directPath;
        } finally {
            await fs.promises.unlink(_enc.encFilePath).catch(() => {});
        }
        if (!_directPath) return reply('❌ Upload failed (no directPath).');

        const res = await __stThemeSend(conn, from, { customImage: { directPath: _directPath, mediaKey: _enc.mediaKey, fileEncSha256: _enc.fileEncSha256, fileSha256: _enc.fileSha256, dimLevel: 0 } }, reply, '.wallpaper');
        if (res !== 'sent') return;
        return reply(`✅ Wallpaper set for everyone in this ${isGroup ? 'group' : 'chat'}.`);

    } catch (e) {
        return reply('❌ Wallpaper error: ' + e.message);
    }
});

cmd({
    pattern: 'themecheck',
    alias: ['themestatus', 'checktheme'],
    desc: 'Diagnostic for chat theme patches',
    category: 'group',
    groupOnly: true,
    adminOnly: true,
    react: '🔍',
    filename: __filename
}, async (conn, mek, m, { from, reply, isGroup }) => {
    try {
        globalThis.__stThemeServerPatch = __stThemeServerPatchStatus();
        const _main = require.resolve('wahab-baileys');
        const _send = path.join(path.dirname(_main), 'Socket', 'messages-send.js');
        let _ver = '?';
        try { _ver = JSON.parse(fs.readFileSync(path.join(path.dirname(_main), 'package.json'), 'utf8')).version; } catch {}
        const _src = fs.existsSync(_send) ? fs.readFileSync(_send, 'utf8') : '';
        let _admin = 'n/a';
        if (isGroup) {
            try {
                const _md = await conn.groupMetadata(from);
                const _me = String((conn.user && conn.user.id) || '').split(':')[0];
                const _p = (_md.participants || []).find(x => String(x.id || '').split(':')[0] === _me);
                _admin = _p ? String(!!_p.admin) : 'bot not in group?';
            } catch { _admin = 'error'; }
        }
        let msg = `🔍 *THEME CHECK*\n\nPatch: ${globalThis.__stThemeServerPatch}\nwahab-baileys: ${_ver}\nBranch in file: ${_src.includes("return 'chat_theme';")}\nBot is admin: ${_admin}\n\nFile: ${_send}`;
        if (globalThis.__stThemeServerPatch !== 'present') msg += '\n\n⚠️ Run a fresh dependency install/build so the package postinstall patch is applied; this diagnostic does not restart the bot.';
        return reply(msg);
    } catch (e) {
        return reply('❌ Check failed: ' + e.message);
    }
});
