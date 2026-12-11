/**
 * 𝐀ꪝ𝛂͜η̽ 𝐌ᴅ࿐🌹 - GETCODE, TRY & MYBOT PLUGIN
 * 
 * Adapted For: 𝐏σєωяє∂ 𝐁у 𝐀ꪝ𝛂͜η̽ 𝐌ᴅ࿐🌹
 */

'use strict';
const { cmd } = require('../cmd');
const { proto, generateWAMessageFromContent, downloadContentFromMessage } = require('wahab-baileys');

// ═══════════════════════════════════════════════════════════════
// 1. INCOMING MESSAGE CACHE (Har incoming message ko capture karega)
// Must execute for every incoming message before command handling.
// ═══════════════════════════════════════════════════════════════
global.captureIncomingMessage = (mek) => {
    if (!global.completeMessageCache) {
        global.completeMessageCache = new Map();
    }
    try {
        if (mek?.key?.remoteJid && mek?.key?.id && mek?.message) {
            const cacheKey = `${mek.key.remoteJid}:${mek.key.id}`;
            const rawMessage = proto.Message.fromObject(mek.message);
            const rawBytes = Buffer.from(proto.Message.encode(rawMessage).finish());
            global.completeMessageCache.set(cacheKey, rawBytes);

            while (global.completeMessageCache.size > 1000) {
                const oldestKey = global.completeMessageCache.keys().next().value;
                global.completeMessageCache.delete(oldestKey);
            }
        }
    } catch (cacheError) {
        console.error('[COMPLETE MESSAGE CACHE ERROR]', cacheError.message);
    }
};

// ═══════════════════════════════════════════════════════════════
// HELPER FUNCTIONS (Silent Tech Original Logic)
// ═══════════════════════════════════════════════════════════════
function clonedMessageHasField(object, wantedField, depth = 0, visited = new Set()) {
    if (!object || typeof object !== 'object' || depth > 20 || Buffer.isBuffer(object) || visited.has(object)) {
        return false;
    }
    visited.add(object);
    if (object[wantedField] != null) return true;
    for (const value of Object.values(object)) {
        if (clonedMessageHasField(value, wantedField, depth + 1, visited)) return true;
    }
    return false;
}

function collectClonedMessageTypes(object, output = new Set(), depth = 0, visited = new Set()) {
    if (!object || typeof object !== 'object' || depth > 20 || Buffer.isBuffer(object) || visited.has(object)) {
        return output;
    }
    visited.add(object);
    for (const [key, value] of Object.entries(object)) {
        if (value != null && typeof value === 'object' && (key.endsWith('Message') || key === 'interactiveMessage' || key === 'carouselMessage')) {
            output.add(key);
        }
        collectClonedMessageTypes(value, output, depth + 1, visited);
    }
    return output;
}

function getCloneRelayNodes(message, jid) {
    const nodes = [];
    const hasButtons = clonedMessageHasField(message, 'buttonsMessage');
    const hasInteractive = clonedMessageHasField(message, 'interactiveMessage');
    const hasCarousel = clonedMessageHasField(message, 'carouselMessage');
    const hasList = clonedMessageHasField(message, 'listMessage');

    if (hasButtons || hasInteractive || hasCarousel) {
        nodes.push({
            tag: 'biz',
            attrs: {},
            content: [{ tag: 'interactive', attrs: { type: 'native_flow', v: '1' }, content: [{ tag: 'native_flow', attrs: { v: '9', name: 'mixed' }, content: undefined }] }]
        });
    }
    if (hasList) {
        nodes.push({
            tag: 'biz',
            attrs: {},
            content: [{ tag: 'list', attrs: { v: '2', type: 'product_list' }, content: undefined }]
        });
    }
    if (nodes.length > 0 && !jid.endsWith('@g.us')) {
        nodes.push({ tag: 'bot', attrs: { biz_bot: '1' }, content: undefined });
    }
    return nodes;
}

