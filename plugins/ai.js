// plugins/ai.js — AI Zone (All AI Models, Image Gen, Enhance, Search, Info)

'use strict';

const { cmd } = require('../cmd');
const axios   = require('axios');
const config  = require('../config');

// ── API: Pollinations (free). Key ho to .env me POLLINATIONS_KEY daalo ───────
const MODEL  = 'openai';
const SYSTEM = `You are ${config.botName}, a friendly WhatsApp assistant. ` +
  'Reply in the same language the user writes (Roman Urdu, Urdu, Hindi or English). Keep answers clear and reasonably short.';

async function askPollinations(prompt, model = MODEL) {
  const enc = encodeURIComponent(prompt);
  const key = config.keys.pollinations;
  const tries = [];
  if (key) tries.push([`https://gen.pollinations.ai/text/${enc}`, { model, system: SYSTEM, key }]);
  tries.push([`https://text.pollinations.ai/${enc}`, { model, system: SYSTEM }]);
  tries.push([`https://gen.pollinations.ai/text/${enc}`, { model, system: SYSTEM }]);

  let last;
  for (const [url, params] of tries) {
    try {
      const { data } = await axios.get(url, { params, timeout: 60000, responseType: 'text', transformResponse: (d) => d });
      const out = String(data || '').trim();
      if (out) return out;
    } catch (e) { last = e; }
  }
  throw new Error(`AI server jawab nahi de raha${last ? ` (${last.response?.status || last.message})` : ''}. ` +
    '.env me POLLINATIONS_KEY (enter.pollinations.ai) daal kar dekho.');
}

// ── API: Google Gemini (official, free key: aistudio.google.com → .env GEMINI_API_KEY) ──
const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-2.5-flash';

async function askGemini(prompt) {
  if (!config.keys.gemini) return askPollinations(prompt, 'gemini');   // key nahi to fallback

  const { data } = await axios.post(
    `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`,
    { systemInstruction: { parts: [{ text: SYSTEM }] }, contents: [{ parts: [{ text: prompt }] }] },
    { params: { key: config.keys.gemini }, timeout: 60000 });

  const out = data?.candidates?.[0]?.content?.parts?.map((p) => p.text).join('').trim();
  if (!out) throw new Error('Gemini ne khali jawab diya');
  return out;
}

// ── API: Pollinations image (free) ───────────────────────────────────────────
async function generateImage(prompt) {
  const enc = encodeURIComponent(prompt);
  const q   = { model: 'flux', width: 1024, height: 1024, nologo: true, seed: Math.floor(Math.random() * 1e6) };
  const tries = [];
  if (config.keys.pollinations) tries.push([`https://gen.pollinations.ai/image/${enc}`, { ...q, key: config.keys.pollinations }]);
  tries.push([`https://image.pollinations.ai/prompt/${enc}`, q]);
  tries.push([`https://gen.pollinations.ai/image/${enc}`, q]);

  let last;
  for (const [url, params] of tries) {
    try {
      const res = await axios.get(url, { params, timeout: 90000, responseType: 'arraybuffer' });
      if (String(res.headers['content-type']).startsWith('image/')) return Buffer.from(res.data);
    } catch (e) { last = e; }
  }
  throw new Error(`Image nahi ban saki${last ? ` (${last.response?.status || last.message})` : ''}. POLLINATIONS_KEY try karo.`);
}

// ── API: LuxuryStudioWeb AI Models Helper ────────────────────────────────────
async function askLuxuryAI(endpoint, prompt) {
  const { data } = await axios.get(endpoint, {
    params: { text: prompt },
    timeout: 60000
  });

  if (typeof data === 'string') return data.trim();
  if (data?.success === false || data?.status === 'error') {
    const detail = data?.error?.message || data?.error || data?.message || 'endpoint error';
    throw new Error(String(detail));
  }
  const resText = data?.response || data?.reply || data?.answer || data?.result || data?.text || data?.message || data?.data;
  if (typeof resText === 'string') return resText.trim();
  if (typeof resText === 'object') return JSON.stringify(resText, null, 2);
  throw new Error('AI server se sahi jawab nahi mila.');
}

