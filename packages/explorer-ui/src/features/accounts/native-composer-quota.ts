import {nativeFiberChain} from './native-model-menu';
import type {NativeAccountAdapter} from './native-adapter';
import {runtimeEvent,runtimeTaskLabel} from '../../runtime-events';

type Native=Record<PropertyKey,any>;
type Gate='hardBlocked'|'reserve'|'resetPending'|'usageStatus';
type GateValue=boolean|string;
type Capabilities={gates:Array<{ref:Native;gate:Gate}>;refreshNames:Set<string>};
type Subscription={snapshot:Native;gate:Gate;signal?:{key:symbol;notify:()=>void;readonly stale:boolean;readonly committed:GateValue}};
type Lease=Subscription&{original:()=>GateValue;wrapped:()=>GateValue;fiber:Native};
const unavailable=(stage:string)=>Error(`ACCOUNT_NATIVE_QUOTA_UNAVAILABLE: The native composer quota contract could not be verified. stage=${stage}; no message was sent.`);
const families=(value:any):value is Native=>value&&typeof value==='object'&&value.kind==='readable-family'&&typeof value.resolve==='function'&&value.scope;

function quotaGates(source:string,exports:Native):Capabilities['gates']|undefined {
 const compact=source.replace(/\s+/g,''),declaration=compact.slice(compact.lastIndexOf('.d('));
 const gates:Capabilities['gates']=[];
 for(const [property,gate] of [['hardBlocked','hardBlocked'],['active','reserve']] as const){
  const pattern=new RegExp('([$\\w]+)=(?:\\(0,[$\\w]+\\.[$\\w]+\\)|[$\\w]+\\.[$\\w]+)\\([^,]+,\\(([$\\w]+),\\{get:([$\\w]+)\\}\\)=>\\3\\([$\\w]+,\\2\\)\\.'+property+'\\)','g');
  const variables=[...compact.matchAll(pattern)];
  if(variables.length!==1)return undefined;
  const variable=variables[0]![1]!.replace(/\$/g,'\\$');
  const names=[...declaration.matchAll(new RegExp('[,{]([$\\w]+):(?:\\(\\)=>)?'+variable+'(?=[,}])','g'))];
  if(names.length!==1)return undefined;
  const ref=exports[names[0]![1]!];
  if(!families(ref))return undefined;
  gates.push({ref,gate});
 }
 return gates[0]!.ref!==gates[1]!.ref?gates:undefined;
}

/** Discover initialized semantic roles, never invoke an unknown module factory. */
export async function capabilities(address:string):Promise<Capabilities>{
 const path=address.split('#')[0]!;
 if(!/^\.\/assets\/[0-9]+\.[A-Za-z0-9_-]+\.js$/.test(path))throw unavailable('runtime-path');
 const namespace=await import(/* @vite-ignore */path);
 const runtimes=Object.values(namespace).filter((v:any)=>typeof v==='function'&&v.c&&v.m&&v.e&&v.C) as Native[];
 if(runtimes.length!==1)throw unavailable('runtime');
 const runtime=runtimes[0]!,ids=Object.keys(runtime.c);if(ids.length>32768)throw unavailable('module-budget');
 const quota:Native[]=[],reset:Native[]=[],refreshNames=new Set<string>();let bytes=0;
 for(const id of ids){
  const entry=Object.getOwnPropertyDescriptor(runtime.c,id)?.value,factory=Object.getOwnPropertyDescriptor(runtime.m,id)?.value;
  if(!entry?.exports||entry.error||typeof factory!=='function')continue;
  const source=String(factory);bytes+=source.length;if(bytes>64*1024*1024)throw unavailable('source-budget');
  if(source.includes('hardBlocked')&&source.includes('luna_reserve')&&source.includes('rate_limit_upsell'))quota.push({source,exports:entry.exports});
  if(source.includes('authenticatedAccountId')&&source.includes('authLoading')&&source.includes('rate_limit?.allowed')&&source.includes('.windowMinutes===')&&source.includes('.resetsAt==='))reset.push({source,exports:entry.exports});
  // This React effect only updates a useSyncExternalStore snapshot and asks
  // React to re-render if it changed. It neither subscribes nor sends work.
  const compact=source.replace(/\s+/g,'');
  for(const match of compact.matchAll(/function([$\w]+)\(([$\w]+),([$\w]+),([$\w]+),([$\w]+)\)\{\3\.value=\4,\3\.getSnapshot=\5,[$\w]+\(\3\)&&[$\w]+\(\2\)\}/g))refreshNames.add('bound '+match[1]);
 }
 if(!quota.length||reset.length!==1||!refreshNames.size)throw unavailable('semantic-roles');
 const candidates=quota.map(module=>quotaGates(module.source,module.exports)).filter(gates=>gates!==undefined);
 if(candidates.length!==1)throw unavailable(candidates.length?'quota-family-ambiguous':'quota-family');
 const gates=candidates[0]!;
 const refs=Object.values(reset[0]!.exports).filter((v:any)=>v&&typeof v==='object'&&v.cache==='cached'&&typeof v.resolve==='function'&&v.scope) as Native[];
 if(refs.length!==1)throw unavailable('reset-reference');gates.push({ref:refs[0]!,gate:'resetPending'});
 const {source:resetSource,exports:resetExports}=reset[0]!;
 if (/["']reserve-limit["']/.test(resetSource)&&/["']usage-limit["']/.test(resetSource)&&/\.filter\(Boolean\)\.join\(["'],["']\)/.test(resetSource)) {
  const familiesInStatusModule=[...new Set(Object.values(resetExports).filter(families))];
  if(familiesInStatusModule.length===1)gates.push({ref:familiesInStatusModule[0]!,gate:'usageStatus'});
 }

 return {gates,refreshNames};
}

