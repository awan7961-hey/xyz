// config.js — bot ki saari settings ek jagah
//   Secret cheezein (number, API keys) .env me hoti hain, baqi yahan

require('dotenv').config();
const path = require('path');

const digits = (v = '') => String(v).replace(/\D/g, '');
// Number normalize — FIX 2026-12-14 (dev number pehchan nahi raha tha):
//   '03346915992' / '3346915992' / '+92 334 6915992' → '923346915992'
//   `digits` sirf +/space hatata tha — 03xx wala DEV_NUMBER kabhi sender se
//   match nahi karta tha, is liye bot dev ko pehchan nahi raha tha.
//   (lib/premium.js wala hi rule — wahan se liya gaya.)
const normNum = (v = '') => {
  let d = String(v).replace(/\D/g, '');
  if (!d) return '';
  if (d.length === 10 && d.startsWith('0')) d = '92' + d.slice(1);   // 0334... → 92334...
  else if (d.length === 11 && d.startsWith('03')) d = '92' + d.slice(1);
  else if (d.length === 10 && d.startsWith('3')) d = '92' + d;       // 334... bina 0 ke
  return d;
};
// SERVER_ID: har server (Heroku app / Railway service / panel) ka PAKKA naam. Hosting ke Config Vars me EK BAAR rakho.
// .env (GitHub) me MAT rakho — warna har app ko same id milti hai. Na ho to hosting ka apna stable naam lete hain.
// (HOSTNAME kabhi nahi: Heroku par har restart par badal jata hai → numbers "doosre server" ke ho jate the)
const ID_SOURCES = [
  ['SERVER_ID', process.env.SERVER_ID],
  ['HEROKU_APP_NAME', process.env.HEROKU_APP_NAME],                 // heroku labs:enable runtime-dyno-metadata
  ['RAILWAY_SERVICE_NAME', process.env.RAILWAY_SERVICE_NAME && `${process.env.RAILWAY_SERVICE_NAME}${process.env.RAILWAY_ENVIRONMENT_NAME && process.env.RAILWAY_ENVIRONMENT_NAME !== 'production' ? '-' + process.env.RAILWAY_ENVIRONMENT_NAME : ''}`],
  ['RENDER_SERVICE_NAME', process.env.RENDER_SERVICE_NAME],
  ['KOYEB_SERVICE_NAME', process.env.KOYEB_SERVICE_NAME],
  ['P_SERVER_UUID', process.env.P_SERVER_UUID && `panel-${process.env.P_SERVER_UUID.slice(0, 8)}`],   // Pterodactyl panels (katabump wagaira)
];
const idHit = ID_SOURCES.find(([, v]) => v && String(v).trim());
const deploymentId = idHit ? String(idHit[1]).trim() : 'srv1';
const serverIdSource = idHit ? idHit[0] : 'default';
// Is server ka public URL (manager ko "number kis server par hai" batane ke liye). Na ho to pehli request se khud seekh leta hai.
const publicUrl = (process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL ||
  (process.env.HEROKU_APP_DEFAULT_DOMAIN_NAME && `https://${process.env.HEROKU_APP_DEFAULT_DOMAIN_NAME}`) ||
  (process.env.RAILWAY_PUBLIC_DOMAIN && `https://${process.env.RAILWAY_PUBLIC_DOMAIN}`) || '').replace(/\/+$/, '');

// .env helpers (khali ya na ho to default)
const env  = (key, fallback) => (process.env[key] && process.env[key].trim()) || fallback;
const flag = (key, fallback) => {
  const v = (process.env[key] || '').trim().toLowerCase();
  if (['on', 'true', '1', 'yes'].includes(v))  return true;
  if (['off', 'false', '0', 'no'].includes(v)) return false;
  return fallback;
};
const list = (key, fallback) => {
  const v = (process.env[key] || '').split(',').map((x) => x.trim()).filter(Boolean);
  return v.length ? v : fallback;
};

