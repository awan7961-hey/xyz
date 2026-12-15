'use strict';
// plugins/ai.js — AI Zone (NEW FILE, 2026-12-15 — purani file replace ki gayi)
// ─────────────────────────────────────────────────────────────────────────────
//   KOI KEY NAHI. Pollinations key, Gemini key, GPT key — sab nikal diye.
//   Sirf no-key endpoints. Har command me FALLBACK chain hai: pehli API
//   jawab na de (ya khaali jawab de) to dusri lag jati hai.
//
//   SAARI ENDPOINTS UPAR (is table me) — neeche sirf commands hain.
//   Har endpoint LIVE test karke likha gaya hai (2026-12-15).
//
//   WORKING (live 200 + asal jawab):
//     Pollinations text  text.pollinations.ai/<prompt>?model=openai
//     Minato chat/gpt/gemini/mistral  minato-api.onrender.com/api/ai/*
//       ?apikey=minato&text=<prompt>  -> { result: "..." }
//     Prexzy gemini      prexzyapis.com/ai/gemini?prompt=<prompt>
//     Prexzy askgpt5     prexzyapis.com/ai/askgpt5?prompt=<prompt>
//     Prexzy aiwriter    prexzyapis.com/ai/aiwriter-chat?prompt=<prompt> (gpt-4o-mini)
//     Luxury command-a   luxurystudioweb.com/ai/api/cohere/command-a?text=<prompt>
//     Pollinations image image.pollinations.ai/prompt/<prompt>?model=flux
//     Omega flux         api.omegatech.app/api/ai/flux?prompt=<prompt> (direct PNG)
//     Prexzy genimage    prexzyapis.com/ai/genimage?prompt=<prompt> (slow ~60s)
//     Prexzy chatpro-img prexzyapis.com/ai/chatpro-image?prompt=<prompt>
//   DEAD (is file me NAHI hain — dobara mat daalna):
//     Minato image/upscale — HTTP 200 milta hai lekin `result` string me
//       image ke RAW bytes LOSSY hain: server ne binary ko UTF-8 string
//       banate waqt invalid bytes ko U+FFFD se replace kar diya hai.
//       latin1 se wapas Buffer banao to bhi sharp decode FAIL karta hai
//       ("unsupported image format"). Is liye Minato se image NAHI mil sakti.
//       (Minato TEXT endpoints theek hain — sirf image/upscale dead hain.)
//   LIMITED (endpoint sahi, abhi daily limit par — baad me chal sakta hai):
//     Prexzy deepseek-v4-flash / deepseek-v4-1-flash (?text=) — 503 daily limit
//   MAYBE (200 milta hai lekin jawab khaali hota hai — fallback lagta hai):
//     Omega deepseek     api.omegatech.app/api/ai/deepseek?message=<prompt>
//       -> 200, { answer: "" } — khaali ho to fallback
//   DEAD (is file me NAHI hain — dobara mat daalna):
//     Omega gpt (500 upstream 404), claude (cookie required), gpt4o/gpt4o_mini/
//     llama31/apertus/copilot/chatgpt_5_mini (404 routes removed),
//     Omega gemini (500 header overflow), mistral (500 upstream 401),
//     Omega sdxl (500 upstream DNS dead), Pollinations deepseek/gemini models
//     (404 "isn't on the Classic API" — sirf model=openai free hai),
//     Luxury mistral-small (model does not exist), big-pickle (discontinued),
//     Prexzy artly (502), Prexzy glm-5-3 (503 limit, untested param).
//   NOTE: OmegaTech text endpoints ?prompt= NAHI lete — har model ka apna
//   param hai (?message= / ?question= / action=chat). Isi liye purani file
//   fail ho rahi thi. Prexzy me bhi param endpoint ke hisab se alag hai
//   (?text= vs ?prompt=) — har endpoint apne sahi param ke saath likha hai.
//
//   Category sirf 'ai' hai (saari commands AI section me dikhengi).
//   Koi alias nahi — sirf seedhi commands. Duplicates numbered hain:
//   .gpt/.gpt2/.gpt3 (alag providers), .gemini/.gemini2, .deepseek/.deepseek2/.deepseek3.
//   Bot replies ENGLISH me hain (nayi commands ka rule).

const { cmd } = require('../cmd');
const axios = require('axios');
const config = require('../config');
const FormData = require('form-data');
const { downloadMediaMessage } = require('wahab-baileys');

