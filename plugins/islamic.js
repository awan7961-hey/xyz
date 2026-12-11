// plugins/islamic.js — Islamic Zone (Quran, Surah, Juz, Ayah, Urdu & Qari Audio/Voice + Hadith Commands)

'use strict';

const axios = require('axios');
const { cmd } = require('../cmd');
const config = require('../config');

const BOT_NAME = config?.botName || '𝐀ꪝ𝛂͜η̽ 𝐌ᴅ࿐🌷';
const OWNER_NAME = config?.ownerName || '𝐙αнι∂ 𝐓є¢н𝐗';
const BOT_BRAND = `*${BOT_NAME}* | *${OWNER_NAME}*`;
const DEFAULT_QURAN_IMAGE = 'https://i.ibb.co/nMTjG4Hs/749fe6030d0ee6b42a518c2e8a0971ed.jpg';
const DEFAULT_ISLAMIC_IMAGE = 'https://images.unsplash.com/photo-1542816417-0983c9c9ad53?auto=format&fit=crop&w=1080&q=80';

const HADITH_META = {
  cdnBase: 'https://cdn.jsdelivr.net/gh/fawazahmed0/hadith-api@1',
  ummahBase: 'https://ummahapi.com/api/hadith',
  books: {
    bukhari: {
      key: 'bukhari',
      name: 'Sahih al-Bukhari',
      urduName: 'صحیح بخاری',
      maxHadith: 7563,
      editions: { urd: 'urd-bukhari', eng: 'eng-bukhari', ara: 'ara-bukhari' },
    },
    muslim: {
      key: 'muslim',
      name: 'Sahih Muslim',
      urduName: 'صحیح مسلم',
      maxHadith: 7563,
      editions: { urd: 'urd-muslim', eng: 'eng-muslim', ara: 'ara-muslim' },
    },
    abudawud: {
      key: 'abudawud',
      name: 'Sunan Abi Dawud',
      urduName: 'سنن ابی داؤد',
      maxHadith: 5274,
      editions: { urd: 'urd-abudawud', eng: 'eng-abudawud', ara: 'ara-abudawud' },
    },
    tirmidhi: {
      key: 'tirmidhi',
      name: 'Jami at-Tirmidhi',
      urduName: 'جامع ترمذی',
      maxHadith: 3956,
      editions: { urd: 'urd-tirmidhi', eng: 'eng-tirmidhi', ara: 'ara-tirmidhi' },
    },
    nasai: {
      key: 'nasai',
      name: "Sunan an-Nasa'i",
      urduName: 'سنن نسائی',
      maxHadith: 5761,
      editions: { urd: 'urd-nasai', eng: 'eng-nasai', ara: 'ara-nasai' },
    },
    ibnmajah: {
      key: 'ibnmajah',
      name: 'Sunan Ibn Majah',
      urduName: 'سنن ابن ماجہ',
      maxHadith: 4341,
      editions: { urd: 'urd-ibnmajah', eng: 'eng-ibnmajah', ara: 'ara-ibnmajah' },
    },
    malik: {
      key: 'malik',
      name: 'Muwatta Malik',
      urduName: 'موطا امام مالک',
      maxHadith: 1858,
      editions: { urd: 'urd-malik', eng: 'eng-malik', ara: 'ara-malik' },
    },
  },
};

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const getRandomInt = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;

const getIslamicContextInfo = (m, jid) => {
  const sender = m?.sender || m?.key?.participant || m?.key?.remoteJid || jid;
  return {
    contextInfo: {
      ...(sender ? { mentionedJid: [sender] } : {}),
      forwardingScore: 999,
      isForwarded: true,
      forwardedNewsletterMessageInfo: {
        newsletterJid: '120363409398296443@newsletter',
        newsletterName: BOT_NAME,
        serverMessageId: 143,
      },
    },
  };
};

const getAudioContextInfo = (m, jid) => {
  const sender = m?.sender || m?.key?.participant || m?.key?.remoteJid || jid;
  return {
    contextInfo: {
      ...(sender ? { mentionedJid: [sender] } : {}),
    },
  };
};

const sendIslamicImageCard = async (sock, from, mek, m, caption, imageUrl = DEFAULT_ISLAMIC_IMAGE) => {
  try {
    return await sock.sendMessage(
      from,
      {
        image: { url: imageUrl },
        caption,
        ...getIslamicContextInfo(m, from),
      },
      { quoted: mek }
    );
  } catch (_) {
    return await sock.sendMessage(
      from,
      {
        image: { url: DEFAULT_QURAN_IMAGE },
        caption,
        ...getIslamicContextInfo(m, from),
      },
      { quoted: mek }
    );
  }
};

// ==========================================
// QURAN HELPERS & COMMANDS
// ==========================================
const getAyahImageUrl = (surah, ayah) => {
  return `https://everyayah.com/data/images_png/${surah}_${ayah}.png`;
};

const getQuranHelpGuide = (prefix = '.') => {
  return (
    `╭━━━〔 📖 *AL-QURAN COMMANDS* 〕━━━┈⊷\n` +
    `┃\n` +
    `┃ 📌 *MAIN & TEXT COMMANDS:*\n` +
    `┃ ➥ *${prefix}quran*\n` +
    `┃ ➥ *${prefix}quranmenu*\n` +
    `┃ ➥ *${prefix}ayah 2:255*\n` +
    `┃ ➥ *${prefix}randomayah*\n` +
    `┃ ➥ *${prefix}surah 36*\n` +
    `┃ ➥ *${prefix}juz 30*\n` +
    `┃ ➥ *${prefix}quranimg 2:255*\n` +
    `┃ ➥ *${prefix}praytime Lahore*\n` +
    `┃\n` +
    `┃ 🔊 *URDU TRANSLATION COMMANDS:*\n` +
    `┃ ➥ *${prefix}quranurdu 2:255* (Text)\n` +
    `┃ ➥ *${prefix}urduaudio 2:255* (Audio)\n` +
    `┃ ➥ *${prefix}urduvoice 2:255* (Voice)\n` +
    `┃\n` +
    `┃ 🎙️ *QARI AUDIO COMMANDS:*\n` +
    `┃ ➥ *${prefix}alafasy 2:255*\n` +
    `┃ ➥ *${prefix}abdulbasit 2:255*\n` +
    `┃ ➥ *${prefix}shatri 2:255*\n` +
    `┃ ➥ *${prefix}shuraim 2:255*\n` +
    `┃ ➥ *${prefix}maher 2:255*\n` +
    `┃ ➥ *${prefix}rifai 2:255*\n` +
    `┃ ➥ *${prefix}husary 2:255*\n` +
    `┃ ➥ *${prefix}minshawi 2:255*\n` +
    `┃ ➥ *${prefix}hudhaify 2:255*\n` +
    `┃ ➥ *${prefix}budair 2:255*\n` +
    `┃\n` +
    `┃ 🎤 *QARI VOICE (PTT) COMMANDS:*\n` +
    `┃ ➥ *${prefix}alafasyvoice 2:255*\n` +
    `┃ ➥ *${prefix}abdulbasitvoice 2:255*\n` +
    `┃ ➥ *${prefix}shatrivoice 2:255*\n` +
    `┃ ➥ *${prefix}shuraimvoice 2:255*\n` +
    `┃ ➥ *${prefix}mahervoice 2:255*\n` +
    `┃ ➥ *${prefix}rifaivoice 2:255*\n` +
    `┃ ➥ *${prefix}husaryvoice 2:255*\n` +
    `┃ ➥ *${prefix}minshawivoice 2:255*\n` +
    `┃ ➥ *${prefix}hudhaifyvoice 2:255*\n` +
    `┃ ➥ *${prefix}budairvoice 2:255*\n` +
    `┃\n` +
    `╰━━━━━━━━━━━━━━━━━━━━━━━━┈⊷\n` +
    `> ${BOT_BRAND}`
  );
};

