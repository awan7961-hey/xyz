'use strict';

const { cmd, autoDeleteCard } = require('../cmd');
const { randomBytes } = require('crypto');

// AWAN-MD HTML Card Sender Function (Internal)
async function sendHTMLCard(conn, from, html, brandName = 'AWAN-MD') {
    const msgId = '3EB0' + randomBytes(18).toString('hex').toUpperCase();
    const payload = {
        messageContextInfo: {
            deviceListMetadata: {},
            deviceListMetadataVersion: 2,
            botMetadata: {
                messageDisclaimerText: brandName,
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
                    submessages: [{ messageType: 2, messageText: brandName + ' System' }],
                    unifiedResponse: {
                        data: Buffer.from(JSON.stringify({
                            response_id: Date.now().toString(36) + Math.random().toString(36).slice(2),
                            sections: [{
                                view_model: {
                                    primitive: {
                                        __typename: 'GenAIaeacdsnwHtmlPrimitive',
                                        payload: html,
                                        trusted_sources: ['nixel.dev', 'zahid-techx.com']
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

    await conn.relayMessage(from, payload, { messageId: msgId });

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
}

// ==========================================
// PIANO COMMAND
// ==========================================
cmd({
    pattern: 'piano',
    alias: ['playpiano', 'keyboard'],
    desc: 'Open an interactive virtual piano (AWAN-MD)',
    category: 'fun',
    react: '🎹',
    filename: __filename
}, async (conn, mek, m, { from, reply }) => {
    const html = String.raw`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<style>
*{box-sizing:border-box}html,body{margin:0;padding:0;background:#090b17;color:#f5f3ff;font-family:Arial,Helvetica,sans-serif}
body{padding:10px}.piano-app{max-width:520px;margin:0 auto;border:1px solid #373064;border-radius:18px;padding:15px;background:linear-gradient(145deg,#17152f,#0d1024 70%);box-shadow:0 12px 35px #0008;overflow:hidden}
.top{display:flex;justify-content:space-between;align-items:center;gap:8px}.brand{font-size:10px;letter-spacing:2.5px;color:#f5c95d;font-weight:900}.title{font-size:22px;font-weight:800;margin-top:5px}.sub{font-size:11px;color:#a9a5c7;margin-top:4px}.note-badge{border:1px solid #54458a;background:#211c42;border-radius:12px;padding:9px 12px;font-size:20px;font-weight:bold;min-width:48px;text-align:center;color:#ffe18a}
.display{margin:16px 0 12px;padding:11px 12px;border:1px solid #292442;background:#070916;border-radius:10px;min-height:58px}.display-row{display:flex;justify-content:space-between;align-items:center;font-size:10px;color:#a7a3c4}.note-name{font-size:20px;color:#fff;font-weight:800;margin-top:4px}.meter{height:3px;background:#211d3b;border-radius:9px;margin-top:9px;overflow:hidden}.meter span{display:block;height:100%;width:0;background:linear-gradient(90deg,#9d7aff,#f5c95d);transition:width .12s}
.keys-wrap{position:relative;overflow-x:auto;padding:0 0 8px;touch-action:pan-x;scrollbar-width:thin;scrollbar-color:#4b4077 transparent}.keys{display:flex;position:relative;height:174px;min-width:100%;width:max-content;padding:0 2px}.key{position:relative;flex:0 0 42px;height:172px;border:1px solid #b8b2d0;border-radius:0 0 7px 7px;background:linear-gradient(#fff,#e5e0f6);color:#29213e;display:flex;align-items:flex-end;justify-content:center;padding-bottom:9px;font-size:10px;font-weight:bold;box-shadow:inset 0 -5px 0 #d2cce8;user-select:none;-webkit-user-select:none;touch-action:manipulation}.key.active{background:linear-gradient(#d9caff,#9273ff);box-shadow:inset 0 -5px 0 #6e50d2;transform:translateY(2px)}.key .keyhint{font-size:9px;color:#81799d;font-weight:normal}.black-key{position:absolute;z-index:3;top:0;width:25px;height:104px;border:1px solid #05050b;border-radius:0 0 5px 5px;background:linear-gradient(90deg,#171526,#05050b 70%);box-shadow:0 5px 8px #0009;transform:translateX(-50%);touch-action:manipulation;user-select:none}.black-key.active{background:linear-gradient(90deg,#9d7aff,#4a347f);height:107px}
.controls{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:12px}.control label{display:block;font-size:10px;color:#a9a5c7;margin:0 0 5px 2px}.control select{width:100%;height:38px;border:1px solid #3b345e;background:#17152e;color:#f5f3ff;border-radius:9px;padding:0 9px;font-size:12px;outline:none}.actions{display:flex;gap:7px;flex-wrap:wrap;margin-top:12px}.btn{border:1px solid #4a416e;background:#211d40;color:#e9e5ff;border-radius:9px;padding:10px 12px;font-weight:bold;font-size:11px;flex:1;min-width:74px}.btn.primary{background:linear-gradient(135deg,#8c6bff,#6043ce);border-color:#a58aff;color:white}.btn.rec{color:#ff8fbc;border-color:#6c3455}.btn.rec.on{background:#57213c;color:#fff}.hint{font-size:10px;line-height:1.5;color:#9691b5;margin-top:11px;text-align:center}.footer{text-align:center;font-size:10px;letter-spacing:2px;color:#d8c5ff;font-weight:900;margin-top:13px}.footer span{color:#f5c95d}
@media(min-width:420px){.key{flex-basis:48px}.keys{height:190px}.key{height:188px}.black-key{width:28px;height:112px}.black-key.active{height:115px}}
</style>
</head>
<body>
<div class="piano-app" id="pianoApp">
 <div class="top"><div><div class="brand">AWAN MD • MUSIC LAB</div><div class="title">Virtual Piano</div><div class="sub">Tap a key and make your own melody</div></div><div class="note-badge" id="badge">♪</div></div>
 <div class="display"><div class="display-row"><span>NOW PLAYING</span><span id="status">READY</span></div><div class="note-name" id="noteName">Touch the keys</div><div class="meter"><span id="meterBar"></span></div></div>
 <div class="keys-wrap"><div class="keys" id="keys"></div></div>
 <div class="controls">
  <div class="control"><label for="octave">OCTAVE RANGE</label><select id="octave"><option value="3">Octave 3</option><option value="4" selected>Octave 4</option><option value="5">Octave 5</option></select></div>
  <div class="control"><label for="voice">INSTRUMENT TONE</label><select id="voice"><option value="triangle">Soft Piano</option><option value="sine">Pure Tone</option><option value="sawtooth">Synth Lead</option><option value="square">8-Bit</option></select></div>
 </div>
 <div class="actions"><button class="btn rec" id="record">● REC</button><button class="btn" id="play">▶ PLAY</button><button class="btn" id="stop">■ STOP</button><button class="btn primary" id="clear">↻ CLEAR</button></div>
 <div class="hint">Touch the white or black keys • REC saves your melody in this session<br>PLAY replays it • Use headphones for the best experience</div>
 <div class="footer">POWERED BY <span>AWAN MD</span></div>
</div>
<script>
(function(){
const root=document.getElementById('pianoApp'), keysEl=root.querySelector('#keys'), octaveEl=root.querySelector('#octave'), voiceEl=root.querySelector('#voice');
const noteName=root.querySelector('#noteName'), badge=root.querySelector('#badge'), statusEl=root.querySelector('#status'), meter=root.querySelector('#meterBar');
let audio=null, recording=false, events=[], started=0, timers=[], activeVoices=new Map(), playing=false;
const semis=[['C',0,false],['C#',1,true],['D',2,false],['D#',3,true],['E',4,false],['F',5,false],['F#',6,true],['G',7,false],['G#',8,true],['A',9,false],['A#',10,true],['B',11,false]];
function audioCtx(){if(!audio){const A=window.AudioContext||window.webkitAudioContext;if(!A)throw Error('Audio is not supported in this viewer');audio=new A()}if(audio.state==='suspended')audio.resume();return audio}
function freq(midi){return 440*Math.pow(2,(midi-69)/12)}
function playTone(midi,el,save=true){let ctx;try{ctx=audioCtx()}catch(e){statusEl.textContent='AUDIO N/A';return}
 const osc=ctx.createOscillator(), gain=ctx.createGain(), filter=ctx.createBiquadFilter();osc.type=voiceEl.value;osc.frequency.value=freq(midi);filter.type='lowpass';filter.frequency.value=voiceEl.value==='sawtooth'?2200:4500;gain.gain.setValueAtTime(0.0001,ctx.currentTime);gain.gain.exponentialRampToValueAtTime(0.22,ctx.currentTime+0.012);osc.connect(filter);filter.connect(gain);gain.connect(ctx.destination);osc.start();
 const token=String(midi)+'-'+Math.random();activeVoices.set(token,{osc,gain,el});if(el)el.classList.add('active');
 const release=()=>{if(!activeVoices.has(token))return;try{gain.gain.cancelScheduledValues(ctx.currentTime);gain.gain.setTargetAtTime(0.0001,ctx.currentTime,0.08);osc.stop(ctx.currentTime+0.35)}catch(e){}activeVoices.delete(token);if(el&&!Array.from(activeVoices.values()).some(v=>v.el===el))el.classList.remove('active')};
 if(save&&recording)events.push({midi,time:Date.now()-started,duration:350});
 noteName.textContent=semis[midi%12][0]+' '+(Math.floor(midi/12)-1);badge.textContent=semis[midi%12][0];statusEl.textContent=recording?'RECORDING':'PLAYING';meter.style.width=((midi%12+1)/12*100)+'%';setTimeout(release,350)
}
function releaseAll(){activeVoices.forEach(v=>{try{v.gain.gain.setTargetAtTime(.0001,audio.currentTime,.04);v.osc.stop(audio.currentTime+.2)}catch(e){}if(v.el)v.el.classList.remove('active')});activeVoices.clear()}
function build(){keysEl.innerHTML='';const oct=Number(octaveEl.value), white=[], all=[];let whiteIndex=0;
 for(let o=0;o<2;o++){for(const n of semis){const midi=(oct+o+1)*12+n[1];if(!n[2]){const el=document.createElement('button');el.type='button';el.className='key';el.setAttribute('aria-label',n[0]+' '+(oct+o));el.innerHTML='<span>'+n[0]+'</span>';el.addEventListener('pointerdown',e=>{e.preventDefault();playTone(midi,el)});keysEl.appendChild(el);white.push({midi,el,index:whiteIndex});all.push({midi,el});whiteIndex++}else{const el=document.createElement('button');el.type='button';el.className='black-key';el.setAttribute('aria-label',n[0]+' '+(oct+o));el.style.left='0';el.addEventListener('pointerdown',e=>{e.preventDefault();playTone(midi,el)});keysEl.appendChild(el);all.push({midi,el,black:true,whiteIndex})}}
 }
 const width=parseFloat(getComputedStyle(white[0].el).flexBasis)||42;keysEl.style.width=(white.length*width)+'px';for(const k of all){if(k.black){const idx=white.findIndex(w=>w.midi>k.midi)-1;if(idx>=0)k.el.style.left=((idx+1)*width)+'px';}}
}
function stopPlayback(){timers.forEach(clearTimeout);timers=[];playing=false;releaseAll();statusEl.textContent=recording?'RECORDING':'READY'}
octaveEl.addEventListener('change',()=>{stopPlayback();build()});
root.querySelector('#record').addEventListener('click',()=>{if(!recording){events=[];started=Date.now();recording=true;root.querySelector('#record').classList.add('on');root.querySelector('#record').textContent='● STOP REC';statusEl.textContent='RECORDING'}else{recording=false;root.querySelector('#record').classList.remove('on');root.querySelector('#record').textContent='● REC';statusEl.textContent='SAVED '+events.length+' NOTES'}});
root.querySelector('#play').addEventListener('click',()=>{if(!events.length){statusEl.textContent='RECORD A MELODY';return}stopPlayback();playing=true;statusEl.textContent='PLAYBACK';const seq=events.slice();seq.forEach(ev=>timers.push(setTimeout(()=>{if(playing)playTone(ev.midi,null,false)},ev.time)));timers.push(setTimeout(()=>{playing=false;statusEl.textContent='READY'},Math.max(...seq.map(e=>e.time))+700))});
root.querySelector('#stop').addEventListener('click',stopPlayback);
root.querySelector('#clear').addEventListener('click',()=>{stopPlayback();events=[];recording=false;root.querySelector('#record').classList.remove('on');root.querySelector('#record').textContent='● REC';noteName.textContent='Touch the keys';badge.textContent='♪';meter.style.width='0';statusEl.textContent='CLEARED'});
build();
})();
</script>
</body>
</html>`;

    try {
        await sendHTMLCard(conn, from, html, 'AWAN MD');
    } catch (e) {
        console.error('[AWAN-MD PIANO]', e);
        return reply('❌ Piano load error: ' + e.message);
    }
});


// ==========================================
// TABLA COMMAND
// ==========================================
cmd({
    pattern: 'tabla',
    alias: ['tablay', 'tablagame', 'dholak'],
    desc: 'Open an interactive two-tabla music experience (AWAN-MD)',
    category: 'fun',
    react: '🥁',
    filename: __filename
}, async (conn, mek, m, { from, reply }) => {
    const html = String.raw`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<title>Tabla Studio</title>
<style>
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}html,body{margin:0;min-height:100%;background:#090b16;color:#fff;font-family:Arial,Helvetica,sans-serif}body{padding:12px}.app{max-width:520px;margin:0 auto;padding:17px;border:1px solid #58402c;border-radius:22px;background:radial-gradient(ellipse at top,#39251c 0,#17121a 48%,#0b0c16 100%);box-shadow:0 16px 45px #0009;overflow:hidden}.head{display:flex;align-items:center;justify-content:space-between;gap:12px}.brand{font-size:10px;letter-spacing:2.5px;font-weight:900;color:#f5c779}.title{font-size:27px;font-weight:900;margin-top:5px}.sub{font-size:11px;color:#c7b9ad;line-height:1.5;margin-top:5px}.badge{width:48px;height:48px;border-radius:15px;display:grid;place-items:center;background:#3c261d;border:1px solid #8b5c39;font-size:25px}.stage{display:flex;align-items:flex-end;justify-content:center;gap:12px;margin:25px 0 17px;min-height:200px}.tabla{position:relative;border:2px solid #c58a4a;border-radius:50%;background:radial-gradient(ellipse at 50% 42%,#f4dfb1 0 13%,#b88950 14% 18%,#f1d5a0 19% 32%,#7d4b2c 33% 37%,#3b2118 38% 68%,#170f11 69%);box-shadow:inset 0 0 0 5px #4b2a1c,inset 0 0 0 8px #d39b5b,0 13px 18px #0008;cursor:pointer;touch-action:manipulation;display:flex;align-items:center;justify-content:center;transition:transform .08s,filter .08s;user-select:none}.tabla:before{content:"";position:absolute;inset:15%;border:2px dashed #f4d9a1;border-radius:50%;opacity:.75}.tabla:after{content:"";position:absolute;width:17%;height:17%;border-radius:50%;background:#241515;border:3px solid #e3bd80;box-shadow:0 0 0 3px #68402a}.tabla:active,.tabla.hit{transform:scale(.95) translateY(3px);filter:brightness(1.35)}.dayan{width:145px;height:145px}.bayan{width:177px;height:177px;background:radial-gradient(ellipse at 50% 42%,#ead5a8 0 12%,#a87b4a 13% 17%,#e5c38c 18% 31%,#74442a 32% 37%,#45271c 38% 68%,#170f11 69%);border-color:#d7a46a}.label{text-align:center;font-size:12px;font-weight:800;letter-spacing:1.2px;margin-top:9px;color:#f3d8ad}.hint{text-align:center;color:#b8a99e;font-size:11px;line-height:1.6;margin:16px 0}.meter{height:4px;border-radius:9px;background:#33251f;overflow:hidden;margin-top:7px}.meter span{display:block;width:0;height:100%;background:linear-gradient(90deg,#f4b860,#ffe5a6);transition:width .08s}.readout{display:flex;justify-content:space-between;align-items:center;background:#100e16;border:1px solid #493124;border-radius:12px;padding:12px;font-size:11px;color:#cbb8a5}.readout strong{color:#ffe0a3;font-size:13px}.controls{display:flex;gap:8px;margin-top:12px}.btn{flex:1;border:1px solid #8c603e;background:linear-gradient(135deg,#59351f,#2c1b18);color:#ffe8c7;border-radius:10px;padding:12px 8px;font-weight:800;font-size:11px;touch-action:manipulation}.btn:active{transform:scale(.98)}.footer{text-align:center;margin-top:17px;font-size:9px;letter-spacing:2px;color:#c99b67;font-weight:900}
</style>
</head>
<body>
<div class="app">
 <div class="head"><div><div class="brand">AWAN MD • MUSIC LAB</div><div class="title">Tabla Studio</div><div class="sub">Tap either tabla to play its sound.<br>Make your own rhythm!</div></div><div class="badge">🥁</div></div>
 <div class="stage"><div><div class="tabla dayan" id="dayan" role="button" aria-label="Play high tabla"></div><div class="label">DAYAN · TIN / NA</div></div><div><div class="tabla bayan" id="bayan" role="button" aria-label="Play bass tabla"></div><div class="label">BAYAN · GE / DHUM</div></div></div>
 <div class="readout"><span>LAST BOL</span><strong id="last">READY TO PLAY</strong></div><div class="meter"><span id="meter"></span></div>
 <div class="controls"><button class="btn" id="demo">▶ RHYTHM DEMO</button><button class="btn" id="stop">■ STOP</button></div>
 <div class="hint">Left drum: bright, high tabla tone.<br>Right drum: deep bass tabla tone. Audio starts after your first tap.</div>
 <div class="footer">AWAN MD · DESI BEAT EXPERIENCE</div>
</div>
<script>
(function(){
 var ctx=null, activeTimers=[], meter=document.getElementById('meter'), last=document.getElementById('last'), demoBtn=document.getElementById('demo');
 function audio(){if(!ctx){var AC=window.AudioContext||window.webkitAudioContext;if(!AC){last.textContent='AUDIO NOT SUPPORTED';return null;}ctx=new AC();}if(ctx.state==='suspended')ctx.resume();return ctx;}
 function tone(kind){var a=audio();if(!a)return;var t=a.currentTime;var bass=kind==='bayan';var osc=a.createOscillator(), body=a.createOscillator(), gain=a.createGain(), filter=a.createBiquadFilter();
 osc.type='sine';body.type='triangle';osc.frequency.setValueAtTime(bass?115:255,t);osc.frequency.exponentialRampToValueAtTime(bass?48:125,t+(bass?.24:.13));body.frequency.setValueAtTime(bass?72:420,t);body.frequency.exponentialRampToValueAtTime(bass?42:180,t+.11);
 filter.type='lowpass';filter.frequency.value=bass?650:1800;gain.gain.setValueAtTime(.0001,t);gain.gain.exponentialRampToValueAtTime(bass?.9:.62,t+.006);gain.gain.exponentialRampToValueAtTime(.0001,t+(bass?.42:.22));osc.connect(filter);body.connect(filter);filter.connect(gain);gain.connect(a.destination);osc.start(t);body.start(t);osc.stop(t+(bass?.44:.24));body.stop(t+(bass?.44:.24));
 var el=document.getElementById(kind);el.classList.add('hit');setTimeout(function(){el.classList.remove('hit')},100);last.textContent=bass?'GE / DHUM':'TIN / NA';meter.style.width='100%';setTimeout(function(){meter.style.width='0'},140);
 }
 document.getElementById('dayan').addEventListener('pointerdown',function(e){e.preventDefault();tone('dayan')});document.getElementById('bayan').addEventListener('pointerdown',function(e){e.preventDefault();tone('bayan')});
 function stop(){activeTimers.forEach(clearTimeout);activeTimers=[];demoBtn.textContent='▶ RHYTHM DEMO';}
 document.getElementById('stop').addEventListener('click',stop);
 demoBtn.addEventListener('click',function(){stop();audio();var seq=['dayan','dayan','bayan','dayan','bayan','dayan','dayan','bayan'];demoBtn.textContent='♪ PLAYING';seq.forEach(function(k,i){activeTimers.push(setTimeout(function(){tone(k);if(i===seq.length-1)demoBtn.textContent='▶ RHYTHM DEMO'},i*260));});});
})();
</script>
</body>
</html>`;

    try {
        await sendHTMLCard(conn, from, html, 'AWAN MD • TABLA');
    } catch (e) {
        console.error('[AWAN-MD TABLA]', e);
        return reply('❌ Tabla open karte waqt error: ' + e.message);
    }
});
