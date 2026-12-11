// plugins/group.js — Group tools (add, kick, promote, demote, tagall, hidetag, link, ginfo, mute, unmute, revoke,
//                      invite, join, gpp, inactive, vote)   ·   Group protections: plugins/groupsettings.js

'use strict';

const { cmd } = require('../cmd');
const moment = require('moment');
const { digits } = require('../lib/functions');
const { participantIds } = require('../lib/groupsettings');
const { groupSettings } = require('../lib/groupsettings');
const activity = require('../lib/groupsettings').activity;
const { downloadMediaMessage } = require('wahab-baileys');

cmd({
    pattern:  'add',
    desc:     'Add a member',
    category: 'group',
    adminOnly: true,
    botAdmin: true,
    filename: __filename,
}, async (conn, mek, m, { sock, jid, args, reply, usage }) => {
    const num = digits(args[0]);
    if (num.length < 8) return usage('add 923001234567');

    const [res] = await sock.groupParticipantsUpdate(jid, [`${num}@s.whatsapp.net`], 'add');
    const map = {
      200: `✅ @${num} add ho gaya.`,
      403: '⚠️ Is user ki privacy settings ki wajah se add nahi ho saka.',
      408: '⚠️ User ne group abhi chhoda hai, baad me try karo.',
      409: 'ℹ️ Yeh already group me hai.',
    };
    await reply((map[res.status] || `⚠️ Add nahi hua (code ${res.status}).`).replace(`@${num}`, `+${num}`));
});

cmd({
    pattern:  'kick',
    alias:    ['remove'],
    desc:     'Remove a member',
    category: 'group',
    adminOnly: true,
    botAdmin: true,
    filename: __filename,
}, async (conn, mek, m, { sock, jid, getTarget, resolveNumber, group, ownerNumber, send, reply, usage }) => {
    const target = getTarget();
    if (!target) return usage('kick @user  (ya reply / number)');

    const num = digits(target);
    const ids = [num, await resolveNumber(target)];
    if (ids.includes(ownerNumber))                                  return reply('❌ Owner ko nahi nikal sakta.');
    if (group.admins.some((p) => participantIds(p).some((i) => ids.includes(i)))) return reply('❌ Admin ko nahi nikal sakta.');

    await sock.groupParticipantsUpdate(jid, [target], 'remove');
    await send({ text: `👢 @${num} ko group se nikal diya.`, mentions: [target] });
});

cmd({
    pattern:  'promote',
    desc:     'Make a member admin',
    category: 'group',
    adminOnly: true,
    botAdmin: true,
    filename: __filename,
}, async (conn, mek, m, { sock, jid, getTarget, send, usage }) => {
    const target = getTarget();
    if (!target) return usage('promote @user  (ya reply / number)');
    await sock.groupParticipantsUpdate(jid, [target], 'promote');
    await send({ text: `👑 @${digits(target)} ab admin hai.`, mentions: [target] });
});

cmd({
    pattern:  'demote',
    desc:     'Remove admin rights',
    category: 'group',
    adminOnly: true,
    botAdmin: true,
    filename: __filename,
}, async (conn, mek, m, { sock, jid, getTarget, send, usage }) => {
    const target = getTarget();
    if (!target) return usage('demote @user  (ya reply / number)');
    await sock.groupParticipantsUpdate(jid, [target], 'demote');
    await send({ text: `⬇️ @${digits(target)} ab admin nahi raha.`, mentions: [target] });
});

cmd({
    pattern:  'tagall',
    desc:     'Mention all members',
    category: 'group',
    adminOnly: true,
    filename: __filename,
}, async (conn, mek, m, { send, getGroup, text, pushName }) => {
    const { meta } = await getGroup();
    const ids  = meta.participants.map((p) => p.id);
    const list = ids.map((id) => `➣ @${digits(id)}`).join('\n');

    await send({
      text: `📢 *TAG ALL*\n👤 By: ${pushName}\n💬 ${text || 'Attention everyone!'}\n\n${list}`,
      mentions: ids,
    });
});

cmd({
    pattern:  'hidetag',
    desc:     'Notify everyone silently',
    category: 'group',
    adminOnly: true,
    filename: __filename,
}, async (conn, mek, m, { send, getGroup, text, quotedText, usage }) => {
    const message = text || quotedText;
    if (!message) return usage('hidetag aap sab ke liye announcement');

    const { meta } = await getGroup();
    await send({ text: message, mentions: meta.participants.map((p) => p.id) });
});

