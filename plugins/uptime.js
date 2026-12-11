'use strict';
const moment = require('moment');
const { cmd } = require('../cmd');
const { BOT_START, getUptime } = require('../lib/functions');
cmd({
  pattern: 'uptime',
  alias: ['up'],
  desc: 'Bot uptime dekhein',
  category: 'general',
  filename: __filename,
}, async (conn, mek, m, ctx) => {
  await ctx.reply(`⏱️ *BOT UPTIME*\n\n🕒 ${getUptime()}\n🚀 Started: ${moment(BOT_START).format('DD/MM/YYYY HH:mm:ss')}`);
});