const usageStatus=(value:unknown):boolean=>typeof value==='string'&&
  (value===''||value==='reserve-limit'||value==='usage-limit'||value==='reserve-limit,usage-limit');

const bindingRead=Symbol.for('octane.signal-binding-read');
const signalHandle=Symbol.for('octane.signal-handle');

export const SEND='button[data-testid=send-button],button[aria-label="Send message"],button[aria-label="Send"],button[aria-label="发送消息"],button[aria-label="发送"]';
// Read only native reason codes, never disabledReason (free text) or draft data.
const reasons=new Set(('usage-limit reserve-limit caller-disabled read-only-ssh-chat provider-blocked model-selection-unavailable environment-busy draft-tabs-restoring policy-violation collaboration-mode-loading service-tier-loading provider-limit comparison-unavailable view-only-seat orbit-access-blocked creating-page starting-state-blocked changing-model workspace-policy codex-home-policy audio-blocked send-locked '
 +'empty-message image-uploads file-uploads pasted-text-unavailable loading-local-config permission-mode-unavailable missing-workspace missing-working-directory restorable-working-directory workspace-status-unavailable loading-team unavailable-team remote-disconnected remote-login-required loading-remote-workspace loading-cloud-environment windows-sandbox-update-required windows-sandbox-readiness-error').split(' '));
export function nativeSendState(button:HTMLButtonElement){
 let props:Native|undefined;
 try{props=nativeFiberChain(button).find(f=>typeof f.memoizedProps?.sendBlockReasons==='string')?.memoizedProps;}catch{return;}
 if(!props)return;
 const reason=(v:string)=>reasons.has(v)?v:'unknown';
 return {
  reasons:props.sendBlockReasons.split(',').filter(Boolean).map(reason) as string[],
  submit:props.submitBlockReason==null?null:reason(props.submitBlockReason),
  history:!!props.historyBlocksSubmit,resuming:!!props.isResumePending,changingModel:!!props.modelChangePending,
  interaction:!!props.isInteractionBlocked,stopping:!!props.isStopping
 };
}