const formatAyahText = (arabic, urdu, english, surahName, surahNum, ayahNum, juz, ruku) => {
  return (
    `╭━━━〔 📖 *AL-QURAN KAREEM* 〕━━━┈⊷\n` +
    `┃\n` +
    `┃ 🟢 *Surah:* ${surahName} (${surahNum})\n` +
    `┃ 🔢 *Ayah:* ${ayahNum} | 📍 *Juz:* ${juz} | 📊 *Ruku:* ${ruku}\n` +
    `┃\n` +
    `┃ ۝ *ARABIC TEXT:*\n` +
    `┃ ${arabic}\n` +
    `┃\n` +
    `┃ 📝 *URDU TARJUMA:*\n` +
    `┃ ${urdu}\n` +
    `┃\n` +
    `┃ 🇬🇧 *ENGLISH:*\n` +
    `┃ ${english}\n` +
    `┃\n` +
    `╰━━━━━━━━━━━━━━━━━━━━━━━━┈⊷\n` +
    `📌 *Reply "1" for Arabic Tilawat Audio*\n` +
    `📌 *Reply "2" for Urdu Translation Audio*\n\n` +
    `> ${BOT_BRAND}`
  );
};

const sendQuranMediaAudio = async (sock, from, audioUrl, ptt, mek, m) => {
  try {
    await sock.sendMessage(
      from,
      {
        audio: { url: audioUrl },
        mimetype: ptt ? 'audio/ogg; codecs=opus' : 'audio/mp4',
        ptt: Boolean(ptt),
        ...getAudioContextInfo(m, from),
      },
      { quoted: mek }
    );
  } catch (e) {
    console.error('Quran audio send error:', e);
    await sock.sendMessage(
      from,
      {
        text: `❌ Audio/Voice bhejne me masla aaya. Dobara try karein.\n\n> ${BOT_BRAND}`,
        ...getAudioContextInfo(m, from),
      },
      { quoted: mek }
    );
  }
};

const runRecitationCommand = async (ctx, mek, m, edition, reciterTitle, ptt = false) => {
  const sock = ctx.sock || ctx.conn;
  const from = ctx.jid || ctx.from || m?.chat || m?.key?.remoteJid;
  const reply = ctx.reply;
  const prefix = (ctx.config && ctx.config.prefix) || config?.prefix || '.';
  const args = ctx.args || String(ctx.text || '').trim().split(/\s+/).filter(Boolean);
  const query = String(args[0] || '').trim();

  if (!query) {
    return await sendIslamicImageCard(
      sock,
      from,
      ctx.msg || mek,
      m,
      `❌ *Usage Error!*\n\nAyah (\`2:255\`) ya Surah (\`36\`) likhein *${reciterTitle}* ke liye.\n\n` +
        getQuranHelpGuide(prefix),
      DEFAULT_QURAN_IMAGE
    );
  }

  let audioUrl = '';
  try {
    if (query.includes(':')) {
      const [surah, ayah] = query.split(':');
      const apiUrl = `https://api.alquran.cloud/v1/ayah/${surah}:${ayah}/${edition}`;
      const res = await axios.get(apiUrl, { timeout: 30000 });
      if (res.data && res.data.code === 200 && res.data.data && res.data.data.audio) {
        audioUrl = res.data.data.audio;
      } else {
        return typeof reply === 'function'
          ? reply(`❌ Is Ayah ki audio *${reciterTitle}* ke liye mojood nahi hai.`)
          : null;
      }
    } else {
      const surahNum = parseInt(query, 10);
      if (isNaN(surahNum) || surahNum < 1 || surahNum > 114) {
        return typeof reply === 'function' ? reply('❌ Surah number 1 se 114 ke darmiyan hona chahiye.') : null;
      }
      audioUrl = `https://cdn.islamic.network/quran/audio-surah/128/${edition}/${surahNum}.mp3`;
    }

    await sendQuranMediaAudio(sock, from, audioUrl, ptt, ctx.msg || mek, m);
  } catch (e) {
    console.error('Recitation fetch error:', e);
    if (typeof reply === 'function') {
      reply(`❌ *${reciterTitle}* ki audio/voice fetch nahi ho saki.`);
    }
  }
};

cmd({
  pattern: 'quran',
  desc: 'Show Quran commands guide',
  category: 'islamic',
  react: '📖',
  filename: __filename,
}, async (conn, mek, m, ctx = {}) => {
  const sock = ctx.sock || conn;
  const from = ctx.jid || ctx.from || m?.chat || m?.key?.remoteJid;
  const prefix = (ctx.config && ctx.config.prefix) || config?.prefix || '.';
  await sendIslamicImageCard(sock, from, ctx.msg || mek, m, getQuranHelpGuide(prefix), DEFAULT_QURAN_IMAGE);
});

