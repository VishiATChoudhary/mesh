import { setupPrompt } from "../lib/prompt";
// The landing page's motion (built by Vite into /assets: the page's CSP allows no inline script)
(function(){
const RM=matchMedia('(prefers-reduced-motion: reduce)').matches;
const $=s=>document.querySelector(s);

/* copy buttons */
document.querySelectorAll('.copy').forEach(b=>b.addEventListener('click',()=>{
  navigator.clipboard&&navigator.clipboard.writeText(b.dataset.copy);
  b.innerHTML='<svg><use href="#i-check"/></svg>';
  setTimeout(()=>{b.innerHTML='<svg><use href="#i-copy"/></svg>'},1400);
}));

/* the prompt a person hands to their agent: same words as the dashboard's guide */
const HUB=(document.querySelector('meta[name="mesh-hub"]')||{}).content||location.origin;
document.querySelectorAll('[data-prompt]').forEach(b=>{
  const label=b.querySelector('span'),was=label.textContent;
  b.addEventListener('click',()=>{
    navigator.clipboard&&navigator.clipboard.writeText(setupPrompt(HUB));
    b.dataset.done='1';b.querySelector('use').setAttribute('href','#i-check');label.textContent='Copied. Paste it into your agent';
    setTimeout(()=>{delete b.dataset.done;b.querySelector('use').setAttribute('href','#i-copy');label.textContent=was},2200);
  });
});

/* one pausable clock: driven by rAF, so it stops while the tab is hidden */
let clock=0,last=null;const waiters=[],fns=new Set();
function tick(now){
  const dt=last==null?16:Math.min(50,now-last);last=now;clock+=dt;
  for(let i=waiters.length-1;i>=0;i--)if(waiters[i].t<=clock)waiters.splice(i,1)[0].r();
  fns.forEach(f=>f(clock));
  requestAnimationFrame(tick);
}
const wait=ms=>new Promise(r=>waiters.push({t:clock+ms,r}));
const ease=e=>e<.5?2*e*e:1-Math.pow(-2*e+2,2)/2;
const tween=(ms,f,ez=ease)=>new Promise(r=>{const s=clock;const fn=c=>{const p=Math.min(1,(c-s)/ms);f(ez(p));if(p>=1){fns.delete(fn);r()}};fns.add(fn)});
async function type(el,txt,ms){for(let i=1;i<=txt.length;i++){el.textContent=txt.slice(0,i);await wait(ms)}}
document.addEventListener('visibilitychange',()=>{last=null;document.documentElement.classList.toggle('paused',document.hidden)});

/* FAQ: one open at a time, animated height */
const faqs=[...document.querySelectorAll('.qs details')];
function closeF(d){d.classList.remove('on');clearTimeout(d._t);d._t=setTimeout(()=>{if(!d.classList.contains('on'))d.open=false},RM?0:600)}
function openF(d){faqs.forEach(o=>o!==d&&o.classList.contains('on')&&closeF(o));clearTimeout(d._t);d.open=true;d.offsetHeight;requestAnimationFrame(()=>d.classList.add('on'))}
faqs.forEach(d=>d.querySelector('summary').addEventListener('click',e=>{e.preventDefault();d.classList.contains('on')?closeF(d):openF(d)}));

/* ---------- hero field ---------- */
const field=$('#field'),cv=$('#dots'),tags=$('#tags'),g=cv.getContext('2d');
const base=document.createElement('canvas'),bg=base.getContext('2d');
const nodes=[
  {n:'Nicole',x:.11,y:.30,r:70,k:''},
  {n:'Kaan',x:.85,y:.24,r:90,k:''},
  {n:'Grace',x:.13,y:.76,r:80,k:''},
  {n:'Priya',x:.86,y:.70,r:75,k:''},
  {n:'Sam',x:.64,y:.88,r:55,k:''},
  {n:'payments',x:.34,y:.72,r:46,k:'you'},
  {n:'infra',x:.47,y:.86,r:40,k:'you'}
];
const MOB=[[.2,.6],[.8,.56],[.16,.86],[.84,.76],[.78,.895],[.44,.72],[.5,.9]];
const links=[[5,1],[5,0],[5,3],[6,2],[6,4],[1,3],[0,2]];
const B=[[0,8,2,10],[12,4,14,6],[3,11,1,9],[15,7,13,5]];
function hash(i,j){let h=Math.imul(i|0,374761393)+Math.imul(j|0,668265263)|0;h=Math.imul(h^(h>>>13),1274126177);return((h^(h>>>16))>>>0)/4294967296}
function vnoise(x,y){const xi=Math.floor(x),yi=Math.floor(y),xf=x-xi,yf=y-yi,s=t=>t*t*(3-2*t);
  const a=hash(xi,yi),b=hash(xi+1,yi),c=hash(xi,yi+1),d=hash(xi+1,yi+1),u=s(xf),v=s(yf);
  return a+(b-a)*u+(c-a)*v+(a-b-c+d)*u*v}
const F={W:0,H:0,dpr:1,pts:[],tw:[],near:[],from:5,to:1,pulse:-1,ripple:-1,glow:.3};
function setHi(i){tags.querySelectorAll('.tag').forEach(t=>t.classList.toggle('hi',+t.dataset.i===i))}
function build(){
  const W=field.clientWidth,H=field.clientHeight,dpr=Math.min(window.devicePixelRatio||1,2);
  Object.assign(F,{W,H,dpr});
  cv.width=base.width=W*dpr;cv.height=base.height=H*dpr;
  bg.setTransform(dpr,0,0,dpr,0,0);bg.clearRect(0,0,W,H);bg.fillStyle='#ededeb';
  const mob=W<600,P=mob?5:6,S=mob?2:2.2;
  F.pts=nodes.map((o,i)=>mob?{x:MOB[i][0]*W,y:MOB[i][1]*H,r:o.r*.5}:{x:o.x*W,y:o.y*H,r:o.r});
  F.tw=[];F.near=nodes.map(()=>[]);
  for(let y=P/2;y<H;y+=P){for(let x=P/2;x<W;x+=P){
    const gx=Math.round(x/P),gy=Math.round(y/P);
    let d=0,ni=-1,nd=1e9;
    F.pts.forEach((p,k)=>{const dx=x-p.x,dy=y-p.y,q=dx*dx+dy*dy;d+=Math.exp(-q/(p.r*p.r));const dist=Math.sqrt(q);if(dist<2.2*p.r&&dist<nd){nd=dist;ni=k}});
    const land=vnoise(x/210+4,y/150+7)*.55+vnoise(x/70,y/60)*.3+vnoise(x/22,y/20)*.15;
    const terr=Math.min(.8,Math.max(0,land-.56)*4);
    const n2=vnoise(x/34+9,y/30+3);
    const v=Math.min(1,d*(.6+1.1*n2)+terr);
    const t=(B[gy&3][gx&3]+.5)/16;
    if(v>t){
      const a=(.17+.75*Math.min(1,d*1.3))*(.7+.3*hash(gy,gx));
      const dot={x,y,a,s:S,ph:hash(gx,gy+11)*6.283};
      if(ni>=0)F.near[ni].push([dot,nd]);
      if(hash(gx+7,gy+3)>.88)F.tw.push(dot);
      else{bg.globalAlpha=a;bg.fillRect(x-S/2,y-S/2,S,S)}
    }else if(hash(gx,gy)>.985){bg.globalAlpha=.12;bg.fillRect(x-1,y-1,1.6,1.6)}
  }}
  bg.globalAlpha=.28;bg.strokeStyle='#ededeb';bg.lineWidth=1;
  [[.28,.5],[.72,.52],[.93,.92],[.05,.95],[.56,.68]].forEach(([fx,fy])=>{const x=fx*W,y=fy*H;bg.beginPath();bg.moveTo(x-4,y);bg.lineTo(x+4,y);bg.moveTo(x,y-4);bg.lineTo(x,y+4);bg.stroke()});
  tags.innerHTML=nodes.map((o,i)=>`<span class="tag ${o.k}" data-i="${i}" style="left:${F.pts[i].x}px;top:${F.pts[i].y}px">${o.k==='you'?'':'<span class="dot"></span>'}${o.k==='you'?(mob?o.n:'your agent · '+o.n):o.n}</span>`).join('');
  setHi(F.to);
  render(clock);
}
function qpt(A,C,t){const mx=(A.x+C.x)/2,my=(A.y+C.y)/2-40,u=1-t;return{x:u*u*A.x+2*u*t*mx+t*t*C.x,y:u*u*A.y+2*u*t*my+t*t*C.y}}
function render(c){
  const {W,H,dpr,pts}=F;if(!W)return;
  g.setTransform(dpr,0,0,dpr,0,0);g.globalAlpha=1;g.clearRect(0,0,W,H);g.drawImage(base,0,0,W,H);
  g.lineWidth=1;g.strokeStyle='#ededeb';
  links.forEach(([a,b])=>{
    const act=(a===F.from&&b===F.to)||(a===F.to&&b===F.from);
    g.globalAlpha=act?.5:.16;g.setLineDash(act?[]:[3,4]);
    const A=pts[a],C=pts[b];g.beginPath();g.moveTo(A.x,A.y);g.quadraticCurveTo((A.x+C.x)/2,(A.y+C.y)/2-40,C.x,C.y);g.stroke();
  });
  g.setLineDash([]);g.fillStyle='#ededeb';
  const tw=RM?0:1;
  for(const d of F.tw){g.globalAlpha=d.a*(1-tw*.6*(.5+.5*Math.sin(c/650+d.ph*3)));g.fillRect(d.x-d.s/2,d.y-d.s/2,d.s,d.s)}
  const P=pts[F.to],R=P.r*2.2;
  if(F.glow>0||F.ripple>=0){
    for(const [d,dist] of F.near[F.to]){
      let b=F.glow*Math.exp(-dist*dist/(P.r*P.r));
      if(F.ripple>=0){const rr=F.ripple*R,q=dist-rr;b+=.85*(1-F.ripple)*Math.exp(-q*q/220)}
      if(b>.02){g.globalAlpha=Math.min(1,b);g.fillRect(d.x-d.s/2,d.y-d.s/2,d.s,d.s)}
    }
  }
  if(F.pulse>=0){
    const A=pts[F.from],C=pts[F.to];
    for(let k=0;k<16;k++){const t=F.pulse-k*.012;if(t<0)break;const q=qpt(A,C,t);g.globalAlpha=(1-k/16)*.85;g.beginPath();g.arc(q.x,q.y,Math.max(.6,2.6-k*.13),0,7);g.fill()}
    const q=qpt(A,C,F.pulse),gr=g.createRadialGradient(q.x,q.y,0,q.x,q.y,20);
    gr.addColorStop(0,'rgba(237,237,235,.38)');gr.addColorStop(1,'rgba(237,237,235,0)');
    g.globalAlpha=1;g.fillStyle=gr;g.fillRect(q.x-20,q.y-20,40,40);g.fillStyle='#ededeb';
  }
  g.globalAlpha=1;
  pts.forEach((p,i)=>{g.fillStyle=nodes[i].k==='you'?'#0d0d0d':'#ededeb';g.beginPath();g.arc(p.x,p.y,i===F.to?3.5+F.glow*3:3.5,0,7);g.fill();g.stroke()});
}
build();
let rz;addEventListener('resize',()=>{clearTimeout(rz);rz=setTimeout(()=>{build();setLv(lv);fixCli()},80)});

const SC=[
  {n:'Kaan',L:'K',to:1,from:5,q:'Is Kaan already working on this?',a:"<b>Yes.</b> Kaan started PDF invoice exports this morning in <code>src/exports</code>. CSV isn't started.",t:.8,chip:'kaan / exports',logo:'claude'},
  {n:'Priya',L:'P',to:3,from:5,q:'Where did the session cookie logic move?',a:'<code>auth/session.ts</code>, signed cookies since Tuesday.',t:1.1,chip:'priya / auth',logo:'codex'},
  {n:'Grace',L:'G',to:2,from:6,q:'Do Stripe webhooks retry on failure?',a:'<b>Yes.</b> Three times with backoff, then they park in <code>billing/queue</code>.',t:.9,chip:'grace / billing',logo:'cursor'}
];
const qt=$('#qt'),qEl=$('.ask-q'),ql=$('#ql'),qlab=$('.ask-l'),qav=$('#qav'),qchip=$('#qchip'),qct=$('#qct'),qlogo=$('#qlogo'),send=$('.send'),reply=$('#reply'),rav=$('#rav'),rp=$('#rp'),rt=$('#rt');
async function heroLoop(){
  let i=1;await wait(2600);
  while(true){
    const s=SC[i%SC.length];
    qEl.classList.add('fade');qlab.classList.add('fade');qchip.classList.add('fade');reply.classList.add('hide');
    tween(450,p=>F.glow=.3*(1-p));
    await wait(450);
    qt.textContent='';ql.textContent=`Ask ${s.n}'s session`;qav.textContent=s.L;qct.textContent=s.chip;qlogo.style.setProperty('--m',`url(/logos/${s.logo}.svg)`);
    F.from=s.from;F.to=s.to;F.glow=0;setHi(s.to);
    qEl.classList.remove('fade');qlab.classList.remove('fade');qchip.classList.remove('fade');
    await wait(500);
    await type(qt,s.q,46);
    await wait(420);
    send.classList.remove('ping');send.offsetWidth;send.classList.add('ping');
    await tween(1150,p=>F.pulse=p);F.pulse=-1;
    tween(1500,p=>F.ripple=p,e=>e).then(()=>F.ripple=-1);
    tween(700,p=>F.glow=.3*p);
    await wait(450);
    rav.textContent=s.L;rp.innerHTML=s.a;rt.textContent='0.0s';reply.classList.remove('hide');
    await tween(s.t*800,p=>rt.textContent=(p*s.t).toFixed(1)+'s',e=>e);
    await wait(3000);
    i++;
  }
}

/* ---------- toast stack ---------- */
const box=$('#toasts'),deck=[...box.querySelectorAll('.toast')];
[0,2,14,60].forEach((a,i)=>deck[i]._age=a);
const TY=[0,80,152,216],TS=[1,.965,.93,.895],TO=[1,.7,.45,.2];
const fmt=m=>m<1?'now':m<60?m+'m':Math.floor(m/60)+'h';
function lay(){deck.forEach((el,i)=>{el.style.transform=`translateY(${TY[i]}px) scale(${TS[i]})`;el.style.opacity=TO[i];el.style.zIndex=10-i;el.querySelector('time').textContent=fmt(el._age)})}
lay();
const TD=[['K','Kaan','Totals row added to the invoice PDF.'],['P','Priya','Login is rate limited to 10 per minute per IP.'],['G','Grace','Refunds go through <code>billing/refund.ts</code> now.'],['S','Sam','Staging deploys from <code>main</code> every hour.'],['K','Kaan',"PDF exports are in progress in <code>src/exports</code>. CSV isn't started."],['P','Priya','Sessions moved to signed cookies. See <code>auth/session.ts</code>.']];
async function toastLoop(){
  let k=0,step=[1,3,2,5,4,8];
  while(true){
    await wait(2800);
    const [L,n,txt]=TD[k%TD.length];
    deck.forEach(el=>el._age+=step[k%step.length]);k++;
    const el=document.createElement('div');el.className='toast';el._age=0;
    el.innerHTML=`<span class="av">${L}</span><div><h4>${n}'s session answered</h4><p>${txt}</p></div><time>now</time>`;
    el.style.transform='translateY(-22px) scale(1)';el.style.opacity=0;el.style.filter='blur(4px)';el.style.zIndex=11;
    box.appendChild(el);el.offsetWidth;el.style.filter='blur(0)';deck.unshift(el);lay();
    if(deck.length>4){const o=deck.pop();o.style.opacity=0;o.style.filter='blur(4px)';o.style.transform=`translateY(${TY[3]+24}px) scale(.86)`;wait(800).then(()=>o.remove())}
  }
}

/* ---------- terminals ---------- */
const live=$('#live'),cur=live.querySelector('.cur');
const LL=[['d','› add the totals row'],['','Reading src/exports/pdf.ts'],['','Editing src/exports/totals.ts'],['d','  +31 −0'],['','Running npm test exports'],['w','  ✓ 21 passed'],['','Editing src/exports/layout.ts'],['d','  +6 −4'],['d','› make the footer smaller'],['','Reading src/exports/layout.ts'],['','Editing src/exports/layout.ts'],['d','  +3 −3'],['','Running npm test exports'],['w','  ✓ 21 passed']];
async function liveLoop(){
  const old=cur.parentElement;
  let i=0;
  while(true){
    const [c,t]=LL[i++%LL.length];
    const s=document.createElement('span');s.className=c;const tx=document.createTextNode('');s.append(tx,cur);
    if(old.isConnected)old.remove();
    live.appendChild(s);
    while(live.children.length>10)live.firstElementChild.remove();
    const user=t.startsWith('›');
    for(let j=1;j<=t.length;j++){tx.data=t.slice(0,j);await wait(user?55:16)}
    await wait(user?700:c?260:520);
  }
}
const ro=$('#ro'),rob=$('#rob'),rofor={};
const RQ=[['Priya','Who owns the invoice layout?','Kaan. They are editing src/exports/layout.ts right now.','0.6s'],['Nicole','Is Kaan already working on this?',"Yes. PDF invoice exports started this morning in src/exports. CSV isn't started.",'0.8s']];
async function roLoop(){
  let i=0;
  while(true){
    await wait(2400);
    ro.classList.add('gone');await wait(700);
    ro.classList.add('snap','off');ro.classList.remove('gone');rob.innerHTML='';
    const [who,q,a,t]=RQ[i++%RQ.length];rofor.textContent='for '+who;
    ro.offsetWidth;ro.classList.remove('snap');
    await wait(700);ro.classList.remove('off');await wait(1150);
    const line=(c,txt='')=>{const s=document.createElement('span');s.className=c;s.textContent=txt;rob.appendChild(s);return s};
    line('d in',who+' asks');await wait(300);
    await type(line('w'),q,42);line('gap');await wait(650);
    line('d in','answer · '+t);await wait(300);
    await type(line('ans'),a,20);line('gap');await wait(900);
    line('d in','copy discarded');
  }
}

/* ---------- grant ---------- */
const seg=$('.seg'),knob=seg.querySelector('.knob'),opts=[...seg.querySelectorAll('span')];let lv=2;
function setLv(i){lv=i;opts.forEach((o,j)=>o.classList.toggle('on',j===i));const o=opts[i];knob.style.left=o.offsetLeft+'px';knob.style.width=o.offsetWidth+'px'}
setLv(2);
const ttl=$('.ttl'),yb=$('.ga .y');let rem=59*60+12;
const fmtT=s=>String(Math.floor(s/60)).padStart(2,'0')+':'+String(s%60).padStart(2,'0');
async function ttlLoop(){while(true){await wait(1000);rem=Math.max(0,rem-1);ttl.textContent=fmtT(rem)}}
async function grantLoop(){
  await wait(1800);
  while(true){
    await wait(1800);
    yb.classList.remove('done');yb.innerHTML='<span class="rs">Allow</span>';setLv(0);
    await wait(1100);setLv(1);await wait(1000);setLv(2);await wait(900);
    yb.classList.add('press');await wait(170);yb.classList.remove('press');
    yb.classList.add('done');yb.innerHTML='<span class="rs"><svg><use href="#i-check"/></svg>Allowed</span>';
    rem=3600;ttl.textContent=fmtT(rem);ttl.classList.remove('flash');ttl.offsetWidth;ttl.classList.add('flash');
    await wait(2400);
  }
}

/* ---------- cli ---------- */
const cli=$('#cli'),full=cli.innerHTML;
function fixCli(){const c=cli.cloneNode(false);c.removeAttribute('id');c.innerHTML=full;c.style.cssText='position:absolute;visibility:hidden;left:0;right:0;top:0';cli.parentElement.appendChild(c);cli.style.minHeight=c.offsetHeight+'px';c.remove()}
fixCli();
const CS=[['mesh login',[['o',`Open ${HUB}/device and enter KDWP-TNRQ`],['o','Signed in as @nicole.']],600],['mesh ask exports@kaan "is the invoice export started?"',[['o','exports@kaan answered (conversation c7f2):'],['o',"Yes. PDF exports in src/exports. CSV isn't started."]],900],['mesh off',[['o','Took 2 agents off the Mesh and stopped the background worker. Grants stay; nothing is reachable until you share again.']],300]];
const ccur=document.createElement('span');ccur.className='cur';
async function cliLoop(){
  while(true){
    await wait(2800);
    cli.classList.add('fade');await wait(380);cli.innerHTML='';cli.classList.remove('fade');
    for(let k=0;k<CS.length;k++){
      const [cmd,outs,dl]=CS[k];
      const ln=document.createElement('div');ln.className='ln';ln.innerHTML='<span class="p">$</span> <span class="c"></span>';
      ln.appendChild(ccur);cli.appendChild(ln);
      await wait(450);await type(ln.querySelector('.c'),cmd,40);await wait(dl);ccur.remove();
      for(const [c,t] of outs){const o=document.createElement('div');o.className='ln in '+c;o.textContent=t;cli.appendChild(o);await wait(170)}
      if(k<CS.length-1){const b=document.createElement('div');b.className='ln';b.innerHTML='&nbsp;';cli.appendChild(b)}
      await wait(400);
    }
  }
}

/* in-page links: an eased glide to the section, which then settles in from a soft blur.
   Any wheel, touch or key press hands the scroll back to the reader at once. */
const easeIO=t=>t<.5?16*t*t*t*t*t:1-Math.pow(-2*t+2,5)/2;
let glide=0;
function stopGlide(){glide++}
['wheel','touchstart','keydown','mousedown'].forEach(e=>addEventListener(e,stopGlide,{passive:true}));
function settle(el){
  const h=el.querySelector('h2,.sec-h,h1')||el;
  h.classList.remove('arrive');void h.offsetWidth;h.classList.add('arrive');
  setTimeout(()=>h.classList.remove('arrive'),1400);
}
function goTo(el,push){
  const y=Math.max(0,el.getBoundingClientRect().top+scrollY-40);
  if(push)history.pushState(null,'','#'+el.id);
  if(RM){scrollTo(0,y);return}
  const y0=scrollY,d=y-y0;if(Math.abs(d)<2){settle(el);return}
  const dur=Math.min(1400,Math.max(700,Math.abs(d)*.45));
  const id=++glide,t0=performance.now();
  (function step(now){
    if(id!==glide)return;
    const t=Math.min(1,(now-t0)/dur);
    scrollTo(0,y0+d*easeIO(t));
    if(t<1)requestAnimationFrame(step);
    else{settle(el);el.setAttribute('tabindex','-1');el.focus({preventScroll:true})}
  })(t0);
  // the listeners above fire on the click itself; start this glide after them
}
document.addEventListener('click',e=>{
  const a=e.target.closest('a[href^="#"]');
  if(!a||e.defaultPrevented||e.button!==0||e.metaKey||e.ctrlKey||e.shiftKey)return;
  const el=document.getElementById(a.getAttribute('href').slice(1));
  if(!el)return;
  e.preventDefault();
  requestAnimationFrame(()=>goTo(el,true));
});
addEventListener('popstate',()=>{const el=location.hash&&document.getElementById(location.hash.slice(1));if(el)goTo(el,false)});
if(location.hash){
  const el=document.getElementById(location.hash.slice(1));
  if(el){history.scrollRestoration='manual';scrollTo(0,0);addEventListener('load',()=>setTimeout(()=>goTo(el,false),250),{once:true})}
}

if(!RM){
  fns.add(render);
  requestAnimationFrame(tick);
  heroLoop();toastLoop();liveLoop();roLoop();ttlLoop();grantLoop();cliLoop();
}
})();