function signalSubscriptions(hooks:Native[],cap:Capabilities):Subscription[]|undefined {
  const found:Subscription[]=[];
  for(const {ref,gate} of cap.gates){
    if(gate!=='reserve'&&gate!=='usageStatus')continue;
    const indices=hooks.flatMap((hook,index)=>hook.memoizedState?.[1]?.[3]===ref?[index]:[]);
    if(!indices.length)continue;
    if(indices.length!==1)throw unavailable('signal-identity');
    const index=indices[0]!,scope=hooks[index]!.memoizedState;
    const handle=scope[0],hookWindow=hooks.slice(index+1,index+8);
    const port=hookWindow.map(hook=>hook.memoizedState?.[0]).find(value=>value?.handle===handle);
    const stores=hookWindow.filter(hook=>hook.queue?.getSnapshot===port?.read);
    if(!handle?.[signalHandle]||typeof handle[bindingRead]!=='function'||!Object.isExtensible(handle)||
       typeof port?.read!=='function'||typeof port.binding?.subscribe!=='function'||
       stores.length!==1)throw unavailable('signal-snapshot');
    const value=port.read();
    if(gate==='reserve'?typeof value!=='boolean':!usageStatus(value))throw unavailable('signal-value');
    const subscriber=()=>{
      const link=handle.subs,sub=link?.sub;
      if(!link||link!==handle.subsTail||link.dep!==handle||sub?.node!==handle||sub.native!==true||
         typeof sub.notify!=='function')throw unavailable('signal-subscriber');
      return sub;
    };
    subscriber();
    // React may have committed the host snapshot during a transient inactive page.
    const queue=stores[0]!.queue;
    if(gate==='reserve'?typeof queue.value!=='boolean':!usageStatus(queue.value))throw unavailable('signal-commit');
    found.push({snapshot:handle,gate,signal:{
      key:bindingRead,notify:()=>subscriber().notify(),
      get committed(){return queue.value;},
      // Compare after installing the reader, not against the previous route.
      get stale(){return queue.value!==port.read();}
    }});
  }
  if(!found.length)return undefined;
  if(found.length!==2||found[0]?.snapshot===found[1]?.snapshot)throw unavailable('signal-identity');
  return found;
}

