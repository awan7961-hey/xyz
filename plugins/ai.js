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
  const direct = data.response || data.result || data.answer || data.reply || data.text;
  // NOTE: data.message kabhi jawab nahi hota — Omega DeepSeek apna `message`
  // field me user ka sawal wapas bhejta hai, aur `answer` khaali hota hai.
  // Agar message ko jawab maan liya to bot user ka sawal hi wapas bhej dega.
  if (typeof direct === 'string' && direct.trim()) return direct.trim();
  if (Array.isArray(direct)) {
    const joined = direct.filter((x) => typeof x === 'string').join('').trim();
    if (joined) return joined;
  }
  if (direct && typeof direct === 'object') {
    const nested = direct.text || direct.response || direct.result;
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
  const vals = [data.image_url, data.url, data.image, data.result, data.data?.image_url, data.data?.url, data.data?.result];
  for (const v of vals) {
    if (typeof v === 'string' && /^https?:\/\//i.test(v)) return v;
  }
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

module.exports = { extractText, isImageBuffer, stringToImageBuffer, findImageUrl, TEXT, IMAGE, runTextChain, runImageChain };