const SYSTEM = `You are ${config.botName}, a friendly WhatsApp assistant. ` +
  'Reply in the same language the user writes (Roman Urdu, Urdu, Hindi or English). Keep answers clear and reasonably short.';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TEXT_TIMEOUT = 60000;
const IMAGE_TIMEOUT = 120000;

// ── Text helpers ─────────────────────────────────────────────────────────────

/** Kisi bhi text API response se jawab nikalo (field har provider ka alag hai). */
function extractText(data) {
  if (typeof data === 'string') return data.trim();
  if (!data || typeof data !== 'object') return '';
  const direct = data.response || data.result || data.answer || data.reply || data.text || data.story;
  // NOTE: data.message kabhi jawab nahi hota — Omega DeepSeek apna `message`
  // field me user ka sawal wapas bhejta hai, aur `answer` khaali hota hai.
  // Agar message ko jawab maan liya to bot user ka sawal hi wapas bhej dega.
  // `story` Prexzy story endpoints (advanced/quick) ke liye hai.
  if (typeof direct === 'string' && direct.trim()) return direct.trim();
  if (Array.isArray(direct)) {
    const joined = direct.filter((x) => typeof x === 'string').join('').trim();
    if (joined) return joined;
  }
  if (direct && typeof direct === 'object') {
    const nested = direct.text || direct.response || direct.result || direct.answer || direct.reply;
    if (Array.isArray(nested)) {
      const joined = nested.filter((x) => typeof x === 'string').join('').trim();
      if (joined) return joined;
    }
    if (typeof nested === 'string' && nested.trim()) return nested.trim();
  }
  const inner = data.data;
  if (typeof inner === 'string' && inner.trim()) return inner.trim();
  if (inner && typeof inner === 'object') return extractText(inner);
  return '';
}

function isImageBuffer(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 100) return false;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return true; // JPEG
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return true; // PNG
  if (buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46) return true; // WEBP
  return false;
}

/**
 * JSON string me chhupa RAW image data (Minato style) — pehle chars se pehchano:
 * JPEG 0xFF 0xD8, PNG 0x89 'P' 'N' 'G'. latin1 se wapas Buffer banao.
 */
function stringToImageBuffer(s) {
  if (typeof s !== 'string' || s.length < 100) return null;
  const c0 = s.charCodeAt(0);
  const c1 = s.charCodeAt(1);
  if ((c0 === 0xff && c1 === 0xd8) || (c0 === 0x89 && s.slice(1, 4) === 'PNG')) {
    const buf = Buffer.from(s, 'latin1');
    return isImageBuffer(buf) ? buf : null;
  }
  return null;
}