export function composerQuotaSubscriptions(anchor:HTMLButtonElement,cap:Capabilities,expectedConversation?:string|null) {
  const chain=nativeFiberChain(anchor),root=anchor.closest('[data-codex-composer-root]');if(!root)throw unavailable('composer-root');
  // Home omits this optional prop; the native composer defaults it to false.
  const candidates=chain.filter(f=>typeof f.type==='function'&&f.memoizedProps&&(f.memoizedProps.isResponseInProgress===undefined||typeof f.memoizedProps.isResponseInProgress==='boolean')&&(f.memoizedProps.submitDisabled===undefined||typeof f.memoizedProps.submitDisabled==='boolean')&&String(f.type).includes('handleSubmitLocal'));
  if(candidates.length!==1)throw unavailable('composer-owner');const fiber=candidates[0]!;
  const contexts:Map<any,Native>[]=[];for(let c=fiber.dependencies?.firstContext,i=0;c&&i<64;c=c.next,i++)if(c.memoizedValue instanceof Map)contexts.push(c.memoizedValue);

  // Native home ComposerScope has entrypoint="home" and no placement. Local
  // conversation scopes use placement="main"; panels/previews are not home.
  const composers=[...new Set(contexts.flatMap(c=>[...c.values()]).filter(n=>n?.value&&(n.value.kind==='local'&&n.value.placement==='main'||n.value.kind==='new'&&(n.value.entrypoint==='home'||n.value.entrypoint===undefined&&n.value.placement==='main'))))];
  if(composers.length!==1||(expectedConversation!==undefined&&(composers[0]!.value.conversationId??null)!==expectedConversation))throw unavailable('composer-identity');
  const conversation=composers[0]!.value.conversationId??null;
  const hooks:Native[]=[];for(let h=fiber.memoizedState,i=0;h&&i<2048;h=h.next,i++)hooks.push(h);
  if(hooks.length===2048)throw unavailable('hook-budget');
  const signals=signalSubscriptions(hooks,cap);
  if(signals)return {root,conversation,fiber,found:signals};
  const subscriptions=hooks.flatMap(h=>{
   const memo=h.memoizedState,snapshot=Array.isArray(memo)?memo[0]:undefined,deps=Array.isArray(memo)?memo[1]:undefined;
   if(!snapshot||typeof snapshot.getSnapshot!=='function'||typeof snapshot.subscribe!=='function'||typeof snapshot.prepare!=='function'||!Array.isArray(deps))return [];
   const holder=deps[1]===undefined&&(deps.length===2||deps.length===3&&typeof deps[2]==='boolean')?deps[0]:undefined;
   return [{snapshot,deps,atom:holder?.atom??deps[1],store:holder?.store??deps[0]}];
  });
  const stores=new Set(subscriptions.map(({store})=>store).filter(store=>typeof store?.get==='function'));
  const targets=cap.gates.map(({ref,gate})=>{
   const nodes=[...new Set(contexts.map(c=>c.get(ref.scope.id)).filter(Boolean))];
   // A renderer can provide the same scope in an inactive context. The mounted
   // composer's subscription dependencies identify the store it actually uses.
   const owned=nodes.length>1?nodes.filter(node=>stores.has(node!.store)):nodes;
   if(owned.length!==1)throw unavailable('scope');
   const node=owned[0]!,context=contexts.find(c=>c.get(ref.scope.id)===node)!;
   const member=families(ref)?ref.resolve(node,context,'local'):ref;
   const atom=member.resolve(node,context);const value=node.store?.get(atom);
   if(gate==='usageStatus'?!usageStatus(value):typeof value!=='boolean')throw unavailable('gate-type');
   return {atom,gate};
  });
  const found:Subscription[] = [];
  for(const {snapshot,deps,atom,store} of subscriptions) {
   const value=snapshot.getSnapshot();
   if(typeof value!=='boolean'&&!usageStatus(value))continue;
   const compatible=targets.filter(t=>t.gate==='usageStatus'?typeof value==='string':typeof value==='boolean');
   const reads=new Set(deps);
   if(atom&&typeof store?.get==='function'){
    reads.add(atom);
    if(typeof atom.read==='function'&&!compatible.some(t=>t.atom===atom)){
     atom.read((dependency:Native)=>{reads.add(dependency);return store.get(dependency);});
    }
   }
   const matching=compatible.filter(t=>reads.has(t.atom));
   if(matching.length!==1)continue;
   if(snapshot.createRender?.()!==undefined)throw unavailable('snapshot');
   found.push({snapshot,gate:matching[0]!.gate});
  }
  const count=(gate:Gate)=>found.filter(item=>item.gate===gate).length;
  const combined=found.length===2&&count('reserve')===1&&count('usageStatus')===1;
  const separate=found.length===3&&count('reserve')===1&&count('hardBlocked')===1&&count('resetPending')===1;
  if(!combined&&!separate)throw unavailable('unique-subscriptions');
  return {root,conversation,fiber,found};
}

/** Project quota only at the mounted composer's existing native subscriptions.
 * Never replace an auth/usage cache, a shared atom, a permission gate or a button.
 */
