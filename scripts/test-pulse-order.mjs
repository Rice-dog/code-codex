import {launchFixture,delay} from './browser-fixture.mjs';
import {pathToFileURL} from 'node:url';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const dir='packages/explorer-ui/dist/plugins',pkg=JSON.parse(readFileSync(dir+'/catalog.json')).find(p=>p.id==='pulse');
const code=readFileSync(dir+'/'+pkg.category+'/pulse/'+pkg.asset,'utf8');
const b=await launchFixture(pathToFileURL('packages/explorer-ui/package.json').href);
const ev=s=>b.evaluate(s);
try{
 await ev(code+'\n('+(()=>{
  document.body.innerHTML='<button id="s" style="position:fixed;right:140px;top:5px">Share</button>';
  localStorage.removeItem('code-codex:pulse-subscriptions:v1');
  window.mountPulse=()=>{
   const mount=window[Symbol.for('code-codex:plugin-modules:v1')].get('pulse').exports.mount;
   window.stopPulse=mount({anchor:()=>document.querySelector('#s'),read:async()=>({unavailable:true}),zh:()=>true,observe:()=>({disconnect(){}}),subscribeLanguage:()=>()=>{},error:console.error});
   const button=document.querySelector('[data-code-codex-pulse]');Object.assign(button.style,{position:'fixed',right:'205px',top:'5px'});button.click();
   window.q=s=>document.querySelector('[data-code-codex-owned=pulse]').shadowRoot.querySelector(s);
  };
  mountPulse();
 }).toString()+')()');
 await delay(220);
 const {left,right,top,w}=await ev("(()=>{const r=q('.rail').getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,w:q('[data-profile]').getBoundingClientRect().width}})()");
 const state=()=>ev("({list:[...q('.rail').children].map(b=>b.dataset.profile),scroll:q('.rail').scrollLeft,lift:!!q('.lifted'),saved:localStorage.getItem('code-codex:pulse-subscriptions:v1')})");
 const mouse=(type,x)=>b.command('Input.dispatchMouseEvent',{type:'mouse'+type,button:'left',buttons:type==='Released'?0:1,clickCount:1,x,y:top+26});
 const drag=async(x,end,escape=false)=>{
  await mouse('Pressed',x);await delay(480);assert((await state()).lift);
  await mouse('Moved',end);await delay(750);assert((await state()).lift);
  if(escape)await b.command('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape'});
  await mouse('Released',end);await delay(180);assert(!(await state()).lift);
 };
 await mouse('Pressed',left+w/2);await delay(480);
 assert.equal(await ev("getComputedStyle(q('.slot')).visibility"),'hidden');
 const neighbor=await ev("q('.rail').children[1].getBoundingClientRect().left");
 await mouse('Moved',left+1.5*w);
 const sample=()=>ev(`(async()=>{
  await new Promise(requestAnimationFrame);
  const b=q('[data-profile=sama]'),a=b.getAnimations().find(a=>a.id==='pulse-shift');
  a.pause();a.currentTime=0;
  const start=b.getBoundingClientRect().left;
  a.currentTime=a.effect.getTiming().duration*.35;
  return {start,mid:b.getBoundingClientRect().left};
 })()`);
 const outward=await sample();assert(outward.mid>neighbor-w&&outward.mid<neighbor);
 await mouse('Moved',left+w/2);
 const back=await sample();assert(Math.abs(back.start-outward.mid)<.1&&back.mid>outward.mid&&back.mid<neighbor);
 await ev("q('[data-profile=sama]').getAnimations().find(a=>a.id==='pulse-shift').play();true");
 await mouse('Released',left+w/2);
 assert(await ev("q('.rail .avatar').getAnimations().length>0"));
 await drag(left+w/2,right-3);let a=await state();assert.equal(a.list.at(-1),'OpenAI');assert.deepEqual(JSON.parse(a.saved),a.list);
 await drag(right-w/2,left+3,true);assert.deepEqual((await state()).list,a.list);
 await ev("stopPulse();mountPulse();q('.rail').scrollLeft=999;true");await delay(200);assert.deepEqual((await state()).list,a.list);
 await b.command('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
 await drag(right-w/2,left+3);assert.equal((await state()).list[0],'OpenAI');
 assert.equal(await ev("q('.rail').getAnimations({subtree:true}).length"),0);
 await mouse('Pressed',left+w/2);await mouse('Released',left+w/2);assert(await ev("!!q('.profile')"));
 console.log('PASS empty slot, displacement, reversal, settle, both edges, drop and cancel, remount, short click',{neighbor,outward,back});
}finally{await b.close()}
