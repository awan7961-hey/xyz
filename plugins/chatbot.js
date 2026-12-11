// plugins/chatbot.js — AI CHATBOT MODE
//   .chatbot on   → private chat me aane wale HAR text message ka bot AI se jawab dega (bilkul chatbot ki tarah)
//   .chatbot off  → band
//   Sirf private chat (group / status / apne bheje messages / commands par nahi chalta).
//   Is plugin ki API isi file me hai. Tez rakhne ke liye: keep-alive connection, chhoti memory, turant "typing…".
//
//   Note: bot ka mode "private" ho to doosron ke messages framework pehle hi rok deta hai — chatbot ke liye mode public rakho.

'use strict';

const axios = require('axios');
const http  = require('http');
const https = require('https');
const { cmd } = require('../cmd');

// ─── API (is plugin ki apni) ─────────────────────────────────────────────────
const API = 'https://llama.gtech-apiz.workers.dev/?apikey=Suhail&text=';
const FALLBACK_API = 'https://text.pollinations.ai/';      // upar wali band ho tab (bina key)
const TIMEOUT = 15000;
const MEMORY_TURNS = 3;                                     // pichli kitni baatein yaad rakhe (0 = bilkul nahi, sab se tez)
const MAX_INPUT = 500;                                      // lambe message ko kaat do (URL chhota = tez)
const STYLE = 'Reply like a friendly chat partner in the same language the user writes (Roman Urdu/Urdu/Hindi/English). Keep it short, natural, no markdown.';

const http_ = axios.create({
  httpAgent: new http.Agent({ keepAlive: true }), httpsAgent: new https.Agent({ keepAlive: true }),
  timeout: TIMEOUT, validateStatus: (s) => s < 500,
});

// chat → [{u, a}, …]  (RAM me, restart par saaf)
const memory = new Map();

function buildPrompt(jid, text) {
  const hist = MEMORY_TURNS ? (memory.get(jid) || []).slice(-MEMORY_TURNS) : [];
  const ctx = hist.map((t) => `User: ${t.u}\nYou: ${t.a}`).join('\n');
  return `${STYLE}\n${ctx ? ctx + '\n' : ''}User: ${text}\nYou:`;
}

const clean = (s) => String(s || '').replace(/^\s*(you|ai|assistant|bot)\s*:\s*/i, '').trim();

async function askPrimary(prompt) {
  const r = await http_.get(API + encodeURIComponent(prompt));
  const d = r.data;
  const out = d?.data?.choices?.[0]?.message?.content || d?.data?.response || d?.response || d?.result || d?.message;
  if (r.status >= 400 || !out || typeof out !== 'string') throw new Error(`API ${r.status}`);
  return out;
}

async function askFallback(prompt) {
  const r = await http_.get(FALLBACK_API + encodeURIComponent(prompt), { responseType: 'text', transformResponse: (x) => x });
  if (r.status >= 400 || !r.data) throw new Error(`fallback ${r.status}`);
  return String(r.data);
}

async function ask(jid, text) {
  const prompt = buildPrompt(jid, text.slice(0, MAX_INPUT));
  let out;
  try { out = await askPrimary(prompt); }
  catch { try { out = await askPrimary(prompt); } catch { out = await askFallback(prompt); } }   // 1 retry, phir fallback
  out = clean(out);
  if (!out) throw new Error('khali jawab');
  if (MEMORY_TURNS) {
    const h = memory.get(jid) || [];
    h.push({ u: text.slice(0, 200), a: out.slice(0, 300) });
    memory.set(jid, h.slice(-MEMORY_TURNS));
    if (memory.size > 500) memory.delete(memory.keys().next().value);
  }
  return out;
}

// ─── On / off ────────────────────────────────────────────────────────────────
cmd({
  pattern: 'chatbot', alias: ['aimode', 'aichat', 'chatai'],
  desc: 'AI chatbot mode on/off (private chat me har message ka AI jawab)', category: 'ai',
  ownerOnly: true, filename: __filename,
}, async (conn, mek, m, { args, reply, prefix, db }) => {
  const a = (args[0] || '').toLowerCase();
  if (a === 'clear' || a === 'reset') { memory.clear(); return reply('🧹 Chatbot ki yaaddasht saaf.'); }
  if (a !== 'on' && a !== 'off') {
    return reply(`🤖 *AI Chatbot*\n\n📊 Status: ${db.get('chatbot') ? 'ON ✅' : 'OFF ❌'}\n\n${prefix}chatbot on\n${prefix}chatbot off\n${prefix}chatbot clear`);
  }
  db.set('chatbot', a === 'on');
  await reply(`🤖 *AI Chatbot* ${a === 'on' ? 'ON ✅ — ab private chat ke har message ka jawab AI dega' : 'OFF ❌'}`);
});

// ─── Har message par (on: 'body') ────────────────────────────────────────────
cmd({ on: 'body', dontAddCommandList: true, filename: __filename }, async (sock, mek, m, ctx) => {
  const { db, isCmd, isGroup, jid, body, msg } = ctx;
  if (!db.get('chatbot')) return;
  if (isCmd || isGroup || msg.key.fromMe) return;                       // command / group / apna message nahi
  if (jid.endsWith('@broadcast') || jid.endsWith('@newsletter')) return;
  const text = String(body || '').trim();
  if (!text) return;

  // "typing…" turant dikhao (jawab aane tak) — fail ho to koi masla nahi
  sock.sendPresenceUpdate('composing', jid).catch(() => {});
  try {
    const answer = await ask(jid, text);
    await sock.sendMessage(jid, { text: answer });                      // seedha AI ka jawab, bina kisi sajawat ke
  } catch (err) {
    console.error('[chatbot]', err.message);                            // user ko error nahi bhejte — chatbot chup rehta hai
  } finally {
    sock.sendPresenceUpdate('paused', jid).catch(() => {});
  }
});
