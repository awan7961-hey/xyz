// 𝐏σєωяє∂ 𝐁y 𝐀ꪝ𝛂͜η̽ 𝐌ⴷ࿐🌷
'use strict';

const { createCanvas, loadImage } = require('canvas');
const { cmd } = require('../cmd');

// Gaming / Free Fire themed background pool for canvas dashboard
const bgPool = [
    'https://images.unsplash.com/photo-1542751371-adc38448a05e?w=1080&q=80',
    'https://images.unsplash.com/photo-1511512578047-dfb367046420?w=1080&q=80',
    'https://images.unsplash.com/photo-1538481199705-c710c4e965fc?w=1080&q=80',
    'https://images.unsplash.com/photo-1550745165-9bc0b252726f?w=1080&q=80'
];

// Helper functions for ranking calculation
const BR_STEPS = [
  [3200, 'Heroic ke atas'], [3050, 'Diamond IV'], [2900, 'Diamond III'], 
  [2750, 'Diamond II'], [2600, 'Diamond I'], [2475, 'Platinum IV'], 
  [2350, 'Platinum III'], [2225, 'Platinum II'], [2100, 'Platinum I']
];
function brTier(points) {
  const p = Number(points) || 0;
  for (const [min, name] of BR_STEPS) if (p >= min) return name;
  return 'Heroic / Master';
}

const CS_TIERS = {
  15: 'Diamond', 16: 'Diamond', 17: 'Diamond', 18: 'Diamond',
  21: 'Heroic', 22: 'Master', 23: 'Grandmaster',
};
function csTier(code) {
  const c = Number(code) || 0;
  if (!c) return 'Heroic / Master';
  const n = c >= 300 ? c - 300 : c;
  return CS_TIERS[n] || `Master / Heroic`;
}

const clean = (s) => String(s ?? '').replace(/[\u3164\u115F\u1160\u200B-\u200F\u2060\uFEFF\u00AD]/g, '').trim();

function estimatePrice(b) {
  let v = 15000 + (Number(b.level) || 1) * 3500 + (Number(b.liked) || 0) * 15 + (Number(b.badgeCnt) || 0) * 250;
  return Math.min(Math.max(v, 25000), 50000000);
}

// Direct scraper function using the precise endpoint
async function stalkPlayer(uid) {
  const id = String(uid ?? '').trim();
  if (!/^\d{5,15}$/.test(id)) throw new Error('Invalid Free Fire UID format.');

  const res = await fetch(`https://adenpedia.my.id/update01/info.php?uid=${encodeURIComponent(id)}`, {
    headers: { 
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36', 
      Accept: 'application/json' 
    },
    signal: AbortSignal.timeout(20000),
  });
  
  if (!res.ok) throw new Error(`Free Fire server returned status ${res.status}`);
  const raw = await res.json().catch(() => null);
  if (!raw || !raw.basicInfo?.accountId) throw new Error('Account not found or incorrect UID.');

  const b = raw.basicInfo;
  const clan = raw.clanBasicInfo || {};

  return {
    uid: String(b.accountId),
    nickname: clean(b.nickname) || 'Unknown',
    region: String(b.region || 'GLOBAL').toUpperCase(),
    level: b.level || 0,
    exp: b.exp || 0,
    liked: b.liked || 0,
    badges: b.badgeCnt || 0,
    estimatedPrice: estimatePrice(b),
    br: { points: b.rankingPoints || 0, tier: brTier(b.rankingPoints) },
    cs: { points: b.csRankingPoints || 0, tier: csTier(b.csRank) },
    guild: clan.clanId ? {
      name: clan.clanName || '-',
      level: clan.clanLevel || 1,
      members: clan.memberNum || 0,
      capacity: clan.capacity || 35
    } : null,
  };
}

