// plugins/menu.js — .menu router + 8 menu styles + .setmenu (AWAN MD v2, 2026-12-15)
//   .menu         = selected style (default Simple) — alias: .help, .commands, .list
//   .menu2        = Catalog (plugins/menu2.js — usko haath nahi lagana)
//   .menuqueen    = Queen   (.menu3)   .menupick     = Pick       (.menu4)
//   .menunative   = Native List (.menu5) · .menulocation = Location Card (.menu6)
//   .menucarousel = Carousel (.menu7, .smenu) · .menulatest = Latest (.menu8)
//   .setmenu (owner-only): list dekho ya naam/number se style set karo.
//   Reply-number + list-tap: user menu message par number se reply kare ya list
//   row dabaye to us category ki commands aati hain (15 min window — lib/replySession).
//   Renderers + registry: lib/menuStyles.js (categories DYNAMIC, getMenuCommands se).

'use strict';

const { cmd, onReply } = require('../cmd');
const S = require('../lib/menuStyles');

// ─── .menu — router: owner ki selected style dikhao (default Simple) ───
cmd({
  pattern: 'menu',
  alias: ['help', 'commands', 'list'],
  desc: 'Show menu (your selected style)',
  category: 'general',
  filename: __filename,
}, async (conn, mek, m, ctx) => {
  const key = S.styleKeyFor(ctx.db);
  const style = S.styleByKey(key) || S.styleByKey('simple');
  await style.render(ctx);
});

// ─── Direct preview commands (pattern = .menu<name>, alias = .menu<N>) ───
cmd({
  pattern: 'menuqueen',
  alias: ['menu3'],
  desc: 'Queen style menu',
  category: 'general',
  filename: __filename,
}, async (conn, mek, m, ctx) => { await S.styleByKey('queen').render(ctx); });

cmd({
  pattern: 'menupick',
  alias: ['menu4'],
  desc: 'Pick style menu',
  category: 'general',
  filename: __filename,
}, async (conn, mek, m, ctx) => { await S.styleByKey('pick').render(ctx); });

cmd({
  pattern: 'menunative',
  alias: ['menu5'],
  desc: 'Native list style menu',
  category: 'general',
  filename: __filename,
}, async (conn, mek, m, ctx) => { await S.styleByKey('native').render(ctx); });

cmd({
  pattern: 'menulocation',
  alias: ['menu6'],
  desc: 'Location card style menu',
  category: 'general',
  filename: __filename,
}, async (conn, mek, m, ctx) => { await S.styleByKey('location').render(ctx); });

cmd({
  pattern: 'menucarousel',
  alias: ['menu7', 'smenu'],
  desc: 'Carousel style menu',
  category: 'general',
  filename: __filename,
}, async (conn, mek, m, ctx) => { await S.styleByKey('carousel').render(ctx); });

cmd({
  pattern: 'menulatest',
  alias: ['menu8'],
  desc: 'Latest style menu',
  category: 'general',
  filename: __filename,
}, async (conn, mek, m, ctx) => { await S.styleByKey('latest').render(ctx); });

// ─── .setmenu — owner-only: style list ya set (naam / number / .menu<N>) ───
cmd({
  pattern: 'setmenu',
  desc: 'Choose your menu style (owner only)',
  category: 'settings',
  ownerOnly: true,
  filename: __filename,
}, async (conn, mek, m, ctx) => {
  const input = (ctx.q || '').trim();
  if (!input) return ctx.reply(S.setmenuListText(S.styleKeyFor(ctx.db), ctx.prefix));
  const key = S.resolveStyleChoice(input);
  if (!key) {
    return ctx.reply(`❌ Style nahi mila: "${input}"\n\n${S.setmenuListText(S.styleKeyFor(ctx.db), ctx.prefix)}`);
  }
  ctx.db.set('menuStyle', key);
  const style = S.styleByKey(key);
  const aliasPart = style.menuAlias !== style.preview ? ` / ${style.menuAlias}` : '';
  await ctx.reply(`✅ Menu style set to *${style.label}* (${style.preview}${aliasPart}).\nTry ${ctx.prefix}menu to see it.`);
});

// ─── Reply-number + list-tap handler (lib/replySession: 'menu:pick') ───
//   sel.text = tap id (native:category:<slug> / latest:category:<slug>)
//   sel.num  = reply number (1..N) — sel.data.cats snapshot se validate hota hai
//   return false = invalid choice (⚠️ react, session khula rehta hai)
onReply(S.REPLY_HANDLER, async (conn, mek, m, ctx, sel) => {
  const hit = S.parseCallbackId(sel.text || '');
  if (hit) {
    const ok = await S.sendCategoryCommands(ctx, hit.slug, { withImage: hit.style === 'latest' });
    return ok ? undefined : false;
  }
  const n = sel.num;
  if (n == null) return false;
  const cats = (sel.data && sel.data.cats) || S.groupCategories(require('../cmd').getMenuCommands());
  const cat = cats[n - 1];
  if (!cat) return false;
  const ok = await S.sendCategoryCommands(ctx, cat.slug, {});
  return ok ? undefined : false;
});

// ─── Callback fallback (on: 'body') — tap bina stanzaId ke aaye to bhi chale ───
//   replySession.dispatch pehle chalta hai; consumed tap yahan kabhi nahi aata,
//   is liye double reply nahi hota. Sirf namespaced ids match hote hain.
cmd({
  on: 'body',
  dontAddCommandList: true,
  pattern: 'menu-callback',
  category: 'misc',
  filename: __filename,
}, async (conn, mek, m, ctx) => {
  const hit = S.parseCallbackId((ctx.body || '').trim());
  if (!hit) return;
  await S.sendCategoryCommands(ctx, hit.slug, { withImage: hit.style === 'latest' });
});