cmd({
    pattern:  'link',
    alias:    ['grouplink'],
    desc:     'Get group invite link',
    category: 'group',
    groupOnly: true,
    botAdmin: true,
    filename: __filename,
}, async (conn, mek, m, { sock, jid, reply }) => {
    const code = await sock.groupInviteCode(jid);
    await reply(`🔗 *Group Link*\nhttps://chat.whatsapp.com/${code}`);
});

cmd({
    pattern:  'groupinfo',
    alias:    ['ginfo'],
    desc:     'Show group details with picture',
    category: 'group',
    groupOnly: true,
    filename: __filename,
}, async (conn, mek, m, { sock, jid, getGroup, db, reply, send, msg }) => {
    const { meta, admins } = await getGroup();
    const gs = groupSettings(db, jid).all();
    const on = (v) => (v && v !== 'off' ? '✅' : '❌');

    const owner = meta.owner || meta.ownerPn || admins.find((p) => p.admin === 'superadmin')?.id;
    const caption =
      `👥 *${meta.subject}*\n\n` +
      `🆔 ${meta.id}\n` +
      `👑 Owner  : ${owner ? '@' + digits(owner) : '-'}\n` +
      `📅 Created: ${moment.unix(meta.creation).format('DD/MM/YYYY')}\n` +
      `👤 Members: ${meta.participants.length}  |  🛡️ Admins: ${admins.length}\n` +
      `💬 Messages: ${meta.announce ? 'Sirf admins' : 'Sab'}\n\n` +
      `🛡️ Antilink ${on(gs.antiLink)} · Antibad ${on(gs.antiBad)} · Antibot ${on(gs.antiBot)}\n` +
      `Antisticker ${on(gs.antiSticker)} · Antimedia ${on(gs.antiMedia)} · Welcome ${on(gs.welcome)}\n\n` +
      `📝 ${meta.desc || 'No description'}`;

    let dp = null;
    try { dp = await sock.profilePictureUrl(jid, 'image'); } catch { /* group ki photo nahi */ }
    const mentions = owner ? [owner] : [];
    if (dp) await sock.sendMessage(jid, { image: { url: dp }, caption, mentions }, { quoted: msg });
    else    await sock.sendMessage(jid, { text: caption, mentions }, { quoted: msg });

    // Members ki list (mention ke sath — WhatsApp unka naam khud dikhata hai)
    const list = (arr) => arr.slice(0, 250).map((p, i) => `${i + 1}. @${digits(p.id)}`).join('\n');
    const members = meta.participants.filter((p) => !p.admin);
    const text =
      `🛡️ *Admins (${admins.length})*\n${list(admins)}\n\n` +
      `👤 *Members (${members.length})*\n${list(members)}` + (members.length > 250 ? '\n…' : '');
    await sock.sendMessage(jid, { text, mentions: [...admins, ...members.slice(0, 250)].map((p) => p.id) });
});

cmd({
    pattern:  'mute',
    alias:    ['close', 'gcclose'],
    desc:     'Only admins can send messages',
    category: 'group',
    groupOnly: true,
    adminOnly: true,
    botAdmin: true,
    filename: __filename,
}, async (conn, mek, m, { sock, jid, reply }) => {
    await sock.groupSettingUpdate(jid, 'announcement');
    await reply('🔇 Group *mute* ho gaya — ab sirf admins message kar sakte hain.');
});

cmd({
    pattern:  'unmute',
    alias:    ['open', 'gcopen'],
    desc:     'Everyone can send messages',
    category: 'group',
    groupOnly: true,
    adminOnly: true,
    botAdmin: true,
    filename: __filename,
}, async (conn, mek, m, { sock, jid, reply }) => {
    await sock.groupSettingUpdate(jid, 'not_announcement');
    await reply('🔊 Group *unmute* ho gaya — ab sab message kar sakte hain.');
});

cmd({
    pattern:  'revoke',
    alias:    ['resetlink'],
    desc:     'Revoke group invite link',
    category: 'group',
    groupOnly: true,
    adminOnly: true,
    botAdmin: true,
    filename: __filename,
}, async (conn, mek, m, { sock, jid, reply }) => {
    const code = await sock.groupRevokeInvite(jid);
    await reply(`♻️ Purana link band. Naya link:\nhttps://chat.whatsapp.com/${code}`);
});

