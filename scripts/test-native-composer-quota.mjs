import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createServer} from 'node:http';
import {build} from '../packages/explorer-ui/node_modules/esbuild/lib/main.js';
import {launchFixture} from './browser-fixture.mjs';

const root=resolve(import.meta.dirname,'..'),out=resolve(root,'artifacts/native-composer-quota');
await mkdir(out,{recursive:true});
// An initialized semantic runtime, not a copied production predicate. Production
// capability discovery, mounted-fiber traversal, leases and Send run unchanged.
const runtime=`
const atoms=[{},{},{},{}];
const family=i=>({kind:'readable-family',scope:{id:'quota'+i},resolve:()=>({resolve:()=>atoms[i]})});
export const gates=[family(0),family(1),{cache:'cached',scope:{id:'quota2'},resolve:()=>atoms[2]}];
export {atoms};
export function runtime(){}
runtime.c={q:{exports:{h:gates[0],r:gates[1]}},s:{exports:{reset:gates[2]}},react:{exports:{}}};
runtime.m={q:function(){let z=0,h=(0,a.b)(x,(k,{get:g})=>g(q,k).hardBlocked),r=(0,a.b)(x,(k,{get:g})=>g(q,k).active);a.d(t,{h:()=>h,r:()=>r});return 'luna_reserve rate_limit_upsell';},s:function(){return 'authenticatedAccountId authLoading rate_limit?.allowed .windowMinutes=== .resetsAt===';},react:function(){function update(a,b,c,d){b.value=c,b.getSnapshot=d,changed(b)&&render(a)}}};
runtime.e=()=>{};runtime.C=()=>{};
export const combined=family(3);
runtime.m.combined=function(){let z=[x('reserve-limit'),x('usage-limit')].filter(Boolean).join(',');return 'authenticatedAccountId authLoading rate_limit?.allowed .windowMinutes=== .resetsAt===';};
runtime.c.related={exports:{helper:()=>{}}};
runtime.m.related=function(){return 'hardBlocked luna_reserve rate_limit_upsell';};
runtime.m.legacy=function(){let z=0,h=(0,a.b)(x,(k,{get:g})=>g(q,k).hardBlocked),r=(0,a.b)(x,(k,{get:g})=>g(q,k).active);a.d(t,{h:h,r:r});return 'luna_reserve rate_limit_upsell';};
runtime.m.direct=function(){let z=0,h=a.b(x,(k,{get:g})=>g(q,k).hardBlocked),r=a.b(x,(k,{get:g})=>g(q,k).active);a.d(t,{h:()=>h,r:()=>r});return 'luna_reserve rate_limit_upsell';};
`;
const fixture=`
import {takeRuntimeEvents} from './runtime-events';
window.takeEvents=takeRuntimeEvents;
import {NativeComposerQuota,capabilities} from './features/accounts/native-composer-quota';
import {ComposerAccountSelector} from './features/accounts/composer-selector';
import {NativeUsageBanner} from './features/accounts/native-usage-banner';
import {atoms,gates,runtime,combined} from '/assets/123.fixture.js';
window.verifyQuotaRoles=async()=>{
 const match=await capabilities('./assets/123.fixture.js');
 const getter=runtime.m.q;
 runtime.m.q=runtime.m.legacy;
 const legacy=await capabilities('./assets/123.fixture.js');
 runtime.m.q=runtime.m.direct;
 const direct=await capabilities('./assets/123.fixture.js');
 runtime.m.q=getter;
 runtime.c.duplicate={exports:runtime.c.q.exports};
 runtime.m.duplicate=runtime.m.q;
 try{await capabilities('./assets/123.fixture.js');return false;}
 catch(error){return match.gates.length===3&&legacy.gates.length===3&&direct.gates.length===3&&String(error).includes('stage=quota-family-ambiguous');}
 finally{delete runtime.c.duplicate;delete runtime.m.duplicate;}
};
window.verifyUsageBanner=async()=>{
 const banner=new NativeUsageBanner();
 const page=document.createElement('main');page.dataset.appShellActivePage='true';
 const composer=page.appendChild(document.createElement('div'));composer.dataset.codexComposerRoot='';
 const model=composer.appendChild(document.createElement('button'));
 const quotaState={hardBlocked:true};
 const root={stateNode:{}};root.stateNode.current=root;
 const fiber={stateNode:composer,return:root};root.child=fiber;composer.__reactFiber$fixture=fiber;
 function mount(type,legacy=false,match=true){
  const card=document.createElement('aside');card.textContent='Original card';
  const upsell={banner_type:type,ctas:[]};const status={...quotaState,rate_limit_upsell:upsell};
  const wrapper={type:()=>{},memoizedProps:legacy?{sendBlocked:true,canShowUsageBanners:true,rateLimit:status}:{sendBlocked:false,banner:match?upsell:{} ,rateLimitStatus:status},return:fiber,sibling:fiber.child};
  const content={type:()=>{},memoizedProps:{stackOnNarrow:true,title:'title',content:'content',customCtas:[]},return:wrapper};
  const node={stateNode:card,return:content};content.child=node;wrapper.child=content;fiber.child=wrapper;
  card.__reactFiber$fixture=node;composer.append(card);return card;
 }
 const host=mount('plus_rate_limit_reached'),image=mount('image_generation_limit_reached');
 const unrelated=mount('trial_upsell',true),mismatch=mount('free_rate_limit_reached',false,false);
 const legacyStyle=document.createElement('style');
 legacyStyle.textContent='[data-code-codex-usage-banner-hidden]{display:none}';
 document.head.append(legacyStyle);
 host.setAttribute('data-code-codex-usage-banner-hidden','');
 document.body.append(page);
 const shown=node=>getComputedStyle(node).display!=='none';
 try{
  banner.setEnabled(true);
  host.removeAttribute('data-code-codex-usage-banner-hidden');
  if(shown(host)||!shown(image)||!shown(unrelated)||!shown(mismatch))return false;
  model.remove();
  const remounted=mount('free_rate_limit_reached',true);
  await Promise.resolve();
  if(shown(host)||shown(remounted))return false;
  page.dataset.appShellActivePage='false';await Promise.resolve();
  if(!shown(host)||!shown(remounted))return false;
  page.dataset.appShellActivePage='true';await Promise.resolve();
  if(shown(host)||shown(remounted))return false;
  banner.setEnabled(false);
  return shown(host)&&shown(remounted)&&shown(image)&&quotaState.hardBlocked;
 }finally{banner.setEnabled(false);page.remove();legacyStyle.remove();}
};
window.make=async(options={})=>{
 window.selector?.dispose();window.quota?.dispose();window.selector=undefined;window.quota=undefined;
 document.body.innerHTML='<main data-app-shell-active-page="true"><div data-codex-composer-root><textarea>preserved draft</textarea><span><button data-composer-navigation-target="reasoning">Model</button></span><button aria-label="Send message">Send</button></div></main>';
 if(options.combined){runtime.older??=runtime.m.s;runtime.m.s=runtime.m.combined;runtime.c.s.exports.combined=combined;}
 else if(runtime.older){runtime.m.s=runtime.older;delete runtime.c.s.exports.combined;}
 const element=document.querySelector('[data-codex-composer-root]'),anchor=element.querySelector('[data-composer-navigation-target]'),send=element.querySelector('[aria-label="Send message"]');
 const conversationId=options.existing?'thread-A':null;
 window.state={active:true,supported:true,selected:'B',conversationId,busy:false,preparing:false,sendBlocked:false};
 window.native={permission:false,auth:false,busy:false,sent:0,prepared:0,reads:0,notices:[],effects:0};
 const connection={id:'B',label:'Connected',email:'child@example.test',...(options.api?{api:{model:'example-model',baseUrl:'https://example.test/v1'}}:{})};
 window.account={info:{owner:{id:'fixture-owner',label:'host@example.test'},profile:{initial:'./assets/123.fixture.js'},connections:[connection],nativeRoutes:conversationId?{[conversationId]:'B'}:{}},status:()=>state,apiChoice:()=>undefined,usage:{revision:0,remaining:()=>({fiveHour:options.exhausted?0:100,weekly:100}),creditAllowed:()=>false,resetTimes:()=>({fiveHour:null,weekly:null}),refresh:()=>{}},requiresSendPreparation:()=>true,prepareSend:async()=>{native.prepared++}};
 function Composer(){const handleSubmitLocal=()=>{};return handleSubmitLocal;}
 const props={submitDisabled:true,...(Object.hasOwn(options,'response')?{isResponseInProgress:options.response}:{})};
 const ids=options.combined?[1,3]:[0,1,2];
 const snapshots=ids.map(id=>({getSnapshot:()=>id===3?(options.badStatus?'unrelated-limit':'usage-limit'):true,subscribe:()=>{},prepare:()=>{}}));
 window.snapshots=snapshots;window.originals=snapshots.map(s=>s.getSnapshot);
 window.recompute=()=>{native.effects++;send.disabled=native.permission||native.auth||native.busy||native.uploading||snapshots.some(s=>!!s.getSnapshot());};
 const identity=options.identity??(conversationId?{placement:'main',kind:'local',conversationId}:{kind:'new',entrypoint:'home',routeConversationId:null,browserTabMentionConversationId:null});
 if(options.wrongIdentity)identity.conversationId='other';
 const composerNode={value:identity};
 const gateValues=atoms.map((atom,id)=>[atom,id===3?'usage-limit':true]);
 const scopedStore=options.duplicateScope?new Map(gateValues):undefined;
 const context=new Map([['composer',composerNode],...(options.alias?[['composerAlias',composerNode]]:[]),...(options.otherIdentity?[['otherComposer',{value:options.otherIdentity}]]:[]),...[...gates,combined].map((g,i)=>[g.scope.id,{store:scopedStore??new Map([gateValues[i]])}])]);
 const duplicateStore=new Map(gateValues);
 const duplicateContext=options.duplicateScope?new Map([...gates,combined].map(g=>[g.scope.id,{store:duplicateStore}])):undefined;
 const hooks=snapshots.map((s,index)=>{const id=ids[index],store=options.duplicateScope?context.get([...gates,combined][id].scope.id).store:new Map([[atoms[id],s.getSnapshot()]]),derived={read:get=>get(atoms[id])};const mode=options.combined?'current':options.subscriptions==='mixed'?(index===0?'store':'holder'):options.subscriptions;return {memoizedState:[s,mode==='current'?[{atom:derived,store},undefined,true]:mode==='holder'?[{atom:derived,store},undefined]:mode==='store'?[store,derived]:[atoms[id]]]};});
 if(options.signal){
  const readKey=Symbol.for('octane.signal-binding-read'),handleKey=Symbol.for('octane.signal-handle');
  window.signalHandles=[];window.committed=[];
  const modern=snapshots.flatMap((snapshot,index)=>{
   const {getSnapshot}=snapshot;
   const handle=Object.create({[handleKey]:true,[readKey]:getSnapshot});
   const queue={value:getSnapshot(),getSnapshot:()=>handle[readKey]()};
   window.committed.push(queue);
   const link={dep:handle,sub:{node:handle,native:true,notify:()=>{queue.value=queue.getSnapshot();window.recompute();}}};
   handle.subs=link;handle.subsTail=options.ambiguousSignal?{}:link;
   const read=queue.getSnapshot;
   snapshot.getSnapshot=read;
   window.signalHandles.push(handle);
   return [
    {memoizedState:[handle,['local',[],null,index===0?gates[1]:combined,null]]},
    {memoizedState:[{handle,read,binding:{subscribe:snapshot.subscribe}},[handle]]},
    {queue}
   ];
  });
  hooks.splice(0,hooks.length,...modern);
 }
 if(options.duplicateScope==='also-subscribed')hooks.push({memoizedState:[snapshots[0],[{atom:atoms[0],store:duplicateContext.get(gates[0].scope.id).store},undefined]]});
 hooks.forEach((h,i)=>h.next=hooks[i+1]??null);
 function update(a,b,c,d){native.effects++;window.recompute();}
 const effects=snapshots.flatMap(s=>[{deps:[s.subscribe],create:()=>{}},{deps:null,create:update.bind(null)}]);effects.forEach((e,i)=>e.next=effects[(i+1)%effects.length]);
 const fiber={type:Composer,memoizedProps:props,dependencies:{firstContext:{memoizedValue:context,next:duplicateContext?{memoizedValue:duplicateContext}:null}},memoizedState:hooks[0],updateQueue:{lastEffect:effects.at(-1)}};
 const host={stateNode:{},child:fiber};host.stateNode.current=host;fiber.return=host;
 const button={return:fiber};fiber.child=button;
 if(options.ambiguous){const duplicate={...fiber,return:host,child:fiber};host.child=duplicate;fiber.return=duplicate;}
 if(options.missing)fiber.type=function Unrelated(){};
 anchor.__reactFiber$fixture=button;element.__reactFiber$fixture=fiber;
 window.anchor=anchor;window.send=send;window.fiber=fiber;
 send.addEventListener('click',()=>{native.sent++});window.recompute();
 if(options.selector){window.selector=new ComposerAccountSelector(account,message=>native.notices.push(message));}
 else {window.quota=new NativeComposerQuota(account,()=>quota.update(anchor));quota.update(anchor);await quota.ready(true);}
 return true;
};
`;
await build({stdin:{contents:fixture,loader:'ts',resolveDir:resolve(root,'packages/explorer-ui/src')},bundle:true,format:'esm',external:['/assets/*'],outfile:resolve(out,'fixture.js')});
const server=createServer(async(req,res)=>{res.setHeader('Content-Type',req.url?.endsWith('.js')?'application/javascript':'text/html');res.end(req.url==='/assets/123.fixture.js'?runtime:req.url==='/fixture.js'?await readFile(resolve(out,'fixture.js')):'<!doctype html><script type="module" src="/fixture.js"></script>');});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await launchFixture(`http://127.0.0.1:${server.address().port}`),checks=[];
const check=async(name,expression)=>{assert.equal(await browser.evaluate(expression),true,name);checks.push(name);};
try{
 await check('Plugin switch hides current and legacy native exhaustion cards, including remount without a model button; off restores them', 'verifyUsageBanner()');
 await check('Related quota module is ignored and two real quota module candidates are rejected','verifyQuotaRoles()');
 await check('Quota readiness reports its completed frame so Send does not wait a second frame',`(async()=>{await make();const original=requestAnimationFrame;let frames=0;window.requestAnimationFrame=callback=>{frames++;return original(callback);};try{return await quota.ready(true)===true&&frames===1;}finally{window.requestAnimationFrame=original;}})()`);
 for(const existing of [false,true])for(const response of ['omitted',false,true]){
  await check(`${existing?'Existing':'New'} composer accepts ${response} response prop and projects only its three gates`,`(async()=>{await make(${JSON.stringify({existing,...(response==='omitted'?{}:{response})})});return quota.diagnostics().ready&&quota.diagnostics().subscriptions===3&&!send.disabled&&snapshots.every(s=>s.getSnapshot()===false)&&originals.every(s=>s()===true);})()`);
 }
 await check('API selection uses the same native quota subscriptions without a service read',`(async()=>{await make({api:true});return quota.diagnostics().ready&&!send.disabled&&native.reads===0;})()`);
 await check('Legacy new/main identity remains compatible',`(async()=>{await make({identity:{kind:'new',placement:'main'}});return quota.diagnostics().ready&&!send.disabled;})()`);
 await check('Repeated context aliases refer to one native composer',`(async()=>{await make({alias:true});return quota.diagnostics().ready&&!send.disabled;})()`);
 for(const identity of [{kind:'new',entrypoint:'panel'},{kind:'new',entrypoint:'preview'},{kind:'new',entrypoint:'library-preview'},{kind:'new',entrypoint:'pull-request-review'},{kind:'new'},{kind:'local',placement:'side',conversationId:null},{kind:'cloud'},{kind:'chatgpt'},{kind:'new',entrypoint:'panel',placement:'main'}])await check(`Non-home composer is not mistaken for New Chat: ${JSON.stringify(identity)}`,`(async()=>{try{await make({identity:${JSON.stringify(identity)}});return false;}catch(e){return String(e).includes('stage=composer-identity')&&snapshots.every((s,i)=>s.getSnapshot===originals[i]);}})()`);
 await check('Two distinct matching composer contexts remain ambiguous',`(async()=>{try{await make({otherIdentity:{kind:'new',entrypoint:'home'}});return false;}catch(e){return String(e).includes('stage=composer-identity');}})()`);
 for(const subscriptions of ['holder','store','mixed'])await check(`Native ${subscriptions} subscription dependencies bind on real home identity`, `(async()=>{await make({subscriptions:${JSON.stringify(subscriptions)}});return quota.diagnostics().ready&&!send.disabled&&snapshots.every(s=>s.getSnapshot()===false);})()`);
 await check('Current combined status and boolean reserve are projected and restored by exact mounted subscription',`(async()=>{await make({combined:true,existing:true});const ok=quota.diagnostics().subscriptions===2&&!send.disabled&&snapshots[0].getSnapshot()===false&&snapshots[1].getSnapshot()==='';quota.dispose();return ok&&snapshots.every((s,i)=>s.getSnapshot===originals[i]);})()`);
 await check('Scoped signal subscriptions refresh the native composer and restore original readers',`(async()=>{await make({combined:true,signal:true,existing:true});const key=Symbol.for('octane.signal-binding-read');const observed=!send.disabled&&quota.diagnostics().subscriptions===2&&signalHandles.every(h=>Object.hasOwn(h,key));quota.dispose();return observed&&send.disabled&&signalHandles.every(h=>!Object.hasOwn(h,key));})()`);
 await check('Same child recovers a stale committed host usage limit after temporary inactivity without changing the draft or sending',`(async()=>{
  await make({combined:true,signal:true,existing:true});
  const page=anchor.closest('main');page.dataset.appShellActivePage='false';
  signalHandles[1].subs.sub.notify();page.dataset.appShellActivePage='true';
  if(!send.disabled||committed[1].value!=='usage-limit')return false;
  quota.update(anchor);await Promise.resolve();
  const effects=native.effects;quota.update(anchor);await Promise.resolve();
  return committed[1].value===''&&!send.disabled&&effects===native.effects&&!native.sent&&document.querySelector('textarea').value==='preserved draft';
 })()`);
 await check('Ambiguous signal subscribers refuse projection',`(async()=>{try{await make({combined:true,signal:true,ambiguousSignal:true});return false;}catch(e){return String(e).includes('stage=signal-subscriber')&&signalHandles.every(h=>!Object.hasOwn(h,Symbol.for('octane.signal-binding-read')));}})()`);
 await check('New duplicated scope resolves to the store used by the mounted subscriptions',`(async()=>{await make({combined:true,duplicateScope:'inactive'});return quota.diagnostics().subscriptions===2;})()`);
 await check('An ambiguous set of mounted scope stores remains rejected',`(async()=>{try{await make({duplicateScope:'also-subscribed',subscriptions:'holder'});return false;}catch(e){return String(e).includes('stage=scope')&&snapshots.every((s,i)=>s.getSnapshot===originals[i]);}})()`);
 await check('Duplicated scopes without mounted store evidence remain rejected',`(async()=>{try{await make({duplicateScope:'inactive'});return false;}catch(e){return String(e).includes('stage=scope')&&snapshots.every((s,i)=>s.getSnapshot===originals[i]);}})()`);
 await check('Unknown combined status is never cleared',`(async()=>{try{await make({combined:true,badStatus:true});return false;}catch(e){return String(e).includes('unique-subscriptions')&&snapshots[1].getSnapshot()==='unrelated-limit';}})()`);
 await check('Explicit undefined optional response prop binds the real home identity',`(async()=>{await make({response:undefined});return quota.diagnostics().ready&&!send.disabled;})()`);
 await check('An exhausted selected child stays rejected at existing ready admission',`(async()=>{try{await make({exhausted:true});return false;}catch(e){return String(e).includes('ACCOUNT_SELECTED_QUOTA_EXHAUSTED');}})()`);
 for(const prop of ['permission','auth','busy'])await check(`Native ${prop} block remains in force`,`(async()=>{await make();native.${prop}=true;recompute();return send.disabled&&quota.diagnostics().ready;})()`);
 await check('Returning to host restores original snapshots and native quota disable',`(async()=>{await make();state.selected='host';quota.update(anchor);await Promise.resolve();return snapshots.every((s,i)=>s.getSnapshot===originals[i])&&send.disabled;})()`);
 await check('Dispose releases exactly its subscriptions',`(async()=>{await make();quota.dispose();return snapshots.every((s,i)=>s.getSnapshot===originals[i])&&send.disabled;})()`);
 await check('Inactive page and changed conversation immediately stop projecting',`(async()=>{await make();anchor.closest('main').dataset.appShellActivePage='false';if(snapshots.some(s=>!s.getSnapshot()))return false;anchor.closest('main').dataset.appShellActivePage='true';state.conversationId='other';return snapshots.every(s=>s.getSnapshot());})()`);
 for(const options of [{response:'false'},{response:null},{ambiguous:true},{missing:true}])await check(`Invalid or non-unique owner is rejected: ${JSON.stringify(options)}`,`(async()=>{try{await make(${JSON.stringify(options)});return false;}catch(e){return String(e).includes('stage=composer-owner')&&snapshots.every((s,i)=>s.getSnapshot===originals[i]);}})()`);
 await check('Wrong conversation context remains rejected',`(async()=>{try{await make({wrongIdentity:true});return false;}catch(e){return String(e).includes('stage=composer-identity');}})()`);
 await check('Foreign snapshot replacement survives disposal',`(async()=>{await make();const foreign=()=>true;snapshots[0].getSnapshot=foreign;quota.dispose();return snapshots[0].getSnapshot===foreign&&snapshots.slice(1).every((s,i)=>s.getSnapshot===originals[i+1]);})()`);
 for(const options of [{},{existing:true},{subscriptions:'mixed',alias:true},{existing:true,combined:true},{combined:true}])await check(`Original Send callback executes once with preserved draft: ${JSON.stringify(options)}`,`(async()=>{await make({...${JSON.stringify(options)},selector:true});await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));const editor=document.querySelector('textarea');editor.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));await new Promise(r=>setTimeout(r,100));return native.sent===1&&native.prepared===1&&editor.value==='preserved draft'&&native.notices.length===0;})()`);
 for(const via of ['click','Enter'])await check(`Reused child recovers after a host quota commit with a ready attachment via ${via}`,`(async()=>{
  await make({combined:true,signal:true,selector:true,existing:true});
  const paint=()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
  await paint();
  const editor=document.querySelector('textarea'),attachment=document.createElement('span');
  attachment.dataset.attachmentId='ready-file';editor.after(attachment);
  const page=anchor.closest('main');page.dataset.appShellActivePage='false';
  signalHandles[1].subs.sub.notify();page.dataset.appShellActivePage='true';
  if(!send.disabled)return false;
  await paint();
  if(send.disabled||native.sent||committed[1].value!=='')return false;
  if('${via}'==='click')send.click();else editor.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));
  await paint();
  return native.sent===1&&native.prepared===1&&editor.value==='preserved draft'&&attachment.isConnected;
 })()`);
 await check('Preparing a new draft preserves its child quota even with no execution route yet',`(async()=>{
  await make({combined:true,signal:true});
  Object.assign(state,{executionSelected:'host',busy:true,preparing:true});
  quota.update(anchor);signalHandles[1].subs.sub.notify();
  return !send.disabled&&committed[1].value===''&&!native.sent;
 })()`);
 await check('A modal hiding the toolbar from accessibility does not commit primary quota over the same local draft',`(async()=>{
  await make({combined:true,signal:true,existing:true,selector:true});
  const paint=()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
  await paint();
  const page=anchor.closest('main');page.setAttribute('aria-hidden','true');page.inert=true;
  await paint();signalHandles[1].subs.sub.notify();
  const retained=committed[1].value==='';
  page.inert=false;page.removeAttribute('aria-hidden');await paint();
  return retained&&!send.disabled&&!native.sent;
 })()`);
 await check('Disabled Send with no DOM transition recovers on edit and reports real reason codes without draft data',`(async()=>{
  await make({combined:true,signal:true,existing:true,selector:true});
  const paint=()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
  await paint();
  const editor=document.querySelector('textarea');
  const node={stateNode:send,return:fiber,memoizedProps:{sendBlockReasons:'usage-limit,secret-custom-reason',submitBlockReason:'file-uploads',disabledReason:'private-data'}};
  fiber.child.sibling=node;send.__reactFiber$fixture=node;
  native.uploading=true;recompute();await paint();takeEvents();
  committed[1].value='usage-limit';
  native.uploading=false;
  editor.dispatchEvent(new Event('input',{bubbles:true}));await paint();
  if(send.disabled||native.sent||committed[1].value!=='')return false;
  native.uploading=true;recompute();await paint();
  send.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));
  editor.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));await paint();
  const log=takeEvents(),blocked=log.find(e=>e.details.stage==='disabled-pointer')?.details;
  return send.disabled&&!native.sent&&blocked?.nativeState?.submit==='file-uploads'&&blocked.nativeState.reasons.join(',')==='usage-limit,unknown'&&log.some(e=>e.details.stage==='native-quota-commit'&&e.outcome==='committed')&&log.some(e=>e.details.stage==='disabled-keydown')&&!/secret-custom-reason|private-data|preserved draft|child@example/.test(JSON.stringify(log));
 })()`);
 await check('Refresh does not bypass attachment processing or route mismatch',`(async()=>{
  await make({combined:true,signal:true,existing:true});state.sendBlocked=true;
  signalHandles[1].subs.sub.notify();quota.update(anchor);await Promise.resolve();
  if(!send.disabled||quota.diagnostics().ready)return false;
  state.sendBlocked=false;native.uploading=true;quota.update(anchor);await Promise.resolve();
  return send.disabled&&committed[1].value===''&&!native.sent;
 })()`);
 await check('Native permission denial still prevents forwarded Send',`(async()=>{await make({selector:true});await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));native.permission=true;recompute();document.querySelector('textarea').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));await new Promise(r=>setTimeout(r,100));return native.sent===0&&send.disabled&&native.notices.some(s=>s.includes('ACCOUNT_NATIVE_SEND_DISABLED'));})()`);
 await writeFile(resolve(out,'result.json'),JSON.stringify({passed:true,scope:'Production quota adapter and selector in Chromium with controlled mounted host/runtime; no real account, billing or inference',checks},null,2));
 console.log(JSON.stringify({passed:true,checks:checks.length}));
}finally{await browser.close();await new Promise(r=>server.close(r));}
