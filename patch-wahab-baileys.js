'use strict';
// YE FILE LAZMI HAI: wahab-baileys@1.0.0 is patch ke baghair load hi nahi hota (parse error).
// postinstall par khud chalti hai. Ise delete mat karna.

// wahab-baileys@1.0.0's published ESM media module imports
// NEWSLETTER_MEDIA_PATH_MAP and redeclares the same binding immediately after.
// That is a parse-time failure, so media/auth consumers cannot even load.
// Patch only this exact package/version and exact source lines. If the package
// changes, fail closed instead of modifying an unknown dependency. Runtime
// theme commands must never patch node_modules or restart the running bot.
const fs = require('fs');
const path = require('path');

const packageDir = path.join(__dirname, 'node_modules', 'wahab-baileys');
const packageFile = path.join(packageDir, 'package.json');
if (!fs.existsSync(packageFile)) {
  console.log('[AWAN-MD] wahab-baileys not installed; no patch needed');
  process.exit(0);
}

const meta = JSON.parse(fs.readFileSync(packageFile, 'utf8'));
if (meta.name !== 'wahab-baileys' || meta.version !== '1.0.0') {
  throw new Error(`[AWAN-MD] Refusing unknown Baileys package: ${meta.name}@${meta.version}`);
}

const mediaFile = path.join(packageDir, 'lib', 'Utils', 'messages-media.js');
const duplicate = "const NEWSLETTER_MEDIA_PATH_MAP = { image: '/newsletter/newsletter-image', video: '/newsletter/newsletter-video', document: '/newsletter/newsletter-document', audio: '/newsletter/newsletter-audio', sticker: '/newsletter/newsletter-image' };\n";
const imported = "import { DEFAULT_ORIGIN, MEDIA_HKDF_KEY_MAPPING, MEDIA_PATH_MAP, NEWSLETTER_MEDIA_PATH_MAP } from '../Defaults/index.js';\n";
let source = fs.readFileSync(mediaFile, 'utf8');
if (!source.includes(imported)) throw new Error('[AWAN-MD] wahab media module import shape changed; refusing patch');
const count = source.split(duplicate).length - 1;
if (count === 1) {
  source = source.replace(duplicate, '');
  fs.writeFileSync(mediaFile, source);
  console.log('[AWAN-MD] patched wahab-baileys@1.0.0 duplicate media binding');
} else if (count === 0) {
  console.log('[AWAN-MD] wahab-baileys media binding already patched');
} else {
  throw new Error(`[AWAN-MD] unexpected duplicate count in wahab media module: ${count}`);
}

const sendFile = path.join(packageDir, 'lib', 'Socket', 'messages-send.js');
let sendSource = fs.readFileSync(sendFile, 'utf8');
const themeBranch = "        if (message.protocolMessage && message.protocolMessage.type === 34) {\n            return 'chat_theme';\n        }\n";
if (sendSource.includes("return 'chat_theme';")) {
  console.log('[AWAN-MD] wahab-baileys chat-theme media route already patched');
} else {
  const anchor = "    const getMediaType = (message) => {\n        if (message.imageMessage) {";
  if (!sendSource.includes(anchor)) {
    throw new Error('[AWAN-MD] wahab messages-send.js getMediaType shape changed; refusing theme patch');
  }
  sendSource = sendSource.replace(anchor, "    const getMediaType = (message) => {\n" + themeBranch + "        if (message.imageMessage) {");
  fs.writeFileSync(sendFile, sendSource);
  if (!fs.readFileSync(sendFile, 'utf8').includes("return 'chat_theme';")) {
    throw new Error('[AWAN-MD] chat-theme media route patch did not persist');
  }
  console.log('[AWAN-MD] installed wahab-baileys chat-theme media route at postinstall');
}
