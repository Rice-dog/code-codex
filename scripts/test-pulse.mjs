import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import {build} from '../packages/explorer-ui/node_modules/esbuild/lib/main.js';
import {launchFixture} from './browser-fixture.mjs';

const dir='packages/explorer-ui/dist/plugins';
const pkg=JSON.parse(readFileSync(dir+'/catalog.json')).find(p=>p.id==='pulse');
const code=readFileSync(resolve(dir,pkg.category,pkg.id,pkg.asset),'utf8');
const anchors=await build({entryPoints:['packages/explorer-ui/src/host/pulse-anchor.ts'],format:'iife',globalName:'anchors',bundle:true,write:false});
const b=await launchFixture(pathToFileURL(resolve('packages/explorer-ui/package.json')).href);
try{
 const test=async()=>{
  document.body.innerHTML='<header data-app-shell-header-toolbar><button aria-label="分享">Share</button></header>';
  const anchor=()=>anchors.shareAnchor(document);
  const check=(ok,why)=>{if(!ok)throw Error(why);};
  check(anchor(),'visible Share');
  const extra=document.querySelector('header').cloneNode(true);document.body.append(extra);
  check(!anchor(),'ambiguity');extra.dataset.appShellActivePage='false';check(anchor(),'inactive');
  extra.remove();
  const key='code-codex:pulse-subscriptions:v1';
  localStorage.setItem(key,'["sample"]');
  let now=Date.now(),poll,calls=0,seen=[],batch=[],failed=false;
  Date.now=()=>now;
  const wait=ms=>new Promise(r=>setTimeout(r,ms));
  const realTimeout=window.setTimeout.bind(window);
  let delay;
  window.setTimeout=(fn,ms,...args)=>{
   if(ms>=59000){delay=ms;poll=fn;return 1;}
   return realTimeout(fn,ms,...args);
  };
  const mount=window[Symbol.for('code-codex:plugin-modules:v1')].get('pulse').exports.mount;
  const a={name:'<b>Safe</b>',handle:'sample',avatar:null};
  const post=(id,ts=now)=>({...a,id,text:'test <input> '+id,images:[],ts});
  let zh=true,change,requests=0,offline=false,models=0,disposed=0,gesture=false;
  Object.defineProperty(window,'Translator',{configurable:true,value:{async create({targetLanguage:to}){
   if(!gesture)throw Error('User activation required');
   models++;
   return {async translate(text){requests++;if(offline)throw Error('offline');return text.replaceAll('test',to==='zh'?'ZH':'EN');},destroy(){disposed++;}};
  }}});
  const profiles=new Map();
  const options={anchor,zh:()=>zh,subscribeLanguage:cb=>{change=cb;return()=>{change=undefined;};},
   observe:()=>({disconnect(){}}),error:msg=>{throw Error(msg);},
   read:async(h,ids)=>{calls++;seen=ids;return profiles.get(h)??(failed?{unavailable:true}:{account:a,posts:batch});}};
  batch=[post('1'),post('1'),post('2'),post('3',now-72*3600000)];
  batch[2].quote={...post('99'),lang:'ja'};
  const stop=mount(options),root=document.querySelector('[data-code-codex-owned=pulse]').shadowRoot;
  const q=s=>root.querySelector(s),n=s=>root.querySelectorAll(s).length,click=s=>q(s).click();
  const trigger=document.querySelector('[data-code-codex-pulse]');
  const tick=async()=>{now+=60000;poll();await wait(90);};
  await wait(120);check(calls===1&&!q('.toast'),'silent first load');
  gesture=true;trigger.click();check(q('.words').textContent.startsWith('test'),'original rendered immediately');await wait(80);check(n('.entry')===2&&!q('input')&&!q('.rail b'),'cutoff, duplicate, escape');
  check(getComputedStyle(q('#float')).animationName==='none'&&q('.words').textContent.startsWith('ZH'),'instant cached translation');
  const queried=()=>q('.checked').textContent==='上次查询 '+new Date(now).toTimeString().slice(0,8);
  check(trigger.title==='X新闻'&&q('h2').textContent===trigger.title,'Chinese X News title');
  check(queried(),'initial query time');
  click('.rail button');check(n('article')===2&&q('blockquote p').textContent.startsWith('ZH'),'account quote');
  zh=false;change();await wait(80);check(trigger.title==='X News'&&q('blockquote p').textContent.startsWith('EN'),'English title and quote');
  const count=requests;gesture=false;
  zh=true;change();check(q('blockquote p').textContent.startsWith('ZH'),'cached Chinese quote');click('.back');click('.entry');
  check(n('article')===1,'single');click('.back');click('[data-id="2"]');
  const toggle='.translation button';
  check(!q('.translation').hidden&&q(toggle).textContent==='显示原文','translated detail');
  click(toggle);
  check(q('article p').textContent===batch[2].text&&q('blockquote p').textContent===batch[2].quote.text,'original + quote');
  click(toggle);check(q('article p').textContent.startsWith('ZH')&&q('blockquote p').textContent.startsWith('ZH'),'return to translation');
  zh=false;change();check(!q(toggle),'no Chinese switch for English');zh=true;change();
  click('.back');click('.close');await wait(210);
  check(delay===60000,'initial interval');
  let writes=0;
  const put=IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put=function(...args){if(this.name==='feeds')writes++;return put.apply(this,args);};
  now+=750;await tick();check(seen.length===2&&!q('.toast'),'duplicate across polls');
  check(delay===60000,'schedule after delayed timer');
  trigger.click();check(queried(),'restored query time');
  const entry=q('.entry');entry.focus();
  const before=calls;await tick();check(queried()&&q('.entry')===entry,'quiet time without list rebuild');
  click('.close');await wait(200);check(calls===before+1,'no skipped minute after jitter');
  check(writes===0&&Number(localStorage.getItem('code-codex-pulse-v1:checked:sample'))===now,'quiet refresh only writes a timestamp');
  IDBObjectStore.prototype.put=put;
  check(requests===count,'no duplicate translation');offline=true;
  batch=[post('4',now+5000),post('4',now+5000),post('1')];await tick();
  check(q('.toast .notice')?.dataset.id==='4','new item');
  check(q('.notice .words').textContent.startsWith('test'),'original on failure');offline=false;
  q('.toast').dispatchEvent(new PointerEvent('pointerenter'));
  await wait(5350);check(!q('#float').hidden,'hover kept');
  q('.toast').dispatchEvent(new PointerEvent('pointerleave'));await wait(1200);
  check(q('#float').hidden,'left closed');
  failed=true;await tick();trigger.click();check(n('.entry')===3&&q('[data-id="4"] .words').textContent.startsWith('ZH'),'retry retains cache');
  click('.edit');q('input').value='@SAMPLE';q('form').requestSubmit();check(n('[data-remove]')===1,'case-insensitive');
  const avatar='https://pbs.twimg.com/profile_images/fixture/avatar.jpg';
  for(const handle of ['OpenAI','new_user']){
   const menu=handle==='OpenAI';
   let release;
   profiles.set(handle,new Promise(resolve=>release=resolve));
   q('input').value='https://x.com/'+handle;q('form').requestSubmit();
   check(n('[data-remove]')===2,'add');
   const input=q('input');
   input.value='@next';
   if(!menu){click('[data-do="back"]');q('[data-profile="sample"]').focus();}
   const row=menu?q('[data-remove="OpenAI"]').closest('.row'):q('[data-profile="new_user"]');
   const busy=()=>row.querySelector('.avatar[aria-busy="true"]');
   check(busy()&&getComputedStyle(busy(),'::before').content!=='none','spinner while fetching profile');
   const ready=new Promise(resolve=>{
    const observer=new MutationObserver(()=>{
     const image=row.querySelector('.avatar img');
     if(image){observer.disconnect();resolve(image);}
    });
    observer.observe(row,{childList:true,subtree:true});
   });
   release({account:{handle,name:'Test author',avatar},posts:[]});
   const image=await ready;
   check(row.isConnected&&image.src===avatar&&busy()===image.parentElement,'spinner until image loads');
   const settled=new Promise(resolve=>image.addEventListener(menu?'load':'error',resolve,{once:true}));
   image.src=menu?'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12"/>':'data:image/png,broken';
   await settled;
   check(!busy()&&(menu?getComputedStyle(image).visibility==='visible':row.querySelector('.avatar').textContent==='N'),'image or fallback replaces spinner');
   if(menu)check(root.activeElement===input&&input.value==='@next','keep subscription input and focus');
   else click('.edit');
   click('[data-remove="'+handle+'"]');
  }
  q('input').value='@offline';q('form').requestSubmit();await wait(90);
  const offlineRow=q('[data-remove="offline"]').closest('.row');
  check(!offlineRow.querySelector('[aria-busy]')&&offlineRow.querySelector('.avatar').textContent==='O','profile failure stops spinner');
  click('[data-remove="offline"]');
  stop();await Promise.resolve();check(!change&&models===disposed&&!trigger.isConnected&&!root.host.isConnected,'disable');
  const db=await new Promise(resolve=>{const req=indexedDB.open('code-codex-pulse-v1');req.onsuccess=()=>resolve(req.result);});
  const tx=db.transaction('feeds','readwrite');
  tx.objectStore('feeds').put({posts:[post('stale')],checked:now},'unfollowed');
  await new Promise(resolve=>tx.oncomplete=resolve);
  const stop2=mount(options);await wait(100);failed=false;await tick();
  const again=document.querySelector('[data-code-codex-owned=pulse]').shadowRoot;
  check(!again.querySelector('.toast')&&seen.includes('4'),'persistent dedup');
  now+=72*3600000;await tick();document.querySelector('[data-code-codex-pulse]').click();
  check(!again.querySelector('.entry'),'expires after 72h');
  const saved=await new Promise(resolve=>{const req=db.transaction('feeds').objectStore('feeds').getAll();req.onsuccess=()=>resolve(req.result);});
  check(saved.length===1&&saved[0].posts.length===0,'old records and expired posts removed from disk');stop2();
  localStorage.setItem(key,'["new_user","sample","other","extra","fifth"]');
  const seeded=db.transaction('feeds','readwrite');
  for(const key of ['new_user','other','extra','fifth'])seeded.objectStore('feeds').put({posts:[],checked:now-30000},key);
  await new Promise(resolve=>seeded.oncomplete=resolve);
  let inFlight=0,peak=0,order=[];
  const overlap=async(h,ids)=>{
   order.push(h);peak=Math.max(peak,++inFlight);
   await wait(15);inFlight--;
   return options.read(h,ids);
  };
  delay=0;const stop3=mount({...options,read:overlap});await wait(90);
  check(delay===60000,'staggered cache uses one batch without an early reread');
  const at=calls;await tick();check(order[0]==='sample','established profile before new profiles');check(calls===at+5&&peak===4,'five reads in one cycle, four at a time');stop3();db.close();
  const base=['elonmusk','OpenAI','sama','AnthropicAI','SpaceX','NASA'];
  for(const saved of [null,[...base,'GoogleDeepMind'],[...base,'thsottiaux'],['GoogleDeepMind','sample'],[]]){
   if(saved===null)localStorage.removeItem(key);else localStorage.setItem(key,JSON.stringify(saved));
   const dispose=mount(options);
   document.querySelector('[data-code-codex-pulse]').click();
   const panel=document.querySelector('[data-code-codex-owned=pulse]').shadowRoot;
   const handles=[...panel.querySelectorAll('[data-profile]')].map(b=>b.dataset.profile);
   const expected=saved?.length===7||!saved?['OpenAI','sama','thsottiaux','elonmusk','SpaceX','AnthropicAI','NASA']:saved;
   check(JSON.stringify(handles)===JSON.stringify(expected),'default and custom profiles');
   check(localStorage.getItem(key)===(saved===null?null:JSON.stringify(expected)),'saved subscriptions');
   dispose();
  }
  return 'PASS defaults, migration, custom and empty subscriptions, quiet writes, healthy bootstrap, manual instant, translation, quotes, language cache, offline, scheduler jitter, anchor, startup, cutoff, dedup, navigation, hover, retry, management, cleanup, remount';
 };
 console.log(await b.evaluate(anchors.outputFiles[0].text+'\n'+code+'\n('+test.toString()+')()'));
 // Hold inventory open while the real explorer restores a cached package.
 const fixture=readFileSync('scripts/test-startup-source-settings.mjs','utf8');
 const home=fixture.match(/const home = `([^`]+)`;/)[1],css=fixture.match(/<style>([\s\S]*?)<\/style>/)[1];
 const startup=async(html,style,core)=>{
  document.body.innerHTML=html;
  document.head.appendChild(document.createElement('style')).textContent=style;
  localStorage.setItem(anchors.PULSE_ENABLED,'true');
  window.__CODE_CODEX_BOOTSTRAP__={supported:true,token:'fixture',codexVersion:'26.1215.8310.0'};
  let release,loads=0;
  window.__codeCodex={request:async({method,params})=>{
   if(method==='explorer.plugins.status')return new Promise(resolve=>{release=resolve;});
   if(method==='explorer.plugins.load'&&params.id==='pulse')loads++;
   if(method==='explorer.context')return {threadId:params.threadId,projectName:'Fixture',rootName:'Fixture',compatible:true};
   if(method==='explorer.list')return {entries:[]};
   if(method==='explorer.pulse.read')return {unavailable:true};
   return {};
  }};
  (0,eval)(core);
  const attached=()=>document.querySelector('[data-code-codex-pulse]');
  const frame=()=>new Promise(resolve=>requestAnimationFrame(()=>resolve()));
  for(let i=0;i<120&&!(release&&document.querySelector('[data-code-codex-owned=pulse]'));i++)await frame();
  if(!release||loads!==1||attached())throw Error('Expected one early package load and no Share');
  const share=document.createElement('button');share.ariaLabel='Share';share.textContent='Share';
  document.querySelector('header').append(share);await frame();
  const button=attached();
  if(!button||button.nextElementSibling!==share)throw Error('Delayed Share missed before inventory');
  release([{id:'pulse',installed:true}]);await frame();
  if(loads!==1||button!==attached()||document.querySelectorAll('[data-code-codex-owned=pulse]').length!==1)throw Error('Inventory remounted Pulse');
  localStorage.removeItem(anchors.PULSE_ENABLED);
  window.dispatchEvent(new StorageEvent('storage',{key:anchors.PULSE_ENABLED}));
  share.replaceWith(share.cloneNode(true));await frame();
  if(attached()||document.querySelector('[data-code-codex-owned=pulse]'))throw Error('Disabled Pulse remounted');
  return 'PASS Pulse restore before inventory, late Share, single mount, disable';
 };

 console.log(await b.evaluate(anchors.outputFiles[0].text+'\n('+startup.toString()+')('+[home,css,readFileSync('packages/explorer-ui/dist/explorer.js','utf8')].map(v=>JSON.stringify(v)).join(',')+')'));
}finally{await b.close();}
