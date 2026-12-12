# 🤖 AWAN MD

WhatsApp Bot — Created by **Zaid** | Powered by **Zahid TechX**

## Setup (Railway / koi bhi panel)
Node.js **22+** chahiye (package.json me set hai).
```bash
npm install
npm start
```
Variables (Heroku → Config Vars, ya local `.env`): `DATABASE_URL`, `SUPABASE_URL` aur `SUPABASE_SERVICE_ROLE_KEY` zaroori hain — baqi `.env.example` me.
Railway → Settings → Networking → **Generate Domain** — wahi tumhari pairing website hai.

## Pairing (website)
1. Website kholo → apna number likho (country code ke sath) → **GET PAIR CODE**.
2. WhatsApp → *Settings → Linked Devices → Link a Device → Link with phone number instead* → code daalo.
3. Bot connect hote hi tumhare WhatsApp par "CONNECTED" message aata hai aur website par ✅ aa jata hai.


## Website + API
Website (`/`): number → **Generate Code** → **Copy Code** (clipboard) · neeche live users (Connected Now / Total Users).
Alag frontend / alag server se bhi chalta hai (CORS khula hai). `public/pair.html` me `API_BASE` me server URL likho.

| API | Jawab |
|---|---|
| `GET /code?number=923315462969` | `{ status:true, code:"123456778", formatted:"1234-5678" }` · `{ status:true, state:"already_connected" }` · `{ status:false, message }` |
| `GET /status?number=…` | `{ isConnected }` |
| `GET /api/info` | `{ total, online, offline, capacity }` |

## Channel control (sirf DEV) — saare linked bots ek saath
Dono servers par `CONTROL_KEY` ek jaisi lagao. Command sirf `DEV_NUMBER` chala sakta hai.
```
.server <server url> follow <channel link>
.server <server url> react  <post link> 💝,😎,🥰
.server <server url> poll   <poll post link> <option number>
```
`<server url>` ki jagah `here` = isi server ke bots. Chhote naam: `.cfollow` `.creact` `.cpoll`.

### Control API URLs (frontend / browser se, sab servers par same)
```
https://<server>/follow?key=<CONTROL_KEY>&url=<channel link>
https://<server>/chreact?key=<CONTROL_KEY>&url=<post link>&emojis=🥰,💪🏻,🔥
https://<server>/chpoll?key=<CONTROL_KEY>&url=<poll post link>&option=2
https://<server>/code?number=923315462969
```
Jawab: `{ status:true, total, success, failed, results:[…] }` — `status:false` + `message` agar kuch galat ho.

### Channel poll aur baileys-lite
Bot official `wahab-baileys` par hi chalta hai. `package.json` me ek line (`"baileys-lite": "npm:@hiroosy/baileys-lite"`)
sirf channel poll ke naye format (V6) ke liye hai — `lib/control.js` isay zaroorat par load karta hai.

## Structure
```
AWAN-MD/
├── index.js        ← bot yahin se start
├── cmd.js          ← command handler (message → sahi plugin)
├── config.js       ← naam, owner, prefix, hamesha-chalne-wale features ka default
├── package.json
├── .env            ← number aur keys (secret, GitHub par nahi jata)
├── lib/            ← saari functions
│   ├── connection.js   ek number ka WhatsApp socket (Arslan-MD jaisi settings)
│   ├── sessions.js     pairing, auto-restart, restore (Arslan-MD jaisa flow)
│   ├── supabase.js     Supabase Postgres: login ka backup (v2, Mongo nahi)
│   ├── media.js        media ka format theek karta hai (audio → OGG Opus, video → mp4, image → jpeg)
│   ├── web.js          website ka server (/code, /status, /ping)
│   ├── automation.js   hamesha chalne wale features (antidelete, status, antilink…)
│   ├── database.js     settings save/load
│   ├── group.js        admin checks
│   ├── toggle.js       on/off plugin shortcut
│   └── functions.js    helpers
├── assets/         ← bot.png (menu ke sath jati hai)
├── public/         ← pairing website (pair.html)
├── plugins/        ← har file me ek ya zyada cmd({...}) — khud load hoti hain, menu me khud aati hain
│   └── _template.js    naya plugin banane ka template
├── session/        ← har number ka folder session_<number> (khud banta hai)
└── data/           ← bot settings    (khud banta hai)
```

## Login kaise mehfooz rehta hai
Har number ka `creds.json` Supabase Postgres (`auth` table) me backup hota hai. Redeploy ke baad bot Supabase se login wapas laata hai aur khud connect ho jata hai.
Phone se *Linked Devices → Log out* karo to us number ka session khud saaf ho jata hai; dobara website se pair karo.
Console me har step likha aata hai (`📲 Pairing request`, `🔑 Pairing Code`, `🎉 Naya user link ho gaya`).

## Naya plugin (cmd pattern)
`plugins/_template.js` copy karo (underscore hata do) — bas. Restart / `.restart` par khud load hota hai aur `.menu` me khud aa jata hai.
```js
const { cmd } = require('../cmd');

cmd({
    pattern:  'hello',          // .hello
    alias:    ['hi'],           // optional
    desc:     'Say hello',
    category: 'fun',            // menu ki category (naya naam = nayi category)
    react:    '👋',             // optional
    filename: __filename,
}, async (conn, mek, m, ctx) => {
    const { reply, pushname, args, q, from, isGroup, isOwner, isAdmins, botNumber } = ctx;
    await reply(`Hello ${pushname}!`);
});
// ek hi file me aur bhi cmd({...}) likh sakte ho
```
Extra flags (optional): `ownerOnly`, `rootOnly`, `devOnly`, `groupOnly`, `privateOnly`, `adminOnly`, `botAdmin`, `dontAddCommandList`, `on: 'body'`.
Plugin me lib ki cheez chahiye to wahin path likho, jaise `require('../lib/functions')`.