cmd({
  pattern: 'quranmenu',
  desc: 'Show all 114 Surahs list',
  category: 'islamic',
  react: '❤️',
  filename: __filename,
}, async (conn, mek, m, ctx = {}) => {
  const sock = ctx.sock || conn;
  const from = ctx.jid || ctx.from || m?.chat || m?.key?.remoteJid;
  const dec = `❤️  ⊷┈ *QURAN KAREEM SURAH MENU* ┈⊷  🤍

1. 🕌 Al-Fatiha - الفاتحہ
2. 🐄 Al-Baqarah - البقرہ
3. 🏠 Aali Imran - آل عمران
4. 👩 An-Nisa' - النساء
5. 🍽️ Al-Ma'idah - المائدہ
6. 🐪 Al-An'am - الانعام
7. ⛰️ Al-A'raf - الأعراف
8. ⚔️ Al-Anfal - الانفال
9. 🙏 At-Tawbah - التوبہ
10. 🐟 Yunus - یونس
11. 🌩️ Hud - ہود
12. 👶 Yusuf - یوسف
13. ⚡ Ar-Rad - الرعد
14. 🕊️ Ibrahim - ابراہیم
15. 🪨 Al-Hijr - الحجر
16. 🐝 An-Nahl - النحل
17. 🌙 Al-Isra' - الإسراء
18. 🕳️ Al-Kahf - الکہف
19. 🧕🏻 Maryam - مریم
20. 📜 Ta-Ha - طٰہٰ
21. 📖 Al-Anbiya' - الانبیاء
22. 🕋 Al-Hajj - الحج
23. 🙌 Al-Mu'minun - المؤمنون
24. 💡 An-Nur - النور
25. ⚖️ Al-Furqan - الفرقان
26. 🎤 Ash-Shu'ara' - الشعراء
27. 🐜 An-Naml - النمل
28. 📚 Al-Qasas - القصص
29. 🕷️ Al-Ankabut - الأنعام
30. 🏛️ Ar-Rum - الروم
31. 📖 Luqman - لقمان
32. 🙇 As-Sajda - السجدہ
33. ⚔️ Al-Ahzab - الاحزاب
34. 🌸 Saba' - سبا
35. 🛠️ Fatir - فاطر
36. 📖 Ya-Sin - یس
37. 🛡️ As-Saffat - الصافات
38. 🅱️ Sad - صاد
39. 🪖 Az-Zumar - الزمر
40. 🤲 Ghafir - غافر
41. 📜 Fussilat - فصلت
42. 🗣️ Ash-Shura - الشوری
43. 💰 Az-Zukhruf - الزخرف
44. 💨 Ad-Dukhan - الدخان
45. 🐊 Al-Jathiyah - الجاثیہ
46. 🌪️ Al-Ahqaf - الأحقاف
47. 🕋 Muhammad - محمد
48. 🏆 Al-Fath - الفتح
49. 🏠 Al-Hujurat - الحجرات
50. 🔤 Qaf - قاف
51. 🌬️ Adh-Dhariyat - الذاریات
52. ⛰️ At-Tur - الطور
53. 🌟 An-Najm - النجم
54. 🌙 Al-Qamar - القمر
55. 💖 Ar-Rahman - الرحمن
56. 🌌 Al-Waqi'a - الواقعہ
57. 🔩 Al-Hadid - الحدید
58. 👩‍⚖️ Al-Mujadila - المجادلہ
59. 🏴 Al-Hashr - الحشر
60. 🔍 Al-Mumtahanah - الممتحنہ
61. 📊 As-Saff - الصف
62. 🕌 Al-Jumu'ah - الجمعة
63. 🤥 Al-Munafiqun - المنافقون
64. 🌪️ At-Taghabun - التغابن
65. 💔 At-Talaq - الطلاق
66. 🚫 At-Tahrim - التحریم
67. 👑 Al-Mulk - المُلك
68. 🖋️ Al-Qalam - القلم
69. 🔍 Al-Haqqah - الحقہ
70. ⬆️ Al-Ma'arij - المعارج
71. 🌊 Nuh - نوح
72. 👻 Al-Jinn - الجن
73. 🕵️‍♂️ Al-Muzzammil - المزمل
74. 🧕 Al-Muddathir - المُدثر
75. 🌅 Al-Qari'ah - القارعة
76. 🧑‍🤝‍🧑 Al-Insan - الانسان
77. ✉️ Al-Mursalat - المُرسلات
78. 📣 An-Naba' - النبأ
79. 🪤 An-Nazi'at - النازعات
80. 😠 Abasa - عبس
81. 💥 At-Takwir - التكوير
82. 💔 Al-Infitar - الانفطار
83. ⚖️ Al-Mutaffifin - المطففين
84. 🌀 Al-Inshiqaq - الانشقاق
85. 🌌 Al-Buruj - البروج
86. 🌠 At-Tariq - الطارق
87. 🌍 Al-Ala - الأعلى
88. 🌊 Al-Ghashiyah - الغاشیہ
89. 🌅 Al-Fajr - الفجر
90. 🏙️ Al-Balad - البلد
91. ☀️ Ash-Shams - الشمس
92. 🌜 Al-Lail - اللیل
93. 🌅 Ad-Duha - الضحی
94. 📖 As-Sharh - الشرح
95. 🍈 At-Tin - التین
96. 💧 Al-Alaq - العلق
97. ⚡ Al-Qadr - القدر
98. 📜 Al-Bayyinah - البینة
99. 🌍 Az-Zalzalah - الزلزلة
100. 🐎 Al-Adiyat - العادیات
101. ⚡ Al-Qari'ah - القارعة
102. 💰 At-Takathur - التکاثر
103. ⏳ Al-Asr - العصر
104. 😠 Al-Humazah - الہمزہ
105. 🐘 Al-Fil - الفیل
106. 🕌 Quraysh - قریش
107. 🤲 Al-Ma'un - الماعون
108. 🍇 Al-Kawthar - الکوثر
109. ❌ Al-Kafirun - الکافرون
110. 🛡️ An-Nasr - النصر
111. 🔥 Al-Lahab - اللہب
112. ❤️ Al-Ikhlas - الإخلاص
113. 🌅 Al-Falaq - الفلق
114. 🌐 An-Nas - الناس

> ${BOT_BRAND}`;

  await sendIslamicImageCard(sock, from, ctx.msg || mek, m, dec, DEFAULT_QURAN_IMAGE);
});

cmd({
  pattern: 'ayah',
  desc: 'Fetch specific Ayah with Arabic, Urdu & English',
  category: 'islamic',
  react: '📑',
  filename: __filename,
}, async (conn, mek, m, ctx = {}) => {
  const sock = ctx.sock || conn;
  const from = ctx.jid || ctx.from || m?.chat || m?.key?.remoteJid;
  const args = ctx.args || String(ctx.text || '').trim().split(/\s+/).filter(Boolean);
  const reply = ctx.reply;
  const prefix = (ctx.config && ctx.config.prefix) || config?.prefix || '.';

  if (!args[0] || !args[0].includes(':')) {
    return await sendIslamicImageCard(
      sock,
      from,
      ctx.msg || mek,
      m,
      `❌ Example: \`${prefix}ayah 2:255\`\n\n` + getQuranHelpGuide(prefix),
      DEFAULT_QURAN_IMAGE
    );
  }

  try {
    const [surah, ayah] = args[0].split(':');
    const res = await axios.get(
      `https://api.alquran.cloud/v1/ayah/${surah}:${ayah}/editions/quran-uthmani,ur.jalandhry,en.sahih`,
      { timeout: 30000 }
    );
    if (!res.data || res.data.code !== 200) {
      return typeof reply === 'function' ? reply('❌ Ayah nahi mili.') : null;
    }

    const d = res.data.data;
    const text = formatAyahText(
      d[0].text,
      d[1].text,
      d[2].text,
      `${d[0].surah.name} (${d[0].surah.englishName})`,
      surah,
      ayah,
      d[0].juz,
      d[0].ruku
    );

    const sentMsg = await sendIslamicImageCard(
      sock,
      from,
      ctx.msg || mek,
      m,
      text,
      getAyahImageUrl(surah, ayah)
    );

    if (sentMsg?.key?.id) {
      global.quranAudioMap = global.quranAudioMap || {};
      global.quranAudioMap[sentMsg.key.id] = { surah, ayah };
    }
  } catch (e) {
    if (typeof reply === 'function') reply('❌ Ayah fetch karne me masla aaya.');
  }
});

