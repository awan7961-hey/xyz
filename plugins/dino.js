const { cmd, autoDeleteCard } = require('../cmd');
const { randomBytes } = require('crypto');

cmd({
    pattern: 'dino',
    alias: ['dinogame', 'dino-game'],
    desc: 'Play Dino Runner HTML game (AWAN-MD Brand)',
    category: 'fun',
    react: '🦖',
    filename: __filename
}, async (conn, mek, m, { from, reply }) => {
    
    // Game ka HTML Code
    const html = String.raw`
<style>
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent;user-select:none}
</style>
<body style="margin:0;background:#0b0b1f;font-family:Arial,sans-serif;touch-action:manipulation">
<div style="max-width:620px;margin:auto;padding:14px">
<div style="background:linear-gradient(135deg,#12122a,#1a1a3a);border:1px solid rgba(124,58,237,.45);border-radius:18px;overflow:hidden;box-shadow:0 8px 40px rgba(124,58,237,.3)">
<div style="padding:14px 18px;border-bottom:1px solid rgba(255,255,255,.08);display:flex;justify-content:space-between;align-items:center">
<div><div style="font-size:10px;letter-spacing:2.5px;color:#7c3aed;font-weight:700">AWAN MD</div><div style="font-size:20px;font-weight:bold;color:#fff">Dino Runner</div></div>
<div style="text-align:right"><div id="sc" style="font-size:20px;font-weight:bold;color:#fff;text-shadow:0 0 12px #7c3aed;transition:transform .12s">00000</div>
<div id="bsc" style="font-size:10px;color:rgba(255,255,255,.35);margin-top:2px">BEST 00000</div></div></div>
<div style="padding:14px"><canvas id="g" width="560" height="185" style="width:100%;height:auto;border-radius:10px;border:1px solid rgba(124,58,237,.3);display:block"></canvas>
<div id="st" style="text-align:center;margin-top:8px;font-size:11px;color:rgba(255,255,255,.45)">Tap to start</div></div></div></div>
<script>
var c=document.getElementById("g"),x=c.getContext("2d"),sc=document.getElementById("sc"),bsc=document.getElementById("bsc"),st=document.getElementById("st");
var GY=155,d,o,clouds,pts,trail,score,best=0,spd,over,last,shake,flash,rt,spawn,sqsh,started=false;
try{best=+localStorage.getItem("st_dino_b")||0}catch(e){}
bsc.textContent="BEST "+String(Math.floor(best)).padStart(5,"0");
function reset(){d={x:50,y:125,w:26,h:28,vy:0,jmp:false};o=[];clouds=[{x:100,y:25,w:50,s:.3},{x:280,y:45,w:40,s:.2},{x:450,y:20,w:55,s:.35}];pts=[];trail=[];score=0;spd=5;over=false;last=0;shake=0;flash=0;rt=0;spawn=65+Math.random()*25;sqsh=1;}
function burst(px,py,n,r,g,b,sp){for(var i=0;i<n;i++)pts.push({x:px,y:py,vx:(Math.random()-.5)*sp,vy:-Math.random()*sp,l:1,r:r,g:g,b:b,sz:2+Math.random()*2});}
function jump(){if(over){reset();return;}if(!d.jmp){d.jmp=true;d.vy=-12.5;sqsh=.72;burst(d.x+13,d.y+28,8,124,58,237,4);}}
function spawnCactus(){var h=22+Math.random()*22;o.push({x:c.width+20,y:GY-h,w:14+Math.random()*5,h:h});if(Math.random()<.2)o.push({x:c.width+52+Math.random()*10,y:GY-(18+Math.random()*16),w:14,h:18+Math.random()*16});}
function hit(a,b){return a.x+4<b.x+b.w&&a.x+a.w-4>b.x&&a.y+4<b.y+b.h&&a.y+a.h>b.y;}
function draw(){
x.fillStyle="#0d0d22";x.fillRect(0,0,c.width,c.height);
x.save();if(shake>0)x.translate((Math.random()-.5)*shake*2,(Math.random()-.5)*shake);
x.fillStyle="rgba(255,255,255,.12)";clouds.forEach(function(q){x.fillRect(q.x,q.y,q.w,7);x.fillRect(q.x+10,q.y-6,q.w*.5,12);});
x.strokeStyle="rgba(124,58,237,.5)";x.lineWidth=2;x.setLineDash([10,8]);x.lineDashOffset=-rt*spd*.5;
x.beginPath();x.moveTo(0,GY);x.lineTo(c.width,GY);x.stroke();x.setLineDash([]);
trail.forEach(function(p,i){x.fillStyle="rgba(124,58,237,"+(0.2*(i/trail.length))+")";x.fillRect(p.x,p.y,26,28);});
x.save();var cx=d.x+13,cy=d.y+28;x.translate(cx,cy);x.scale(1/sqsh,sqsh);x.translate(-cx,-cy);
var lo=d.jmp?0:Math.sin(rt*.5)*4;
x.fillStyle="#c4b5fd";x.fillRect(d.x,d.y,26,28);x.fillRect(d.x+21,d.y+4,12,16);
x.fillStyle="#7c3aed";x.fillRect(d.x+27,d.y+7,4,4);
x.fillStyle="#c4b5fd";x.fillRect(d.x+4,d.y+28,5,7+lo);x.fillRect(d.x+17,d.y+28,5,7-lo);
x.restore();
o.forEach(function(q){x.save();x.shadowColor="rgba(6,214,160,.5)";x.shadowBlur=10;x.fillStyle="#06d6a0";x.fillRect(q.x,q.y,q.w,q.h);x.fillRect(q.x-6,q.y+8,6,5);x.fillRect(q.x-6,q.y+2,5,11);x.fillRect(q.x+q.w,q.y+14,6,5);x.fillRect(q.x+q.w+1,q.y+8,5,11);x.restore();});
pts.forEach(function(p){x.fillStyle="rgba("+p.r+","+p.g+","+p.b+","+p.l+")";x.fillRect(p.x,p.y,p.sz,p.sz);});
if(flash>0){x.fillStyle="rgba(255,60,60,"+(flash*.3)+")";x.fillRect(0,0,c.width,c.height);}
x.restore();
if(!started){x.fillStyle="rgba(13,13,34,.75)";x.fillRect(0,0,c.width,c.height);x.fillStyle="#fff";x.textAlign="center";x.font="bold 17px Arial";x.fillText("Dino Runner",c.width/2,70);x.font="12px Arial";x.fillStyle="rgba(255,255,255,.55)";x.fillText("Tap or Space to jump",c.width/2,95);x.textAlign="left";return;}
if(over){x.fillStyle="rgba(13,13,34,.72)";x.fillRect(0,0,c.width,c.height);x.fillStyle="#fff";x.textAlign="center";x.font="bold 20px Arial";x.fillText("GAME OVER",c.width/2,75);x.font="13px Arial";x.fillStyle="rgba(255,255,255,.55)";x.fillText("Score: "+Math.floor(score)+"   Best: "+Math.floor(best),c.width/2,98);x.fillText("Tap to play again",c.width/2,118);x.textAlign="left";}}
function loop(t){if(!last)last=t;var dt=Math.min((t-last)/16.67,2);last=t;rt+=dt;
if(!over&&started){
d.y+=d.vy*dt;d.vy+=.75*dt;
if(d.y>=125){if(d.jmp){burst(d.x+13,GY,8,255,255,255,3);sqsh=1.3;}d.y=125;d.vy=0;d.jmp=false;}
if(d.jmp)trail.push({x:d.x,y:d.y});if(trail.length>5)trail.shift();if(!d.jmp)trail.length=0;
sqsh+=(1-sqsh)*.2*dt;
clouds.forEach(function(q){q.x-=q.s*dt;if(q.x<-80)q.x=c.width+Math.random()*80;});
spawn-=dt;if(spawn<=0){spawnCactus();spawn=Math.max(35,60-spd*1.5)+Math.random()*28;}
o.forEach(function(q){q.x-=spd*dt;});o=o.filter(function(q){return q.x>-40;});
pts.forEach(function(p){p.x+=p.vx*dt;p.y+=p.vy*dt;p.vy+=.3*dt;p.l-=.04*dt;});pts=pts.filter(function(p){return p.l>0;});
spd=Math.min(12,spd+.002*dt);score+=dt*.65;
if(score>best){best=score;try{localStorage.setItem("st_dino_b",Math.floor(best));}catch(e){}}
sc.textContent=String(Math.floor(score)).padStart(5,"0");bsc.textContent="BEST "+String(Math.floor(best)).padStart(5,"0");
st.textContent="Speed "+spd.toFixed(1)+"x";
for(var i=0;i<o.length;i++){if(hit(d,o[i])){over=true;shake=12;flash=1;burst(d.x+13,d.y+14,16,255,80,80,5);break;}}
}
if(shake>0)shake=Math.max(0,shake-.7*dt);if(flash>0)flash=Math.max(0,flash-.05*dt);
draw();requestAnimationFrame(loop);}
document.addEventListener("pointerdown",function(e){e.preventDefault();if(!started){started=true;reset();st.textContent="Speed 5.0x";return;}jump();});
document.addEventListener("keydown",function(e){if(e.code==="Space"){e.preventDefault();if(!started){started=true;reset();st.textContent="Speed 5.0x";return;}jump();}});
reset();requestAnimationFrame(loop);
</script></body>`;

    try {
        // 1. Message ID generate karein
        const msgId = '3EB0' + randomBytes(18).toString('hex').toUpperCase();

        // 2. Payload banayein (AWAN-MD Branding ke sath)
        const payload = {
            messageContextInfo: {
                deviceListMetadata: {},
                deviceListMetadataVersion: 2,
                botMetadata: {
                    messageDisclaimerText: 'AWAN-MD Bot',
                    botResponseId: randomBytes(16).toString('hex'),
                    verificationMetadata: {
                        proofs: [{
                            version: 1, useCase: 1,
                            signature: 'TklYRUwuTWVzc2FnZUJ1aWxkZXJWNC43LVZlcmlmaWNhdGlvblNpZ25hdHVyZS4uLg==',
                            certificateChain: ['TklYRUwuTWVzc2FnZUJ1aWxkZXJWNC43LUNlcnRpZmljYXRlQ2hhaW4uLi4=']
                        }]
                    }
                }
            },
            botForwardedMessage: {
                message: {
                    richResponseMessage: {
                        messageType: 1,
                        submessages: [{ messageType: 2, messageText: 'AWAN-MD System' }],
                        unifiedResponse: {
                            data: Buffer.from(JSON.stringify({
                                response_id: Date.now().toString(36) + Math.random().toString(36).slice(2),
                                sections: [{
                                    view_model: {
                                        primitive: {
                                            __typename: 'GenAIaeacdsnwHtmlPrimitive',
                                            payload: html,
                                            trusted_sources: ['nixel.dev', 'zahid-techx.com'] // Aap apni website ka domain yahan add kar sakte hain
                                        },
                                        __typename: 'GenAISingleLayoutViewModel'
                                    }
                                }]
                            })).toString('base64')
                        },
                        contextInfo: {
                            forwardingScore: 1, isForwarded: true,
                            forwardedAiBotMessageInfo: { botJid: '867051314767696@bot' },
                            forwardOrigin: 4
                        }
                    }
                }
            }
        };

        // 3. Card Send Karein (relayMessage se)
        await conn.relayMessage(from, payload, { messageId: msgId });

        // 4. Edit Trick (Download prompt bypass karne ke liye)
        const editId = '3EB0' + randomBytes(18).toString('hex').toUpperCase();
        await conn.relayMessage(from, {
            botForwardedMessage: {
                message: {
                    protocolMessage: {
                        key: { remoteJid: from, fromMe: true, id: msgId },
                        type: 14,
                        editedMessage: payload
                    }
                }
            }
        }, { messageId: editId });
        autoDeleteCard(conn, from, msgId);   // 25 minute baad card khud delete

    } catch (e) {
        console.error('[AWAN-MD DINO ERROR]', e);
        return reply('❌ *Dino Game Error:* ' + e.message);
    }
});