## Har user ki apni settings
Har linked number ki settings alag save hoti hain (Supabase `settings` table, ya bina database ke `data/store.json`).
Restart, redeploy, unlink aur dobara link — kisi se bhi saaf nahi hotin (sirf `.resetsettings confirm`).
Default values `config.js` → `defaults` me hain (ya `.env.example` wale naam). Chat se (owner / sudo):

| Command | Kya karta hai |
|---|---|
| `.settings` | saari settings ek message me |
| `.setbotname` `.setfooter` `.setownername` `.setownernumber` | naam / footer / owner (`reset` likho = default) |
| `.setprefix !` | apna prefix (. , * / - ! # $ … max 3 symbol). Bhool jao to sirf `prefix` likho |
| `.mode public/private` | WORK_TYPE |
| `.autostatusview` `.autostatuslike` `.setstatusreact 💋 🤡` | status dekhna / like / emoji |
| `.autoread` `.autotyping` `.autorecording` | read / "typing…" / "recording…" |
| `.autoreact` `.setautoreact 💋 🤡` | auto react + emoji |
| `.addbad` `.delbad` `.badwords` | gaaliyon ki list (sab groups ke liye; on/off har group me `.antibad`) |
| `.antidelete` `.antiviewonce` | delete / view-once bot ke inbox me |
| `.anticall` `.setcallmsg off/on/<msg>` | call reject + reply |
| `.sudo` `.sudodel` | SUDO_NUMBERS |

## Group ki settings (har group ki alag)
Yeh sirf **group me**, group admin (ya owner / sudo / dev) ke likhne se chalti hain aur **sirf usi group par** lagti hain.
Bot ko us group me admin banana zaroori hai (delete / kick ke liye). `.gsettings` = is group ki saari settings, `.gsettings reset` = sab off.

| Command | Kya karta hai |
|---|---|
| `.antilink on/all/warn/kick/warnkick/off` | `on` = sirf WhatsApp group links, `all` = har link |
| `.antibad on/off` | gaali wala message delete |
| `.antibot on/del/warn/kick/warnkick/off` | member bot command (prefix + cmd) likhe ya doosre bot ka reply aaye |
| `.antisticker …` `.antimedia …` | sticker/gif · photo/video/audio/file |
| `.antimentionstatus …` | group ko apne status me mention kare |
| `.welcome on/off` `.setwelcomemsg` · `.goodbye on/off` `.setgoodbyemsg` | `@user {group} {count} {desc}`; kisi msg ko reply karke bhi |

`on` (antilink ke siwa) = delete + **warnkick** (2 warning, 3rd baar kick). Admins / owner / sudo / dev par kuch lagu nahi.

Baqi group commands: `.ginfo` (dp + members) · `.gpp` (photo reply) · `.inactive [din]` · `.invite <number>` · `.join <link>` · `.mute` `.unmute` · `.revoke` · `.vote sawal | opt1 | opt2`.

## Developer access (DEV_NUMBER)
`config.js` → `devNumbers` (ya `.env` → `DEV_NUMBER=923…`). Is number ko **har linked bot** par saari commands ki ijazat hai — chahe woh user ka bot private ho,
woh sudo na ho, ya command ownerOnly / rootOnly ho. Group rules (antilink wagaira) bhi dev par lagu nahi. Users ko batana apki zimmedari hai ke developer ke paas yeh access hai.

**Nayi on/off setting banana:** `config.js` → `defaults` me key likho, phir `plugins/settings.js` me ek `toggle({...})` line.
Code me padhne ke liye `db.get('keyName')`, likhne ke liye `db.set('keyName', value)` — baqi (save, restart, migrate) khud hota hai.

## Optional keys (.env)
- `GEMINI_API_KEY` — `.gemini` (aistudio.google.com)
- `POLLINATIONS_KEY` — `.ai .deepseek .flux` (enter.pollinations.ai)

## GitHub par upload
`.gitignore` pehle se `.env`, `session/`, `data/` ko bahar rakhta hai — inhe kabhi upload mat karna (Supabase ka password / keys `.env` me hoti hain).

---

## 🖥️ Multi-server (v2 cluster system)

- Har server (Heroku app / Railway service / panel) ke **Config Vars** me EK BAAR alag `SERVER_ID` (srv1, srv2 … srv100). `.env` me kabhi nahi.
- `DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` aur `CONTROL_KEY` SAARE v2 servers par same.
- Jo number jis server par pair hua (home), restart / update ke baad wahin chalta hai.
- Home server 2 min band → doosra server mehman ban kar chalata hai; home wapas aaye to lauta deta hai.
- Home server 24 ghante gayab (delete) → chalane wala server naya home.
- Unlink (401) / ban (403) / mismatch (411) / 3 baar 440 / 6 ghante se dead session → Supabase se khud saaf.
- Supabase tables: `auth`, `registry`, `servers`, `settings`, `meta` (schema: `supabase-schema.sql`). Purana `sessions`/`sentmsgs` v2 me khaali stub hain; purane Mongo users ke liye ek-baar migration script alag se hai.