export class NativeComposerQuota {
 #cap:Capabilities|undefined;#loading:Promise<void>|undefined;#error='';#disposed=false;
 #leases=new Map<Native,Lease>();
 #anchor:HTMLButtonElement|undefined;#identity='';#refreshQueued=false;#root:Element|undefined;#conversation:string|null|undefined;#owner:string;
 constructor(private readonly adapter:NativeAccountAdapter,private readonly changed:()=>void){this.#owner=adapter.info.owner.id;}
 diagnostics():{ready:boolean;scoped:boolean;error:string|null;subscriptions:number;gates:Array<{gate:Gate;native:GateValue;projected:GateValue}>}{return {ready:this.#leases.size>0,scoped:!!this.#selection(),error:this.#error||null,subscriptions:this.#leases.size,gates:[...this.#leases.values()].map(l=>({gate:l.gate,native:l.original.call(l.snapshot),projected:l.snapshot[l.signal?.key??'getSnapshot']()}))};}
 traceSend(stage:string,button:HTMLButtonElement|undefined,status=this.adapter.status()):void{
  const state=button&&nativeSendState(button);
  runtimeEvent('accounts','account.send','blocked',{
   stage,task:runtimeTaskLabel(status.conversationId),disabled:button?.disabled,inert:button?.inert,
   route:status.selected==='host'?'primary':'independent',preparing:!!status.preparing,routeBlocked:status.sendBlocked,
   nativeState:state??null,subscriptions:[...this.#leases.values()].map(l=>({
    gate:l.gate,committed:l.signal?.committed,stale:l.signal?.stale
   })),taskSent:false
  });
 }
 #selection(status=this.adapter.status()):{id:string;blocked:boolean}|undefined{
  const info=this.adapter.info;
  const id=status.conversationId&&status.busy?status.executionSelected??status.selected:status.selected;
  if(info.owner.id!==this.#owner||!status.active||!status.supported||status.sendBlocked||id==='host')return;
  const connection=info.connections.find(c=>c.id===id);
  if(!connection||!connection.api&&!connection.email||connection.reauthorizationRequired)return;
  // A deferred choice can update the idle composer's quota preview. Actual
  // delivery still requires the prepared, authenticated route.
  if(status.conversationId&&info.nativeRoutes?.[status.conversationId]!==id&&!(status.deferredSelection&&!status.busy))return;
  const q=this.adapter.usage.remaining(id);
  return {id,blocked:!connection.api&&!this.adapter.usage.creditAllowed(id)&&(q.fiveHour===0||q.weekly===0)};
 }
 #projecting():boolean{
  if(!this.#root?.isConnected||this.#root.closest('[data-app-shell-active-page="false"]'))return false;
  const status=this.adapter.status();
  return status.conversationId===this.#conversation&&!!this.#selection(status);
 }
 update(anchor:HTMLButtonElement|undefined):void{
  if(this.#disposed)return;
  const previous=this.#anchor;this.#anchor=anchor;
  if(!anchor||!this.#selection()){
   // A modal can temporarily hide a mounted page from accessibility. Keep
   // only its verified subscription; the selector and handlers stay hidden.
   if(!anchor&&previous?.isConnected&&this.#root?.contains(previous)&&previous.closest('[aria-hidden="true"],[inert]')&&this.#projecting()){
    this.#anchor=previous;return;
   }
   this.#restore();return;
  }
  if(!this.#cap){
   if(!this.#loading&&!this.#error)this.#loading=capabilities(this.adapter.info.profile.initial).then(cap=>{if(!this.#disposed){this.#cap=cap;this.changed();}},error=>{this.#error=String(error);runtimeEvent('accounts','account.quota-adapter','unavailable',{stage:'native-quota-capability',taskSent:false});});
   return;
  }
  try{this.#bind(anchor);}catch(error){
   if(this.#error!==String(error))runtimeEvent('accounts','account.quota-adapter','unavailable',{stage:String(error).match(/stage=([a-z-]+)/)?.[1]??'subscription-bind',taskSent:false});
   this.#error=String(error);this.#restore();
  }
 }
 async ready(required:boolean):Promise<boolean>{
   if(!this.#selection())return false;
  await this.#loading;if(this.#anchor)this.update(this.#anchor);
   if(this.#error){if(required)throw Error(this.#error);return false;}
   if(!this.#leases.size){if(required)throw unavailable('composer-subscriptions');return false;}
  const selection=this.#selection();if(selection?.blocked)throw Error('ACCOUNT_SELECTED_QUOTA_EXHAUSTED: The selected account has no included usage remaining. Select another account or explicitly permit its available credits. No message was sent.');
  // React owns the actual recomputation and every other submitDisabled operand.
  await new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()));
   return true;
 }
 #bind(anchor:HTMLButtonElement):void{
  const {root,conversation,fiber,found}=composerQuotaSubscriptions(anchor,this.#cap!,this.adapter.status().conversationId);
  if(this.#root!==root||this.#conversation!==conversation)this.#restore();
  this.#root=root;this.#conversation=conversation;
  const current=new Set(found.map(x=>x.snapshot));
  for(const [snapshot,lease]of this.#leases)if(!current.has(snapshot)){this.#release(lease);this.#leases.delete(snapshot);}
  let added=false;
  for(const target of found)if(!this.#leases.has(target.snapshot)){
   const {snapshot,gate,signal}=target,key=signal?.key??'getSnapshot';
   const descriptor=Object.getOwnPropertyDescriptor(snapshot,key);
   if(signal?!!descriptor:!descriptor?.writable)throw unavailable('snapshot-ownership');
   // A routed child's quota/credit admission belongs to prepareSend/ready.
   // Keep the native submit action reachable so automatic traversal can run
   // before an exhausted selected account is rejected. No quota is invented.
   const original=snapshot[key] as ()=>GateValue;
   const wrapped=()=> {
    if(!this.#projecting())return original.call(snapshot);
    if(gate!=='usageStatus')return false;
    const value=original.call(snapshot);
    return usageStatus(value)?'':value;
   };
   const lease:Lease={...target,original,wrapped,fiber};
   if(signal)Object.defineProperty(snapshot,key,{value:wrapped,configurable:true,writable:true});
   else snapshot[key]=wrapped;
   this.#leases.set(snapshot,lease);added=true;
  }else Object.assign(this.#leases.get(target.snapshot)!,target,{fiber});
  const selection=this.#selection(),identity=selection?.id+':'+selection?.blocked;
  const stale=found.some(target=>target.signal?.stale);
  this.#error='';if(added||stale||identity!==this.#identity){this.#identity=identity;this.#refresh();runtimeEvent('accounts','account.quota-adapter','bound',{stage:'native-composer-quota',task:runtimeTaskLabel(conversation),stale,subscriptions:found.length,combinedStatus:found.some(item=>item.gate==='usageStatus'),hostUsageCacheChanged:false,taskSent:false});}
 }
 #refresh():void{
  if(this.#refreshQueued)return;this.#refreshQueued=true;
  queueMicrotask(()=>{this.#refreshQueued=false;if(this.#disposed)return;
   try{
    const changed=[...this.#leases.values()].filter(l=>!l.signal||l.signal.stale);
    for(const lease of changed)this.#notify(lease);
    if(changed.some(l=>l.signal)){
     const conversation=this.#conversation,root=this.#root;
     requestAnimationFrame(()=>{
      if(this.#disposed||root!==this.#root||conversation!==this.#conversation)return;
      if(!changed.every(l=>this.#leases.get(l.snapshot)===l))return;
      const pending=changed.filter(l=>l.signal?.stale);
      const send=root?.querySelector<HTMLButtonElement>(SEND);
      runtimeEvent('accounts','account.quota-adapter',pending.length?'pending':'committed',{
       stage:'native-quota-commit',task:runtimeTaskLabel(conversation??null),
       changed:changed.map(l=>l.gate),pending:pending.map(l=>l.gate),
       disabled:send?.disabled,nativeState:send?.disabled?nativeSendState(send):null,taskSent:false
      });
     });
    }
   }catch(error){this.#error=String(error);this.#restore();runtimeEvent('accounts','account.quota-adapter','unavailable',{stage:'native-quota-refresh',taskSent:false});}
  });
 }
 #notify(lease:Lease):void{
  // A retained signal owns its subscriber independently of the toolbar node.
  if(lease.signal){lease.signal.notify();return;}
  // Locate the effect by the exact owned subscription, then qualify the
  // adjacent snapshot-only React effect against its initialized factory.
  const fiber=this.#anchor?.isConnected?nativeFiberChain(this.#anchor).find(f=>f===lease.fiber||f===lease.fiber.alternate):undefined;
  if(!fiber)return;
  const last=fiber.updateQueue?.lastEffect;let effect=last?.next;
  for(let i=0;effect&&i<2048;i++,effect=effect.next){
   if(effect.deps?.length===1&&effect.deps[0]===lease.snapshot.subscribe){
    const update=effect.next;if(update?.deps==null&&this.#cap!.refreshNames.has(update.create?.name)){update.create();return;}
    throw unavailable('snapshot-refresh');
   }
   if(effect===last)break;
  }
  throw unavailable('subscription-effect');
 }
 #release(lease:Lease):void{
  const key=lease.signal?.key??'getSnapshot';
  if(lease.snapshot[key]!==lease.wrapped)return;
  if(lease.signal)delete lease.snapshot[key];else lease.snapshot[key]=lease.original;
  try{this.#notify(lease);}catch{}
 }
 #restore():void{for(const lease of this.#leases.values())this.#release(lease);this.#leases.clear();this.#identity='';this.#root=undefined;this.#conversation=undefined;}
 dispose():void{this.#restore();this.#disposed=true;this.#anchor=undefined;}
}
