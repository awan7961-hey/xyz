'use strict';

const { cmd } = require('../cmd');
const axios   = require('axios');
const config  = require('../config');

cmd({
  pattern:  "apk",
  alias:    ["app", "playstore", "application", "aptoide"],
  react:    "📲",
  desc:     "Download Android APK via Aptoide",
  category: 'downloader',
  use:      ".apk <app_name>",
  filename: __filename
}, async (conn, mek, m, { from, reply, q, text, args, command, usage }) => {
  const query = q || text || args?.join(' ');

  try {
    if (!query) {
      return usage(`${command} whatsapp`);
    }

    // Reaction Loading
    await conn.sendMessage(from, { react: { text: "⏳", key: mek.key } });

    const apiUrl = `http://ws75.aptoide.com/api/7/apps/search/query=${encodeURIComponent(query)}/limit=1`;
    const { data } = await axios.get(apiUrl, { timeout: 30000 });

    if (!data || !data.datalist || !data.datalist.list || !data.datalist.list.length) {
      await conn.sendMessage(from, { react: { text: "❌", key: mek.key } });
      return reply("❌ *App not found. Please check the name and try again.*");
    }

    const app = data.datalist.list[0];
    const appSize = (app.size / 1048576).toFixed(2);
    const downloadUrl = app.file.path || app.file.path_alt;
    const botName = config.botName || 'ZAIDI-MD';

    // Simple & Aesthetic Layout
    let caption = `📲 *${app.name.toUpperCase()}*\n\n`;
    caption += `• *Size:* ${appSize} MB\n`;
    caption += `• *Version:* ${app.file.vername}\n`;
    caption += `• *Package:* ${app.package}\n\n`;
    caption += `_Sending APK file, please wait..._\n\n`;
    caption += `> ✦ ${botName}`;

    // App Thumbnail & Info
    if (app.icon) {
      await conn.sendMessage(from, { image: { url: app.icon }, caption }, { quoted: mek });
    } else {
      await reply(caption);
    }

    // Send APK File Document
    await conn.sendMessage(from, {
      document: { url: downloadUrl },
      mimetype: "application/vnd.android.package-archive",
      fileName: `${app.name.replace(/[^a-zA-Z0-9]/g, "_")}.apk`
    }, { quoted: mek });

    await conn.sendMessage(from, { react: { text: "✅", key: mek.key } });

  } catch (err) {
    console.error("APK Download Error:", err);
    await conn.sendMessage(from, { react: { text: "❌", key: mek.key } });
    return reply("❌ *Failed to download APK. Please try again later.*");
  }
});
