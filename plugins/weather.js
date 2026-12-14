// 𝐏σєωяє∂ 𝐁y 𝐀ꪝ𝛂͜η̽ 𝐌ᴅ࿐🌷
'use strict';
const axios = require('axios');
const { createCanvas, loadImage } = require('canvas');
const { cmd } = require('../cmd');

// Multiple aesthetic cyberpunk & custom background themes for variation
const bgPool = [
    'https://images.unsplash.com/photo-1518770660439-4636190af475?w=1080&q=80',
    'https://images.unsplash.com/photo-1526374965328-7f61d4dc18c5?w=1080&q=80',
    'https://images.unsplash.com/photo-1550751827-4bd374c3f58b?w=1080&q=80',
    'https://images.unsplash.com/photo-1563089145-599997674d42?w=1080&q=80',
    'https://up6.cc/2026/11/179405187558241.jpg',
    'https://up6.cc/2026/11/179405187564692.jpg',
    'https://up6.cc/2026/11/179405187567683.jpg',
    'https://up6.cc/2026/11/179405187572244.jpg'
];

cmd({ 
    pattern: 'weather', 
    alias: ['mausam', 'forecast'], 
    desc: 'Advanced 3D HD Weather Card for AWAN-MD', 
    category: 'tools', 
    filename: __filename 
}, async (conn, mek, m, ctx) => {
    const place = ctx.text.trim(); 
    if (!place) return ctx.usage('weather Lahore');

    try {
        // Fetch weather data from wttr.in
        const { data } = await axios.get(`https://wttr.in/${encodeURIComponent(place)}?format=j1`, { 
            timeout: 20000, 
            headers: { 'User-Agent': 'AWAN-MD/4.1' } 
        });

        const c = data?.current_condition?.[0]; 
        const area = data?.nearest_area?.[0]; 
        if (!c) throw new Error('Weather data nahi mila.');

        const name = area?.areaName?.[0]?.value || place; 
        const country = area?.country?.[0]?.value || 'Pakistan';
        const temp = c.temp_C;
        const feelsLike = c.FeelsLikeC;
        const humidity = c.humidity;
        const windSpeed = c.windspeedKmph;
        const weatherDesc = c.weatherDesc?.[0]?.value || 'Clear sky';
        
        const todayForecast = data.weather?.[0] || {};
        const maxTemp = todayForecast.maxtempC || '--';
        const minTemp = todayForecast.mintempC || '--';
        const rainChance = todayForecast.hourly?.[4]?.chanceofrain || '20';

        // Canvas Setup (HD Vertical Ratio 1080x1350)
        const width = 1080;
        const height = 1350;
        const canvas = createCanvas(width, height);
        const ctxCanvas = canvas.getContext('2d');

        // 1. Load Random Background Image & Draw with Light Transparent Overlay
        const randomBgUrl = bgPool[Math.floor(Math.random() * bgPool.length)];
        try {
            const bgImage = await loadImage(randomBgUrl);
            ctxCanvas.drawImage(bgImage, 0, 0, width, height);
        } catch (err) {
            ctxCanvas.fillStyle = '#05070b';
            ctxCanvas.fillRect(0, 0, width, height);
        }

        // Light Glassmorphism Gradient Overlay (Background nazar aye ga)
        const gradient = ctxCanvas.createLinearGradient(0, 0, 0, height);
        gradient.addColorStop(0, 'rgba(5, 7, 11, 0.55)');
        gradient.addColorStop(0.5, 'rgba(11, 15, 25, 0.45)');
        gradient.addColorStop(1, 'rgba(5, 7, 11, 0.65)');
        ctxCanvas.fillStyle = gradient;
        ctxCanvas.fillRect(0, 0, width, height);

        // 2. Main Glassmorphic Container Card (Transparent & Clean)
        ctxCanvas.fillStyle = 'rgba(15, 23, 42, 0.55)';
        ctxCanvas.beginPath();
        ctxCanvas.roundRect(60, 120, width - 120, height - 240, 35);
        ctxCanvas.fill();
        ctxCanvas.lineWidth = 4;
        ctxCanvas.strokeStyle = '#00ffcc';
        ctxCanvas.shadowColor = '#00ffcc';
        ctxCanvas.shadowBlur = 25;
        ctxCanvas.stroke();
        ctxCanvas.shadowBlur = 0; // Reset shadow

        // 3. Header Title & Bot Branding (AWAN-MD Style)
        ctxCanvas.fillStyle = '#00ffcc';
        ctxCanvas.font = 'bold 55px sans-serif';
        ctxCanvas.fillText('MAUSAM FORECAST', 110, 220);

        ctxCanvas.fillStyle = '#cbd5e1';
        ctxCanvas.font = 'bold 28px sans-serif';
        ctxCanvas.fillText(`📍 ${name.toUpperCase()}, ${country.toUpperCase()}`, 110, 270);

        // Divider Line
        ctxCanvas.strokeStyle = 'rgba(0, 255, 204, 0.4)';
        ctxCanvas.lineWidth = 3;
        ctxCanvas.beginPath();
        ctxCanvas.moveTo(110, 310);
        ctxCanvas.lineTo(width - 110, 310);
        ctxCanvas.stroke();

        // 4. Dynamic Weather Info Rows Generator (Glass Effect Boxes)
        let startY = 400;
        const rowHeight = 110;

        function drawInfoRow(label, value, accentColor) {
            // Transparent Row Box Background (Glassmorphism look)
            ctxCanvas.fillStyle = 'rgba(30, 41, 59, 0.40)';
            ctxCanvas.beginPath();
            ctxCanvas.roundRect(110, startY, width - 220, 80, 18);
            ctxCanvas.fill();
            
            ctxCanvas.lineWidth = 1.5;
            ctxCanvas.strokeStyle = 'rgba(255, 255, 255, 0.1)';
            ctxCanvas.stroke();

            // Label
            ctxCanvas.fillStyle = '#e2e8f0';
            ctxCanvas.font = 'bold 30px sans-serif';
            ctxCanvas.fillText(label, 150, startY + 52);

            // Value
            ctxCanvas.fillStyle = accentColor;
            ctxCanvas.font = 'bold 32px sans-serif';
            ctxCanvas.textAlign = 'right';
            ctxCanvas.fillText(value, width - 150, startY + 52);
            ctxCanvas.textAlign = 'left'; // Reset

            startY += rowHeight;
        }

        drawInfoRow('Sheher / Location', name, '#ffffff');
        drawInfoRow('Mausam Halat', weatherDesc, '#38bdf8');
        drawInfoRow('Darja (Temp)', `${temp}°C`, '#facc15');
        drawInfoRow('Max / Min Temp', `${maxTemp}° / ${minTemp}°C`, '#fb7185');
        drawInfoRow('Barish ka Imkaan', `${rainChance}%`, '#34d399');
        drawInfoRow('Nami (Humidity)', `${humidity}%`, '#60a5fa');
        drawInfoRow('Hawa ki Raftar', `${windSpeed} km/h`, '#c084fc');

        // 5. Footer Branding (AWAN-MD & ZAHID TECHX)
        ctxCanvas.fillStyle = '#00ffcc';
        ctxCanvas.font = 'bold 26px sans-serif';
        ctxCanvas.textAlign = 'center';
        ctxCanvas.fillText('⚡ AWAN MD  |  POWERED BY ZAHID TECHX', width / 2, height - 160);

        const imageBuffer = canvas.toBuffer();

        // 6. WhatsApp Caption Text
        const caption = `🌤️ *${name}, ${country}*\n\n` +
                        `☀️ *Halat:* ${weatherDesc}\n` +
                        `🌡️ *Darja:* ${temp}°C (Feels like ${feelsLike}°C)\n` +
                        `📈 *Max / Min:* ${maxTemp}°C / ${minTemp}°C\n` +
                        `🌧️ *Barish ka chance:* ${rainChance}%\n` +
                        `💧 *Nami:* ${humidity}%\n` +
                        `💨 *Hawa:* ${windSpeed} km/h\n\n` +
                        `${ctx.config?.footer ? `${ctx.config.footer}` : ''}`;

        await conn.sendMessage(ctx.jid, { 
            image: imageBuffer, 
            caption: caption 
        }, { quoted: ctx.msg });

    } catch (e) { 
        console.error('[weather]', e.message); 
        await ctx.reply(`❌ Weather fail: ${e.message}`); 
    }
});
