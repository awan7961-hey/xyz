// plugins/fun.js — Fun & games (joke, truth, dare)

'use strict';

const { cmd } = require('../cmd');
const axios = require('axios');
const { pick } = require('../lib/functions');

const BACKUP = [
  'Teacher: Tum late kyun aaye?\nStudent: Sir, sign padha tha "School ahead, go slow" 😂',
  'Patient: Doctor, mujhe bhoolne ki bimari hai.\nDoctor: Kab se?\nPatient: Kab se kya? 🤣',
  'Beta: Abbu, exam me fail ho gaya.\nAbbu: Koi baat nahi beta, agli baar tum bhi mere sath koshish karna 😅',
  'Computer ne doctor se kaha: Mujhe virus lag gaya hai.\nDoctor: Tension mat lo, antivirus likh deta hoon 💊',
];

const TRUTHS = [
  'Aakhri baar tumne kis se jhoot bola aur kyun?',
  'Tumhari sab se sharmnaak yaad kya hai?',
  'Group me sab se pyara insan kaun lagta hai tumhe?',
  'Kya tumne kabhi exam me nakal ki hai?',
  'Tumhara sab se bada darr kya hai?',
  'Kaunsi aisi baat hai jo tum kisi ko bata nahi sakte?',
  'Phone me sab se ajeeb cheez kya hai jo tumne save ki hui hai?',
  'Kisi ka raaz jo tumne aaj tak kisi ko nahi bataya?',
  'Tumhe kis baat par sab se zyada gussa aata hai?',
  'Agar ek din ke liye invisible ho jao to sab se pehle kya karoge?',
  'Tumhari life ka sab se bura din kaunsa tha?',
  'Kya tumne kabhi kisi ka message bina bataye delete kiya hai?',
  'Tumhari sab se ajeeb aadat kya hai?',
  'Kis dost se tum sab se zyada jalte ho?',
  'Aakhri baar tum kab roye the aur kyun?',
];

const DARES = [
  'Apne status par ek ajeeb selfie lagao aur 1 ghante rehne do 🤳',
  'Group me apni sab se purani photo bhejo 📸',
  'Kisi ek dost ko voice note me gaana gaa kar sunao 🎤',
  'Agle 10 minute sirf emoji me baat karo 😜',
  'Apne crush ka naam bina bataye ek hint do 🤭',
  'Group me 3 baar "Main sab se acha hoon" likho 😎',
  'Apni sab se ajeeb voice me "Salam" ka voice note bhejo 🗣️',
  'Kisi ek ko bina wajah "I love you" (dost wala) likh kar bhejo 🥰',
  'Apne phone ki wallpaper screenshot group me bhejo 📱',
  'Agle 5 minute apni first language ke bajaye sirf English me baat karo 🇬🇧',
  '10 push-ups karo aur video/proof bhejo 💪',
  'Apne sab se pehle wale message ko screenshot karke share karo 😂',
  'Kisi ek dost ki nakal utaar kar voice note bhejo 🎭',
];

cmd({
    pattern:  'joke',
    desc:     'Get a random joke',
    category: 'fun',
    filename: __filename,
}, async (conn, mek, m, { reply }) => {
    try {
      const { data } = await axios.get(
        'https://v2.jokeapi.dev/joke/Any?safe-mode&blacklistFlags=nsfw,religious,political,racist,sexist,explicit',
        { timeout: 15000 });
      const joke = data.type === 'twopart' ? `${data.setup}\n\n👉 ${data.delivery}` : data.joke;
      if (joke) return reply(`😂 *Joke*\n\n${joke}`);
    } catch { /* backup neeche */ }

    await reply(`😂 *Joke*\n\n${pick(BACKUP)}`);
});

cmd({
    pattern:  'truth',
    desc:     'Get a truth question',
    category: 'fun',
    filename: __filename,
}, async (conn, mek, m, { reply }) => {
    await reply(`🎯 *TRUTH*\n\n${pick(TRUTHS)}`);
});

cmd({
    pattern:  'dare',
    desc:     'Get a dare challenge',
    category: 'fun',
    filename: __filename,
}, async (conn, mek, m, { reply }) => {
    await reply(`🔥 *DARE*\n\n${pick(DARES)}`);
});
