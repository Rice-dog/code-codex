// Loaded only by the temporary loopback acceptance page. All service ports are local doubles.
import {MultiAccountPlugin} from './multi-account-runtime';
import {multiAccountCardMarkup,multiAccountPanelMarkup} from './multi-account';
import {NativeUsageBanner} from './features/accounts/native-usage-banner';
import { NativeAccountAdapter } from './features/accounts/native-adapter';
import { ComposerAccountSelector } from './features/accounts/composer-selector';
import { assetControl } from './features/accounts/asset-controls';
import { type AccountsInfo, type AccountRequest } from './features/accounts/contracts';

const paint=()=>new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()));
const events=()=>Reflect.get(window,Symbol.for('code-codex:runtime-events:v1')).events as import('./runtime-events').RuntimeEvent[];
const confirmed=(stage:string)=>events().filter(e=>e.details.stage===stage).at(-1)?.outcome==='confirmed';
const thread='01653276-4bc1-7e43-91c1-134d9a22ee22';
const assert=(condition:unknown,stage:string)=>{if(!condition)throw Error(stage);};
async function rejects(job:Promise<unknown>,code:string){
 try{await job;}catch(error){if(String(error).includes(code))return;throw error;}
 throw Error(`Expected ${code}`);
}
function fixture(root:HTMLElement){
 const info:AccountsInfo={owner:{id:'owner',label:'host@example.test'},profile:{version:'isolated',initial:'./assets/app-initial-fixture.js',shared:'./assets/app-shared-fixture.js',managerExport:'',senderExport:'',dispatcherExport:''},
  connections:['B','C'].map(id=>({id,email:`${id.toLowerCase()}@example.test`,label:id,plan:'plus'})),selected:{[thread]:'host'},activeConversations:[],nativeRouting:true,nativeRoutes:{}};
 const ports={active:false,fail:false,outcome:'reset',reads:0,posts:0,childPosts:0,starts:0,compacts:0,card:'sample',expiry:null as number|null,owner:'owner',
  notify:(_event:unknown)=>{},admit:async(_id:string)=>{},model:'gpt-6.1-sol',continued:''};
 const quota=()=>({rateLimits:{limitId:'codex',primary:{usedPercent:ports.card?95:0,windowDurationMins:300,resetsAt:Math.floor(Date.now()/1000)+3600},secondary:{usedPercent:20,windowDurationMins:10080,resetsAt:Math.floor(Date.now()/1000)+86400},credits:{balance:'0',hasCredits:false,unlimited:false}},
  rateLimitResetCredits:{availableCount:ports.card?1:0,credits:ports.card?[{id:ports.card,grantedAt:1,expiresAt:ports.expiry,status:'available',resetType:'codexRateLimits'}]:[]}});
 const lease={dup(){return this;},onRpcBroken(){},[Symbol.dispose](){}};
 const manager={...lease,async registerReplayAdmission(f:typeof ports.admit){ports.admit=f;return lease;},
  async subscribe(p:{listener:typeof ports.notify}){ports.notify=p.listener;return lease;},
  async getThreadExecutionState(){return {inProgress:ports.active,latestModel:ports.model,latestReasoningEffort:'high'};},
  async sendRequest(method:string,p:{threadId:string}){assert(method==='thread/compact/start'&&p.threadId===thread&&!ports.active,'compact identity');ports.compacts++;ports.continued=info.nativeRoutes![thread]!;},
  async startTurnWithOutcome(id:string,operation:{request:{threadId:string}}){ports.starts++;ports.continued=id===thread&&operation.request.threadId===thread?info.nativeRoutes![id]!:'wrong';return 'accepted';}};
 const services={appServerManagers:{...lease,async subscribe(_id:string,f:(m:unknown)=>void){queueMicrotask(()=>f({status:'ready',manager}));return lease;}},executionHosts:{},clientCoordination:{},appActions:{}};
 const subscribers=new Set<(m:unknown)=>void>();
 const dispatcher={subscribe(_type:string,f:(m:unknown)=>void){subscribers.add(f);return()=>subscribers.delete(f);},dispatchMessage(_type:string,m:{request:{id:string;method:string}}){
  assert(m.request.method==='account/rateLimits/read','quota request');ports.reads++;
  queueMicrotask(()=>subscribers.forEach(f=>f({message:{id:m.request.id,result:quota()}})));
 }};
 const CodexRequest={safeGet(){throw Error('Unexpected GET');},getRequestBody(){throw Error('Unexpected body');},async safePost(path:string,opts:{requestBody:{credit_id:string;redeem_request_id:string};assertRequestCurrent():void}){
  opts.assertRequestCurrent();assert(path==='/wham/rate-limit-reset-credits/consume'&&opts.requestBody.credit_id===ports.card&&opts.requestBody.redeem_request_id.length===36,'confirmation identity');
  ports.posts++;if(ports.outcome==='disconnect')throw Error('Disconnected');ports.card='';return {code:ports.outcome};
 }};
 const request=async(p:Record<string,string>)=>{
  const id=p.connectionId!,t=p.conversationId!;
  switch(p.action){
   case 'info':return structuredClone({...info,owner:{...info.owner,id:ports.owner}});
   case 'usage':return quota();
   case 'reset.consume':assert(id==='B'&&p.cardId===ports.card&&p.idempotencyKey?.length===36,'child confirmation');ports.childPosts++;return {outcome:ports.outcome};
   case 'native.status':return {ready:true,routed:!!info.nativeRoutes![t],diagnostics:{requests:1},connectionId:info.nativeRoutes![t]??'host'};
   case 'native.detach':delete info.nativeRoutes![t];info.selected[t]='host';return {};
   case 'native.ensure':case 'native.prepare':
    if(ports.fail)throw Error('ACCOUNT_NATIVE_ROUTE: stage=native-route-resume');
    if(p.action==='native.prepare')info.selected[t]=id;
    if(id==='host')delete info.nativeRoutes![t];else info.nativeRoutes![t]=id;
    return {ready:true,selected:id,threadId:t};
   case 'shared.status':return {status:'none'};
   case 'release':return {};
   default:throw Error(`Unexpected ${p.action}`);
  }
 };
 root.innerHTML=`<div data-app-shell-active-page="true"><div aria-current="page" data-thread-id="${thread}"></div><span><button data-codex-intelligence-trigger="true" data-composer-navigation-target="reasoning">Model</button></span><textarea>draft</textarea><button aria-label="Send message">Send</button></div>`;
 const adapter=new NativeAccountAdapter(request as AccountRequest,structuredClone(info),()=>{},async()=>({services,dispatcher,CodexRequest}));
 return {ports,adapter,info,quota};
}
type Fixture=ReturnType<typeof fixture>;
export async function runAccountAcceptance(){
 const rows:Record<string,{status:'passed'|'issue';detail:string}>={};
 async function run(name:string,detail:string,test:(f:Fixture,root:HTMLElement)=>Promise<void>){
  const root=document.createElement('div');document.body.append(root);
  try{
   const f=fixture(root);
   try{await f.adapter.start();await test(f,root);}finally{f.adapter.endSession();}
   rows[name]={status:'passed',detail};
  }catch(error){rows[name]={status:'issue',detail:String(error).slice(0,250)};}
  finally{root.remove();}
 }
 await run('selector','Composer account menu, child route, queued admission, avatar privacy, host restoration and draft preservation.',async({adapter,info,ports},root)=>{
  const selector=new ComposerAccountSelector(adapter,()=>{});
  const hide='code-codex:account-hide-composer-email:v1',avatars='code-codex:account-avatars:v1';
  try{
   let job:Promise<unknown>|undefined;
   const select=adapter.select.bind(adapter);adapter.select=(id)=>job=select(id);
   const button=root.querySelector<HTMLButtonElement>('[data-account-trigger]')!;
   button.click();document.querySelector<HTMLElement>('[data-account-id="B"]')!.click();await job;
   await adapter.prepareSend();await ports.admit(thread);
   assert(adapter.status().selected==='B'&&info.nativeRoutes![thread]==='B','child selection');
   localStorage.setItem(hide,'true');localStorage.setItem(avatars,JSON.stringify({'email:b@example.test':{initial:'X',ink:'#123456',fill:'#abcdef',rim:'#070809'}}));
   selector.update();selector.open();
   assert(button.hasAttribute('data-hide-account-email')&&button.querySelector('.account-avatar')?.textContent==='X'&&document.querySelector('[data-account-id="B"] .account-email')?.textContent==='b@example.test','avatar privacy');
   document.querySelector<HTMLElement>('[data-account-id="host"]')!.click();await job;
   assert(adapter.status().selected==='host'&&!info.nativeRoutes![thread]&&root.querySelector('textarea')!.value==='draft','host restoration');
  }finally{selector.dispose();localStorage.removeItem(hide);localStorage.removeItem(avatars);}
 });
 await run('route','Failed route preparation blocks sending, explicit retry recovers, active task retains its executor until queued admission.',async({adapter,ports,info})=>{
  await adapter.select('B');ports.fail=true;await rejects(adapter.select('C'),'ACCOUNT_NATIVE_ROUTE');
  assert(adapter.status().sendBlocked&&info.nativeRoutes![thread]==='B','failed route');ports.fail=false;await adapter.select('C');
  assert(!adapter.status().sendBlocked,'retry');ports.active=true;
  ports.notify({method:'turn/started',params:{threadId:thread,turn:{id:'turn'}}});await adapter.select('B');
  assert(adapter.status().deferredSelection&&info.nativeRoutes![thread]==='C'&&!adapter.canDisable(),'active protection');
  ports.active=false;ports.notify({method:'turn/completed',params:{threadId:thread,turn:{id:'turn',status:'completed'}}});
  await ports.admit(thread);assert(info.nativeRoutes![thread]==='B'&&info.selected[thread]==='B','queued selection');
 });
 for(const compact of [false,true])await run(compact?'compact':'continuation',
  compact?'Retry only the original compact operation after terminal quota exhaustion. No user turn.':'Continue the same conversation once after terminal exhaustion. No replay on duplicate or retrying notifications.',async({adapter,ports})=>{
  await adapter.select('B');adapter.setAutoContinue(true);
  ports.active=true;ports.notify({method:'turn/started',params:{threadId:thread,turn:{id:'turn'}}});
  if(compact)ports.notify({method:'item/started',params:{threadId:thread,turnId:'turn',item:{type:'contextCompaction'}}});
  ports.notify({method:'error',params:{threadId:thread,turnId:'turn',willRetry:true,error:{codexErrorInfo:'usageLimitExceeded'}}});
  assert(!ports.starts&&!ports.compacts&&adapter.status().selected==='B','retry in progress');ports.active=false;
  const end={method:'turn/completed',params:{threadId:thread,turn:{id:'turn',status:'failed',error:{codexErrorInfo:'usageLimitExceeded'}}}};
  ports.notify(end);
  await paint();
  ports.notify(end);assert(ports.starts===Number(!compact)&&ports.compacts===Number(compact)&&ports.continued==='C'&&adapter.status().selected==='C'&&!adapter.status().preparing,'continuation');
  ports.notify({method:'turn/started',params:{threadId:thread,turn:{id:'resumed'}}});
  if(compact)for(const method of ['item/started','item/completed'])ports.notify({method,params:{threadId:thread,turnId:'resumed',item:{type:'contextCompaction'}}});
  ports.notify({method:'turn/completed',params:{threadId:thread,turn:{id:'resumed',status:'completed'}}});
  await paint();
  assert(confirmed('continuation-terminal')&&(!compact||confirmed('compact-terminal')),'terminal receipt');
 });
 await run('reset-dialog','Available, expired and empty states, expiry display, arm/cancel, confirm, duplicate suppression and quota refresh on the simulated host.',async({adapter,ports,quota},root)=>{
  const store=adapter.usage;
  ports.expiry=1;store.observe('host',quota());
  const button=assetControl('host','reset',store);root.append(button);
  const dialog=()=>document.querySelector<HTMLElement>('[data-account-assets-dialog]');
  const use=()=>dialog()!.querySelector<HTMLButtonElement>('article button')!;
  button.click();assert(use().disabled&&dialog()?.querySelector('small')?.textContent,'expired');button.click();
  ports.expiry=null;store.observe('host',quota());button.click();const action=use(),label=action.textContent;action.click();
  assert(action.textContent!==label&&ports.posts===0,'arm');button.click();assert(!dialog()&&!ports.posts,'cancel');
  button.click();const next=use();assert(next.textContent===label,'fresh confirmation');
  const reads=ports.reads;next.click();next.click();assert(next.disabled,'busy');
  const receipt=await store.consumeCard('host','sample',crypto.randomUUID());
  assert(confirmed('reset-post-read')&&receipt==='reset'&&ports.posts===1&&ports.reads===reads+2&&store.assets('host').availableCount===0&&store.remaining('host').fiveHour===100&&!!dialog()?.querySelector('p'),'confirmed refresh');
  button.click();assert(assetControl('host','reset',store,button).getAttribute('aria-disabled')==='true','empty');
 });
 await run('reset-errors','Owner drift, uncertain receipt retention, already-redeemed, no-credit and ineligible outcomes using isolated services only.',async({adapter,ports,quota})=>{
  const redeem=(id:string)=>adapter.usage.consumeCard(id,ports.card,crypto.randomUUID());
  ports.owner='different';await rejects(redeem('host'),'ACCOUNT_USAGE_OWNER');assert(ports.posts===0,'owner changed');
  ports.owner='owner';ports.outcome='disconnect';ports.card='unknown';await rejects(redeem('host'),'ACCOUNT_RESET_OUTCOME_UNKNOWN');
  await rejects(redeem('host'),'ACCOUNT_RESET_OUTCOME_UNKNOWN');assert(ports.posts===1,'duplicate after disconnect');
  for(const result of ['alreadyRedeemed','noCredit','nothingToReset','reset']){
   ports.outcome=result;ports.card=result;adapter.usage.observe('B',quota());const job=redeem('B');
   assert(job===redeem('B')&&await job===result,'child '+result);
  }
  assert(ports.childPosts===4&&ports.starts===0,'child submission count');
 });
 for(const name of ['primary','management'])await run(name,name==='primary'?
  'Production promotion menu: native busy refusal, pending send fence, cancellation, retry and changed owner readback with a simulated Bridge.':
  'Production panel: verify only the selected login, reauthorize, cancel sign-in and remove one fixture account without touching its neighbor.',async({adapter,info,quota},root)=>{
  const capability=Symbol.for('code-codex:accounts-capability:v1'),session=Symbol.for('code-codex:multi-account-runtime:v1');
  const log:string[]=[];let attempt=0;
  const state={enabled:false,adapter,error:''};
  const target=info.connections[0]!;
  const request=async(p:Record<string,string>)=>{
   const id=p.connectionId;
   switch(p.action){
    case 'info':return structuredClone({...info,profile:{...info.profile,shared:''}});
    case 'usage':return quota();
    case 'primary.progress':case 'primary.status':return structuredClone(info.primarySwitch??null);
    case 'primary.cancel':info.primarySwitch=null;log.push('cancel');return {};
   }
   assert(id==='B'&&p.owner==='owner','wrong panel target');log.push(p.action!);
   switch(p.action){
    case 'primary.promote':
     if(++attempt===1)throw Error('ACCOUNT_TURN_ACTIVE: stage=idle-thread');
     if(attempt===2){info.primarySwitch={state:'pending',operationId:'op',stage:'idle-check',targetEmail:target.email!};return {pending:true};}
     info.owner={id:'B',label:target.email!};info.connections[0]={...target,id:'old',email:'host@example.test'};return {completed:true,targetEmail:target.email};
    case 'verify':return {signedIn:false};
    case 'login':case 'login.cancel':return {};
    case 'remove':info.connections.splice(0,1);return {};
    default:throw Error('Unexpected panel operation');
   }
  };
  Reflect.set(window,capability,{request});Reflect.set(window,session,state);
  const shadow=root.attachShadow({mode:'open'});shadow.innerHTML=multiAccountCardMarkup()+multiAccountPanelMarkup();
  const plugin=new MultiAccountPlugin(shadow,()=>{});
  const click=(query:string)=>{const el=shadow.querySelector<HTMLButtonElement>(query);assert(el&&!el.disabled,query);el!.click();};
  const action=async(method:string)=>{
   if(!shadow.querySelector('[data-account-action="menu"][data-connection="B"][aria-expanded="true"]'))click('[data-account-action="menu"][data-connection="B"]');
   click(`[data-account-action="${method}"][data-connection="B"]`);await paint();
  };
  try{
   plugin.start();plugin.open();await paint();
   if(name==='primary'){
    await action('primary.start');assert(state.error==='ACCOUNT_TURN_ACTIVE'&&info.owner.id==='owner','active promotion');
    await action('primary.start');assert(!shadow.querySelector<HTMLElement>('.accounts-primary-cancel')!.hidden,'pending cancel');
    const send=root.querySelector<HTMLButtonElement>('[aria-label="Send message"]')!;
    let sent=0;send.onclick=()=>{sent++;};send.click();assert(!sent,'send while pending');
    click('.accounts-primary-cancel');await paint();send.click();assert(sent===1&&!info.primarySwitch&&log.includes('cancel'),'cancel and restore send');
    await action('primary.start');assert(info.owner.id==='B'&&shadow.querySelector('[data-host=true]')?.textContent?.includes(target.email!)&&attempt===3,'identity readback');
    assert(confirmed('identity-readback'),'primary result receipt');
   }else{
    await action('verify');target.reauthorizationRequired=true;window.dispatchEvent(new Event('code-codex:account-identity-changed'));await paint();
    await action('login');await action('login.cancel');await action('remove');
    assert(log.join() === 'verify,login,login.cancel,remove'&&!shadow.querySelector('article[data-connection="B"]')&&shadow.querySelector('article[data-connection="C"]'),'management isolation');
   }
  }finally{plugin.stop();Reflect.deleteProperty(window,capability);Reflect.deleteProperty(window,session);}
 });
 await run('composer','Duplicate clicks during preparation and disposal cannot send. Side chat, composer replacement and voice controls retain one main selector. Only the matching exhaustion card is suppressed; disabling restores it.',async({adapter},root)=>{
  const send=root.querySelector<HTMLButtonElement>('[aria-label="Send message"]')!;
  let prepared=0,sent=0,release!:()=>void;
  adapter.prepareSend=()=>{prepared++;return new Promise<void>(resolve=>{release=resolve;});};
  const gate=new ComposerAccountSelector(adapter,()=>{});
  send.onclick=()=>{sent++;};
  try{send.click();send.click();assert(prepared===1&&!sent,'duplicate send gate');}finally{gate.dispose();}
  release();
  const banner=new NativeUsageBanner(),selector=new ComposerAccountSelector(adapter,()=>{});
  try{
   banner.setEnabled(true);
   for(const voice of [false,true,false]){
    const page=document.createElement('div');page.dataset.appShellActivePage='true';page.dataset.codexComposerRoot='';
    page.innerHTML=`<div>limit</div><span><button data-codex-intelligence-trigger="true" data-composer-navigation-target="reasoning">Model</button></span><button aria-label="${voice?'Stop recording':'Send message'}">Control</button>`;
    const card=page.firstElementChild!;
    const fiber={stateNode:{},child:{type:()=>{},memoizedProps:{sendBlocked:true,canShowUsageBanners:true,rateLimit:{rate_limit_upsell:{banner_type:'rate_limit_reached',ctas:[]}}},child:{type:()=>{},memoizedProps:{stackOnNarrow:true,title:'',content:'',customCtas:[]},child:{stateNode:card}}}};
    fiber.stateNode={current:fiber};Reflect.set(page,'__reactFiber$isolated',fiber);
    root.replaceChildren(page);await paint();
    selector.update();
    assert(getComputedStyle(card).display==='none'&&page.lastElementChild!.getClientRects().length,'voice banner');
    assert(!sent&&root.querySelectorAll('[data-account-trigger]').length===1,'remount or late send');
   }
   const main=root.firstElementChild!,trigger=main.querySelector('[data-account-trigger]');
   const side=document.createElement('aside');side.dataset.appShellFocusArea='right-panel';
   side.innerHTML='<div data-codex-composer-root><textarea></textarea><button data-composer-navigation-target="reasoning">Side model</button></div>';
   root.prepend(side);await paint();await paint();
   assert(trigger?.isConnected&&trigger.checkVisibility()&&!side.querySelector('[data-account-trigger]'),'Side chat displaced the main selector');
   side.remove();await paint();await paint();
   assert(main.querySelector('[data-account-trigger]')===trigger,'Main selector changed on side chat close');
   banner.setEnabled(false);assert(root.firstElementChild!.firstElementChild!.getClientRects().length,'banner restore');
  }finally{selector.dispose();banner.setEnabled(false);}
 });
 return rows;
}