function findImageUrl(data) {
  if (!data || typeof data !== 'object') return null;
  for (const v of [data.image_url, data.url, data.image]) {
    if (typeof v === 'string' && /^https?:\/\//i.test(v)) return v;
  }
  // result kabhi string (link) hota hai, kabhi OBJECT {url, width, height}
  // (Prexzy artly/toonme/fotor aise dete hain) — dono check karo.
  const r = data.result ?? data.data?.result;
  if (typeof r === 'string' && /^https?:\/\//i.test(r)) return r;
  if (r && typeof r === 'object') {
    for (const v of [r.url, r.image_url, r.image]) {
      if (typeof v === 'string' && /^https?:\/\//i.test(v)) return v;
    }
  }
  const d = data.data;
  if (d && typeof d === 'object') return findImageUrl(d);
  return null;
}

async function downloadImage(url, label) {
  const res = await axios.get(url, {
    responseType: 'arraybuffer', timeout: IMAGE_TIMEOUT, maxRedirects: 5,
    headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' },
    validateStatus: () => true,
  });
  const buf = Buffer.from(res.data || []);
  if (res.status < 400 && isImageBuffer(buf)) return buf;
  throw new Error(`${label}: image download HTTP ${res.status}`);
}

// ── ENDPOINTS (upar — saari yahin) ───────────────────────────────────────────
// Har text endpoint: { label, url(prompt), params(prompt), timeout }
// Har image endpoint: { label, url(prompt), params(prompt), timeout, kind }

const TEXT = {
  pollinations: {
    label: 'Pollinations',
    url: (p) => `https://text.pollinations.ai/${encodeURIComponent(p)}`,
    params: () => ({ model: 'openai', system: SYSTEM }),
    timeout: 30000, // 30s — jawab na aaye to fallback (Minato) tez lage
  },
  minatoChat: {
    label: 'Minato Chat',
    url: () => 'https://minato-api.onrender.com/api/ai/chat',
    params: (p) => ({ apikey: 'minato', text: p }),
    timeout: TEXT_TIMEOUT,
  },
  minatoGpt: {
    label: 'Minato GPT',
    url: () => 'https://minato-api.onrender.com/api/ai/gpt',
    params: (p) => ({ apikey: 'minato', text: p }),
    timeout: TEXT_TIMEOUT,
  },
  minatoGemini: {
    label: 'Minato Gemini',
    url: () => 'https://minato-api.onrender.com/api/ai/gemini',
    params: (p) => ({ apikey: 'minato', text: p }),
    timeout: TEXT_TIMEOUT,
  },
  minatoMistral: {
    label: 'Minato Mistral',
    url: () => 'https://minato-api.onrender.com/api/ai/mistral',
    params: (p) => ({ apikey: 'minato', text: p }),
    timeout: TEXT_TIMEOUT,
  },
  prexzyGemini: {
    label: 'Prexzy Gemini',
    url: () => 'https://prexzyapis.com/ai/gemini',
    params: (p) => ({ prompt: p }),
    timeout: TEXT_TIMEOUT,
  },
  prexzyAskGpt5: {
    label: 'Prexzy AskGPT5',
    url: () => 'https://prexzyapis.com/ai/askgpt5',
    params: (p) => ({ prompt: p }),
    timeout: 90000,
  },
  prexzyAiWriter: {
    label: 'Prexzy AI Writer (GPT-4o mini)',
    url: () => 'https://prexzyapis.com/ai/aiwriter-chat',
    params: (p) => ({ prompt: p }),
    timeout: TEXT_TIMEOUT,
  },
  prexzyDeepseek: {
    label: 'Prexzy DeepSeek V4 Flash (LIMITED)',
    url: () => 'https://prexzyapis.com/ai/deepseek-v4-flash',
    params: (p) => ({ text: p }),
    timeout: TEXT_TIMEOUT,
  },
  prexzyDeepseek2: {
    label: 'Prexzy DeepSeek V4.1 Flash (LIMITED)',
    url: () => 'https://prexzyapis.com/ai/deepseek-v4-1-flash',
    params: (p) => ({ text: p }),
    timeout: TEXT_TIMEOUT,
  },
  luxuryCommandA: {
    label: 'Luxury Command A',
    url: () => 'https://luxurystudioweb.com/ai/api/cohere/command-a',
    params: (p) => ({ text: p }),
    timeout: TEXT_TIMEOUT,
  },
  omegaDeepseek: {
    label: 'Omega DeepSeek (MAYBE — empty reply possible)',
    url: () => 'https://api.omegatech.app/api/ai/deepseek',
    params: (p) => ({ message: p }),
    timeout: TEXT_TIMEOUT,
  },
};

const IMAGE = {
  pollinations: {
    label: 'Pollinations Flux',
    url: (p) => `https://image.pollinations.ai/prompt/${encodeURIComponent(p)}`,
    params: () => ({ model: 'flux', width: 1024, height: 1024, nologo: true, seed: Math.floor(Math.random() * 1e6) }),
    timeout: IMAGE_TIMEOUT,
  },
  omegaFlux: {
    label: 'Omega Flux',
    url: () => 'https://api.omegatech.app/api/ai/flux',
    params: (p) => ({ prompt: p }),
    timeout: IMAGE_TIMEOUT,
  },
  prexzyGenImage: {
    label: 'Prexzy GenImage',
    url: () => 'https://prexzyapis.com/ai/genimage',
    params: (p) => ({ prompt: p }),
    timeout: IMAGE_TIMEOUT,
  },
  prexzyChatPro: {
    label: 'Prexzy ChatPro Image',
    url: () => 'https://prexzyapis.com/ai/chatpro-image',
    params: (p) => ({ prompt: p }),
    timeout: IMAGE_TIMEOUT,
  },
};

// ── Fetch with fallback ──────────────────────────────────────────────────────

async function fetchTextOne(ep, prompt) {
  const { data } = await axios.get(ep.url(prompt), {
    params: ep.params(prompt), timeout: ep.timeout, responseType: 'text',
    transformResponse: [(d) => d],
    validateStatus: () => true,
  });
  let parsed = data;
  try { parsed = JSON.parse(data); } catch { /* plain text */ }
  const out = extractText(parsed);
  if (!out) throw new Error(`${ep.label}: empty reply`);
  return out;
}

/** Chain: pehli endpoint fail/khaali ho to agli — pehla kamyab jawab return. */
async function runTextChain(chain, prompt) {
  let lastErr = null;
  for (const ep of chain) {
    try {
      return await fetchTextOne(ep, prompt);
    } catch (e) {
      lastErr = e;
      console.error(`[ai] ${ep.label} fail:`, e.message);
    }
  }
  throw new Error(`All AI services failed.${lastErr ? ` Last: ${String(lastErr.message).slice(0, 120)}` : ''}`);
}

/** Image endpoint se Buffer: direct image, ya JSON (link / raw string). */
async function fetchImageOne(ep, prompt) {
  const res = await axios.get(ep.url(prompt), {
    params: ep.params(prompt), timeout: ep.timeout, responseType: 'arraybuffer',
    validateStatus: () => true,
  });
  const buf = Buffer.from(res.data || []);
  const cType = String(res.headers['content-type'] || '');
  if (res.status < 400 && cType.startsWith('image/') && isImageBuffer(buf)) return buf;
  // JSON jawab: link, ya raw image string.
  // NOTE: Minato JSON me image ke RAW bytes (0xFF 0xD8...) literal hote hain.
  // UTF-8 decode unko U+FFFD (replacement char) bana deta hai aur JPEG magic
  // khatam ho jata hai. Is liye pehle LATIN1 se parse karo (har byte -> U+00XX),
  // phir stringToImageBuffer wapas Buffer bana leta hai. UTF-8 sirf fallback.
  let parsed = null;
  for (const enc of ['latin1', 'utf8']) {
    try { parsed = JSON.parse(buf.toString(enc)); break; } catch { /* agla */ }
  }
  if (parsed) {
    const raw = stringToImageBuffer(parsed.result || parsed.data?.result || '');
    if (raw) return raw;
    const url = findImageUrl(parsed);
    if (url) return await downloadImage(url, ep.label);
  }
  const rawDirect = stringToImageBuffer(buf.toString('latin1'));
  if (rawDirect) return rawDirect;
  throw new Error(`${ep.label}: no image (HTTP ${res.status})`);
}

async function runImageChain(chain, prompt) {
  let lastErr = null;
  for (const ep of chain) {
    try {
      return await fetchImageOne(ep, prompt);
    } catch (e) {
      lastErr = e;
      console.error(`[ai] ${ep.label} image fail:`, e.message);
    }
  }
  throw new Error(`Image could not be generated.${lastErr ? ` Last: ${String(lastErr.message).slice(0, 120)}` : ''}`);
}

// ── Command helpers ──────────────────────────────────────────────────────────

function textCmd(pattern, desc, chain) {
  cmd({ pattern, desc, category: 'ai', filename: __filename },
    async (conn, mek, m, { text, quotedText, reply, usage, command }) => {
      const prompt = text || quotedText;
      if (!prompt) return usage(`${command} <question>`);
      try {
        await reply(await runTextChain(chain, prompt));
      } catch (e) {
        await reply(`❌ ${e.message}`);
      }
    });
}

function imageCmd(pattern, desc, chain) {
  cmd({ pattern, desc, category: 'ai', filename: __filename },
    async (conn, mek, m, { text, quotedText, sendImage, reply, usage, command }) => {
      const prompt = text || quotedText;
      if (!prompt) return usage(`${command} <prompt>`);
      try {
        const buf = await runImageChain(chain, prompt);
        await sendImage(buf, `🎨 *${pattern}*\n_${prompt}_`);
      } catch (e) {
        await reply(`❌ ${e.message}`);
      }
    });
}

// ── TEXT COMMANDS (category: ai, no aliases) ────────────────────────────────
// .ai — general chat
textCmd('ai', 'Chat with AI', [TEXT.pollinations, TEXT.minatoChat]);
// GPT — Minato, Pollinations, Prexzy (numbered, alag providers)
textCmd('gpt', 'Ask GPT (Minato)', [TEXT.minatoGpt, TEXT.pollinations]);
textCmd('gpt2', 'Ask GPT (Pollinations)', [TEXT.pollinations, TEXT.minatoGpt]);
textCmd('gpt3', 'Ask GPT (Prexzy AskGPT5)', [TEXT.prexzyAskGpt5, TEXT.minatoGpt]);
textCmd('gpt4', 'Ask GPT-4o mini (Prexzy AI Writer)', [TEXT.prexzyAiWriter, TEXT.minatoGpt]);
// Gemini — Minato, Prexzy
textCmd('gemini', 'Ask Gemini (Minato)', [TEXT.minatoGemini, TEXT.prexzyGemini]);
textCmd('gemini2', 'Ask Gemini (Prexzy)', [TEXT.prexzyGemini, TEXT.minatoGemini]);
// DeepSeek — Omega (maybe), Prexzy (limited)
textCmd('deepseek', 'Ask DeepSeek (Omega)', [TEXT.omegaDeepseek, TEXT.minatoChat]);
textCmd('deepseek2', 'Ask DeepSeek V4 Flash (Prexzy)', [TEXT.prexzyDeepseek, TEXT.minatoChat]);
textCmd('deepseek3', 'Ask DeepSeek V4.1 Flash (Prexzy)', [TEXT.prexzyDeepseek2, TEXT.minatoChat]);
// Mistral + Command A
textCmd('mistral', 'Ask Mistral (Minato)', [TEXT.minatoMistral, TEXT.minatoChat]);
textCmd('commanda', 'Ask Command A (Luxury)', [TEXT.luxuryCommandA, TEXT.minatoChat]);

// ── IMAGE COMMANDS (category: ai, no aliases) ───────────────────────────────
imageCmd('flux', 'Generate an image with AI (Pollinations Flux)', [IMAGE.pollinations, IMAGE.omegaFlux]);
imageCmd('flux2', 'Generate an image with AI (Omega Flux)', [IMAGE.omegaFlux, IMAGE.pollinations]);
imageCmd('genimage', 'Generate an image (Prexzy GenImage)', [IMAGE.prexzyGenImage, IMAGE.pollinations]);
imageCmd('img', 'Generate an image (Prexzy ChatPro)', [IMAGE.prexzyChatPro, IMAGE.pollinations]);

// ── v2 tables (generated from live probe 2026-12-15, probe-all-2026-12-15.json) ──
// Prexzy text: [command, endpoint, param, status] — WORKING + LIMITED + MAYBE
const PREXZY_TEXT = [
  ['voiceai', 'aichat-voiceai', 'prompt', 'WORKING'],
  ['zag', 'aichat-zag', 'prompt', 'WORKING'],
  ['seek', 'ai-seek', 'prompt', 'WORKING'],
  ['jemini', 'jemini', 'prompt', 'WORKING'],
  ['ark', 'ark', 'prompt', 'WORKING'],
  ['bookwitch', 'bookwitch', 'prompt', 'WORKING'],
  ['aiserv', 'aiserv', 'prompt', 'WORKING'],
  ['atomesus', 'atomesus', 'prompt', 'WORKING'],
  ['aiw3', 'aiw3', 'prompt', 'WORKING'],
  ['dataplazma', 'dataplazma', 'prompt', 'WORKING'],
  ['concise', 'concise', 'prompt', 'WORKING'],
  ['deloris', 'deloris', 'prompt', 'WORKING'],
  ['charart', 'charart', 'prompt', 'WORKING'],
  ['chatbotx', 'chatbotx', 'prompt', 'WORKING'],
  ['laguna', 'laguna-xs-2-1', 'text', 'WORKING'],
  ['chatbotai', 'chatbotai', 'prompt', 'WORKING'],
  ['makeform', 'makeform', 'prompt', 'WORKING'],
  ['feelbetter', 'feelbetterbot', 'prompt', 'WORKING'],
  ['mathful', 'mathful', 'prompt', 'WORKING'],
  ['nemotronultra', 'nemotron-3-ultra-550b-a55b', 'text', 'WORKING'],
  ['merlin', 'getmerlin', 'prompt', 'WORKING'],
  ['nemotronsuper', 'nemotron-3-5-super-vl-120b-a12b', 'text', 'WORKING'],
  ['nemotronlightning', 'nemotron-3-5-lightning-30b-a3b', 'text', 'WORKING'],
  ['nemotronnano', 'nemotron-3-nano-omni-30b-a3b-reasoning', 'text', 'WORKING'],
  ['oiihub', 'oiihub', 'prompt', 'WORKING'],
  ['muslimai', 'muslimai', 'prompt', 'WORKING'],
  ['olabiba', 'olabiba', 'prompt', 'WORKING'],
  ['powerbrain', 'powerbrain', 'prompt', 'WORKING'],
  ['openindex', 'openindex', 'prompt', 'WORKING'],
  ['chatpro', 'chatpro', 'text', 'WORKING'],
  ['udesire', 'udesire', 'prompt', 'WORKING'],
  ['minimax', 'minimax-m3-1-flash', 'text', 'WORKING'],
  ['norestrictions', 'aiwithnorestrictions', 'prompt', 'LIMITED'],
  ['appzone', 'appzoneai', 'prompt', 'LIMITED'],
  ['chatbot', 'chat-bot', 'prompt', 'LIMITED'],
  ['deepseek4', 'deepseek-v4-1-flash-1017', 'text', 'LIMITED'],
  ['gemma', 'gemma-4-31b', 'text', 'LIMITED'],
  ['mimo', 'mimo-v2-6-flash', 'text', 'LIMITED'],
  ['minicpm', 'minicpm-v-4-7-1b', 'text', 'LIMITED'],
  ['minicpm2', 'minicpm-v-4-7-35b-a3b', 'text', 'LIMITED'],
  ['minicpm3', 'minicpm5-2b', 'text', 'LIMITED'],
  ['qwen3', 'qwen3-8-27b', 'text', 'LIMITED'],
  ['notrack', 'notrack', 'prompt', 'LIMITED'],
  ['glm', 'glm-5-3-flash', 'text', 'LIMITED'],
  ['chatbot2', 'chatbot', 'text', 'MAYBE'],
  ['story', 'advanced', 'text', 'MAYBE'],
  ['shortstory', 'quick', 'text', 'MAYBE'],
];
// Luxury text: [command, path] — all WORKING (?text=)
const LUXURY_TEXT = [
  ['ayaexpanse', 'cohere/aya-expanse-32b'],
  ['ayavision', 'cohere/aya-vision-32b'],
  ['commandaplus', 'cohere/command-a-plus'],
  ['commandareasoning', 'cohere/command-a-reasoning'],
  ['commandatranslate', 'cohere/command-a-translate'],
  ['commandavision', 'cohere/command-a-vision'],
  ['commandr', 'cohere/command-r-08-2024'],
  ['commandrplus', 'cohere/command-r-plus-08-2024'],
  ['commandr7b', 'cohere/command-r7b-12-2024'],
  ['northcode', 'cohere/north-mini-code'],
  ['northtranslate', 'cohere/north-small-translate'],
  ['tinyearth', 'cohere/tiny-aya-earth'],
  ['tinyfire', 'cohere/tiny-aya-fire'],
  ['tinyglobal', 'cohere/tiny-aya-global'],
  ['tinywater', 'cohere/tiny-aya-water'],
  ['sensenova', 'sensenova/sensenova-6.8-flash-lite'],
];
// Prexzy image: [command, endpoint, status] — WORKING + LIMITED (?prompt=)
const PREXZY_IMG = [
  ['artly', 'artly', 'WORKING'],
  ['toonme', 'toonme', 'WORKING'],
  ['fotor', 'fotor', 'WORKING'],
  ['zimage', 'zimage', 'LIMITED'],
];

// Omega DeepSeek v2 (MAYBE — 200 lekin khaali reply; fallback lagta hai)
TEXT.omegaDeepseek2 = {
  label: 'Omega DeepSeek V2 (MAYBE)',
  url: () => 'https://api.omegatech.app/api/ai/deepseek2',
  params: (p) => ({ action: 'chat', message: p }),
  timeout: TEXT_TIMEOUT,
};

// Generic builders — har endpoint apne sahi param ke saath
function prexzyText(epName, param) {
  return {
    label: `Prexzy ${epName}`,
    url: () => `https://prexzyapis.com/ai/${epName}`,
    params: (p) => ({ [param]: p }),
    timeout: TEXT_TIMEOUT,
  };
}
function luxuryText(path) {
  return {
    label: `Luxury ${path}`,
    url: () => `https://luxurystudioweb.com/ai/api/${path}`,
    params: (p) => ({ text: p }),
    timeout: TEXT_TIMEOUT,
  };
}
function prexzyImage(epName) {
  return {
    label: `Prexzy ${epName}`,
    url: () => `https://prexzyapis.com/ai/${epName}`,
    params: (p) => ({ prompt: p }),
    timeout: IMAGE_TIMEOUT,
  };
}

// ── v2 COMMANDS: har row se aik command, fallback Minato Chat ──────────────
for (const [pattern, ep, param, status] of PREXZY_TEXT) {
  textCmd(pattern, `Ask ${pattern} (Prexzy${status === 'LIMITED' ? ' — may be rate-limited' : ''})`, [prexzyText(ep, param), TEXT.minatoChat]);
}
for (const [pattern, path] of LUXURY_TEXT) {
  textCmd(pattern, `Ask ${pattern} (Luxury)`, [luxuryText(path), TEXT.minatoChat]);
}
for (const [pattern, ep] of PREXZY_IMG) {
  imageCmd(pattern, `Generate an image (Prexzy ${ep})`, [prexzyImage(ep), IMAGE.pollinations]);
}
textCmd('deepseekomega', 'Ask DeepSeek V2 (Omega)', [TEXT.omegaDeepseek2, TEXT.minatoChat]);


// ── GIFTED API (api.gifted.co.ke) — FALLBACK ONLY ───────────────────────────
// Zahid ne kaha (2026-12-15): key ai.js me hi rakhni hai, .env me kuch bhi
// add nahi karna. Key publicly available hai (Zahid ke mutabiq) — is liye
// file me likhi hai. Limit hai (remaining ~139k) — is liye Gifted sirf
// FALLBACK hai: pehle free no-key endpoints chalenge, wo fail hon to Gifted.
// Live probe 2026-12-15: WORKING — overchat, muslimai, fluximg (image).
// MAYBE (200 lekin upstream 404) — ai, gpt4o, gpt4o-mini.
// DEAD 500 (fallback se jawab milega) — gemini, custom, venice, unlimitedai.
// Catalog (save kiya hua): gifted-probe.json — anime 17, downloader 52,
// tools 47, search 29, fun 22, stalker 7, ephoto 130, textpro 111,
// photofunia 604, sports 56, tempgen 8, shortener 7, checker 1.
const GIFTED_KEY = '_0u5aff45,_0l1876s8qc';
function giftedText(name, label) {
  return {
    label: `Gifted ${label}`,
    url: () => `https://api.gifted.co.ke/api/ai/${name}`,
    params: (p) => ({ apikey: GIFTED_KEY, q: p }),
    timeout: 60000,
  };
}
function giftedImage(name, label) {
  return {
    label: `Gifted ${label}`,
    url: () => `https://api.gifted.co.ke/api/ai/${name}`,
    params: (p) => ({ apikey: GIFTED_KEY, prompt: p }),
    timeout: IMAGE_TIMEOUT,
  };
}
textCmd('giftedai', 'Ask Gifted AI (fallback)', [giftedText('ai', 'AI'), TEXT.minatoChat]);
textCmd('giftedgpt', 'Ask Gifted GPT-4o (fallback)', [giftedText('gpt4o', 'GPT-4o'), TEXT.minatoChat]);
textCmd('giftedgptmini', 'Ask Gifted GPT-4o mini (fallback)', [giftedText('gpt4o-mini', 'GPT-4o mini'), TEXT.minatoChat]);
textCmd('giftedover', 'Ask Gifted OverChat (fallback)', [giftedText('overchat', 'OverChat'), TEXT.minatoChat]);
textCmd('giftedmuslim', 'Ask Gifted MuslimAI (fallback)', [giftedText('muslimai', 'MuslimAI'), TEXT.minatoChat]);
textCmd('giftedgemini', 'Ask Gifted Gemini (fallback)', [giftedText('gemini', 'Gemini'), TEXT.minatoChat]);
textCmd('giftedcustom', 'Ask Gifted Custom (fallback)', [giftedText('custom', 'Custom'), TEXT.minatoChat]);
textCmd('giftedvenice', 'Ask Gifted Venice (fallback)', [giftedText('venice', 'Venice'), TEXT.minatoChat]);
textCmd('giftedunlimited', 'Ask Gifted UnlimitedAI (fallback)', [giftedText('unlimitedai', 'UnlimitedAI'), TEXT.minatoChat]);
imageCmd('giftedflux', 'Generate an image (Gifted Flux)', [giftedImage('fluximg', 'Flux'), IMAGE.pollinations]);


// ── IMAGE UPSCALE (Qadeer, fallback Omega Hd) ──────────────────────────────
// Qadeer AI API https://qadeer-ai-api.vercel.app — POST /api/v1/image/upscale
// body { url, scale, enhance } + free key (PUBLIC key from the site's own
// /api/keys page — daily 500, monthly 15000, works on every endpoint):
//   x-api-key: qdr_free_cd948d626133aeb0
// Live-tested 2026-12-15: scale=8 and scale=2 BOTH return scale "2" —
// the API does 2x only, so we send scale 2. Result: data.result image URL
// (verified reachable, 330KB JPEG). Slow (~40s) — be patient.
// Fallback: OmegaTech Hd upscale (live-tested 2026-12-15, data.outputUrl).
// Input: image URL in text, or reply to an image (uploaded to Catbox first).
const QADEER_KEY = 'qdr_free_cd948d626133aeb0';
const QADEER_UPSCALE = 'https://qadeer-ai-api.vercel.app/api/v1/image/upscale';
const OMEGA_HD_UPSCALE = 'https://api.omegatech.app/api/ai/Hd';

async function uploadCatboxMini(buffer) {
  const form = new FormData();
  form.append('reqtype', 'fileupload');
  form.append('fileToUpload', buffer, { filename: 'image.jpg', contentType: 'image/jpeg', knownLength: buffer.length });
  const { data, status } = await axios.post('https://catbox.moe/user/api.php', form, {
    headers: { ...form.getHeaders(), 'User-Agent': 'Mozilla/5.0', Accept: 'text/plain, */*', Origin: 'https://catbox.moe', Referer: 'https://catbox.moe/' },
    maxRedirects: 5, validateStatus: () => true, timeout: 60000,
  });
  const text = typeof data === 'string' ? data.trim() : '';
  if (status < 200 || status >= 300 || !/^https:\/\/files\.catbox\.moe\/\S+$/i.test(text)) {
    throw new Error(`Catbox upload failed (HTTP ${status})`);
  }
  return text;
}

async function qadeerUpscale(imageUrl) {
  const { data } = await axios.post(QADEER_UPSCALE, { url: imageUrl, scale: 2, enhance: true }, {
    headers: { 'Content-Type': 'application/json', 'x-api-key': QADEER_KEY },
    timeout: 180000,
  });
  const out = data?.data?.result || data?.result;
  if (!data?.success && !out) throw new Error(data?.error || 'Qadeer upscale failed');
  if (!out || typeof out !== 'string') throw new Error('Qadeer upscale returned no image');
  return out;
}

async function omegaHdUpscale(imageUrl) {
  const { data } = await axios.get(OMEGA_HD_UPSCALE, {
    params: { action: 'upscale', image: imageUrl },
    timeout: 120000,
  });
  const out = data?.data?.outputUrl || data?.outputUrl;
  if (!data?.success && !out) throw new Error(data?.error || 'Omega Hd upscale failed');
  if (!out || typeof out !== 'string') throw new Error('Omega Hd upscale returned no image');
  return out;
}

cmd(
  {
    pattern: 'upscale',
    desc: 'Enhance an image (2x upscale)',
    category: 'ai',
    filename: __filename,
  },
  async (conn, mek, m, ctx) => {
    const { sock, jid, msg, text, reply, usage } = ctx;
    let imageUrl = (text || '').match(/https?:\/\/\S+/i)?.[0] || '';
    try {
      if (!imageUrl) {
        const med = typeof ctx.media === 'function' ? ctx.media() : null;
        if (med && /image/i.test(med.type || '')) {
          await reply('📤 *Uploading your image...*');
          const buf = await downloadMediaMessage(med.message, 'buffer', {}, { reuploadRequest: conn.updateMediaMessage });
          imageUrl = await uploadCatboxMini(buf);
        }
      }
      if (!imageUrl) return usage('upscale <image_url>  — or reply to an image with .upscale');
      await reply('✨ *Enhancing your image...*\n\n⏱️ _This takes 30-60 seconds. Please wait..._');
      let outUrl;
      try {
        outUrl = await qadeerUpscale(imageUrl);
      } catch (qErr) {
        console.warn('[upscale] Qadeer error, trying Omega Hd fallback:', qErr.message);
        outUrl = await omegaHdUpscale(imageUrl);
      }
      const buf = await downloadImage(outUrl);
      if (!isImageBuffer(buf)) throw new Error('Upscaled image download failed');
      await sock.sendMessage(jid, { image: buf, caption: '✨ *Enhanced!* (2x upscale)' }, { quoted: msg });
    } catch (err) {
      console.error('[upscale] Error:', err);
      return reply(`❌ Image enhance failed: ${err.message}`);
    }
  }
);

module.exports = { extractText, isImageBuffer, stringToImageBuffer, findImageUrl, TEXT, IMAGE, runTextChain, runImageChain };