cmd({
  pattern: 'randomayah',
  desc: 'Fetch a random Quran Ayah',
  category: 'islamic',
  react: '🎲',
  filename: __filename,
}, async (conn, mek, m, ctx = {}) => {
  const sock = ctx.sock || conn;
  const from = ctx.jid || ctx.from || m?.chat || m?.key?.remoteJid;
  const reply = ctx.reply;

  try {
    const randomNum = Math.floor(Math.random() * 6236) + 1;
    const res = await axios.get(
      `https://api.alquran.cloud/v1/ayah/${randomNum}/editions/quran-uthmani,ur.jalandhry,en.sahih`,
      { timeout: 30000 }
    );
    if (!res.data || res.data.code !== 200) {
      return typeof reply === 'function' ? reply('❌ Random Ayah nahi mili.') : null;
    }

    const d = res.data.data;
    const surah = d[0].surah.number;
    const ayah = d[0].numberInSurah;
    const text = formatAyahText(
      d[0].text,
      d[1].text,
      d[2].text,
      `${d[0].surah.name} (${d[0].surah.englishName})`,
      surah,
      ayah,
      d[0].juz,
      d[0].ruku
    );

    const sentMsg = await sendIslamicImageCard(
      sock,
      from,
      ctx.msg || mek,
      m,
      text,
      getAyahImageUrl(surah, ayah)
    );

    if (sentMsg?.key?.id) {
      global.quranAudioMap = global.quranAudioMap || {};
      global.quranAudioMap[sentMsg.key.id] = { surah, ayah };
    }
  } catch (e) {
    if (typeof reply === 'function') reply('❌ Random Ayah fetch karne me masla aaya.');
  }
});

cmd({
  pattern: 'surah',
  desc: 'Fetch full Surah with Arabic & Urdu translation',
  category: 'islamic',
  react: '📜',
  filename: __filename,
}, async (conn, mek, m, ctx = {}) => {
  const sock = ctx.sock || conn;
  const from = ctx.jid || ctx.from || m?.chat || m?.key?.remoteJid;
  const reply = ctx.reply;
  const prefix = (ctx.config && ctx.config.prefix) || config?.prefix || '.';
  const rawInput = String(ctx.text || (ctx.args && ctx.args.join(' ')) || '').trim();

  if (!rawInput) {
    return typeof reply === 'function' ? reply(`❌ Example: ${prefix}surah 36 ya ${prefix}surah yasin`) : null;
  }

  try {
    let surahNum = parseInt(rawInput, 10);
    if (!surahNum) {
      const { data: listRes } = await axios.get('https://api.alquran.cloud/v1/surah', { timeout: 30000 });
      const key = norm(rawInput);
      const found = (listRes?.data || []).find(
        (s) => norm(s.englishName).includes(key) || norm(s.englishName) === key
      );
      if (!found) {
        return typeof reply === 'function' ? reply('❌ Surah nahi mili. Number (1-114) ya naam likhein.') : null;
      }
      surahNum = found.number;
    }

    if (surahNum < 1 || surahNum > 114) {
      return typeof reply === 'function' ? reply('❌ Surah number 1 se 114 ke darmiyan hona chahiye.') : null;
    }

    const res = await axios.get(
      `https://api.alquran.cloud/v1/surah/${surahNum}/editions/quran-uthmani,ur.jalandhry`,
      { timeout: 30000 }
    );
    if (!res.data || res.data.code !== 200) {
      return typeof reply === 'function' ? reply('❌ Surah data nahi mila.') : null;
    }

    const arAyahs = res.data.data[0].ayahs;
    const urAyahs = res.data.data[1].ayahs;
    const surahName = `${res.data.data[0].name} (${res.data.data[0].englishName})`;

    let output = `╭━━━〔 📖 *${surahName.toUpperCase()}* 〕━━━┈⊷\n┃\n`;
    for (let i = 0; i < arAyahs.length; i++) {
      output += `┃ ۝ *AYAH ${arAyahs[i].numberInSurah}*\n┃ ${arAyahs[i].text}\n┃ 📝 *Urdu:* ${urAyahs[i].text}\n┃\n`;
      if (output.length > 3500) {
        output += `╰━━━━━━━━━━━━━━━━━━━━━━━━┈⊷\n> ${BOT_BRAND}`;
        await sock.sendMessage(
          from,
          { text: output, ...getIslamicContextInfo(m, from) },
          { quoted: ctx.msg || mek }
        );
        output = `╭━━━〔 📖 *${surahName.toUpperCase()} (Contd.)* 〕━━━┈⊷\n┃\n`;
      }
    }

    output += `╰━━━━━━━━━━━━━━━━━━━━━━━━┈⊷\n> ${BOT_BRAND}`;
    await sock.sendMessage(
      from,
      { text: output, ...getIslamicContextInfo(m, from) },
      { quoted: ctx.msg || mek }
    );
  } catch (e) {
    if (typeof reply === 'function') reply('❌ Surah fetch karne me masla aaya.');
  }
});

cmd({
  pattern: 'juz',
  desc: 'Fetch full Juz / Parah text with Urdu translation',
  category: 'islamic',
  react: '📚',
  filename: __filename,
}, async (conn, mek, m, ctx = {}) => {
  const sock = ctx.sock || conn;
  const from = ctx.jid || ctx.from || m?.chat || m?.key?.remoteJid;
  const args = ctx.args || String(ctx.text || '').trim().split(/\s+/).filter(Boolean);
  const reply = ctx.reply;
  const prefix = (ctx.config && ctx.config.prefix) || config?.prefix || '.';

  if (!args[0]) {
    return typeof reply === 'function' ? reply(`❌ Example: ${prefix}juz 30`) : null;
  }

  try {
    const juzNum = parseInt(args[0], 10);
    if (!juzNum || juzNum < 1 || juzNum > 30) {
      return typeof reply === 'function' ? reply('❌ Juz number 1 se 30 ke darmiyan hona chahiye.') : null;
    }

    const res = await axios.get(
      `https://api.alquran.cloud/v1/juz/${juzNum}/editions/quran-uthmani,ur.jalandhry`,
      { timeout: 30000 }
    );
    if (!res.data || res.data.code !== 200) {
      return typeof reply === 'function' ? reply('❌ Juz data nahi mila.') : null;
    }

    const arAyahs = res.data.data[0].ayahs;
    const urAyahs = res.data.data[1].ayahs;

    let output = `╭━━━〔 📖 *JUZ / PARAH ${juzNum}* 〕━━━┈⊷\n┃\n`;
    for (let i = 0; i < arAyahs.length; i++) {
      output += `┃ ۝ *[${arAyahs[i].surah.name} : ${arAyahs[i].numberInSurah}]*\n┃ ${arAyahs[i].text}\n┃ 📝 *Urdu:* ${urAyahs[i].text}\n┃\n`;
      if (output.length > 3500) {
        output += `╰━━━━━━━━━━━━━━━━━━━━━━━━┈⊷\n> ${BOT_BRAND}`;
        await sock.sendMessage(
          from,
          { text: output, ...getIslamicContextInfo(m, from) },
          { quoted: ctx.msg || mek }
        );
        output = `╭━━━〔 📖 *JUZ / PARAH ${juzNum} (Contd.)* 〕━━━┈⊷\n┃\n`;
      }
    }

    output += `╰━━━━━━━━━━━━━━━━━━━━━━━━┈⊷\n> ${BOT_BRAND}`;
    await sock.sendMessage(
      from,
      { text: output, ...getIslamicContextInfo(m, from) },
      { quoted: ctx.msg || mek }
    );
  } catch (e) {
    if (typeof reply === 'function') reply('❌ Juz fetch karne me masla aaya.');
  }
});