// ═══════════════════════════════════════════════════════════════
// 2. GETCODE COMMAND (.getcode)
// ═══════════════════════════════════════════════════════════════
cmd({
    pattern: 'getcode',
    alias: ['clonemsg', 'getmsg', 'makecode'],
    react: '📥',
    desc: 'Kisi bhi message (Buttons, Carousel, Web View) ka reusable JS code export kare',
    category: 'tools',
    filename: __filename
}, async (conn, mek, m, ctx) => {
    const context = m.message?.extendedTextMessage?.contextInfo;
    if (!context?.stanzaId) {
        return ctx.usage('⚠️ Kisi bhi message par reply kar ke `.getcode` likhein!');
    }

    try {
        const cacheKey = `${ctx.jid}:${context.stanzaId}`;
        let protobufBytes = global.completeMessageCache?.get(cacheKey);
        let extractionSource = 'completeMessageCache';

        if (!protobufBytes && context.quotedMessage) {
            const quotedProto = proto.Message.fromObject(context.quotedMessage);
            protobufBytes = Buffer.from(proto.Message.encode(quotedProto).finish());
            extractionSource = 'quotedMessage fallback';
        }

        if (!protobufBytes) {
            return ctx.reply('❌ Message cache me nahi mila. Us message ko dobara bhej kar foran `.getcode` reply karein.');
        }

        const decodedMessage = proto.Message.decode(protobufBytes);
        
        if (clonedMessageHasField(decodedMessage, 'verificationMetadata')) {
            return ctx.reply('❌ Is message me verified bot signature mojood hai, yeh export nahi ho sakta.');
        }

        const payloadObject = proto.Message.toObject(decodedMessage, {
            longs: String,
            enums: Number,
            bytes: String,
            defaults: false,
            arrays: true,
            objects: true,
            oneofs: true
        });

        const decodedButtonParams = [];
        function inspectMessageObject(value, objectPath = 'payloadObject', depth = 0, visited = new Set()) {
            if (!value || typeof value !== 'object' || depth > 25 || visited.has(value)) return;
            visited.add(value);
            for (const [key, child] of Object.entries(value)) {
                const childPath = `${objectPath}.${key}`;
                if (key === 'buttonParamsJson' && typeof child === 'string') {
                    try { decodedButtonParams.push({ path: childPath, value: JSON.parse(child) }); }
                    catch { decodedButtonParams.push({ path: childPath, value: child, parseError: true }); }
                }
                if (child && typeof child === 'object') {
                    inspectMessageObject(child, childPath, depth + 1, visited);
                }
            }
        }
        inspectMessageObject(payloadObject);

        const containsButtons = clonedMessageHasField(decodedMessage, 'buttonsMessage');
        const containsInteractive = clonedMessageHasField(decodedMessage, 'interactiveMessage');
        const containsCarousel = clonedMessageHasField(decodedMessage, 'carouselMessage');
        const containsList = clonedMessageHasField(decodedMessage, 'listMessage');
        const detectedTypes = [...collectClonedMessageTypes(decodedMessage)];

        const sourceCode = `
/**
 * 𝐀ꪝ𝛂͜η̽ 𝐌ᴅ࿐🌹 - EXPORTED WHATSAPP MESSAGE CODE
 * Source: ${extractionSource}
 * Types: ${detectedTypes.join(', ') || 'unknown'}
 */
'use strict';
const payloadObject = ${JSON.stringify(payloadObject, null, 4)};

const extractedPayload = proto.Message.fromObject(payloadObject);
const extractedAdditionalNodes = [];

${containsButtons || containsInteractive || containsCarousel ? `
extractedAdditionalNodes.push({
    tag: 'biz',
    attrs: {},
    content: [{ tag: 'interactive', attrs: { type: 'native_flow', v: '1' }, content: [{ tag: 'native_flow', attrs: { v: '9', name: 'mixed' }, content: undefined }] }]
});
` : ''}

${containsList ? `
extractedAdditionalNodes.push({
    tag: 'biz',
    attrs: {},
    content: [{ tag: 'list', attrs: { v: '2', type: 'product_list' }, content: undefined }]
});
` : ''}

if (extractedAdditionalNodes.length > 0 && !ctx.jid.endsWith('@g.us')) {
    extractedAdditionalNodes.push({ tag: 'bot', attrs: { biz_bot: '1' }, content: undefined });
}

const extractedMessage = generateWAMessageFromContent(ctx.jid, extractedPayload, { userJid: conn.user.id });

await conn.relayMessage(ctx.jid, extractedMessage.message, {
    messageId: extractedMessage.key.id,
    additionalNodes: extractedAdditionalNodes
});
`.trim();

        await conn.sendMessage(ctx.jid, {
            document: Buffer.from(sourceCode, 'utf8'),
            mimetype: 'application/javascript',
            fileName: `extracted-message-${context.stanzaId}.js`,
            caption: [
                '✨ *𝐀ꪝ𝛂͜η̽ 𝐌ᴅ࿐🌹 GETCODE EXPORT* ✨',
                '',
                `📦 Size: ${protobufBytes.length} bytes`,
                `🧩 Types: ${detectedTypes.join(', ') || 'unknown'}`,
                `🔘 Buttons: ${decodedButtonParams.length}`,
                '',
                '𝐏σєωяє∂ 𝐁у 𝐀ꪝ𝛂͜η̽ 𝐌ᴅ࿐🌷'
            ].join('\n')
        }, { quoted: mek });

    } catch (error) {
        console.error('[GETCODE ERROR]', error);
        await ctx.reply(`❌ Getcode failed:\n${error.message}`);
    }
});