// ── API: Omegatech Text Models Helper ────────────────────────────────────────
async function askOmegatechText(modelId, prompt) {
  const { data } = await axios.get(`https://api.omegatech.app/api/ai/${modelId}`, {
    params: { prompt },
    timeout: 60000
  });

  if (typeof data === 'string') return data.trim();
  if (data?.success === false || data?.status === 'error') {
    const detail = data?.error?.message || data?.error || data?.message || 'endpoint error';
    throw new Error(String(detail));
  }
  const resText = data?.data?.response || data?.data?.answer || data?.data?.result || data?.data?.text ||
                  data?.response || data?.reply || data?.answer || data?.result || data?.text || data?.message ||
                  (typeof data?.data === 'string' ? data.data : null);
  if (resText) return String(resText).trim();
  throw new Error('Omegatech AI se jawab nahi mila.');
}

async function askModelWithFallback(primary, prompt, label) {
  try { return await primary(); }
  catch (primaryError) {
    const fallback = await askPollinations(prompt);
    return `⚠️ ${label} service is temporarily unavailable; general AI fallback:\n\n${fallback}`;
  }
}

function imageUrlFrom(data) {
  const values = [data?.data?.image_url, data?.data?.url, data?.image_url, data?.image, data?.url, data?.result];
  return values.find((value) => typeof value === 'string' && /^https?:\/\//i.test(value)) || null;
}

async function sendFallbackImage(prompt, sendImage, reply, caption, label) {
  try {
    const image = await generateImage(prompt);
    await sendImage(image, `${caption}\n_(Fallback image service used: ${label} is unavailable.)_`);
  } catch (e) {
    await reply(`❌ ${label} aur fallback image service dono fail hue: ${e.message}`);
  }
}

// ── Existing Commands (No Aliases) ───────────────────────────────────────────
cmd({
    pattern:  'ai',
    desc:     'Chat with AI',
    category: 'ai',
    filename: __filename,
}, async (conn, mek, m, { text, quotedText, reply, usage, command }) => {
    const prompt = text || quotedText;
    if (!prompt) return usage(`${command} <sawal>`);
    await reply(await askPollinations(prompt));
});

cmd({
    pattern:  'deepseek',
    desc:     'Ask DeepSeek AI',
    category: 'ai',
    filename: __filename,
}, async (conn, mek, m, { text, quotedText, reply, usage, command }) => {
    const prompt = text || quotedText;
    if (!prompt) return usage(`${command} <sawal>`);
    await reply(await askPollinations(prompt, 'deepseek'));
});

cmd({
    pattern:  'gemini',
    desc:     'Ask Google Gemini',
    category: 'ai',
    filename: __filename,
}, async (conn, mek, m, { text, quotedText, reply, usage, command }) => {
    const prompt = text || quotedText;
    if (!prompt) return usage(`${command} <sawal>`);
    await reply(await askGemini(prompt));
});

cmd({
    pattern:  'flux',
    desc:     'Generate an image with AI',
    category: 'ai',
    filename: __filename,
}, async (conn, mek, m, { text, quotedText, sendImage, usage }) => {
    const prompt = text || quotedText;
    if (!prompt) return usage('flux a lion wearing a crown');
    await sendImage(await generateImage(prompt), `🎨 *Flux*\n_${prompt}_`);
});

// ── Omegatech Flux2 (Direct Image) & SDXL ────────────────────────────────────
cmd({
    pattern:  'flux2',
    desc:     'Generate direct image via Omegatech Flux',
    category: 'ai',
    filename: __filename,
}, async (conn, mek, m, { text, quotedText, sendImage, reply, usage, command }) => {
    const prompt = text || quotedText;
    if (!prompt) return usage(`${command} <prompt>`);
    try {
        const res = await axios.get('https://api.omegatech.app/api/ai/flux', {
            params: { prompt },
            timeout: 90000,
            responseType: 'arraybuffer'
        });
        const cType = String(res.headers['content-type'] || '');
        if (cType.startsWith('image/')) {
            await sendImage(Buffer.from(res.data), `🎨 *Flux 2*\n_${prompt}_`);
        } else {
            const json = JSON.parse(Buffer.from(res.data).toString('utf8'));
            if (json?.success === false) throw new Error(json.error || 'Image service error');
            const imgUrl = imageUrlFrom(json);
            if (!imgUrl) throw new Error('Image nahi mili');
            await sendImage(imgUrl, `🎨 *Flux 2*\n_${prompt}_`);
        }
    } catch (e) {
        await sendFallbackImage(prompt, sendImage, reply, `🎨 *Flux 2*\n_${prompt}_`, 'Flux 2');
    }
});

cmd({
    pattern:  'sdxl',
    desc:     'Generate image via Omegatech SDXL',
    category: 'ai',
    filename: __filename,
}, async (conn, mek, m, { text, quotedText, sendImage, reply, usage, command }) => {
    const prompt = text || quotedText;
    if (!prompt) return usage(`${command} <prompt>`);
    try {
        const res = await axios.get('https://api.omegatech.app/api/ai/sdxl', {
            params: { action: 'generate', prompt },
            timeout: 90000,
            responseType: 'arraybuffer'
        });
        const cType = String(res.headers['content-type'] || '');
        if (cType.startsWith('image/')) {
            await sendImage(Buffer.from(res.data), `🎨 *SDXL*\n_${prompt}_`);
        } else {
            const json = JSON.parse(Buffer.from(res.data).toString('utf8'));
            if (json?.success === false) throw new Error(json.error || 'Image service error');
            const imgUrl = imageUrlFrom(json);
            if (!imgUrl) throw new Error('Image nahi mili');
            await sendImage(imgUrl, `🎨 *SDXL*\n_${prompt}_`);
        }
    } catch (e) {
        await sendFallbackImage(prompt, sendImage, reply, `🎨 *SDXL*\n_${prompt}_`, 'SDXL');
    }
});

// ── Omegatech Aiflux Image Generator ─────────────────────────────────────────
cmd({
    pattern:  'aiflux',
    desc:     'Generate HD upscaled image via Omegatech Aiflux',
    category: 'ai',
    filename: __filename,
}, async (conn, mek, m, { text, quotedText, sendImage, reply, usage, command }) => {
    const prompt = text || quotedText;
    if (!prompt) return usage(`${command} <prompt>`);
    try {
        const { data } = await axios.get('https://api.omegatech.app/api/ai/Aiflux', {
            params: {
                action: 'gen_image',
                prompt: prompt,
                mode: 'quality',
                aspectRatio: '1:1',
                enhance: true,
                type: 'upscale',
                scaleFactor: 4,
                outputFormat: 'png',
                wait: true,
                engine: 'image'
            },
            timeout: 120000
        });
        if (data?.success === false) throw new Error(data?.error || 'Image service error');
        const imgUrl = imageUrlFrom(data);
        if (!imgUrl) throw new Error('Image URL nahi mila');
        await sendImage(imgUrl, `🎨 *AI Flux*\n_${prompt}_`);
    } catch (e) {
        await sendFallbackImage(prompt, sendImage, reply, `🎨 *AI Flux*\n_${prompt}_`, 'Aiflux');
    }
});

// ── Omegatech AI Upscale / Enhance ───────────────────────────────────────────
cmd({
    pattern:  'aiupscale',
    desc:     'Upscale image via Omegatech AI',
    category: 'ai',
    filename: __filename,
}, async (conn, mek, m, { text, quotedText, sendImage, reply, usage, command }) => {
    const input = text || quotedText || '';
    const urlMatch = input.match(/https?:\/\/[^\s]+/i);
    const imageUrl = urlMatch ? urlMatch[0] : null;
    if (!imageUrl) return usage(`${command} <image_url>`);

    const prompt = input.replace(imageUrl, '').trim() || 'enhance quality';
    try {
        const res = await axios.get('https://api.omegatech.app/api/ai/Ai', {
            params: {
                action: 'enhance',
                prompt,
                image: imageUrl,
                tool: 'upscale'
            },
            timeout: 90000,
            responseType: 'arraybuffer'
        });
        const cType = String(res.headers['content-type'] || '');
        if (cType.startsWith('image/')) {
            await sendImage(Buffer.from(res.data), '✨ *AI Upscaled*');
        } else {
            const json = JSON.parse(Buffer.from(res.data).toString('utf8'));
            if (json?.success === false) throw new Error(json.error || 'Server error');
            const outUrl = json?.data?.image_url || json?.image_url || json?.url || json?.result;
            if (!outUrl) throw new Error('Upscaled image nahi mili');
            await sendImage(outUrl, '✨ *AI Upscaled*');
        }
    } catch (e) {
        await reply(`❌ AI Upscale Error: ${e.message}`);
    }
});

// ── GPT-3.5 (BJ Devs) ────────────────────────────────────────────────────────
cmd({
    pattern:  'gpt35',
    desc:     'Ask GPT-3.5 AI',
    category: 'ai',
    filename: __filename,
}, async (conn, mek, m, { text, quotedText, reply, usage, command }) => {
    const prompt = text || quotedText;
    if (!prompt) return usage(`${command} <sawal>`);
    try {
        const { data } = await axios.get('https://gpt-3-5.apis-bj-devs.workers.dev/', {
            params: { prompt },
            timeout: 60000
        });
        const out = typeof data === 'string' ? data : (data?.reply || data?.response || data?.result || data?.answer || data?.message || JSON.stringify(data));
        await reply(String(out).trim());
    } catch (e) {
        await reply(`❌ GPT-3.5 Error: ${e.message}`);
    }
});

// ── Image Enhance (BJ Devs) ──────────────────────────────────────────────────
cmd({
    pattern:  'enhance',
    desc:     'Enhance image quality via URL or quoted image',
    category: 'ai',
    filename: __filename,
}, async (conn, mek, m, { text, quotedText, sendImage, reply, usage, command }) => {
    const input = text || quotedText || '';
    const urlMatch = input.match(/https?:\/\/[^\s]+/i);
    const imageUrl = urlMatch ? urlMatch[0] : null;

    if (!imageUrl) {
        return usage(`${command} <image_url> (ya image link ko reply karein)`);
    }

    try {
        const apiUrl = `https://image-enhance.apis-bj-devs.workers.dev/?imageurl=${encodeURIComponent(imageUrl)}`;
        const res = await axios.get(apiUrl, { timeout: 90000, responseType: 'arraybuffer' });
        const contentType = String(res.headers['content-type'] || '');

        if (contentType.startsWith('image/')) {
            await sendImage(Buffer.from(res.data), '✨ *Image Enhanced*');
        } else {
            const json = JSON.parse(Buffer.from(res.data).toString('utf8'));
            const outUrl = json?.url || json?.image || json?.image_url || json?.result || json?.data?.url;
            if (!outUrl) throw new Error('Enhanced image nahi mili');
            await sendImage(outUrl, '✨ *Image Enhanced*');
        }
    } catch (e) {
        await reply(`❌ Enhance Error: ${e.message}`);
    }
});

// ── Nation Info (BJ Devs) ────────────────────────────────────────────────────
cmd({
    pattern:  'nationinfo',
    desc:     'Get detailed country/nation information',
    category: 'ai',
    filename: __filename,
}, async (conn, mek, m, { text, quotedText, reply, usage, command }) => {
    const name = text || quotedText;
    if (!name) return usage(`${command} Pakistan`);
    try {
        const { data } = await axios.get('https://nation-info.apis-bj-devs.workers.dev/', {
            params: { name },
            timeout: 45000
        });
        if (typeof data === 'string') return await reply(data.trim());
        const info = data?.data || data?.result || data;
        if (typeof info === 'object') {
            const formatted = Object.entries(info)
                .filter(([, v]) => v !== null && v !== undefined && typeof v !== 'object')
                .map(([k, v]) => `*${k.toUpperCase()}:* ${v}`)
                .join('\n');
            await reply(formatted || JSON.stringify(info, null, 2));
        } else {
            await reply(String(info));
        }
    } catch (e) {
        await reply(`❌ Nation Info Error: ${e.message}`);
    }
});

// ── Bing Search Images (BJ Devs - Sends All Images Directly) ─────────────────
cmd({
    pattern:  'bingsearch',
    desc:     'Search and send images from Bing',
    category: 'ai',
    filename: __filename,
}, async (conn, mek, m, { text, quotedText, sendImage, reply, usage, command }) => {
    const query = text || quotedText;
    if (!query) return usage(`${command} cats`);
    try {
        const { data } = await axios.get('https://bing-search.apis-bj-devs.workers.dev/', {
            params: { search: query, limit: 2 },
            timeout: 45000
        });

        const groups = data?.result?.groups || [];
        const allImages = [];
        for (const grp of groups) {
            if (Array.isArray(grp.images)) {
                for (const rawUrl of grp.images) {
                    if (rawUrl) allImages.push(String(rawUrl).replace(/&amp;/g, '&'));
                }
            }
        }

        if (allImages.length === 0) {
            return await reply(`❌ "${query}" ke liye koi image nahi mili.`);
        }

        for (let i = 0; i < allImages.length; i++) {
            try {
                await sendImage(allImages[i], `🔍 *Bing Image (${i + 1}/${allImages.length})*\n_${query}_`);
            } catch (_) {
                // Agar koi aik broken link ho to skip karke baki send karta rahe
            }
        }
    } catch (e) {
        await reply(`❌ Bing Search Error: ${e.message}`);
    }
});

// ── Omegatech Text AI Models (28 Text Models - No Aliases) ───────────────────
const OMEGATECH_MODELS = [
  { pattern: 'apertus',        id: 'apertus' },
  { pattern: 'claude',         id: 'claude' },
  { pattern: 'copilot',        id: 'copilot' },
  { pattern: 'gemini2',        id: 'gemini' },
  { pattern: 'gpt',            id: 'gpt' },
  { pattern: 'jeeves',         id: 'jeeves' },
  { pattern: 'krishna',        id: 'krishna' },
  { pattern: 'mistral',        id: 'mistral' },
  { pattern: 'overchat',       id: 'overchat' },
  { pattern: 'quillbot',       id: 'quillbot' },
  { pattern: 'turboseek',      id: 'turboseek' },
  { pattern: 'chatgpt_auto',   id: 'chatgpt_auto' },
  { pattern: 'chatgpt_5_5',    id: 'chatgpt_5_5' },
  { pattern: 'chatgpt_5_3',    id: 'chatgpt_5_3' },
  { pattern: 'chatgpt_5_mini', id: 'chatgpt_5_mini' },
  { pattern: 'chatgpt_5_3_mini', id: 'chatgpt_5_3_mini' },
  { pattern: 'gpt35_2',        id: 'gpt35' },
  { pattern: 'gpt4',           id: 'gpt4' },
  { pattern: 'gpt4o',          id: 'gpt4o' },
  { pattern: 'gpt4o_mini',     id: 'gpt4o_mini' },
  { pattern: 'claudesonnet',   id: 'claudesonnet' },
  { pattern: 'geminipro',      id: 'geminipro' },
  { pattern: 'llama31',        id: 'llama31' },
  { pattern: 'llama33',        id: 'llama33' },
  { pattern: 'qwen',           id: 'qwen' },
  { pattern: 'qwencoder',      id: 'qwencoder' },
  { pattern: 'deepseek2',      id: 'deepseek' },
  { pattern: 'deepseek_r1',    id: 'deepseek_r1' }
];

for (const oCfg of OMEGATECH_MODELS) {
  cmd({
      pattern:  oCfg.pattern,
      desc:     `Ask ${oCfg.pattern} AI`,
      category: 'ai',
      filename: __filename,
  }, async (conn, mek, m, { text, quotedText, reply, usage, command }) => {
      const prompt = text || quotedText;
      if (!prompt) return usage(`${command} <sawal>`);
      try {
          const out = await askModelWithFallback(() => askOmegatechText(oCfg.id, prompt), prompt, oCfg.pattern);
          await reply(out);
      } catch (e) {
          await reply(`❌ ${oCfg.pattern} aur fallback AI dono fail hue: ${e.message}`);
      }
  });
}

// ── LuxuryStudioWeb AI Models (27 Models - Exact Names, No Aliases) ──────────
const LUXURY_MODELS = [
  { pattern: 'mistrallarge3',       name: 'Mistral Large 3',       endpoint: 'https://luxurystudioweb.com/ai/api/mistralai/mistral-large-2512' },
  { pattern: 'mistralmedium35',     name: 'Mistral Medium 3.5',    endpoint: 'https://luxurystudioweb.com/ai/api/mistralai/mistral-medium-3.5' },
  { pattern: 'mistralsmall4',       name: 'Mistral Small 4',       endpoint: 'https://luxurystudioweb.com/ai/api/mistralai/mistral-small-2603' },
  { pattern: 'codestral',           name: 'Codestral',             endpoint: 'https://luxurystudioweb.com/ai/api/mistralai/codestral-2508' },
  { pattern: 'devstral2',           name: 'Devstral 2',            endpoint: 'https://luxurystudioweb.com/ai/api/mistralai/devstral-medium' },
  { pattern: 'ministral314b',       name: 'Ministral 3 14B',       endpoint: 'https://luxurystudioweb.com/ai/api/mistralai/ministral-14b' },
  { pattern: 'ministral38b',        name: 'Ministral 3 8B',        endpoint: 'https://luxurystudioweb.com/ai/api/mistralai/ministral-8b' },
  { pattern: 'ministral33b',        name: 'Ministral 3 3B',        endpoint: 'https://luxurystudioweb.com/ai/api/mistralai/ministral-3b' },
  { pattern: 'bigpickle',           name: 'Big Pickle (Free)',     endpoint: 'https://luxurystudioweb.com/ai/api/stealth/big-pickle' },
  { pattern: 'sensenova68flashlite',name: 'SenseNova 6.8 Flash-Lite', endpoint: 'https://luxurystudioweb.com/ai/api/sensenova/sensenova-6.8-flash-lite' },
  { pattern: 'sensenovau15lite',    name: 'SenseNova U1.5 Lite',   endpoint: 'https://luxurystudioweb.com/ai/api/sensenova/sensenova-u1.5-lite' },
  { pattern: 'commandaplus',        name: 'Command A+',            endpoint: 'https://luxurystudioweb.com/ai/api/cohere/command-a-plus' },
  { pattern: 'northminicode',       name: 'North Mini Code',       endpoint: 'https://luxurystudioweb.com/ai/api/cohere/north-mini-code' },
  { pattern: 'commandareasoning',   name: 'Command A Reasoning',   endpoint: 'https://luxurystudioweb.com/ai/api/cohere/command-a-reasoning' },
  { pattern: 'commandavision',      name: 'Command A Vision',      endpoint: 'https://luxurystudioweb.com/ai/api/cohere/command-a-vision' },
  { pattern: 'commanda',            name: 'Command A',             endpoint: 'https://luxurystudioweb.com/ai/api/cohere/command-a' },
  { pattern: 'commandatranslate',   name: 'Command A Translate',   endpoint: 'https://luxurystudioweb.com/ai/api/cohere/command-a-translate' },
  { pattern: 'northsmalltranslate', name: 'North Small Translate', endpoint: 'https://luxurystudioweb.com/ai/api/cohere/north-small-translate' },
  { pattern: 'commandrplus',        name: 'Command R+ (08-2024)',  endpoint: 'https://luxurystudioweb.com/ai/api/cohere/command-r-plus-08-2024' },
  { pattern: 'commandr',            name: 'Command R (08-2024)',   endpoint: 'https://luxurystudioweb.com/ai/api/cohere/command-r-08-2024' },
  { pattern: 'commandr7b',          name: 'Command R7B (12-2024)', endpoint: 'https://luxurystudioweb.com/ai/api/cohere/command-r7b-12-2024' },
  { pattern: 'ayaexpanse32b',       name: 'Aya Expanse 32B',       endpoint: 'https://luxurystudioweb.com/ai/api/cohere/aya-expanse-32b' },
  { pattern: 'ayavision32b',        name: 'Aya Vision 32B',        endpoint: 'https://luxurystudioweb.com/ai/api/cohere/aya-vision-32b' },
  { pattern: 'tinyayaglobal',       name: 'Tiny Aya Global',       endpoint: 'https://luxurystudioweb.com/ai/api/cohere/tiny-aya-global' },
  { pattern: 'tinyayaearth',        name: 'Tiny Aya Earth',        endpoint: 'https://luxurystudioweb.com/ai/api/cohere/tiny-aya-earth' },
  { pattern: 'tinyayafire',         name: 'Tiny Aya Fire',         endpoint: 'https://luxurystudioweb.com/ai/api/cohere/tiny-aya-fire' },
  { pattern: 'tinyayawater',        name: 'Tiny Aya Water',        endpoint: 'https://luxurystudioweb.com/ai/api/cohere/tiny-aya-water' }
];

for (const mCfg of LUXURY_MODELS) {
  cmd({
      pattern:  mCfg.pattern,
      desc:     `Ask ${mCfg.name} AI`,
      category: 'ai',
      filename: __filename,
  }, async (conn, mek, m, { text, quotedText, reply, usage, command }) => {
      const prompt = text || quotedText;
      if (!prompt) return usage(`${command} <sawal>`);
      try {
          const out = await askModelWithFallback(() => askLuxuryAI(mCfg.endpoint, prompt), prompt, mCfg.name);
          await reply(out);
      } catch (e) {
          await reply(`❌ ${mCfg.name} aur fallback AI dono fail hue: ${e.message}`);
      }
  });
}