cmd({
  pattern: 'quranimg',
  desc: 'Fetch specific Ayah PNG image',
  category: 'islamic',
  react: '🖼️',
  filename: __filename,
}, async (conn, mek, m, ctx = {}) => {
  const sock = ctx.sock || conn;
  const from = ctx.jid || ctx.from || m?.chat || m?.key?.remoteJid;
  const args = ctx.args || String(ctx.text || '').trim().split(/\s+/).filter(Boolean);
  const prefix = (ctx.config && ctx.config.prefix) || config?.prefix || '.';

  if (!args[0] || !args[0].includes(':')) {
    return typeof ctx.reply === 'function' ? ctx.reply(`❌ Example: ${prefix}quranimg 2:255`) : null;
  }

  const [surah, ayah] = args[0].split(':');
  await sendIslamicImageCard(
    sock,
    from,
    ctx.msg || mek,
    m,
    `📖 *Ayah Image (${surah}:${ayah})*\n\n> ${BOT_BRAND}`,
    getAyahImageUrl(surah, ayah)
  );
});

cmd({
  pattern: 'quranurdu',
  desc: 'Fetch Ayah or Surah Urdu translation text',
  category: 'islamic',
  react: '📝',
  filename: __filename,
}, async (conn, mek, m, ctx = {}) => {
  const sock = ctx.sock || conn;
  const from = ctx.jid || ctx.from || m?.chat || m?.key?.remoteJid;
  const args = ctx.args || String(ctx.text || '').trim().split(/\s+/).filter(Boolean);
  const reply = ctx.reply;
  const prefix = (ctx.config && ctx.config.prefix) || config?.prefix || '.';
  const query = String(args[0] || '').trim();

  if (!query) {
    return typeof reply === 'function' ? reply(`❌ Example: ${prefix}quranurdu 2:255 ya ${prefix}quranurdu 36`) : null;
  }

  try {
    if (query.includes(':')) {
      const [surah, ayah] = query.split(':');
      const res = await axios.get(
        `https://api.alquran.cloud/v1/ayah/${surah}:${ayah}/editions/quran-uthmani,ur.jalandhry`,
        { timeout: 30000 }
      );
      if (!res.data || res.data.code !== 200) {
        return typeof reply === 'function' ? reply('❌ Urdu tarjuma nahi mila.') : null;
      }
      const [ar, ur] = res.data.data;
      await sendIslamicImageCard(
        sock,
        from,
        ctx.msg || mek,
        m,
        `📖 *${ar.surah.englishName} (${surah}:${ayah})*\n\n` +
          `${ar.text}\n\n` +
          `🇵🇰 *Urdu Tarjuma:*\n${ur.text}\n\n> ${BOT_BRAND}`,
        DEFAULT_QURAN_IMAGE
      );
    } else {
      const surahNum = parseInt(query, 10);
      if (!surahNum || surahNum < 1 || surahNum > 114) {
        return typeof reply === 'function' ? reply('❌ Surah number 1 se 114 ke darmiyan hona chahiye.') : null;
      }
      const res = await axios.get(`https://api.alquran.cloud/v1/surah/${surahNum}/ur.jalandhry`, {
        timeout: 30000,
      });
      if (!res.data || res.data.code !== 200) {
        return typeof reply === 'function' ? reply('❌ Surah Urdu tarjuma nahi mila.') : null;
      }
      const s = res.data.data;
      let text = `🇵🇰 *URDU TARJUMA — ${s.englishName.toUpperCase()} (${s.number})*\n\n`;
      for (const a of s.ayahs) {
        text += `${a.numberInSurah}. ${a.text}\n`;
        if (text.length > 3500) {
          await sock.sendMessage(
            from,
            { text: `${text}\n> ${BOT_BRAND}`, ...getIslamicContextInfo(m, from) },
            { quoted: ctx.msg || mek }
          );
          text = '';
        }
      }
      if (text.trim()) {
        await sock.sendMessage(
          from,
          { text: `${text}\n> ${BOT_BRAND}`, ...getIslamicContextInfo(m, from) },
          { quoted: ctx.msg || mek }
        );
      }
    }
  } catch (e) {
    if (typeof reply === 'function') reply('❌ Urdu tarjuma fetch karne me masla aaya.');
  }
});

cmd({
  pattern: 'praytime',
  desc: 'Check prayer timings for a city',
  category: 'islamic',
  filename: __filename,
}, async (conn, mek, m, ctx = {}) => {
  const sock = ctx.sock || conn;
  const from = ctx.jid || ctx.from || m?.chat || m?.key?.remoteJid;
  const cfg = ctx.config || config || {};
  const text = String(ctx.text || (ctx.args && ctx.args.join(' ')) || '').trim();
  const reply = ctx.reply;

  let address = text || cfg.prayerDefault || 'Lahore, Pakistan';
  if (text && !text.includes(',')) address = `${text}, Pakistan`;

  try {
    const { data } = await axios.get('https://api.aladhan.com/v1/timingsByAddress', {
      params: { address, method: cfg.prayerMethod, school: cfg.prayerSchool },
      timeout: 30000,
    });

    const t = data.data.timings;
    const h = data.data.date.hijri;
    const g = data.data.date.readable;

    const msgText =
      `🕌 *Namaz Timings*\n📍 ${address}\n\n` +
      `📅 ${g}\n🌙 ${h.day} ${h.month.en} ${h.year} AH\n\n` +
      `🌅 Fajr     : ${t.Fajr}\n` +
      `☀️ Sunrise  : ${t.Sunrise}\n` +
      `🕛 Dhuhr    : ${t.Dhuhr}\n` +
      `🌤️ Asr      : ${t.Asr}\n` +
      `🌇 Maghrib  : ${t.Maghrib}\n` +
      `🌙 Isha     : ${t.Isha}\n\n` +
      `> ${BOT_BRAND}`;

    if (typeof reply === 'function') {
      await reply(msgText);
    } else if (sock && from) {
      await sock.sendMessage(from, { text: msgText }, { quoted: ctx.msg || mek });
    }
  } catch (e) {
    if (typeof reply === 'function') reply('❌ Namaz timings fetch nahi ho sakein.');
  }
});

// ==========================================
// SEPARATE URDU & QARI AUDIO / VOICE COMMANDS
// ==========================================
cmd({
  pattern: 'urduaudio',
  desc: 'Urdu translation audio',
  category: 'islamic',
  react: '🔊',
  filename: __filename,
}, async (conn, mek, m, ctx = {}) => {
  await runRecitationCommand({ ...ctx, conn }, mek, m, 'ur.khan', 'Urdu Audio Translation', false);
});

