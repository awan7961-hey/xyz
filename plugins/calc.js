
// ============================================================
// AWAN-MD SCIENTIFIC CALCULATOR
// Command: .calculator | .calc
// Self-contained HTML5 scientific calculator
// ============================================================

const { cmd, autoDeleteCard } = require('../cmd');
const { randomBytes } = require('crypto');

cmd({
    pattern: 'calculator',
    alias: ['calc', 'scientificcalc', 'dotcalculator'],
    desc: 'Open AWAN-MD scientific calculator',
    category: 'utility',
    react: '🧮',
    filename: __filename
}, async (conn, mek, m, { from, reply }) => {

    const html = String.raw`
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<meta name="theme-color" content="#10121b">
<title>AWAN-MD Scientific Calculator</title>
<style>
:root{color-scheme:dark;--bg:#10121b;--panel:#1a1d29;--panel2:#222635;--key:#303442;--key2:#3b4050;--ink:#f5f6ff;--muted:#9299ad;--violet:#9b83ff;--cyan:#6ee7e0;--yellow:#f6d65b;--orange:#ffad68;--line:rgba(255,255,255,.08)}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
html,body{margin:0;min-height:100%;background:radial-gradient(ellipse at 50% -10%,#29264b 0,#151725 42%,#0d0f17 100%);font-family:Inter,system-ui,-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:var(--ink);overscroll-behavior:none}
body{padding:12px 10px 22px;touch-action:pan-y}
button{font:inherit;color:inherit;border:0;cursor:pointer;user-select:none;touch-action:manipulation}
.app{width:min(100%,650px);margin:0 auto;border:1px solid rgba(181,166,255,.17);border-radius:25px;padding:12px;background:linear-gradient(145deg,rgba(37,40,58,.96),rgba(19,21,32,.98));box-shadow:0 25px 75px #0009,inset 0 1px 0 #ffffff12;overflow:hidden}
.top{display:flex;align-items:center;justify-content:space-between;padding:4px 3px 13px;gap:8px}
.brand{display:flex;align-items:center;gap:10px;min-width:0}
.logo{width:39px;height:39px;border-radius:13px;display:grid;place-items:center;font-size:21px;background:linear-gradient(145deg,#7963db,#423b79);box-shadow:0 5px 18px #8067e64d,inset 0 1px 0 #ffffff55}
.brand b{display:block;font-size:13px;letter-spacing:1.8px}
.brand small{display:block;color:var(--muted);font-size:9px;letter-spacing:1.7px;margin-top:3px}
.top-actions{display:flex;gap:7px}
.topbtn{width:36px;height:36px;border-radius:12px;background:linear-gradient(145deg,#343849,#242837);box-shadow:4px 4px 9px #090a1090,-3px -3px 8px #ffffff09;border:1px solid var(--line);font-size:16px}
.topbtn:active,.key:active{transform:translateY(2px) scale(.97);filter:brightness(1.2)}
.display{position:relative;min-height:158px;padding:16px 17px 14px;border-radius:19px;background:linear-gradient(145deg,#e0e7e7,#cbd6d7);color:#272b50;box-shadow:inset 4px 4px 10px #89999a55,inset -3px -3px 8px #ffffffa8,0 8px 22px #0003;overflow:hidden}
.display:after{content:"";position:absolute;inset:0;pointer-events:none;background:linear-gradient(120deg,#ffffff22,transparent 35%,transparent 70%,#ffffff15)}
.display-label{font-size:9px;color:#606a7b;letter-spacing:1.7px;font-weight:800}
.expr{min-height:34px;margin-top:12px;font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:clamp(17px,4vw,25px);overflow-wrap:anywhere;white-space:pre-wrap;color:#34365f}
.result{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:clamp(27px,7vw,39px);font-weight:700;text-align:right;line-height:1.2;min-height:48px;overflow-wrap:anywhere;color:#292c58;margin-top:7px}
.result.error{font-size:18px;color:#b8324a}
.display-foot{display:flex;justify-content:space-between;align-items:center;font-size:10px;color:#647080;margin-top:5px}
.modebar{display:flex;gap:7px;align-items:center;margin:12px 1px 10px;overflow-x:auto;scrollbar-width:none}
.modebar::-webkit-scrollbar{display:none}
.pill{flex:0 0 auto;padding:8px 12px;border-radius:10px;background:#292d3b;border:1px solid var(--line);font-size:10px;font-weight:800;letter-spacing:.8px;color:#b8bfd0}
.pill.active{background:linear-gradient(145deg,#594d91,#403969);color:#fff;border-color:#a18cff77;box-shadow:0 4px 13px #7661d844}
.pill.mode{color:var(--yellow)}
.keys{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:8px}
.key{position:relative;min-width:0;min-height:57px;border-radius:14px;background:linear-gradient(145deg,#3a3e4d,#292d3a);border:1px solid #ffffff0d;box-shadow:5px 5px 10px #080a1290,-3px -3px 8px #ffffff08,inset 0 1px 0 #ffffff0c;display:flex;align-items:center;justify-content:center;flex-direction:column;font-size:clamp(14px,3.8vw,20px);font-weight:500;transition:transform .11s,filter .11s,box-shadow .11s;overflow:hidden}
.key .sub{font-size:8px;line-height:1;color:var(--yellow);font-weight:800;position:absolute;top:5px;left:6px;letter-spacing:.2px}
.key.fn{color:#e5e6f4;background:linear-gradient(145deg,#343848,#262a37)}
.key.num{font-size:clamp(21px,5.3vw,28px);background:linear-gradient(145deg,#292e3b,#202430)}
.key.op{color:#f7d875;background:linear-gradient(145deg,#464153,#302d3d);font-size:24px}
.key.utility{background:linear-gradient(145deg,#5c4c93,#42376e);color:#fff}
.key.warn{background:linear-gradient(145deg,#ffbd79,#e98948);color:#281b1a;font-size:19px;font-weight:800}
.key.equals{background:linear-gradient(145deg,#65d9d1,#3a9eaa);color:#092b34;font-size:25px;font-weight:900}
.key.wide{grid-column:span 2}
.key:focus-visible,.topbtn:focus-visible,.pill:focus-visible{outline:2px solid var(--cyan);outline-offset:2px}
.hint{text-align:center;color:#858ba0;font-size:10px;margin:13px 4px 2px;letter-spacing:.3px}
.panel{display:none;margin-top:12px;padding:13px;border:1px solid var(--line);border-radius:16px;background:#171a26}
.panel.show{display:block;animation:pop .18s ease-out}
@keyframes pop{from{opacity:0;transform:translateY(5px)}to{opacity:1;transform:none}}
.panel h3{margin:0 0 10px;font-size:13px;color:#dcd8ff}
.panel input{width:100%;padding:13px;border-radius:11px;border:1px solid #ffffff1c;background:#0e111b;color:#fff;font-size:16px;outline:none}
.panel-actions{display:flex;gap:8px;margin-top:9px}
.panel-actions button{flex:1;padding:11px;border-radius:10px;background:#38334f;color:#fff;font-size:12px}
.history-list{max-height:210px;overflow:auto;display:grid;gap:7px}
.hist{padding:10px;border-radius:10px;background:#252938;text-align:left;width:100%;font-size:12px}
.hist small{display:block;color:#9ba2b5;margin-top:4px;overflow-wrap:anywhere}
.solver-out{margin-top:10px;color:var(--cyan);font:14px ui-monospace,monospace;white-space:pre-wrap;overflow-wrap:anywhere}
body.light{background:linear-gradient(145deg,#e8eaf3,#cfd5e4);color:#22283b}
body.light .app{background:linear-gradient(145deg,#f7f8ff,#e3e7f2);border-color:#b9bfd4;box-shadow:0 20px 55px #5d648033,inset 0 1px 0 #fff}
body.light .brand small,body.light .hint{color:#687087}
body.light .topbtn,body.light .pill{background:linear-gradient(145deg,#fff,#dfe3ef);color:#39415a;border-color:#cbd0df;box-shadow:3px 3px 7px #9ba2b866,-2px -2px 6px #fff}
body.light .pill.active{background:linear-gradient(145deg,#8876d7,#6558a8);color:#fff}
body.light .key{background:linear-gradient(145deg,#fff,#dce1ed);color:#30364d;border-color:#cbd0df;box-shadow:4px 4px 8px #a4abc077,-3px -3px 7px #fff}
body.light .key.num{background:linear-gradient(145deg,#f8faff,#d9deeb)}
body.light .key.utility{background:linear-gradient(145deg,#8d7bdc,#695bb0);color:#fff}
body.light .key.warn{background:linear-gradient(145deg,#ffc58d,#ee995c);color:#38251b}
body.light .key.equals{background:linear-gradient(145deg,#7be4dc,#48b6c0);color:#12363a}
body.light .panel{background:#edf0f8;border-color:#cbd0df}
body.light .panel input{background:#fff;color:#20263a;border-color:#cbd0df}
body.light .hist{background:#fff;color:#28304a}
@media(max-width:390px){.app{padding:9px;border-radius:20px}.keys{gap:6px}.key{min-height:53px;border-radius:12px}.display{min-height:145px;padding:13px}.key .sub{font-size:7px}}
@media(min-width:560px){.key{min-height:63px}.display{min-height:174px}}
</style>
</head>
<body>
<main class="app">
 <header class="top">
  <div class="brand"><div class="logo">∑</div><div><b>AWAN-MD</b><small>SCIENTIFIC CALCULATOR</small></div></div>
  <div class="top-actions">
   <button class="topbtn" id="historyBtn" title="History">◷</button>
   <button class="topbtn" id="themeBtn" title="Change theme">◐</button>
   <button class="topbtn" id="copyBtn" title="Copy result">⧉</button>
  </div>
 </header>
 <section class="display" aria-live="polite">
  <div class="display-label">CALCULATION / INPUT</div>
  <div class="expr" id="expr">0</div>
  <div class="result" id="result">0</div>
  <div class="display-foot"><span id="status">READY</span><span id="memoryStatus">M: 0</span></div>
 </section>
 <nav class="modebar">
  <button class="pill active" id="degBtn">DEG</button>
  <button class="pill" id="radBtn">RAD</button>
  <button class="pill" id="shiftBtn">SHIFT</button>
  <button class="pill" id="alphaBtn">ALPHA</button>
  <button class="pill" id="solverBtn">SOLVE x</button>
  <button class="pill" id="historyToggle">HISTORY</button>
 </nav>
 <section class="keys" id="keys">
  <button class="key fn" data-v="sin("><span class="sub">sin⁻¹</span>sin</button>
  <button class="key fn" data-v="cos("><span class="sub">cos⁻¹</span>cos</button>
  <button class="key fn" data-v="tan("><span class="sub">tan⁻¹</span>tan</button>
  <button class="key fn" data-v="log("><span class="sub">10ˣ</span>log</button>
  <button class="key fn" data-v="ln("><span class="sub">eˣ</span>ln</button>
  <button class="key fn" data-v="sqrt("><span class="sub">∛</span>√</button>

  <button class="key fn" data-v="(">(</button>
  <button class="key fn" data-v=")">)</button>
  <button class="key fn" data-v="^2">x²</button>
  <button class="key fn" data-v="^">xʸ</button>
  <button class="key fn" data-v="!">x!</button>
  <button class="key fn" data-v="abs(">|x|</button>

  <button class="key fn" data-v="pi">π</button>
  <button class="key fn" data-v="e">e</button>
  <button class="key fn" data-v="Ans">Ans</button>
  <button class="key fn" data-v="%" >%</button>
  <button class="key fn" data-v="round(">Rnd</button>
  <button class="key fn" data-v="1/(">1/x</button>

  <button class="key utility" data-action="memory-clear">MC</button>
  <button class="key utility" data-action="memory-recall">MR</button>
  <button class="key utility" data-action="memory-add">M+</button>
  <button class="key utility" data-action="memory-sub">M−</button>
  <button class="key warn" data-action="delete">DEL</button>
  <button class="key warn" data-action="clear">AC</button>

  <button class="key num" data-v="7">7</button>
  <button class="key num" data-v="8">8</button>
  <button class="key num" data-v="9">9</button>
  <button class="key op" data-v="/">÷</button>
  <button class="key op" data-v="*">×</button>
  <button class="key fn" data-action="sign">±</button>

  <button class="key num" data-v="4">4</button>
  <button class="key num" data-v="5">5</button>
  <button class="key num" data-v="6">6</button>
  <button class="key op" data-v="-">−</button>
  <button class="key op" data-v="+">+</button>
  <button class="key fn" data-v=".">.</button>

  <button class="key num" data-v="1">1</button>
  <button class="key num" data-v="2">2</button>
  <button class="key num" data-v="3">3</button>
  <button class="key fn" data-v="10^(">10ˣ</button>
  <button class="key fn" data-v="exp(">EXP</button>
  <button class="key fn" data-v="floor(">FLOOR</button>

  <button class="key num wide" data-v="0">0</button>
  <button class="key num" data-v="00">00</button>
  <button class="key fn" data-v=",">,</button>
  <button class="key equals wide" data-action="equals">=</button>
 </section>

 <section class="panel" id="historyPanel">
  <h3>Calculation history</h3>
  <div class="history-list" id="historyList">
   <div style="color:#9299ad;font-size:12px">No calculations yet.</div>
  </div>
  <div class="panel-actions">
   <button id="clearHistory">Clear history</button>
   <button id="closeHistory">Close</button>
  </div>
 </section>

 <section class="panel" id="solverPanel">
  <h3>Quadratic equation solver</h3>
  <input id="equation" value="x^2 + 2*x - 3 = 2*x + 6" aria-label="Equation">
  <div class="panel-actions">
   <button id="solveBtn">Solve equation</button>
   <button id="closeSolver">Close</button>
  </div>
  <div class="solver-out" id="solverOut">Enter an equation containing x. Supports linear and quadratic equations.</div>
 </section>

 <div class="hint">Tap keys or use your keyboard · Enter = calculate · Esc = clear</div>
</main>

<script>
(function(){
'use strict';

const $=id=>document.getElementById(id);
let expression='',answer=0,memory=0,angle='DEG',shift=false,alpha=false,history=[];
const exprEl=$('expr'),resultEl=$('result');

function safeStore(key,value){
 try{localStorage.setItem(key,value)}catch(e){}
}

function readStore(key,fallback){
 try{return localStorage.getItem(key)||fallback}catch(e){return fallback}
}

function fmt(n){
 if(!Number.isFinite(n))throw Error('Math error');
 if(Math.abs(n)<1e-12)n=0;
 return Number(n.toPrecision(12)).toString();
}

function display(){
 exprEl.textContent=expression||'0';
 $('memoryStatus').textContent='M: '+fmt(memory);
 try{
  resultEl.textContent=expression?fmt(evaluate(expression)):fmt(answer);
  resultEl.classList.remove('error');
  $('status').textContent=angle+' MODE · READY';
 }catch(e){
  resultEl.textContent=expression?'…':'0';
  resultEl.classList.remove('error');
  $('status').textContent='INPUT';
 }
}

function insert(v){
 if(expression==='0'&&/^[0-9.]$/.test(v))expression='';
 expression+=v;
 display();
}

function currentValue(){
 return expression?evaluate(expression):answer;
}

function factorial(n){
 if(n<0||n>170||Math.floor(n)!==n)
  throw Error('Factorial needs integer 0–170');
 let r=1;
 for(let i=2;i<=n;i++)r*=i;
 return r;
}

function tokenize(s){
 s=s.replace(/×/g,'*')
    .replace(/÷/g,'/')
    .replace(/−/g,'-')
    .replace(/π/g,'pi')
    .replace(/\s+/g,'');

 const out=[];
 let i=0;

 while(i<s.length){
  const rest=s.slice(i);
  const num=rest.match(/^(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/i);
  const word=rest.match(/^[A-Za-z_]+/);

  if(num){
   out.push({t:'n',v:Number(num[0])});
   i+=num[0].length;
   continue;
  }

  if(word){
   out.push({t:'id',v:word[0]});
   i+=word[0].length;
   continue;
  }

  if('+-*/^%!(),='.includes(s[i])){
   out.push({t:s[i],v:s[i]});
   i++;
   continue;
  }

  throw Error('Invalid character: '+s[i]);
 }

 const fixed=[];

 for(let j=0;j<out.length;j++){
  const a=out[j],b=out[j+1];
  fixed.push(a);

  if(b&&(
   ((a.t==='n'||a.t===')'||a.t==='!')&&
    (b.t==='id'||b.t==='('||b.t==='n'))||
   (a.t==='id'&&b.t==='('&&
    !['sin','cos','tan','asin','acos','atan',
      'sinh','cosh','tanh','sqrt','cbrt','log',
      'ln','abs','floor','ceil','round','exp'
     ].includes(a.v.toLowerCase()))
  )){
   fixed.push({t:'*',v:'*'});
  }
 }

 return fixed;
}

function evaluate(source,vars={}){
 const t=tokenize(source);
 let p=0;

 const peek=()=>t[p]||{t:'end'};
 const take=()=>t[p++];

 const angleIn=v=>angle==='DEG'?v*Math.PI/180:v;
 const angleOut=v=>angle==='DEG'?v*180/Math.PI:v;

 const constants={
  pi:Math.PI,
  e:Math.E,
  ans:answer,
  ...vars
 };

 const funcs={
  sin:v=>Math.sin(angleIn(v)),
  cos:v=>Math.cos(angleIn(v)),
  tan:v=>Math.tan(angleIn(v)),
  asin:v=>angleOut(Math.asin(v)),
  acos:v=>angleOut(Math.acos(v)),
  atan:v=>angleOut(Math.atan(v)),
  sinh:v=>Math.sinh(v),
  cosh:v=>Math.cosh(v),
  tanh:v=>Math.tanh(v),
  sqrt:Math.sqrt,
  cbrt:Math.cbrt,
  log:v=>Math.log10(v),
  ln:Math.log,
  abs:Math.abs,
  floor:Math.floor,
  ceil:Math.ceil,
  round:Math.round,
  exp:Math.exp
 };

 function primary(){
  const q=take();

  if(q.t==='n')return q.v;
  if(q.t==='+')return primary();
  if(q.t==='-')return -primary();

  if(q.t==='('){
   const v=add();
   if(take().t!==')')throw Error('Missing )');
   return v;
  }

  if(q.t==='id'){
   const name=q.v.toLowerCase();

   if(Object.prototype.hasOwnProperty.call(constants,name))
    return constants[name];

   if(funcs[name]){
    if(take().t!=='(')throw Error('Expected ( after '+name);
    const a=add();
    if(take().t!==')')throw Error('Missing )');
    return funcs[name](a);
   }

   throw Error('Unknown function or value: '+q.v);
  }

  throw Error('Incomplete expression');
 }

 function postfix(){
  let v=primary();

  while(peek().t==='!'||peek().t==='%'){
   const op=take().t;
   v=op==='!'?factorial(v):v/100;
  }

  return v;
 }

 function power(){
  let v=postfix();
  if(peek().t==='^'){
   take();
   v=Math.pow(v,unary());
  }
  return v;
 }

 function unary(){
  if(peek().t==='+'){
   take();
   return unary();
  }
  if(peek().t==='-'){
   take();
   return -unary();
  }
  return power();
 }

 function mul(){
  let v=unary();

  while(['*','/','%','id'].includes(peek().t)&&peek().t!=='id'){
   const op=take().t;
   const b=unary();
   v=op==='*'?v*b:op==='/'?v/b:v%b;
  }

  return v;
 }

 function add(){
  let v=mul();

  while(peek().t==='+'||peek().t==='-'){
   const op=take().t;
   const b=mul();
   v=op==='+'?v+b:v-b;
  }

  return v;
 }

 const value=add();

 if(peek().t!=='end')throw Error('Unexpected input');
 if(!Number.isFinite(value))throw Error('Math error');

 return value;
}

function calculate(){
 try{
  const val=evaluate(expression);
  answer=val;

  const row={e:expression,r:fmt(val)};
  history.unshift(row);
  history=history.slice(0,60);

  safeStore('awan_calc_history',JSON.stringify(history));

  resultEl.textContent=fmt(val);
  resultEl.classList.remove('error');
  $('status').textContent='CALCULATED';

  renderHistory();

  expression=fmt(val);
  exprEl.textContent=expression;

 }catch(e){
  resultEl.textContent=e.message;
  resultEl.classList.add('error');
  $('status').textContent='CHECK INPUT';
 }
}

function renderHistory(){
 const box=$('historyList');
 box.innerHTML='';

 if(!history.length){
  box.innerHTML='<div style="color:#9299ad;font-size:12px">No calculations yet.</div>';
  return;
 }

 history.forEach((h,i)=>{
  const b=document.createElement('button');
  b.className='hist';
  b.innerHTML='<span></span><small></small>';
  b.children[0].textContent=h.e;
  b.children[1].textContent='= '+h.r;

  b.addEventListener('click',()=>{
   expression=h.r;
   answer=Number(h.r);
   display();
   $('historyPanel').classList.remove('show');
  });

  box.appendChild(b);
 });
}

function action(a){
 try{
  if(a==='clear'){
   expression='';
   resultEl.classList.remove('error');
   display();
  }
  else if(a==='delete'){
   expression=expression.slice(0,-1);
   display();
  }
  else if(a==='equals'){
   calculate();
  }
  else if(a==='sign'){
   if(!expression)expression='-';
   else expression='-('+expression+')';
   display();
  }
  else if(a==='memory-clear'){
   memory=0;
   display();
  }
  else if(a==='memory-recall'){
   insert(fmt(memory));
  }
  else if(a==='memory-add'){
   memory+=currentValue();
   display();
  }
  else if(a==='memory-sub'){
   memory-=currentValue();
   display();
  }
 }catch(e){
  resultEl.textContent=e.message;
  resultEl.classList.add('error');
 }
}

$('keys').addEventListener('click',e=>{
 const b=e.target.closest('button');
 if(!b)return;

 const a=b.dataset.action;
 const v=b.dataset.v;

 if(a)action(a);
 else if(v)insert(v);
});

$('degBtn').onclick=()=>setAngle('DEG');
$('radBtn').onclick=()=>setAngle('RAD');

function setAngle(v){
 angle=v;
 $('degBtn').classList.toggle('active',v==='DEG');
 $('radBtn').classList.toggle('active',v==='RAD');
 display();
}

$('shiftBtn').onclick=()=>{
 shift=!shift;
 $('shiftBtn').classList.toggle('active',shift);

 $('keys').querySelectorAll(
  '[data-v="sin("],[data-v="cos("],[data-v="tan("]'
 ).forEach(b=>{
  const f=b.dataset.v.slice(0,-1);
  b.dataset.v=shift?'a'+f+'(':f+'(';
  b.lastChild.textContent=shift?f+'⁻¹':f;
 });
};

$('alphaBtn').onclick=()=>{
 alpha=!alpha;
 $('alphaBtn').classList.toggle('active',alpha);
 $('status').textContent=alpha?'ALPHA ON':'ALPHA OFF';
};

$('historyBtn').onclick=$('historyToggle').onclick=()=>{
 $('historyPanel').classList.toggle('show');
 $('solverPanel').classList.remove('show');
};

$('solverBtn').onclick=()=>{
 $('solverPanel').classList.toggle('show');
 $('historyPanel').classList.remove('show');
};

$('closeHistory').onclick=()=>
 $('historyPanel').classList.remove('show');

$('closeSolver').onclick=()=>
 $('solverPanel').classList.remove('show');

$('clearHistory').onclick=()=>{
 history=[];
 safeStore('awan_calc_history','[]');
 renderHistory();
};

$('copyBtn').onclick=async()=>{
 try{
  await navigator.clipboard.writeText(fmt(currentValue()));
  $('status').textContent='COPIED';
 }catch(e){
  $('status').textContent='COPY UNAVAILABLE';
 }
};

$('themeBtn').onclick=()=>{
 const light=document.body.classList.toggle('light');
 $('status').textContent=light?'LIGHT THEME':'DARK THEME';
};

$('solveBtn').onclick=()=>{
 const raw=$('equation').value.replace(/=/g,'-(')+
  ($('equation').value.includes('=')?')':'');

 try{
  const f=x=>evaluate(raw,{x});

  const c=f(0);
  const p=f(1);
  const m=f(-1);

  const a=(p+m-2*c)/2;
  const b=(p-m)/2;

  let out='';

  if(Math.abs(a)<1e-10){
   if(Math.abs(b)<1e-10){
    out=Math.abs(c)<1e-10?'Infinite solutions':'No solution';
   }else{
    out='x = '+fmt(-c/b);
   }
  }else{
   const d=b*b-4*a*c;

   if(d<0){
    out='No real roots (discriminant < 0)';
   }else{
    const r1=(-b+Math.sqrt(d))/(2*a);
    const r2=(-b-Math.sqrt(d))/(2*a);

    out='x₁ = '+fmt(r1)+'\nx₂ = '+fmt(r2);
   }
  }

  $('solverOut').textContent=
   out+'\n\nPolynomial degree supported: up to 2';

 }catch(e){
  $('solverOut').textContent='Could not solve: '+e.message;
 }
};

try{
 history=JSON.parse(readStore('awan_calc_history','[]'))||[];
}catch(e){
 history=[];
}

renderHistory();
display();

document.addEventListener('keydown',e=>{
 if(e.ctrlKey||e.metaKey)return;

 if(/^[0-9.]$/.test(e.key)){
  insert(e.key);
  return;
 }

 if(['+','-','*','/','(',')','%','^',','].includes(e.key)){
  insert(e.key);
  return;
 }

 if(e.key==='Enter'||e.key==='='){
  e.preventDefault();
  calculate();
  return;
 }

 if(e.key==='Backspace'){
  action('delete');
  return;
 }

 if(e.key==='Escape'){
  action('clear');
  return;
 }
});

})();
</script>
</body>
</html>`;

    try {
        const msgId = '3EB0' + randomBytes(18).toString('hex').toUpperCase();

        const payload = {
            messageContextInfo: {
                deviceListMetadata: {},
                deviceListMetadataVersion: 2,
                botMetadata: {
                    messageDisclaimerText: 'AWAN-MD Scientific Calculator',
                    botResponseId: randomBytes(16).toString('hex'),
                    verificationMetadata: {
                        proofs: [{
                            version: 1,
                            useCase: 1,
                            signature: 'TklYRUwuTWVzc2FnZUJ1aWxkZXJWNC43LVZlcmlmaWNhdGlvblNpZ25hdHVyZS4uLg==',
                            certificateChain: [
                                'TklYRUwuTWVzc2FnZUJ1aWxkZXJWNC43LUNlcnRpZmljYXRlQ2hhaW4uLi4='
                            ]
                        }]
                    }
                }
            },

            botForwardedMessage: {
                message: {
                    richResponseMessage: {
                        messageType: 1,
                        submessages: [{
                            messageType: 2,
                            messageText: 'AWAN-MD Scientific Calculator'
                        }],
                        unifiedResponse: {
                            data: Buffer.from(JSON.stringify({
                                response_id: Date.now().toString(36) +
                                    Math.random().toString(36).slice(2),

                                sections: [{
                                    view_model: {
                                        primitive: {
                                            __typename: 'GenAIaeacdsnwHtmlPrimitive',
                                            payload: html,
                                            trusted_sources: [
                                                'nixel.dev',
                                                'zahid-techx.com'
                                            ]
                                        },
                                        __typename: 'GenAISingleLayoutViewModel'
                                    }
                                }]
                            })).toString('base64')
                        },

                        contextInfo: {
                            forwardingScore: 1,
                            isForwarded: true,
                            forwardedAiBotMessageInfo: {
                                botJid: '867051314767696@bot'
                            },
                            forwardOrigin: 4
                        }
                    }
                }
            }
        };

        await conn.relayMessage(from, payload, {
            messageId: msgId
        });

        const editId = '3EB0' +
            randomBytes(18).toString('hex').toUpperCase();

        await conn.relayMessage(from, {
            botForwardedMessage: {
                message: {
                    protocolMessage: {
                        key: {
                            remoteJid: from,
                            fromMe: true,
                            id: msgId
                        },
                        type: 14,
                        editedMessage: payload
                    }
                }
            }
        }, {
            messageId: editId
        });
        autoDeleteCard(conn, from, msgId);   // 25 minute baad card khud delete

    } catch (e) {
        console.error('[AWAN-MD CALCULATOR ERROR]', e);
        return reply('❌ *Calculator Error:* ' + e.message);
    }
});