// ═══════════════════════════════════════════════════════════════
// 3. TRY COMMAND (.try)
// ═══════════════════════════════════════════════════════════════
cmd({
    pattern: 'try',
    alias: ['sendclone', 'runclone'],
    react: '⚡',
    desc: 'Export kiye gaye .js file par reply kar ke message dobara bhejें',
    category: 'tools',
    filename: __filename
}, async (conn, mek, m, ctx) => {
    try {
        const quotedMessage = m.message?.extendedTextMessage?.contextInfo?.quotedMessage;
        const quotedDoc = quotedMessage?.documentMessage || quotedMessage?.documentWithCaptionMessage?.message?.documentMessage;

        if (!quotedDoc) {
            return ctx.usage('Kisi `.getcode` wali JavaScript file par reply kar ke `.try` likhein!');
        }

        const stream = await downloadContentFromMessage(quotedDoc, 'document');
        let buffer = Buffer.from([]);
        for await (const chunk of stream) {
            buffer = Buffer.concat([buffer, chunk]);
        }

        const sourceCode = buffer.toString('utf8');
        if (!sourceCode.includes('EXPORTED WHATSAPP MESSAGE CODE')) {
            return ctx.reply('❌ Yeh valid getcode file nahi lag rahi.');
        }

        const startIdx = sourceCode.indexOf('const payloadObject =');
        const objStart = sourceCode.indexOf('{', startIdx);
        let braceCount = 0;
        let endIdx = -1;
        for (let i = objStart; i < sourceCode.length; i++) {
            if (sourceCode[i] === '{') braceCount++;
            else if (sourceCode[i] === '}') braceCount--;
            if (braceCount === 0) {
                endIdx = i + 1;
                break;
            }
        }

        const jsonString = sourceCode.slice(objStart, endIdx);
        const payloadObject = JSON.parse(jsonString);

        const clonedMessage = proto.Message.fromObject(payloadObject);
        const additionalNodes = getCloneRelayNodes(clonedMessage, ctx.jid);

        const outgoingMessage = generateWAMessageFromContent(ctx.jid, clonedMessage, { userJid: conn.user.id });

        await conn.relayMessage(ctx.jid, outgoingMessage.message, {
            messageId: outgoingMessage.key.id,
            additionalNodes
        });

        await conn.sendMessage(ctx.jid, { react: { text: '✅', key: m.key } });

    } catch (error) {
        console.error('[TRY ERROR]', error);
        await ctx.reply(`❌ Try command failed:\n${error.message}`);
    }
});

// ═══════════════════════════════════════════════════════════════
// 4. MYBOT COMMAND (.mybot)
// ═══════════════════════════════════════════════════════════════
cmd({
    pattern: 'mybotcode',
    alias: ['myplugin', 'botstyle'],
    react: '🤖',
    desc: 'Generate plugin template according to 𝐀ꪝ𝛂͜η̽ 𝐌ᴅ࿐🌹 structure',
    category: 'owner',
    filename: __filename
}, async (conn, mek, m, ctx) => {
    const pluginTemplate = `
/**
 * 𝐀ꪝ𝛂͜η̽ 𝐌ᴅ࿐🌹 - CUSTOM PLUGIN TEMPLATE
 * Bot: 𝐀ꪝ𝛂͜η̽ 𝐌ᴅ࿐🌹 v1.0.0
 * Powered By: 𝐏σєωяє∂ 𝐁у 𝐀ꪝ𝛂͜η̽ 𝐌ᴅ࿐🌷
 */
'use strict';
const { cmd } = require('../cmd');

cmd({
    pattern: 'customcmd',
    alias: ['ccmd'],
    react: '⚡',
    desc: 'Aap ki custom command ka description',
    category: 'tools',
    filename: __filename
}, async (conn, mek, m, ctx) => {
    // Aap ka code yahan aayega
    await ctx.reply('✨ *𝐀ꪝ𝛂͜η̽ 𝐌ᴅ࿐🌹 Custom Command Working!* ✨');
});
`.trim();

    await ctx.sendMessage(ctx.jid, {
        document: Buffer.from(pluginTemplate, 'utf8'),
        mimetype: 'application/javascript',
        fileName: `awan-md-plugin-template.js`,
        caption: [
            '🤖 *𝐀ꪝ𝛂͜η̽ 𝐌ᴅ࿐🌹 PLUGIN TEMPLATE* 🤖',
            '',
            'Aap is JS file ko kisi bhi AI ko de kar apnay bot ke liye koi bhi nayi command foran tayyar karwa sakte hain!',
            '',
            '𝐏σєωяє∂ 𝐁у 𝐀ꪝ𝛂͜η̽ 𝐌ᴅ࿐🌷'
        ].join('\n')
    }, { quoted: mek });
});