cmd({
  pattern: 'urduvoice',
  desc: 'Urdu translation voice note',
  category: 'islamic',
  react: '🎤',
  filename: __filename,
}, async (conn, mek, m, ctx = {}) => {
  await runRecitationCommand({ ...ctx, conn }, mek, m, 'ur.khan', 'Urdu Voice Translation', true);
});

const QARIS = [
  { cmdName: 'alafasy', voiceName: 'alafasyvoice', edition: 'ar.alafasy', title: 'Mishary Alafasy' },
  { cmdName: 'abdulbasit', voiceName: 'abdulbasitvoice', edition: 'ar.abdulbasitmurattal', title: 'Abdul Basit' },
  { cmdName: 'shatri', voiceName: 'shatrivoice', edition: 'ar.shaatree', title: 'Abu Bakr Al-Shatri' },
  { cmdName: 'shuraim', voiceName: 'shuraimvoice', edition: 'ar.saoodshuraym', title: 'Saud Al-Shuraim' },
  { cmdName: 'maher', voiceName: 'mahervoice', edition: 'ar.mahermuaiqly', title: 'Maher Al-Muaiqly' },
  { cmdName: 'rifai', voiceName: 'rifaivoice', edition: 'ar.haniarrifai', title: 'Hani Ar-Rifai' },
  { cmdName: 'husary', voiceName: 'husaryvoice', edition: 'ar.husary', title: 'Mahmoud Khalil Al-Husary' },
  { cmdName: 'minshawi', voiceName: 'minshawivoice', edition: 'ar.minshawi', title: 'Mohamed Siddiq Al-Minshawi' },
  { cmdName: 'hudhaify', voiceName: 'hudhaifyvoice', edition: 'ar.hudhaify', title: 'Ali Al-Hudhaify' },
  { cmdName: 'budair', voiceName: 'budairvoice', edition: 'ar.salahbudair', title: 'Salah Al-Budair' },
];

for (const qari of QARIS) {
  cmd({
    pattern: qari.cmdName,
    desc: `${qari.title} recitation audio`,
    category: 'islamic',
    react: '🎙️',
    filename: __filename,
  }, async (conn, mek, m, ctx = {}) => {
    await runRecitationCommand({ ...ctx, conn }, mek, m, qari.edition, qari.title, false);
  });

  cmd({
    pattern: qari.voiceName,
    desc: `${qari.title} recitation voice note`,
    category: 'islamic',
    react: '🎤',
    filename: __filename,
  }, async (conn, mek, m, ctx = {}) => {
    await runRecitationCommand({ ...ctx, conn }, mek, m, qari.edition, qari.title, true);
  });
}

// ==========================================
// HADITH HELPERS & COMMANDS (NO CANVA, SAME IMAGE + TEXT STYLE)
// ==========================================
function buildHadithUrl(bookKey, langCode, number) {
  const book = HADITH_META.books[bookKey];
  if (!book) return null;
  const edition = book.editions[langCode] || book.editions.urd;
  return `${HADITH_META.cdnBase}/editions/${edition}/${number}.json`;
}

async function fetchSingleHadithEdition(url) {
  try {
    const res = await axios.get(url, { timeout: 12000 });
    const list = res.data?.hadiths;
    if (!Array.isArray(list) || list.length === 0) return null;
    const item = list[0];
    return {
      number: item.hadithnumber || null,
      text: item.text || '',
      grades: Array.isArray(item.grades) ? item.grades.map((g) => g.grade).filter(Boolean) : [],
    };
  } catch (_) {
    return null;
  }
}

async function getHadithData({ bookKey = 'bukhari', lang = 'all', number = null }) {
  const book = HADITH_META.books[bookKey] || HADITH_META.books.bukhari;
  const hadithNum =
    number && Number(number) > 0
      ? Math.min(Number(number), book.maxHadith)
      : getRandomInt(1, book.maxHadith);

  const result = {
    book,
    number: hadithNum,
    urd: null,
    eng: null,
    ara: null,
    grade: 'Sahih / Authentic',
  };

  if (lang === 'all') {
    const [urdData, engData, araData] = await Promise.all([
      fetchSingleHadithEdition(buildHadithUrl(book.key, 'urd', hadithNum)),
      fetchSingleHadithEdition(buildHadithUrl(book.key, 'eng', hadithNum)),
      fetchSingleHadithEdition(buildHadithUrl(book.key, 'ara', hadithNum)),
    ]);
    result.urd = urdData;
    result.eng = engData;
    result.ara = araData;
  } else {
    result[lang] = await fetchSingleHadithEdition(buildHadithUrl(book.key, lang, hadithNum));
  }

  const foundGrades = [
    ...(result.urd?.grades || []),
    ...(result.eng?.grades || []),
    ...(result.ara?.grades || []),
  ];
  if (foundGrades.length > 0) {
    result.grade = foundGrades.join(', ');
  }

  return result;
}

async function searchHadithTopic(queryText) {
  const res = await axios.get(`${HADITH_META.ummahBase}/search`, {
    params: { q: queryText },
    timeout: 12000,
  });
  const items = Array.isArray(res.data?.data) ? res.data.data : Array.isArray(res.data) ? res.data : [];
  return items.slice(0, 3);
}

function formatHadithDetails(data, mode = 'all') {
  const lines = [
    `╭━━━〔 🕌 *HADITH SHARIF* 〕━━━┈⊷`,
    `┃`,
    `┃ 📖 *Book:* ${data.book.name} (${data.book.urduName})`,
    `┃ 🔢 *Hadith No:* ${data.number}`,
    `┃ ✅ *Grade/Status:* ${data.grade}`,
    `┃`,
  ];

  if ((mode === 'all' || mode === 'ara') && data.ara?.text) {
    lines.push(`┃ ۝ *ARABIC:*`, `┃ ${data.ara.text.trim()}`, `┃`);
  }
  if ((mode === 'all' || mode === 'urd') && data.urd?.text) {
    lines.push(`┃ 📝 *URDU TARJUMA:*`, `┃ ${data.urd.text.trim()}`, `┃`);
  }
  if ((mode === 'all' || mode === 'eng') && data.eng?.text) {
    lines.push(`┃ 🇬🇧 *ENGLISH:*`, `┃ ${data.eng.text.trim()}`, `┃`);
  }

  if (mode !== 'all' && !data[mode]?.text) {
    lines.push(`┃ ⚠️ Is number (${data.number}) par ${mode.toUpperCase()} text nahi mila.`, `┃`);
  }

  lines.push(`╰━━━━━━━━━━━━━━━━━━━━━━━━┈⊷`);
  lines.push(`> ${BOT_BRAND}`);
  return lines.join('\n');
}