const config = {
  // ─── Identity ──────────────────────────────────────────────────────────────
  botName:    '',                // neeche defaults.botName se bharta hai
  botVersion: '2.0',
  menuBrand:  'ZAHID TECH',       // menu ki 2nd line me
  ownerName:  '',
  poweredBy:  '',

  // ─── From .env ─────────────────────────────────────────────────────────────
  // ─── DEVELOPER NUMBERS ─────────────────────────────────────────────────────
  // Yahan jo number hoga woh KISI BHI user ke linked bot par saari commands chala sakta hai —
  // chahe woh sudo na ho, bot private mode me ho, ya command ownerOnly / rootOnly ho.
  // Apna number yahan (ya .env me DEV_NUMBER=923363272354, kai numbers comma se) likho.
  devNumbers: (process.env.DEV_NUMBER || process.env.OWNER_NUMBER || '923363272354').split(',').map(normNum).filter(Boolean),
  ownerNumber: '',                   // neeche devNumbers[0] se bharta hai (purane code ke liye)
  prefix:      process.env.PREFIX || '.',

  // ─── Multi-user + Website (Supabase v2 — DATABASE_URL ho tabhi chalta hai) ───
  databaseUrl: process.env.DATABASE_URL || '',
  supabaseUrl: process.env.SUPABASE_URL || '',
  supabaseServiceKey: process.env.SUPABASE_SERVICE_ROLE_KEY || '',
  webPort:     Number(process.env.SERVER_PORT || process.env.PORT || process.env.WEB_PORT) || 3000,
  maxSessions: Number(process.env.MAX_SESSIONS) || 30,   // ek saath kitne users (RAM ke hisab se)
  serverId:    deploymentId,                             // SERVER_ID ho to wahi; warna hosting ka stable naam
  serverIdSource,
  publicUrl,

  // ─── Control API (follow / react / poll) ───────────────────────────────────
  // Apne SAARE servers (Railway, Heroku …) par yahi ek jaisi CONTROL_KEY lagao.
  // Khali ho to control API band rehti hai (koi bahar se bots ko hukm nahi de sakta).
  controlKey:  (process.env.CONTROL_KEY || '').trim(),

  // ─── Folders ───────────────────────────────────────────────────────────────
  sessionDir: path.resolve(__dirname, 'session'),   // WhatsApp login (kabhi delete nahi hota)
  dataDir:    path.resolve(__dirname, 'data'),      // bot settings (mode, sudo, antilink...)

  // ─── API keys (sab optional, .env me daalo) ────────────────────────────────
  keys: {
    gemini:       process.env.GEMINI_API_KEY || '',
    pollinations: process.env.POLLINATIONS_KEY || '',
    imgbb:        process.env.IMGBB_API_KEY || '',
  },

  downloader: {
    supportedSitesUrl: process.env.DOWNLOADER_SUPPORTED_SITES_URL || 'https://nepcoderapis.pages.dev/api/v1/video/supported-sites',
  },

  // ─── Islamic ───────────────────────────────────────────────────────────────
  prayerDefault: process.env.PRAYER_ADDRESS || 'Karachi, Pakistan',
  prayerMethod:  1,   // 1 = University of Islamic Sciences, Karachi
  prayerSchool:  1,   // 1 = Hanafi (Asr)

  // ─── HAR USER KI SETTINGS KA DEFAULT ───────────────────────────────────────
  defaults: {
    // ── Identity ──
    botName:      env('BOT_NAME',     '𝐀ꪝ𝛂͜η̽ 𝐌ᴅ࿐🌷'),                       // .setbotname
    botFooter:    env('BOT_FOOTER',   '> 𝐏σєωяє∂ 𝐁у 𝐀ꪝ𝛂͜η̽ 𝐌ᴅ࿐🌹'),            // .setfooter
    ownerName:    env('OWNER_NAME',   '𝐙αнι∂ 𝐓є¢н𝐗'),                        // .setownername
    ownerNumber:  normNum(process.env.OWNER_NUMBER) || '923363272354',          // .setownernumber (sirf dikhane ke liye)
    botImage:     '',                                                        // .bot image (reply to image) — user ki apni image (base64), khaali ho to default bot.png
    prefix:       env('PREFIX',       '.'),                                     // .setprefix  (. , * / - ! # $ …)
    mode:         env('WORK_TYPE',    'private').toLowerCase() === 'private' ? 'private' : 'public',   // .mode public|private — default PRIVATE (2026-12-15): naya bot private hi rahe, public sirf owner khud kare
    menuStyle:    'simple',                                                     // .setmenu — menu style (simple|queen|pick|native|catalog|location|carousel|latest)

    // ── AI chatbot (plugins/chatbot.js) ──
    chatbot:      false,                                                        // .chatbot on|off

    // ── Status ──
    autoViewStatus: flag('AUTO_VIEW_STATUS', true),                             // .autostatusview on|off
    autoLikeStatus: flag('AUTO_LIKE_STATUS', true),                             // .autostatuslike on|off
    autoLikeEmoji:  list('AUTO_LIKE_EMOJI', ['❤️', '🌹', '✨', '🥰', '💖']),     // .setstatusreact 💋 🤡 👺

    // ── Messages ──
    readMessage:    flag('READ_MESSAGE',   false),                              // .autoread on|off
    autoTyping:     flag('AUTO_TYPING',    false),                              // .autotyping on|off
    autoRecording:  flag('AUTO_RECORDING', false),                              // .autorecording on|off
    autoReact:      flag('AUTO_REACT',     false),                              // .autoreact on|off
    prankReact:     false,                                                      // .prankreact on|off
    autoSticker:    flag('AUTO_STICKER',   false),                              // .autosticker on|off
    autoStickerReact: flag('AUTO_STICKER_REACT', false),                        // .autostickerreact on|off (Naya Feature)
    autoReactEmoji: list('AUTO_REACT_EMOJI', ['👀', '❤️', '✨', '👍']),          // .setautoreact 💋 🤡 👺

    // ── Group ── (har group ki apni settings: antilink, antibad, antibot, welcome … — `.gsettings` group me likho)
    groups:         {},                                                         // { groupJid: { antiLink:'warnkick', welcome:true, … } }
    activity:       {},                                                         // { groupJid: { since, seen: { number: lastMsgTime } } }  (.inactive ke liye)
    badWords:       null,                                                       // null = default list (lib/settings.js); .addbad / .delbad

    // ── Protection ──
    antiDelete:     flag('ANTI_DELETE', false),                                  // .antidelete on|off
    antiViewOnce:   flag('ANTI_VIEWONCE_MODE', false),                          // .antiviewonce on|off
    antiCall:       flag('ANTI_CALL', false),                                   // .anticall on|off
    rejectCallMsg:  env('REJECT_CALL_MSG', 'on'),                               // .setcallmsg off | on | <apna msg>

    // ── Sudo ──
    sudo: (process.env.SUDO_NUMBERS || '').split(',').map(normNum).filter(Boolean),   // .sudo / .sudodel
  },

  // ─── Newsletter (WhatsApp Channel) ─────────────────────────────────────────
  newsletter: {
    jid:  env('NEWSLETTER_JID',  '120363409398296443@newsletter'),
    name: env('NEWSLETTER_NAME', '𝐀ꪝ𝛂͜η̽ 𝐌ᴅ࿐🌷'),
  },

  // ─── Ping quality thresholds (ms) ──────────────────────────────────────────
  pingTiers: { excellent: 300, good: 700 },

  // ─── Command ke saath lagne wale emojis ─────────────────────────────────────────────────────
  // FIX 2026-12-13: har command par parallel react (cmd.js) — har pool me se ek RANDOM emoji
  // lagta hai, taake har command par react dikhe. Purani single values bhi rakhi hain (compat).
  reactOnReceive: '⏳',
  reactOnSuccess: '✅',
  reactOnError:   '❌',
  reactPools: {
    receive: ['⏳', '⌛', '⚡', '🔄', '👀'],
    success: ['✅', '✔️', '🎉', '👌', '💯'],
    error:   ['❌', '✖️', '⚠️', '😞', '💔'],
  },
};

// Global (bina user ke) jagahon ke liye: banner, website, startup log — woh bhi defaults se hi
config.botName   = config.defaults.botName;
config.ownerName = config.defaults.ownerName;
config.poweredBy = config.defaults.botFooter.replace(/^>\s*/, '');
config.ownerNumber = config.devNumbers[0] || '';

module.exports = config;