cmd({
    pattern:  'invite',
    desc:     'Send group invite link to a number',
    category: 'group',
    groupOnly: true,
    adminOnly: true,
    botAdmin: true,
    filename: __filename,
}, async (conn, mek, m, { sock, jid, send, getTarget, usage, groupName }) => {
    const target = getTarget();
    if (!target) return usage('invite 923001234567  (ya kisi member ko reply / mention karke)');

    const code = await sock.groupInviteCode(jid);
    await sock.sendMessage(target, { text: `📩 *Group Invitation*\n\nAapko *${groupName}* me invite kiya gaya hai:\nhttps://chat.whatsapp.com/${code}` });
    await send({ text: `✅ Invite @${digits(target)} ko bhej diya.`, mentions: [target] });
});

cmd({
    pattern:  'join',
    desc:     'Join a group by link',
    category: 'group',
    ownerOnly: true,
    filename: __filename,
}, async (conn, mek, m, { sock, q, quotedText, reply, usage }) => {
    const link = (q || quotedText || '').match(/chat\.whatsapp\.com\/([A-Za-z0-9]{10,})/);
    if (!link) return usage('join https://chat.whatsapp.com/xxxx  (ya kisi link ko reply karke)');

    try {
      await sock.groupAcceptInvite(link[1]);
      await reply('✅ Group join kar liya.');
    } catch (e) {
      await reply(`❌ Join nahi hua — link galat / expire ho gaya ya group full hai.\n_${e.message}_`);
    }
});

cmd({
    pattern:  'gpp',
    alias:    ['setgpp', 'setgroupicon'],
    desc:     'Change group picture (reply to a photo)',
    category: 'group',
    groupOnly: true,
    adminOnly: true,
    botAdmin: true,
    filename: __filename,
}, async (conn, mek, m, { sock, jid, media, reply, usage }) => {
    const med = media();
    if (!med || med.type !== 'imageMessage') return usage('gpp  (kisi photo par reply karke)');

    const buffer = await downloadMediaMessage(med.message, 'buffer', {}, { reuploadRequest: sock.updateMediaMessage });
    await sock.updateProfilePicture(jid, buffer);
    await reply('✅ Group ki picture badal di.');
});

cmd({
    pattern:  'inactive',
    alias:    ['inactivelist'],
    desc:     'Members who did not message',
    category: 'group',
    groupOnly: true,
    adminOnly: true,
    filename: __filename,
}, async (conn, mek, m, { sock, jid, args, getGroup, send, reply, botNumber }) => {
    const days = Math.min(365, Math.max(1, parseInt(args[0], 10) || 7));
    const { meta } = await getGroup();

    const meIds = [botNumber, digits(sock.user?.lid)].filter(Boolean);
    const members = meta.participants
      .map((p) => ({ jid: p.id, ids: participantIds(p) }))
      .filter((p) => !p.ids.some((i) => meIds.includes(i)));

    const { list, since, tracked } = activity.inactiveMembers(sock, jid, members, days);
    const sinceText = moment(since).format('DD/MM/YYYY HH:mm');
    const note = !tracked || Date.now() - since < days * 86400000
      ? `\n\n⚠️ Bot ne yeh group *${sinceText}* se dekhna shuru kiya, isliye ${days} din ki poori history nahi hai.` : '';

    if (!list.length) return reply(`✅ Pichhle ${days} din me sab members ne kam az kam ek message kiya.${note}`);

    const shown = list.slice(0, 80);
    await send({
      text: `😴 *Inactive Members* (${days} din)\n👥 ${list.length} / ${members.length}\n\n` +
            shown.map((p, i) => `${i + 1}. @${digits(p.jid)}`).join('\n') +
            (list.length > shown.length ? `\n… aur ${list.length - shown.length}` : '') + note,
      mentions: shown.map((p) => p.jid),
    });
});

cmd({
    pattern:  'vote',
    alias:    [],
    desc:     'Create a poll in the group',
    category: 'group',
    groupOnly: true,
    filename: __filename,
}, async (conn, mek, m, { sock, jid, q, usage, msg }) => {
    const [name, ...options] = q.split('|').map((x) => x.trim()).filter(Boolean);
    if (!name || options.length < 2) return usage('vote Aaj kya khana hai? | Biryani | Pizza | Burger');
    if (options.length > 12) return usage('vote … (max 12 options)');

    await sock.sendMessage(jid, { poll: { name: name.slice(0, 255), values: options.map((o) => o.slice(0, 100)), selectableCount: 1 } }, { quoted: msg });
});