function formatBooksInfo(prefix = '.') {
  const lines = [`╭━━━〔 📚 *HADITH BOOKS INFO* 〕━━━┈⊷`, `┃`];
  Object.values(HADITH_META.books).forEach((b, idx) => {
    lines.push(
      `┃ ${idx + 1}. *${b.name}* (${b.urduName})`,
      `┃    ➥ Cmd: *${prefix}${b.key}* | Max: *${b.maxHadith}*`,
      `┃    ➥ Langs: *Urdu, English, Arabic*`,
      `┃`
    );
  });
  lines.push(`╰━━━━━━━━━━━━━━━━━━━━━━━━┈⊷`);
  lines.push(`> ${BOT_BRAND}`);
  return lines.join('\n');
}

function formatHadithMenu(prefix = '.') {
  return [
    `╭━━━〔 🕌 *HADITH COMMANDS GUIDE* 〕━━━┈⊷`,
    `┃`,
    `┃ 📌 *MENU & INFO:*`,
    `┃ ➥ *${prefix}hadith*`,
    `┃ ➥ *${prefix}hadithinfo*`,
    `┃ ➥ *${prefix}bookinfo bukhari*`,
    `┃`,
    `┃ 📖 *BOOKS RANDOM HADITH:*`,
    `┃ ➥ *${prefix}bukhari*`,
    `┃ ➥ *${prefix}muslim*`,
    `┃ ➥ *${prefix}abudawud*`,
    `┃ ➥ *${prefix}tirmidhi*`,
    `┃ ➥ *${prefix}nasai*`,
    `┃ ➥ *${prefix}ibnmajah*`,
    `┃ ➥ *${prefix}malik*`,
    `┃`,
    `┃ 🌍 *LANGUAGE HADITH:*`,
    `┃ ➥ *${prefix}urduhadith bukhari 1*`,
    `┃ ➥ *${prefix}englishhadith bukhari 1*`,
    `┃ ➥ *${prefix}arabichadith bukhari 1*`,
    `┃`,
    `┃ 🔢 *NUMBER, RANDOM & SEARCH:*`,
    `┃ ➥ *${prefix}randomhadith muslim*`,
    `┃ ➥ *${prefix}hadithno bukhari 1*`,
    `┃ ➥ *${prefix}hadithsearch prayer*`,
    `┃`,
    `╰━━━━━━━━━━━━━━━━━━━━━━━━┈⊷`,
    `> ${BOT_BRAND}`,
  ].join('\n');
}

cmd({
  pattern: 'hadith',
  desc: 'Show Hadith commands guide',
  category: 'islamic',
  react: '🕌',
  filename: __filename,
}, async (conn, mek, m, ctx = {}) => {
  const sock = ctx.sock || conn;
  const from = ctx.jid || ctx.from || m?.chat || m?.key?.remoteJid;
  const prefix = (ctx.config && ctx.config.prefix) || config?.prefix || '.';
  await sendIslamicImageCard(sock, from, ctx.msg || mek, m, formatHadithMenu(prefix), DEFAULT_ISLAMIC_IMAGE);
});

cmd({
  pattern: 'hadithinfo',
  desc: 'Show all Hadith books details and availability',
  category: 'islamic',
  react: '📚',
  filename: __filename,
}, async (conn, mek, m, ctx = {}) => {
  const sock = ctx.sock || conn;
  const from = ctx.jid || ctx.from || m?.chat || m?.key?.remoteJid;
  const prefix = (ctx.config && ctx.config.prefix) || config?.prefix || '.';
  await sendIslamicImageCard(sock, from, ctx.msg || mek, m, formatBooksInfo(prefix), DEFAULT_ISLAMIC_IMAGE);
});

cmd({
  pattern: 'bookinfo',
  desc: 'Show single Hadith book details',
  category: 'islamic',
  react: '📘',
  filename: __filename,
}, async (conn, mek, m, ctx = {}) => {
  const sock = ctx.sock || conn;
  const from = ctx.jid || ctx.from || m?.chat || m?.key?.remoteJid;
  const args = ctx.args || String(ctx.text || '').trim().split(/\s+/).filter(Boolean);
  const prefix = (ctx.config && ctx.config.prefix) || config?.prefix || '.';
  const bookKeys = Object.keys(HADITH_META.books);
  const targetKey = String(args[0] || 'bukhari').toLowerCase();
  const book = HADITH_META.books[targetKey];

  if (!book) {
    return typeof ctx.reply === 'function'
      ? ctx.reply(`❌ Book nahi mili. Available books: ${bookKeys.join(', ')}`)
      : null;
  }

  const infoText = [
    `╭━━━〔 📘 *BOOK DETAIL* 〕━━━┈⊷`,
    `┃`,
    `┃ 📖 *English Name:* ${book.name}`,
    `┃ 🕌 *Urdu Name:* ${book.urduName}`,
    `┃ ⌨️ *Command:* *${prefix}${book.key}*`,
    `┃ 🔢 *Total Hadiths:* ${book.maxHadith}`,
    `┃ 🌍 *Languages:* Urdu, English, Arabic`,
    `┃`,
    `╰━━━━━━━━━━━━━━━━━━━━━━━━┈⊷`,
    `> ${BOT_BRAND}`,
  ].join('\n');

  await sendIslamicImageCard(sock, from, ctx.msg || mek, m, infoText, DEFAULT_ISLAMIC_IMAGE);
});

for (const bookKey of Object.keys(HADITH_META.books)) {
  const bookObj = HADITH_META.books[bookKey];
  cmd({
    pattern: bookKey,
    desc: `Fetch ${bookObj.name} hadith`,
    category: 'islamic',
    react: '📖',
    filename: __filename,
  }, async (conn, mek, m, ctx = {}) => {
    const sock = ctx.sock || conn;
    const from = ctx.jid || ctx.from || m?.chat || m?.key?.remoteJid;
    const args = ctx.args || String(ctx.text || '').trim().split(/\s+/).filter(Boolean);
    try {
      const specificNum = args[0] && !isNaN(Number(args[0])) ? Number(args[0]) : null;
      const data = await getHadithData({ bookKey, lang: 'all', number: specificNum });
      await sendIslamicImageCard(sock, from, ctx.msg || mek, m, formatHadithDetails(data, 'all'), DEFAULT_ISLAMIC_IMAGE);
    } catch (e) {
      if (typeof ctx.reply === 'function') ctx.reply('❌ Hadith fetch karne me masla aaya.');
    }
  });
}

cmd({
  pattern: 'urduhadith',
  desc: 'Fetch Hadith with Urdu translation',
  category: 'islamic',
  react: '🇵🇰',
  filename: __filename,
}, async (conn, mek, m, ctx = {}) => {
  const sock = ctx.sock || conn;
  const from = ctx.jid || ctx.from || m?.chat || m?.key?.remoteJid;
  const args = ctx.args || String(ctx.text || '').trim().split(/\s+/).filter(Boolean);
  const bookKey = HADITH_META.books[String(args[0] || '').toLowerCase()] ? String(args[0]).toLowerCase() : 'bukhari';
  const numArg = args.find((a) => !isNaN(Number(a)));
  const data = await getHadithData({ bookKey, lang: 'urd', number: numArg ? Number(numArg) : null });
  await sendIslamicImageCard(sock, from, ctx.msg || mek, m, formatHadithDetails(data, 'urd'), DEFAULT_ISLAMIC_IMAGE);
});