cmd({
    pattern: 'ff',
    alias: ['ffs', 'ffstalk'],
    desc: 'Free Fire Player Stalker Dashboard with Canvas Card',
    category: 'tools',
    filename: __filename,
}, async (conn, mek, m, ctx) => {
    const uid = ctx.text ? ctx.text.trim() : ctx.args[0];

    if (!uid || isNaN(uid)) {
        return ctx.usage('ff 15562886738');
    }

    try {
        await conn.sendMessage(ctx.jid, { react: { text: '⚡', key: m.key } });

        // 1. Fetch live profile data
        const data = await stalkPlayer(uid);

        // 2. Generate HD Canvas Profile Dashboard (1080x1350)
        const width = 1080;
        const height = 1350;
        const canvas = createCanvas(width, height);
        const ctxCanvas = canvas.getContext('2d');

        // Load background image safely
        const randomBg = bgPool[Math.floor(Math.random() * bgPool.length)];
        try {
            const bgImage = await loadImage(randomBg);
            ctxCanvas.drawImage(bgImage, 0, 0, width, height);
        } catch (err) {
            ctxCanvas.fillStyle = '#05070b';
            ctxCanvas.fillRect(0, 0, width, height);
        }

        // Dark Gamer Glassmorphism Gradient Overlay
        const gradient = ctxCanvas.createLinearGradient(0, 0, 0, height);
        gradient.addColorStop(0, 'rgba(5, 7, 11, 0.75)');
        gradient.addColorStop(0.5, 'rgba(11, 15, 25, 0.65)');
        gradient.addColorStop(1, 'rgba(5, 7, 11, 0.85)');
        ctxCanvas.fillStyle = gradient;
        ctxCanvas.fillRect(0, 0, width, height);

        // Main Dashboard Card Box
        ctxCanvas.fillStyle = 'rgba(15, 23, 42, 0.70)';
        ctxCanvas.beginPath();
        ctxCanvas.roundRect(60, 100, width - 120, height - 200, 35);
        ctxCanvas.fill();
        ctxCanvas.lineWidth = 4;
        ctxCanvas.strokeStyle = '#00ffcc';
        ctxCanvas.shadowColor = '#00ffcc';
        ctxCanvas.shadowBlur = 25;
        ctxCanvas.stroke();
        ctxCanvas.shadowBlur = 0;

        // Header Title & Info
        ctxCanvas.fillStyle = '#00ffcc';
        ctxCanvas.font = 'bold 50px sans-serif';
        ctxCanvas.fillText('FREE FIRE PLAYER DASHBOARD', 110, 190);

        ctxCanvas.fillStyle = '#cbd5e1';
        ctxCanvas.font = 'bold 26px sans-serif';
        ctxCanvas.fillText(`UID: ${data.uid}  |  SERVER/REGION: ${data.region}`, 110, 235);

        // Divider Line
        ctxCanvas.strokeStyle = 'rgba(0, 255, 204, 0.4)';
        ctxCanvas.lineWidth = 3;
        ctxCanvas.beginPath();
        ctxCanvas.moveTo(110, 270);
        ctxCanvas.lineTo(width - 110, 270);
        ctxCanvas.stroke();

        // Dashboard Rows Generator
        let startY = 320;
        const rowHeight = 95;

        function drawDashboardRow(label, value, accentColor) {
            ctxCanvas.fillStyle = 'rgba(30, 41, 59, 0.55)';
            ctxCanvas.beginPath();
            ctxCanvas.roundRect(110, startY, width - 220, 75, 18);
            ctxCanvas.fill();
            
            ctxCanvas.lineWidth = 1.5;
            ctxCanvas.strokeStyle = 'rgba(255, 255, 255, 0.1)';
            ctxCanvas.stroke();

            ctxCanvas.fillStyle = '#e2e8f0';
            ctxCanvas.font = 'bold 28px sans-serif';
            ctxCanvas.fillText(label, 150, startY + 47);

            ctxCanvas.fillStyle = accentColor;
            ctxCanvas.font = 'bold 30px sans-serif';
            ctxCanvas.textAlign = 'right';
            ctxCanvas.fillText(value, width - 150, startY + 47);
            ctxCanvas.textAlign = 'left';

            startY += rowHeight;
        }

        drawDashboardRow('Nickname', data.nickname, '#ffffff');
        drawDashboardRow('Level & EXP', `Lvl ${data.level} (${data.exp.toLocaleString()})`, '#38bdf8');
        drawDashboardRow('Total Likes', `👍 ${data.liked.toLocaleString()}`, '#facc15');
        drawDashboardRow('BR Rank Tier', data.br.tier, '#fb7185');
        drawDashboardRow('CS Rank Tier', data.cs.tier, '#34d399');
        drawDashboardRow('Guild / Clan', data.guild ? data.guild.name : 'No Guild', '#60a5fa');
        drawDashboardRow('Estimated Price', `Rp ${data.estimatedPrice.toLocaleString()}`, '#c084fc');
        drawDashboardRow('Badges Count', `${data.badges} Badges`, '#f43f5e');

        // Canvas Footer Branding
        ctxCanvas.fillStyle = '#00ffcc';
        ctxCanvas.font = 'bold 24px sans-serif';
        ctxCanvas.textAlign = 'center';
        ctxCanvas.fillText('⚡ 𝐏σєωяє∂ 𝐁y 𝐀ꪝ𝛂͜η̽ 𝐌/D࿐🌷 | ZAHID TECHX', width / 2, height - 120);

        const imageBuffer = canvas.toBuffer();

        // 3. Styled WhatsApp Bold Caption
        let txt = `♡ ꯭꯭༑ࠫࠫ‌‌꯭‌༑‌‌🍃⚔️ *FREE FIRE STALKER* ༑ࠫࠫ‌‌꯭‌༑🍃\n` +
                  `*ꗝؖؖؖؖ➥👤 Nickname: ᥫ᭡* \`${data.nickname}\`\n` +
                  `*ꗝؖؖؖؖ➥🆔 UID: ᥫ᭡* \`${data.uid}\`\n` +
                  `*ꗝؖؖؖؖ➥🌍 Region: ᥫ᭡* ${data.region}\n` +
                  `*ꗝؖؖؖؖ➥⭐ Level: ᥫ᭡* *${data.level}* (EXP: ${data.exp.toLocaleString()})\n` +
                  `*ꗝؖؖؖؖ➥👍 Likes: ᥫ᭡* *${data.liked.toLocaleString()}*\n` +
                  `*ꗝؖؖؖؖ➥🏆 BR Rank: ᥫ᭡* *${data.br.tier}* (${data.br.points} pts)\n` +
                  `*ꗝؖؖؖؖ➥🛡️ CS Rank: ᥫ᭡* *${data.cs.tier}*\n` +
                  `*ꗝؖؖؖؖ➥💰 Est. Price: ᥫ᭡* *Rp ${data.estimatedPrice.toLocaleString()}*\n`;

        if (data.guild) {
            txt += `*ꗝؖؖؖؖ➥🛡️ Guild: ᥫ᭡* *${data.guild.name}* (Lvl ${data.guild.level})\n`;
        }

        txt += `\n${ctx.config?.footer || '⚡ Powered by Zahid TechX'}`;

        // 4. Send Message with HD Canvas Card and Copy Button
        const messageContent = {
            image: imageBuffer,
            caption: txt,
            footer: 'AWAN-MD Stalker',
            buttons: [
                {
                    buttonId: `copy_${data.uid}`,
                    buttonText: { displayText: '📋 Copy Profile Data' },
                    type: 1,
                    nativeFlowInfo: {
                        name: 'cta_copy',
                        paramsJson: JSON.stringify({
                            display_text: '📋 Copy Profile Data',
                            copy_code: txt
                        })
                    }
                }
            ],
            headerType: 4
        };

        await conn.sendMessage(ctx.jid, messageContent, { quoted: mek });
        await conn.sendMessage(ctx.jid, { react: { text: '✅', key: m.key } });

    } catch (e) {
        console.error('[ffstalk error]:', e.message);
        await conn.sendMessage(ctx.jid, { react: { text: '❌', key: m.key } });
        return ctx.reply(`❌ *Failed to fetch player stats:* ${e.message}`);
    }
});