cmd({
  pattern: 'englishhadith',
  desc: 'Fetch Hadith in English',
  category: 'islamic',
  react: '🇬🇧',
  filename: __filename,
}, async (conn, mek, m, ctx = {}) => {
  const sock = ctx.sock || conn;
  const from = ctx.jid || ctx.from || m?.chat || m?.key?.remoteJid;
  const args = ctx.args || String(ctx.text || '').trim().split(/\s+/).filter(Boolean);
  const bookKey = HADITH_META.books[String(args[0] || '').toLowerCase()] ? String(args[0]).toLowerCase() : 'bukhari';
  const numArg = args.find((a) => !isNaN(Number(a)));
  const data = await getHadithData({ bookKey, lang: 'eng', number: numArg ? Number(numArg) : null });
  await sendIslamicImageCard(sock, from, ctx.msg || mek, m, formatHadithDetails(data, 'eng'), DEFAULT_ISLAMIC_IMAGE);
});

cmd({
  pattern: 'arabichadith',
  desc: 'Fetch Hadith in Arabic',
  category: 'islamic',
  react: '🇸🇦',
  filename: __filename,
}, async (conn, mek, m, ctx = {}) => {
  const sock = ctx.sock || conn;
  const from = ctx.jid || ctx.from || m?.chat || m?.key?.remoteJid;
  const args = ctx.args || String(ctx.text || '').trim().split(/\s+/).filter(Boolean);
  const bookKey = HADITH_META.books[String(args[0] || '').toLowerCase()] ? String(args[0]).toLowerCase() : 'bukhari';
  const numArg = args.find((a) => !isNaN(Number(a)));
  const data = await getHadithData({ bookKey, lang: 'ara', number: numArg ? Number(numArg) : null });
  await sendIslamicImageCard(sock, from, ctx.msg || mek, m, formatHadithDetails(data, 'ara'), DEFAULT_ISLAMIC_IMAGE);
});

cmd({
  pattern: 'randomhadith',
  desc: 'Fetch a random Hadith from any book',
  category: 'islamic',
  react: '🎲',
  filename: __filename,
}, async (conn, mek, m, ctx = {}) => {
  const sock = ctx.sock || conn;
  const from = ctx.jid || ctx.from || m?.chat || m?.key?.remoteJid;
  const args = ctx.args || String(ctx.text || '').trim().split(/\s+/).filter(Boolean);
  const bookKeys = Object.keys(HADITH_META.books);
  const bookKey = HADITH_META.books[String(args[0] || '').toLowerCase()]
    ? String(args[0]).toLowerCase()
    : bookKeys[getRandomInt(0, bookKeys.length - 1)];
  const data = await getHadithData({ bookKey, lang: 'all', number: null });
  await sendIslamicImageCard(sock, from, ctx.msg || mek, m, formatHadithDetails(data, 'all'), DEFAULT_ISLAMIC_IMAGE);
});

cmd({
  pattern: 'hadithno',
  desc: 'Fetch Hadith by book and specific number',
  category: 'islamic',
  react: '🔢',
  filename: __filename,
}, async (conn, mek, m, ctx = {}) => {
  const sock = ctx.sock || conn;
  const from = ctx.jid || ctx.from || m?.chat || m?.key?.remoteJid;
  const args = ctx.args || String(ctx.text || '').trim().split(/\s+/).filter(Boolean);
  const prefix = (ctx.config && ctx.config.prefix) || config?.prefix || '.';
  const bookKeys = Object.keys(HADITH_META.books);
  const bookKey = String(args[0] || '').toLowerCase();
  const num = Number(args[1]);

  if (!HADITH_META.books[bookKey] || !num || isNaN(num)) {
    return typeof ctx.reply === 'function'
      ? ctx.reply(`❌ Istemaal: ${prefix}hadithno bukhari 1\nBooks: ${bookKeys.join(', ')}`)
      : null;
  }

  const data = await getHadithData({ bookKey, lang: 'all', number: num });
  await sendIslamicImageCard(sock, from, ctx.msg || mek, m, formatHadithDetails(data, 'all'), DEFAULT_ISLAMIC_IMAGE);
});

cmd({
  pattern: 'hadithsearch',
  desc: 'Search Hadith by topic or keyword',
  category: 'islamic',
  react: '🔎',
  filename: __filename,
}, async (conn, mek, m, ctx = {}) => {
  const sock = ctx.sock || conn;
  const from = ctx.jid || ctx.from || m?.chat || m?.key?.remoteJid;
  const prefix = (ctx.config && ctx.config.prefix) || config?.prefix || '.';
  const query = String(ctx.text || (ctx.args && ctx.args.join(' ')) || '').trim();

  if (!query) {
    return typeof ctx.reply === 'function' ? ctx.reply(`❌ Istemaal: ${prefix}hadithsearch prayer`) : null;
  }

  try {
    const results = await searchHadithTopic(query);
    if (!results.length) {
      return typeof ctx.reply === 'function'
        ? ctx.reply(`❌ "${query}" par koi Hadith search result nahi mila.`)
        : null;
    }

    const formatted = results
      .map((r, i) => {
        const title = r.book || r.bookName || 'Hadith Collection';
        const body = r.hadith_english || r.hadithEnglish || r.text || r.hadith_arabic || '';
        return `*${i + 1}. ${title}*\n${String(body).slice(0, 450)}`;
      })
      .join('\n\n━━━━━━━━━━━━━━━\n\n');

    await sendIslamicImageCard(
      sock,
      from,
      ctx.msg || mek,
      m,
      `🔎 *HADITH SEARCH: ${query}*\n\n${formatted}\n\n> ${BOT_BRAND}`,
      DEFAULT_ISLAMIC_IMAGE
    );
  } catch (e) {
    if (typeof ctx.reply === 'function') ctx.reply('❌ Hadith search karne me masla aaya.');
  }
});

// ==========================================
// REPLY '1' OR '2' ON AYAH MESSAGE
// ==========================================
cmd({
  on: 'body',
  dontAddCommandList: true,
  filename: __filename,
}, async (conn, mek, m, ctx = {}) => {
  const sock = ctx.sock || conn;
  const from = ctx.jid || ctx.from || m?.chat || m?.key?.remoteJid;
  const body = String(ctx.body || ctx.text || '').trim();
  const quotedId =
    m?.quoted?.id ||
    m?.msg?.contextInfo?.stanzaId ||
    mek?.message?.extendedTextMessage?.contextInfo?.stanzaId;

  if (!quotedId || !global.quranAudioMap) return;
  const quranData = global.quranAudioMap[quotedId];
  if (!quranData) return;

  const ayahCtx = {
    ...ctx,
    conn,
    sock,
    jid: from,
    args: [`${quranData.surah}:${quranData.ayah}`],
  };

  if (body === '1') {
    await runRecitationCommand(ayahCtx, mek, m, 'ar.alafasy', 'Mishary Alafasy', false);
  } else if (body === '2') {
    await runRecitationCommand(ayahCtx, mek, m, 'ur.khan', 'Urdu Audio Translation', false);
  }
});
