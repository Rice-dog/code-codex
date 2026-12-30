import {AccountReadLane,waitForAccount} from './read-lane';
import {accountFailureMessage} from './error-presentation';
import {hostProfileQuotaRead,consumeHostReset} from './host-assets';
import {dispatcherRole,managerRole,loadHostNamespace,loadHostResetClient,validHostModulePath} from '../../../../../resources/account-host-capabilities.js';
import type {AccountRequest,AccountsInfo,EventsResult,NativeAccountStatus} from './contracts';
import {ACCOUNT_UI_CHANGED,ACCOUNT_AUTO_CONTINUE_KEY,ACCOUNT_AUTO_PREWARM_KEY,ACCOUNT_AUTO_RESUME_KEY} from './contracts';
import {normalizeSelection,turnIsActive,conversationTurns,type NativeConversation} from './context';
import {resolveActiveThread} from '../../active-thread';
import {AccountUsageStore} from './quota';
import {requireResetCard,usableCredits} from './assets-model';
import {installSessionGuard} from './session-guard';
import {permissionSettings} from './permissions';
import {runtimeEvent} from '../../runtime-events';
import {AccountContinuationCycle,apiContinuationSettings,continueAfterQuota,isQuotaExhausted,quotaEligibility,continuationSettings,continuationOperation,type AutoPhase} from './auto-continue';
import {accountErrorCode,streamFault,shouldRetryStream,type StreamFault} from './stream-recovery';
import {installDraftRouting,type DraftRoute} from './draft-routing';
import {rpcManagerService,observeRpcManager,type RpcObservation} from './rpc-observation';

// This file is the only owner of qualified private-host objects. Domain/UI code
// receives narrow typed ports; it must never import the host's mutable store.
type Native=Record<string,any>;
type NextSelection={connectionId:string;model?:string};
type Operation={request:Native;context?:Native};
type Execute=(id:string,operation:Operation,...rest:any[])=>Promise<any>;
type Send=(method:string,params:Native,...rest:any[])=>Promise<any>;
interface OutcomeObservation {reconciled:boolean;executorReusable?:boolean;previousOutcome?:string;previousTurnId?:string;outcomeReason?:string;outcomeKey?:string;outcomeEvidence?:{bytesRead?:number;tailOffset?:number;limitBytes?:number};}
interface Managed {
 manager:Native;execute:Execute;send:Send;role:(id:string)=>any;
 notification:(...args:any[])=>any;reply:(...args:any[])=>any;
 bindings:Map<string,Binding>;
}
interface Binding {
 id:string;managed:Managed;selected:string;shared:boolean;prepared:boolean;active:boolean;preparing:boolean;pending:Set<string>;error?:string|undefined;stalled?:boolean;stopping?:boolean;lastCheck?:number;
 turnId?:string|undefined;quotaErrorTurn?:string|undefined;handled:Set<string>;settings?:Record<string,unknown>|undefined;cycle?:AccountContinuationCycle|undefined;autoPending?:boolean;autoPhase?:AutoPhase|undefined;autoMessageId?:string|undefined;autoJob?:object|undefined;manualStop?:boolean;
 streamFault?:StreamFault|undefined;epoch:number;
}
const RPC=new Set(['thread/settings/update','turn/settings/update','turn/start','turn/steer','turn/interrupt','thread/backgroundTerminals/clean','thread/goal/set','thread/queue/list','thread/queue/add','thread/queue/update','thread/queue/delete','thread/queue/reorder','thread/queue/start','thread/read','thread/turns/list','thread/items/list']);
const terminal=(v:string)=>v==='completed'||v==='interrupted'||v==='failed';


interface ContinuationEntry {
 cycle:AccountContinuationCycle;settings:Native;prepared?:boolean;settingsRead?:Promise<void>|undefined;operation?:'compact'|'turn'|undefined;
 proof?:{target:string;operationStart:number;turn?:string;accepted:boolean};
}
export class NativeAccountAdapter {
 #info:AccountsInfo;
 #managed=new Set<Managed>();
 #byManager=new WeakMap<object,Managed>();
 #nativeMethods=new WeakMap<Function,Function>();
 #bindings=new Map<string,Binding>();
 #cursor=new Map<string,number>();
 #disposers:Array<()=>void>=[];
 #disposed=false;
 #draft='host';
 #draftArmed=0;
 #draftReady=false;
 #draftError:string|undefined;
 #draftPreparing=false;
 #draftFirstTurn:{id:string;selected:string}|undefined;
 #profileError:string|undefined;
 #polling=false;
 #observing=new Set<string>();
 #eventReads=new Map<string,{epoch:number;job:Promise<void>}>();
 #pollOffset=0;
 #quotaSweepAt=0;
 #operation=0;
 #lastNotice:string|undefined;
 #uiSignature:string|undefined;
 #outcomes=new Map<string,{key:string;message:string}>();
 #selecting=false;
 #selectionTarget:{id:string;conversationId:string|null}|undefined;
 #progress=0;
 #preparation?:{phase:string;elapsedMs:number;operationId?:number|undefined};
 #selectionDone:Promise<void>=Promise.resolve();
 #autoEnabled=false;
 #prewarmEnabled=false;
 #resumeEnabled=false;
 #prewarmQueue=Promise.resolve();
 #autoQueue:Promise<void>=Promise.resolve();

 #timer:ReturnType<typeof setTimeout>|undefined;
 #enabled=true;
 #rpcMode=false;
 #rpcObserver?:RpcObservation;
 #rpcActive=new Set<string>();
 #rpcStateRead=false;
 #rpcStateAt=0;
 #rpcStateThread:string|null=null;
 #rpcQuotaSignature='';
 #rpcCycles=new Map<string,ContinuationEntry>();
 #nextSelections=new Map<string,NextSelection>();
 #apiChoices=new Map<string,{connectionId:string;model:string;effort:string}>();
 #rpcAutomatic=new Set<string>();
 #rpcTerminals=new Set<string>();
 #rpcRouteFaults=new Map<string,string>();
 #rpcRouteRevision=new Map<string,number>();
 #rpcRouteDiagnostics=new Map<string,Native>();
 #rpcPendingTerminal=new Set<string>();
 #quotaWaiters=new Map<string,()=>void>();
 #rpcCompactTurns=new Map<string,{id:string;operationStart:number;completed:boolean}>();
 #rpcUserTurns=new Map<string,string>();
 #rpcSendPreparing=false;
 #sendDone:Promise<void>=Promise.resolve();
 #draftDone:Promise<void>=Promise.resolve();
 #finishDraft=()=>{};
 #disabling=false;
 #rpcStartupAttempts=new Set<string>();
 #usageReads=new AccountReadLane();
 #hostIdentityRevision=0;
 #pendingPreparations=new Map<string,{conversationId:string|null;controller:AbortController}>();
 #beginPreparation(conversationId:string|null):{id:string;controller:AbortController}{const id=crypto.randomUUID().replaceAll('-',''),controller=new AbortController();this.#pendingPreparations.set(id,{conversationId,controller});return{id,controller};}
 #finishPreparation(id:string):void{this.#pendingPreparations.delete(id);}
 readonly usage:AccountUsageStore;
 constructor(private readonly request:AccountRequest,info:AccountsInfo,private readonly notice:(message:string)=>void,private readonly loadProfile:(path:string)=>Promise<Native>=path=>import(/* @vite-ignore */path)){this.#info=info;this.usage=new AccountUsageStore(id=>this.#readUsage(id),()=>this.changed(),Date.now,(id,outcome,details)=>runtimeEvent('accounts','account.quota',outcome,{...details,accountOrdinal:id==='host'?1:this.#info.connections.findIndex(c=>c.id===id)+2,taskSent:false}));this.usage.onFullWindow=(id,reset)=>{if(this.#prewarmEnabled)this.#prewarmQueue=this.#prewarmQueue.then(()=>this.#maybePrewarm(id,reset));};this.usage.assetActions={allowed:id=>this.#creditsAllowed(id),toggle:async id=>{if(this.#disposed)throw Error('ACCOUNT_ASSET_RETIRED: The account session ended.');if(!usableCredits(this.usage.assets(id)))return;localStorage.setItem(this.#creditKey(id),String(!this.#creditsAllowed(id)));this.usage.assetChanged();},details:id=>this.#readUsage(id),consume:(id,card,key)=>this.#consumeReset(id,card,key)};try{this.#autoEnabled=typeof localStorage!=='undefined'&&localStorage.getItem(ACCOUNT_AUTO_CONTINUE_KEY)==='true';this.#prewarmEnabled=typeof localStorage!=='undefined'&&localStorage.getItem(ACCOUNT_AUTO_PREWARM_KEY)==='true';this.#resumeEnabled=typeof localStorage!=='undefined'&&localStorage.getItem(ACCOUNT_AUTO_RESUME_KEY)==='true';}catch{}}
 setAutoContinue(enabled:boolean):void{this.#autoEnabled=enabled;if(!enabled){for(const b of this.#bindings.values())this.#cancelAuto(b);for(const entry of this.#rpcCycles.values())entry.cycle.cancel();this.#rpcCycles.clear();this.#cancelQuotaWaiters();}this.changed();}
 setAutoPrewarm(enabled:boolean):void{this.#prewarmEnabled=enabled;this.changed();}
 setAutoResume(enabled:boolean):void{this.#resumeEnabled=enabled;if(!enabled)this.#cancelQuotaWaiters();this.changed();}
 async #maybePrewarm(id:string,reset:number):Promise<void>{
  const info=this.#info,connection=info.connections.find(c=>c.id===id);
  if(!this.#enabled||!this.#prewarmEnabled||this.#disposed||this.#profileError||this.#disabling||info.primarySwitch?.state==='pending'||this.#operationPending())return;
  if(id!=='host'&&(!connection?.email||connection.api||connection.reauthorizationRequired))return;
  if([...this.#rpcActive,...info.activeConversations].some(t=>(info.nativeRoutes?.[t]??info.selected[t]??'host')===id))return;
  const accountOrdinal=this.#accountOrder().indexOf(id)+1;
  const key='code-codex:account-prewarm:v1:'+info.owner.id+':'+id;
  try{
   const now=Date.now()/1000;
   if(reset<=now||Number(localStorage.getItem(key))>now||this.usage.resetTimes(id).fiveHour!==reset||this.usage.remaining(id).fiveHour!==100)return;
   // Reserve before dispatch. An uncertain reply must not replay a paid turn.
   localStorage.setItem(key,String(reset));
   runtimeEvent('accounts','account.prewarm','started',{accountOrdinal});
   const result=await this.#call({action:'prewarm',connectionId:id});
   runtimeEvent('accounts','account.prewarm','completed',{accountOrdinal,taskSent:true,totalTokens:result.totalTokens});
  }catch(error){runtimeEvent('accounts','account.prewarm','failed',{accountOrdinal,errorCode:accountErrorCode(error)});}
 }
 autoStatus():AutoPhase|undefined{const id=resolveActiveThread();return id&&this.#quotaWaiters.has(id)?'waiting':id&&this.#rpcAutomatic.has(id)?this.#selecting?'preparing':'checking':id?this.#bindings.get(id)?.autoPhase:undefined;}
 #cancelQuotaWaiter(id:string):void{
  this.#quotaWaiters.get(id)?.();this.#quotaWaiters.delete(id);
 }
 #cancelQuotaWaiters():void{for(const id of this.#quotaWaiters.keys())this.#cancelQuotaWaiter(id);}
 #cancelAuto(b:Binding):void{this.#cancelQuotaWaiter(b.id);b.cycle?.cancel();b.cycle=undefined;}
 #waitForQuota(id:string,cycle:AccountContinuationCycle,model:string|undefined,resume:()=>void):boolean{
  if(!this.#resumeEnabled)return false;
  this.#cancelQuotaWaiter(id);
  // Use the terminal quota refresh already in flight, including single-account tasks.
  const loading=()=>cycle.order.some(account=>this.usage.diagnostics(account)?.phase==='loading');
  if(loading()){
   const settled=()=>{
    if(loading())return;
    this.#cancelQuotaWaiter(id);
    if(!cycle.cancelled&&!this.#waitForQuota(id,cycle,model,resume)){
     cycle.cancel();this.#showNotice('ACCOUNT_AUTO_NO_QUOTA: No verified quota reset is available.');
    }
    this.changed();
   };
   window.addEventListener(ACCOUNT_UI_CHANGED,settled);
   this.#quotaWaiters.set(id,()=>window.removeEventListener(ACCOUNT_UI_CHANGED,settled));
   return true;
  }
  const candidates=cycle.order.flatMap(account=>{
   const reset=this.usage.recoveryAt(account,model);
   return reset?[{account,reset}]:[];
  });
  if(!candidates.length)return false;
  const reset=Math.min(...candidates.map(c=>c.reset)),delay=reset*1000-Date.now();
  runtimeEvent('accounts','account.auto','waiting',{conversationId:id,resetAt:reset,waitMs:delay,taskSent:false});
  const timer=setTimeout(()=>{
   this.#quotaWaiters.delete(id);
   if(cycle.cancelled)return;
   for(const c of candidates)if(c.reset*1000<=Date.now())cycle.retry(c.account);
   runtimeEvent('accounts','account.auto','rechecking',{conversationId:id,resetAt:reset,taskSent:false});
   resume();
  },delay);
  this.#quotaWaiters.set(id,()=>clearTimeout(timer));
  return true;
 }
 async #readUsage(id:string,signal?:AbortSignal):Promise<unknown>{
  if(this.#info.connections.some(c=>c.id===id&&c.api))return {};
  const owner=this.#info.owner.id,revision=this.#hostIdentityRevision;
  const job=this.#usageReads.read(id,async()=>{
   if(this.#disposed)throw Error('ACCOUNT_ASSET_RETIRED: The account session ended.');
   // Child usage is owner-checked by the native action before and after its read.
   // Only the GUI-host path needs explicit identity observations around its RPC.
   const before=id==='host'?await this.request<AccountsInfo>({action:'info'}):undefined;
   if(this.#disposed||before&&before.owner.id!==owner)throw Error('ACCOUNT_USAGE_OWNER: The host login changed before quota could be read.');
   const result=id==='host'?await hostProfileQuotaRead(before!.profile.shared,this.loadProfile):await this.#call({action:'usage',connectionId:id});
   const after=id==='host'?await this.request<AccountsInfo>({action:'info'}):undefined;
   if(this.#disposed||this.#info.owner.id!==owner||after&&(after.owner.id!==owner||revision!==this.#hostIdentityRevision))throw Error('ACCOUNT_USAGE_OWNER: The account session changed while quota was being read.');
   return {...result as Native,pluginCreditAllowed:this.#creditsAllowed(id)};
  },55000,'ACCOUNT_USAGE_TIMEOUT');
  return signal?waitForAccount(job,55000,'ACCOUNT_USAGE_TIMEOUT',signal):job;
 }
 async #sendQuota(id:string,signal?:AbortSignal):Promise<unknown>{
  try{return await this.usage.observeRead(id,()=>this.#readUsage(id,signal));}
  catch(error){
   const errorCode=accountErrorCode(error);
   if(signal?.aborted||!/^(?:ACCOUNT_(?:USAGE_(?:TIMEOUT|UNAVAILABLE|HOST)|BACKEND(?:_HEALTH_(?:BACKOFF|TIMEOUT|BUSY))?|(?:HOST_)?TIMEOUT)|TIMEOUT)$/.test(errorCode))throw error;
   runtimeEvent('accounts','account.send','quota-unavailable',{stage:'pre-send',errorCode,taskSent:false});
   return undefined;
  }
 }
 async #assertCreditPermission(id:string,signal?:AbortSignal,alreadyRead=false):Promise<void>{
  if(this.#info.connections.some(c=>c.id===id&&c.api))return;
  if(!this.#enabled||this.#creditsAllowed(id))return;
  if(this.usage.sendCreditDecision(id)==='allowed')return;
  const started=performance.now();
  if(!alreadyRead)await this.#sendQuota(id,signal);
  const decision=this.usage.sendCreditDecision(id);
  runtimeEvent('accounts','account.send','quota-checked',{stage:'send-credit',decision,durationMs:Math.round(performance.now()-started),taskSent:false});
  if(decision==='exhausted')throw Error('ACCOUNT_CREDITS_DISABLED: Included usage is exhausted and this account has not permitted credits for plugin-managed requests. No turn was sent.');
  if(decision!=='allowed')throw Error('ACCOUNT_CREDIT_STATUS_UNKNOWN: Included usage could not be verified before a credit-capable request. No turn was sent.');
 }
 #creditKey(id:string):string{return 'code-codex:credit-permission:v1:'+this.#info.owner.id+':'+id;}
 #creditsAllowed(id:string):boolean{try{return localStorage.getItem(this.#creditKey(id))==='true';}catch{return false;}}
 async #consumeReset(id:string,cardId:string,key:string):Promise<string>{
  if(!cardId||cardId.length>256||!/^[-a-f0-9]{36}$/i.test(key))throw Error('ACCOUNT_RESET_PROTOCOL: Invalid reset confirmation identity.');
  const {owner,profile}=this.#info,revision=this.#hostIdentityRevision;
  const current=()=>!this.#disposed&&this.#info.owner.id===owner.id&&this.#hostIdentityRevision===revision&&this.#info.primarySwitch?.state!=='pending';
  if(!current())throw Error('ACCOUNT_RESET_STALE: The account session changed. No redemption was sent.');
  let client:Native|undefined;
  if(id==='host'){
   try{client=await loadHostResetClient(profile.shared,this.loadProfile);}
   catch(error){
    runtimeEvent('accounts','account.assets','failed',{stage:'manual-reset-client',accountOrdinal:1,taskSent:false});
    throw Error('ACCOUNT_RESET_CLIENT_UNAVAILABLE: The official manual reset interface is unavailable. No redemption was sent.',{cause:error});
   }
  }
  const known=this.usage.assets(id).cards?.find(c=>c.id===cardId);
  const raw=await this.#readUsage(id);this.usage.observe(id,raw);requireResetCard(raw,cardId,Date.now(),known);
  const before=await this.request<AccountsInfo>({action:'info'});if(!current()||before.owner.id!==owner.id||before.primarySwitch?.state==='pending')throw Error('ACCOUNT_RESET_STALE: The account owner changed before confirmation. No redemption was sent.');
  const result:Native=client?await consumeHostReset(client,cardId,key,current):await this.#call({action:'reset.consume',connectionId:id,cardId,idempotencyKey:key});
  const after=await this.request<AccountsInfo>({action:'info'});if(!current()||after.owner.id!==owner.id)throw Error('ACCOUNT_RESET_OUTCOME_UNKNOWN: The owner changed after redemption. Verify before any retry.');
  if(!['reset','alreadyRedeemed','nothingToReset','noCredit'].includes(result?.outcome))throw Error('ACCOUNT_RESET_OUTCOME_UNKNOWN: The official reset result could not be verified. Do not create another attempt.');
  if(result.outcome==='reset'||result.outcome==='alreadyRedeemed')this.usage.forgetCreditEvidence(id);
  runtimeEvent('accounts','account.assets','confirmed',{stage:'reset-consume',outcome:result.outcome,accountOrdinal:id==='host'?1:this.#info.connections.findIndex(c=>c.id===id)+2,taskSent:false});return result.outcome;
 }
 apiChoice(connectionId:string):{model:string;effort:string}|undefined{const thread=resolveActiveThread(),next=thread?this.#nextSelections.get(thread):undefined;if(next?.connectionId===connectionId&&next.model)return {model:next.model,effort:'medium'};const choice=thread?this.#apiChoices.get(thread):undefined;return choice?.connectionId===connectionId?choice:undefined;}
 async apiModels(connectionId:string):Promise<{models:string[];selected:string;source:string;warning?:string|null}> {
  return this.#call({action:'api.models',connectionId});
 }
 async selectApiModel(connectionId:string,model:string):Promise<boolean> {
  const before=this.status();
  if(before.deferredSelection&&before.conversationId&&before.selected===connectionId){
   const api=this.#info.connections.find(c=>c.id===connectionId)?.api;
   if(!api||!(api.models??[api.model]).includes(model))throw Error('ACCOUNT_API_MODELS: This model is not in the saved API catalog.');
   this.#nextSelections.set(before.conversationId,{connectionId,model});this.changed();return true;
  }
  if(before.busy||before.preparing||before.selected!==connectionId)throw Error('ACCOUNT_MODEL_BUSY: Finish the current task before changing its model.');
  this.#selecting=true;this.changed();
  try{
   await this.#call({action:'api.model',connectionId,model});
   if(this.#disposed) return false;
   const connection=this.#info.connections.find(c=>c.id===connectionId);
   if(connection?.api)connection.api.model=model;
   if(before.conversationId)this.#apiChoices.delete(before.conversationId);
   return false;
  }finally{this.#selecting=false;this.changed();}
 }
 get info():AccountsInfo{return this.#info;}
 setEnabled(enabled:boolean):void{const changed=this.#enabled!==enabled;this.#enabled=enabled;this.usage.suspend(!enabled);if(!enabled){clearTimeout(this.#timer);this.#timer=undefined;}else if(changed&&!this.#disposed)this.#timer=setTimeout(()=>void this.#poll(),300);this.setAutoContinue(enabled&&localStorage.getItem(ACCOUNT_AUTO_CONTINUE_KEY)==='true');this.setAutoPrewarm(enabled&&localStorage.getItem(ACCOUNT_AUTO_PREWARM_KEY)==='true');this.setAutoResume(enabled&&localStorage.getItem(ACCOUNT_AUTO_RESUME_KEY)==='true');}
 updateInfo(info:AccountsInfo):void {
  if(info.owner.id!==this.#info.owner.id){
   this.setAutoContinue(false);this.setAutoResume(false);this.#apiChoices.clear();this.#nextSelections.clear();
   this.usage.dispose();
   this.#profileError='ACCOUNT_OWNER_CHANGED: The host login changed. Re-enable the plugin to bind the current owner.';
   this.#showNotice(this.#profileError);this.changed();return;
  }
  this.#info=info;
  for(const b of this.#bindings.values())b.cycle?.reorder(this.#accountOrder(),b.selected);
  for(const [id,entry]of this.#rpcCycles)entry.cycle.reorder(this.#accountOrder(),info.nativeRoutes?.[id]??'host');this.changed();
 }
 async #call<T=any>(params:Native):Promise<T>{
  const operationId=++this.#operation,started=performance.now();
  try{return await this.request<T>({...params,owner:this.#info.owner.id});}
  catch(error){runtimeEvent('accounts','account.request','failed',{operationId,action:params.action,method:typeof params.method==='string'&&RPC.has(params.method)?params.method:undefined,durationMs:Math.round(performance.now()-started),errorCode:accountErrorCode(error),error:String(error),stage:'native-request',readOnly:['shared.events','shared.reconcile','shared.status','usage'].includes(params.action),taskReplayed:false});throw error;}
 }
 async start():Promise<void>{
  const storage=(event:StorageEvent)=>{if(event.key===null||event.key?.startsWith('code-codex:credit-permission:v1:'+this.#info.owner.id+':'))this.usage.assetChanged();if(event.key===ACCOUNT_AUTO_CONTINUE_KEY||event.key===ACCOUNT_AUTO_PREWARM_KEY||event.key===ACCOUNT_AUTO_RESUME_KEY||event.key===null){try{this.setAutoContinue(localStorage.getItem(ACCOUNT_AUTO_CONTINUE_KEY)==='true');this.setAutoPrewarm(localStorage.getItem(ACCOUNT_AUTO_PREWARM_KEY)==='true');this.setAutoResume(localStorage.getItem(ACCOUNT_AUTO_RESUME_KEY)==='true');}catch{this.setAutoContinue(false);this.setAutoResume(false);this.#apiChoices.clear();}}};
  window.addEventListener('storage',storage);this.#disposers.push(()=>window.removeEventListener('storage',storage));
  const online=()=>this.usage.retryUnavailable(['host',...this.#info.connections.filter(c=>c.email).map(c=>c.id)]);
  window.addEventListener('online',online);this.#disposers.push(()=>window.removeEventListener('online',online));
  const profile=this.#info.profile;
  if(!validHostModulePath(profile.initial))throw Error('ACCOUNT_HOST_UNSUPPORTED: Invalid native adapter profile.');
  const native=await loadHostNamespace(profile.initial,this.loadProfile);
  const shared=await loadHostNamespace(profile.shared,this.loadProfile);installSessionGuard(dispatcherRole(shared).value,this.#info,this.request,()=>{
   this.endSession();
   window.dispatchEvent(new Event('code-codex:account-session-ended'));
  });
  this.usage.refresh(['host',...this.#info.connections.filter(c=>c.email).map(c=>c.id)]);
  const rpc=rpcManagerService(shared);
  if(rpc){
   this.#rpcMode=true;
   this.#rpcObserver=await observeRpcManager(rpc,{
    admit:async id=>{
     if(this.#disposed||!this.#enabled)return;
     if(this.#disabling)throw Error('ACCOUNT_DISABLE_PENDING: Account routes are being restored. No turn was sent.');
     this.#cancelQuotaWaiter(id);
     const next=this.#nextSelections.get(id);
     const selected=normalizeSelection(next?.connectionId??this.#info.selected[id]??this.#draft,this.#info.connections);
     await this.#assertCreditPermission(selected);
     if(next&&this.#info.nativeRouting===true){
      if(this.#nextSelections.get(id)!==next)throw Error('ACCOUNT_SEND_PREPARATION_CHANGED: The next account changed during admission. No turn was sent.');
      await this.#applyNextNative(id,next);
      return;
     }
     if(normalizeSelection(this.#info.selected[id]??this.#draft,this.#info.connections)!==selected)throw Error('ACCOUNT_SEND_PREPARATION_CHANGED: The account changed during credit verification. No turn was sent.');
     if(this.#info.nativeRouting===true){
      const first=this.#draftFirstTurn?.id===id&&this.#draftFirstTurn.selected===selected;
      // draft.commit already admitted the unflushed thread through its owning
      // GUI dispatcher. A second archive resolver cannot see it yet.
      const route=await this.#call<Native>(first?{action:'native.status',conversationId:id}:{action:'native.ensure',conversationId:id,connectionId:selected});
      if(this.#disposed||this.#disabling||!this.#enabled||route.ready!==true||(first?route.connectionId:route.selected)!==selected)throw Error('ACCOUNT_NATIVE_ROUTE_UNAVAILABLE: The queued message account route was not verified. No turn was sent.');
      this.#info.nativeRoutes??={};if(selected==='host'&&route.routed!==true)delete this.#info.nativeRoutes[id];else this.#info.nativeRoutes[id]=selected;
     }
     const routed=selected==='host'||this.#info.nativeRouting===true&&this.#info.nativeRoutes?.[id]===selected;
     if(this.#profileError||this.#selecting||!routed){
      runtimeEvent('accounts','account.routing','blocked',{stage:'rpc-admission',requestedOrdinal:this.#accountOrder().indexOf(selected)+1,actualOrdinal:1,reason:this.#profileError?'service-unavailable':this.#selecting?'selection-pending':'independent-execution-unavailable',taskSent:false});
      throw Error(this.#profileError??'ACCOUNT_EXECUTION_UNSUPPORTED: stage=rpc-admission; the native RPC manager cannot be redirected to an independent account. Select the official account explicitly. No turn was sent.');
     }
    },
    notification:(method,p)=>this.#rpcNotification(method,p),
    unavailable:error=>{if(!this.#disposed&&this.#enabled){runtimeEvent('accounts','account.observation','unavailable',{stage:'native-rpc-observation',errorCode:accountErrorCode(error),primaryPending:this.#info.primarySwitch?.state==='pending',taskSent:false,authorizationReplayed:false});this.#profileError='ACCOUNT_RPC_OBSERVATION_UNAVAILABLE: '+accountErrorCode(error);this.#showNotice(this.#profileError);this.changed();}},
    available:async()=>{if(this.#disposed||!this.#enabled)return;const info=await this.request<AccountsInfo>({action:'info'});if(this.#disposed||info.owner.id!==this.#info.owner.id)throw Error('ACCOUNT_OWNER_CHANGED: The native RPC service belongs to a different login session.');if(this.#profileError?.startsWith('ACCOUNT_RPC_OBSERVATION_UNAVAILABLE:')){this.#profileError=undefined;this.#showNotice('');}this.#rpcStateAt=0;this.changed();},
   });
   this.#disposers.push(()=>this.#rpcObserver?.dispose());
   if(this.#info.nativeRouting)try{
    const dispose=await installDraftRouting(native,shared,profile.actions,path=>loadHostNamespace(path,this.loadProfile),{
     selection:params=>{
      if(this.#disposed||!this.#enabled||resolveActiveThread()||this.#draft==='host'||(params.mode??'default')!=='default'||(params.threadStartKind??'default')!=='default'||params.sideConversation||(params.threadSource??'user')!=='user')return;
      if(this.#disabling)throw Error('ACCOUNT_DISABLE_PENDING: Account routes are being restored. No first turn was sent.');
      if(this.#profileError||Date.now()-this.#draftArmed>10000)throw Error('ACCOUNT_DRAFT_SEND_REQUIRED: Review the selected account and send from the current composer. No first turn was sent.');
      this.#draftArmed=0;return this.#draft;
     },
     prepare:async(selected,params)=>{
       this.#draftPreparing=true;this.#draftFirstTurn=undefined;
       this.#draftDone=new Promise<void>(resolve=>{this.#finishDraft=resolve;});
      this.#selecting=true;this.#selectionTarget={id:selected,conversationId:null};this.#preparation={phase:'credentials',elapsedMs:0};this.changed();
       if(this.#disposed||!this.#enabled||this.#disabling)throw Error('ACCOUNT_DRAFT_SESSION_ENDED: The account session ended. No first turn was sent.');
      const preparation=this.#beginPreparation(null);
      try{return await this.#call<DraftRoute>({action:'draft.prepare',connectionId:selected,cwd:params.cwd,preparationId:preparation.id});}finally{this.#finishPreparation(preparation.id);}
     },
     commit:async(route,id,selected)=>{
       if(this.#disposed||!this.#enabled||this.#disabling)throw Error('ACCOUNT_DRAFT_SESSION_ENDED: The account session ended. No first turn was sent.');
      const value=await this.#call<Native>({action:'draft.commit',token:route.token,conversationId:id});
      if(value.ready!==true||value.threadId!==id||value.selected!==selected)throw Error('ACCOUNT_DRAFT_COMMIT_UNVERIFIED: The new conversation route was not confirmed. No first turn was permitted.');
       this.#info.selected[id]=selected;(this.#info.nativeRoutes??={})[id]=selected;this.#draft='host';this.#draftFirstTurn={id,selected};this.#selecting=false;this.changed();
     },
      validateFirstTurn:(id,selected)=>{if(this.#disposed||!this.#enabled||this.#disabling||this.#profileError||this.#draftFirstTurn?.id!==id||this.#draftFirstTurn.selected!==selected)throw Error('ACCOUNT_DRAFT_SESSION_ENDED: First-turn account admission ended. No first turn was sent.');},
     cancel:async route=>{await this.#call({action:'draft.cancel',token:route.token});},
     settled:()=>{this.#selecting=false;this.#draftPreparing=false;this.#draftFirstTurn=undefined;this.#selectionTarget=undefined;this.#draftArmed=0;this.#finishDraft();this.changed();},
    });this.#draftReady=true;this.#disposers.push(()=>{this.#draftReady=false;dispose();});
   }catch(error){this.#draftError=String(error);runtimeEvent('accounts','account.draft','unavailable',{stage:'creation-admission',errorCode:accountErrorCode(error),taskSent:false});}

   runtimeEvent('accounts','account.routing','qualified',{stage:'rpc-observation',mode:'native-rpc',independentExecution:this.#info.nativeRouting===true,nativeQuotaObservation:true,taskSent:false});
   const cancelPending=(event:MouseEvent)=>{const button=event.composedPath().find(n=>n instanceof HTMLButtonElement) as HTMLButtonElement|undefined;if(!button||!/(?:\bstop\b|停止)/i.test(button.getAttribute('aria-label')??''))return;const id=resolveActiveThread();if(id&&this.#rpcAutomatic.has(id)){this.#rpcCycles.get(id)?.cycle.cancel();if(!this.#rpcActive.has(id)){event.preventDefault();event.stopImmediatePropagation();this.#showNotice('ACCOUNT_AUTO_CANCELLED: Automatic continuation was stopped. No continuation request was sent.');}}};
   window.addEventListener('click',cancelPending,true);this.#disposers.push(()=>window.removeEventListener('click',cancelPending,true));
   this.#timer=setTimeout(()=>void this.#poll(),300);return;
  }
  const Manager=managerRole(native).value;
  if(typeof Manager!=='function'||typeof Manager.prototype.getConversation!=='function'||typeof Manager.prototype.startTurn!=='function')throw Error('ACCOUNT_HOST_UNSUPPORTED: The native conversation manager contract is unavailable.');
  const prototype=Manager.prototype,adapter=this;
  for(const name of ['getConversation','startTurn','onNotification']){
   const original=prototype[name];
   function observe(this:Native,...args:any[]){adapter.#observe(this);if(name==='onNotification'&&Object.hasOwn(this,name)&&this[name]!==observe)return Reflect.apply(this[name],this,args);return Reflect.apply(original,this,args);}
   this.#nativeMethods.set(observe,original);
   prototype[name]=observe;this.#disposers.push(()=>{if(prototype[name]===observe)prototype[name]=original;});
  }
  this.#timer=setTimeout(()=>void this.#poll(),300);
 }
 status():NativeAccountStatus {
  const id=resolveActiveThread(),binding=id?this.#bindings.get(id):undefined;
  let selected='host',selectionError:string|undefined;
  try{selected=id?normalizeSelection(this.#info.selected[id],this.#info.connections):this.#draft;}catch(error){selected='';selectionError=String(error);}
  const manager=id?[...this.#managed].find(m=>m.manager.getConversation(id)):undefined;
  const requested=selected,next=id?this.#nextSelections.get(id):undefined,actual=this.#rpcMode?(id?this.#info.nativeRoutes?.[id]??'host':'host'):selected;
  if(this.#rpcMode&&!this.#info.nativeRouting)selected=actual;
  const primaryPending=this.#info.primarySwitch?.state==='pending',rpcUnavailable=this.#rpcMode&&this.#rpcObserver?.ready===false;
  const routeError=this.#rpcMode&&(!!id&&this.#rpcRouteFaults.get(id)||!!id&&requested!==actual)?(id?this.#rpcRouteFaults.get(id):undefined)??(this.#info.nativeRouting?'ACCOUNT_SELECTION_RESTORING: The saved account is being restored. No message will use the default account while preparation is pending.':'ACCOUNT_EXECUTION_UNSUPPORTED: The saved independent-account selection is not active in the native RPC execution service. Select the official account explicitly before sending.'):undefined;
  const activeTurn=!!id&&(!!binding&&(binding.active||binding.stopping||binding.autoPending)||!!manager&&turnIsActive(manager.manager.getConversation(id))||this.#rpcActive.has(id)||this.#rpcAutomatic.has(id)||!this.#rpcMode&&this.#info.activeConversations.includes(id));
  const busy=activeTurn||this.#disabling||this.#selecting||this.#draftPreparing||this.#rpcSendPreparing||!!binding?.preparing;
  const deferredSelection=!!(activeTurn||next)&&(!this.#rpcMode||this.#info.nativeRouting===true)&&!this.#disabling&&!this.#rpcSendPreparing;
  return {executionSelected:actual,deferredSelection,...(next?.model?{pendingModel:next.model}:{}),supported:!this.#profileError&&(!this.#rpcMode||this.#rpcObserver?.ready!==false),active:!this.#disposed,conversationId:id,selected:next?.connectionId??selected,busy,sendBlocked:primaryPending||rpcUnavailable||!next&&!!routeError||!!this.#profileError||!!id&&this.#rpcAutomatic.has(id),executionMode:this.#rpcMode?'native-rpc':'legacy-manager',preparing:this.#disabling||this.#selecting||this.#draftPreparing||this.#rpcSendPreparing||!!binding?.preparing||!!binding?.autoPending||!!id&&this.#rpcAutomatic.has(id),progress:this.#progress,preparation:this.#preparation,selectionTarget:this.#selectionTarget,recoveryNotice:routeError??(id?this.#outcomes.get(id)?.message:undefined),error:primaryPending?'ACCOUNT_PRIMARY_PENDING: Complete or cancel the primary-account authorization before sending. No turn was sent.':binding?.error??selectionError??this.#profileError??(rpcUnavailable?'ACCOUNT_RPC_OBSERVATION_UNAVAILABLE: Native task observation is not ready. No turn was sent.':undefined)??routeError};
 }
 async select(connectionId:string):Promise<void>{
  const status=this.status();
  if(this.#disposed||!this.#enabled||this.#disabling||this.#profileError)throw Error(this.#profileError??'ACCOUNT_DISABLE_PENDING: The account selector is unavailable.');
  if(connectionId!=='host'&&!this.#info.connections.some(c=>c.id===connectionId&&(c.email||c.api)))throw Error('ACCOUNT_AUTH_REQUIRED: Authorize this connection before selecting it.');
  if(!this.#rpcMode&&this.#info.connections.some(c=>c.id===connectionId&&c.api))throw Error('ACCOUNT_API_NATIVE_REQUIRED: Third-party APIs require the qualified native RPC route. No account was changed.');
  if(this.#rpcMode&&connectionId!=='host'&&!this.#info.nativeRouting)throw Error('ACCOUNT_EXECUTION_UNSUPPORTED: stage=selection; this native RPC service does not expose independent execution and event injection. The account was not changed and no turn was sent.');
  if(status.deferredSelection&&status.conversationId){
   if(status.selected===connectionId)return;
   this.#nextSelections.set(status.conversationId,{connectionId});
   runtimeEvent('accounts','account.routing','selection-deferred',{accountOrdinal:this.#accountOrder().indexOf(connectionId)+1,taskSent:false});
   this.changed();return;
  }
  if(status.busy)throw Error('ACCOUNT_TURN_ACTIVE: Account preparation is still in progress.');
  if(status.conversationId){const b=this.#bindings.get(status.conversationId);if(b)this.#cancelAuto(b);}
  if(this.#rpcMode&&this.#info.nativeRouting){
   if(!status.conversationId){if(connectionId!=='host'&&!this.#draftReady)throw Error(this.#draftError??'ACCOUNT_DRAFT_CAPABILITY_UNAVAILABLE: New-conversation routing is unavailable.');this.#draft=connectionId;this.#draftArmed=0;this.changed();return;}
   this.#cancelQuotaWaiter(status.conversationId);this.#rpcCycles.get(status.conversationId)?.cycle.cancel();await this.#rpcSelect(status.conversationId,connectionId);this.#apiChoices.delete(status.conversationId);this.changed();return;
  }
  let finishSelection=()=>{};this.#selectionDone=new Promise<void>(resolve=>{finishSelection=resolve;});
  this.#selecting=true;this.#selectionTarget={id:connectionId,conversationId:status.conversationId};this.#progress=5;this.#preparation={phase:'queued',elapsedMs:0};this.changed();
  try{if(status.conversationId){
   const id=status.conversationId,managed=[...this.#managed].find(m=>m.manager.getConversation(id));
   if(resolveActiveThread()!==id)throw Error('ACCOUNT_CONVERSATION_CHANGED: The selected conversation changed. No turn was sent.');
   if(!this.#rpcMode&&!managed&&(connectionId!=='host'||this.#info.sharedConversations?.includes(id)))throw Error('ACCOUNT_MANAGER_UNOBSERVED: stage=selection; the current conversation manager has not been attached. Selection was not committed. No turn was sent.');
   if(managed&&(connectionId!=='host'||this.#info.sharedConversations?.includes(id)||managed.bindings.get(id)?.shared)){
    const binding=this.#ensure(managed,id);binding.preparing=true;
    let prepared:{threadId:string;cursor:number};try{if(binding.stalled)await this.#recover(binding,'check');binding.prepared=false;prepared=await this.#prepare(binding,connectionId);}finally{binding.preparing=false;}
    if(resolveActiveThread()!==id){binding.prepared=false;throw Error('ACCOUNT_CONVERSATION_CHANGED: Preparation completed for the previous conversation. No turn was sent.');}
    this.#cursor.set(id,prepared.cursor);binding.selected=connectionId;binding.shared=true;binding.prepared=true;
   }else await this.#call({action:'select',conversationId:id,connectionId});
   this.#info.selected[id]=connectionId;
  }else this.#draft=connectionId;
  this.#progress=100;this.changed();
  }catch(error){
   this.#progress=0;
   const binding=status.conversationId?this.#bindings.get(status.conversationId):undefined;
   if(binding){binding.prepared=false;this.#fail(binding,error);}else this.#showNotice(String(error));
   throw error;
  }finally{this.#selecting=false;this.#selectionTarget=undefined;finishSelection();this.changed();}
 }
 async #prepare(b:Binding,connectionId:string):Promise<{threadId:string;cursor:number}>{
  b.epoch++;this.#progress=10;b.error=undefined;this.changed();
  const current=b.managed.manager.getConversation(b.id)?.latestThreadSettings??{};
  const settings=permissionSettings(current);
  let finished=false,polling=false;
  const timer=setInterval(()=>{
   if(finished||polling)return;polling=true;
   void this.#call<{status:string;phase:string;progress:number;elapsedMs:number;operationId:number}>({action:'shared.status',conversationId:b.id}).then(p=>{
    if(!finished&&!this.#disposed&&p.status==='preparing'){
     this.#progress=p.progress;this.#preparation={phase:p.phase,elapsedMs:p.elapsedMs,operationId:p.operationId};this.changed();
    }
   },()=>{}).finally(()=>{polling=false;});
  },700);
  let result:{threadId:string;cursor:number};
  try{result=await this.#call<{threadId:string;cursor:number}>({action:'shared.prepare',conversationId:b.id,connectionId,settings});}
  finally{finished=true;clearInterval(timer);}
  if(result.threadId!==b.id)throw Error('ACCOUNT_SHARED_HISTORY: The native thread identity changed. No turn was sent.');
  if(this.#disposed||this.#profileError)throw Error('ACCOUNT_OWNER_CHANGED: The account session changed during preparation. No turn was sent.');
  b.epoch++;b.stalled=false;b.streamFault=undefined;b.pending.clear();
  this.#progress=100;this.#preparation={phase:'ready',elapsedMs:this.#preparation?.elapsedMs??0,operationId:this.#preparation?.operationId};this.changed();
  this.#info.sharedConversations=[...new Set([...(this.#info.sharedConversations??[]),b.id])];
  return result;
 }

 #ownsNativeWork(id:string):boolean{return !!this.#info.nativeRoutes?.[id]||this.#info.nativeRouting===true&&this.#autoEnabled;}
 #operationPending():boolean{return this.#selecting||this.#draftPreparing||this.#rpcSendPreparing||!!this.#rpcAutomatic.size||[...this.#bindings.values()].some(b=>b.active||b.preparing||b.stopping||b.autoPending);}
 primaryPreparationPending():boolean{
  return this.#disabling||this.#selecting||this.#draftPreparing||this.#rpcSendPreparing||this.#rpcAutomatic.size>0||
   [...this.#bindings.values()].some(binding=>binding.preparing||binding.stopping||binding.autoPending);
 }
 canDisable():boolean{return !this.#disabling&&!this.#operationPending()&&![...this.#rpcActive].some(id=>!!this.#info.nativeRoutes?.[id]);}
 handoffStatus():{busy:boolean;reason:string;activeTasks:number;autoPending:number}{
  const bindings=[...this.#bindings.values()];
  const activeTasks=bindings.filter(b=>b.active||turnIsActive(b.managed.manager.getConversation(b.id))).length+[...this.#rpcActive].filter(id=>this.#ownsNativeWork(id)).length;
  const autoPending=bindings.filter(b=>b.autoPending).length+this.#rpcAutomatic.size;
  const reason=this.#selecting||this.#draftPreparing?'account-selection':this.#rpcSendPreparing?'send-preparation':autoPending?'quota-continuation':activeTasks?'active-turn':bindings.some(b=>b.stopping)?'stop-confirmation':bindings.some(b=>b.preparing)?'account-preparation':bindings.some(b=>b.pending.size)?'pending-reply':bindings.some(b=>b.stalled)?'event-recovery':'idle';
  return {busy:reason!=='idle',reason,activeTasks,autoPending};
 }
 endSession():void{this.setAutoContinue(false);this.#apiChoices.clear();this.#nextSelections.clear();this.#disposed=true;for(const p of this.#pendingPreparations.values())p.controller.abort();this.#usageReads.reset();clearTimeout(this.#timer);this.usage.dispose();for(const dispose of this.#disposers.reverse())dispose();this.#disposers=[];this.#bindings.clear();this.#outcomes.clear();this.#managed.clear();this.#rpcRouteDiagnostics.clear();}
 async useOfficialIdentity():Promise<void>{
  if(this.#disabling)throw Error('ACCOUNT_DISABLE_PENDING: Account routes are already being restored.');
  this.#disabling=true;this.#cancelQuotaWaiters();this.changed();
  try{
   // Disable is also an explicit cancellation of preparation, not an inference
   // interrupt. Fence late first-turn callbacks before waiting for settlement.
   if(this.#rpcMode&&(this.#selecting||this.#draftPreparing||this.#rpcSendPreparing)){
    for(const entry of this.#rpcCycles.values())entry.cycle.cancel();
    const pending=[...this.#pendingPreparations];for(const[,p]of pending)p.controller.abort();
    await Promise.all(pending.map(([preparationId,p])=>this.#call(p.conversationId?{action:'native.cancel',conversationId:p.conversationId,preparationId}:{action:'draft.cancel',preparationId})));
    let timer:ReturnType<typeof setTimeout>|undefined;
    try{await Promise.race([Promise.all([this.#selectionDone,this.#sendDone,this.#draftDone]),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('ACCOUNT_DISABLE_PENDING: Account preparation has not confirmed cleanup. No turn was interrupted; retry after preparation settles.')),20000);})]);}
    finally{clearTimeout(timer);}
   }
   if(this.#rpcAutomatic.size||[...this.#bindings.values()].some(b=>b.active||b.preparing||b.stopping||b.autoPending))throw Error('ACCOUNT_TURN_ACTIVE: Finish or stop the task using the account route before disabling this plugin.');
   if(this.#rpcMode){const actual=await this.#call<AccountsInfo>({action:'info'});if(actual.owner.id!==this.#info.owner.id)throw Error('ACCOUNT_OWNER_CHANGED: The official identity changed while routes were being restored.');this.#info=actual;}
   const routed=Object.keys(this.#info.nativeRoutes??{});
   // Only routes held by this plugin need an idle check. Auto-continue's
   // preference alone does not own or interrupt an ordinary official turn.
   for(const id of routed){
    const state=await this.#rpcObserver?.state(id);
    if(!state)throw Error('ACCOUNT_RPC_STATE_UNKNOWN: Could not verify an account route before disabling. The route remains attached.');
    if(state.inProgress)throw Error('ACCOUNT_TURN_ACTIVE: Finish or stop the turn using the account route before disabling this plugin.');
    this.#rpcActivity(id,false);
   }
   for(const entry of this.#rpcCycles.values())entry.cycle.cancel();
   for(const b of this.#bindings.values())this.#cancelAuto(b);
   for(const id of new Set([...routed,...Object.keys(this.#info.selected)])){
    if(this.#rpcMode&&this.#info.nativeRoutes?.[id]){await this.#call({action:'native.detach',conversationId:id});delete this.#info.nativeRoutes[id];}
    else if(!this.#rpcMode||this.#info.selected[id]!=='host')await this.#call({action:'select',conversationId:id,connectionId:'host'});
    this.#info.selected[id]='host';const b=this.#bindings.get(id);if(b){b.selected='host';b.prepared=false;}
   }
   this.#draft='host';this.#draftArmed=0;this.#nextSelections.clear();this.#rpcRouteFaults.clear();this.setEnabled(false);
  }finally{this.#disabling=false;this.changed();}
 }
 async reconcile(connectionId:string):Promise<'idle'|'cleared'|'running'>{
  if(this.#rpcMode){
   if(connectionId!=='host'&&!this.#info.nativeRouting)throw Error('ACCOUNT_EXECUTION_UNSUPPORTED: stage=task-observation; independent execution is unavailable in the native RPC service. No task was sent.');
   const current=resolveActiveThread(),ids=new Set(Object.entries(this.#info.nativeRoutes??{}).filter(([,selected])=>selected===connectionId).map(([id])=>id));
   if(current&&(this.#info.nativeRoutes?.[current]??'host')===connectionId)ids.add(current);
   let running=false;for(const id of ids){const state=await this.#rpcObserver?.state(id);
    if(this.#disposed||this.#profileError)throw Error('ACCOUNT_RPC_OBSERVATION_UNAVAILABLE: Native task status could not be verified in the current session.');
    if(!state)throw Error('ACCOUNT_RPC_STATE_UNKNOWN: Native task state is unavailable. Idle was not inferred.');
    this.#rpcActivity(id,state.inProgress);running ||= state.inProgress;
   }return running?'running':'idle';
  }
  let cleared=0,running=false;
  const ids=new Set([...this.#info.activeConversations,...[...this.#bindings.values()].filter(b=>b.stalled).map(b=>b.id)]);
  for(const id of ids){
   if(this.#info.selected[id]!==connectionId)continue;
   const b=this.#bindings.get(id);
   if(b?.preparing||b?.stopping){running=true;continue;}
   if(b)b.preparing=true;
   try{if(b)await this.#recover(b,'check');else{const result=await this.#call<OutcomeObservation>({action:'shared.reconcile',conversationId:id});if(this.#disposed||this.#profileError)throw Error('ACCOUNT_OBSERVATION_STALE: The account session changed during verification.');this.#recordOutcome(id,result);}cleared++;
   }catch(error){if((error instanceof Error&&'code' in error&&error.code==='ACCOUNT_TURN_ACTIVE')||String(error).includes('ACCOUNT_TURN_ACTIVE'))running=true;else throw error;}
   finally{if(b)b.preparing=false;this.changed();}
  }
  const info=await this.request<AccountsInfo>({action:'info'});if(this.#disposed||this.#profileError||info.owner.id!==this.#info.owner.id)throw Error('ACCOUNT_OWNER_CHANGED: The account session changed during task verification.');this.#info=info;this.changed();return running?'running':cleared?'cleared':'idle';
 }
 #observe(manager:Native):void {
  if(this.#disposed||this.#byManager.has(manager)||manager.hostId!=='local'||typeof manager.executeTurnStart!=='function')return;
  const managed:Managed={manager,execute:manager.executeTurnStart,send:manager.requestClient.sendRequest,role:manager.getStreamRole,notification:this.#nativeMethods.get(manager.onNotification)??manager.onNotification,reply:manager.sendAppServerResponse,bindings:new Map()};
  this.#byManager.set(manager,managed);this.#managed.add(managed);const adapter=this;
  manager.executeTurnStart=function(id:string,operation:Operation,...rest:any[]){return adapter.#execute(managed,id,operation,rest);};
  manager.getStreamRole=function(id:string){const b=managed.bindings.get(id);return b?.shared?adapter.#ownerRole(b):managed.role.call(manager,id);};
  manager.requestClient.sendRequest=function(method:string,params:Native,...rest:any[]){return adapter.#send(managed,method,params,rest);};
  manager.onNotification=function(method:string,params:Native,...rest:any[]){if(method==='account/rateLimits/updated')adapter.usage.observeNotification('host',params);if(method==='account/updated')adapter.#identityChanged();const b=managed.bindings.get(params?.threadId??params?.thread?.id);if(b?.shared)return;const result=managed.notification.call(manager,method,params,...rest);if(b)adapter.#turnNotification(b,method,params);return result;};
  manager.sendAppServerResponse=function(method:string,response:Native,id:string,...rest:any[]){const b=managed.bindings.get(id);if(b?.shared&&b.pending.has(String(response.id))){b.pending.delete(String(response.id));void adapter.#call({action:'shared.reply',conversationId:id,id:response.id,result:response.result}).catch(e=>adapter.#fail(b,e));return;}return managed.reply.call(manager,method,response,id,...rest);};
  this.#disposers.push(()=>{manager.executeTurnStart=managed.execute;manager.getStreamRole=managed.role;manager.onNotification=managed.notification;manager.sendAppServerResponse=managed.reply;manager.requestClient.sendRequest=managed.send;});
 }
 #roles=new WeakMap<Binding,{role:string}>();
 #ownerRole(b:Binding):{role:string}{let role=this.#roles.get(b);if(!role){role={role:'owner'};this.#roles.set(b,role);}return role;}
 #ensure(managed:Managed,id:string):Binding {
  let b=managed.bindings.get(id);if(b)return b;
  b={id,managed,selected:normalizeSelection(this.#info.selected[id]??this.#draft,this.#info.connections),shared:this.#info.sharedConversations?.includes(id)??false,prepared:false,active:false,preparing:false,pending:new Set(),handled:new Set(),epoch:0};managed.bindings.set(id,b);this.#bindings.set(id,b);return b;
 }
 async #execute(managed:Managed,id:string,operation:Operation,rest:any[]):Promise<any>{
  if(this.#disposed||this.#profileError)throw Error(this.#profileError??'ACCOUNT_DISABLED: This account session is unavailable.');
  if(this.#selecting)throw Error('ACCOUNT_SELECTION_PENDING: Wait for account selection before sending.');
  const b=this.#ensure(managed,id),automatic=!!b.autoMessageId&&operation.request.clientUserMessageId===b.autoMessageId;
  const next=automatic?undefined:this.#nextSelections.get(id);
  const intended=()=>automatic?this.#info.selected[id]??this.#draft:this.#nextSelections.get(id)?.connectionId??this.#info.selected[id]??this.#draft;
  const selected=normalizeSelection(intended(),this.#info.connections);
  if(b.autoPending&&!automatic)throw Error('ACCOUNT_AUTO_PENDING: Wait for automatic account preparation or turn it off before sending.');
  const nativeActive=turnIsActive(managed.manager.getConversation(id));
  const rejectBusy=(reason:string):never=>{runtimeEvent('accounts','account.admission','blocked',{reason,active:b.active,preparing:b.preparing,stopping:!!b.stopping,nativeActive,shared:b.shared,prepared:b.prepared,stalled:!!b.stalled,taskSent:false});throw Error(`ACCOUNT_TURN_ACTIVE: reason=${reason}; active=${b.active}; preparing=${b.preparing}; nativeActive=${nativeActive}. Wait for the current turn to reach a confirmed terminal state. No turn was sent.`);};
  if(b.preparing||b.stopping)rejectBusy('operation-pending');
  if(!automatic)b.manualStop=false;
  if(b.shared){
   // Serialize admission before awaiting a read, so rapid Send cannot both pass.
   b.preparing=true;this.changed();
   try{await this.#recover(b,'send');if(b.manualStop||automatic&&(!this.#autoEnabled||!b.cycle||b.cycle.cancelled))throw Error('ACCOUNT_SEND_CANCELLED: Sending was cancelled during idle verification. No turn was sent.');}finally{b.preparing=false;this.changed();}
  }else if(b.active||nativeActive)rejectBusy('native-turn-active');
  b.preparing=true;this.changed();try{await this.#assertCreditPermission(selected);}finally{b.preparing=false;this.changed();}
  if(this.#disposed||this.#profileError||normalizeSelection(intended(),this.#info.connections)!==selected)throw Error('ACCOUNT_SEND_PREPARATION_CHANGED: The account changed during credit verification. No turn was sent.');
  if(!automatic){this.#cancelAuto(b);b.manualStop=false;b.settings=continuationSettings(operation.request);if(this.#autoEnabled)b.cycle=new AccountContinuationCycle(this.#accountOrder(),selected);}
  b.turnId=undefined;b.quotaErrorTurn=undefined;
  if(selected==='host'&&!this.#info.sharedConversations?.includes(id)&&!b.shared){
   if(next){
    if(this.#info.selected[id]&&this.#info.selected[id]!=='host')await this.#call({action:'select',conversationId:id,connectionId:'host'});
    this.#info.selected[id]='host';b.selected='host';this.#nextSelections.delete(id);
   }this.usage.markUsed('host');b.active=true;try{const result=await managed.execute.call(managed.manager,id,operation,...rest);b.turnId=result?.turn?.id;this.#outcomes.delete(id);return result;}catch(error){this.#cancelAuto(b);throw error;}finally{b.active=turnIsActive(managed.manager.getConversation(id));if(!b.active){this.usage.invalidate('host');this.usage.refresh(['host']);}}
  }
  b.preparing=true;b.error=undefined;this.changed();
  try{
   if(!b.prepared||b.selected!==selected){
    const prepared=await this.#prepare(b,selected);
    this.#info.selected[id]=selected;b.selected=selected;b.shared=true;b.prepared=true;this.#cursor.set(id,prepared.cursor);
   }
   if(next&&this.#nextSelections.get(id)===next)this.#nextSelections.delete(id);
   b.active=true;b.preparing=false;this.usage.markUsed(b.selected);
   const result=await managed.execute.call(managed.manager,id,operation,...rest);b.turnId=result?.turn?.id;this.#outcomes.delete(id);return result;
  }catch(error){this.#cancelAuto(b);b.preparing=false;if(!String(error).includes('OUTCOME_UNKNOWN')&&!String(error).includes('DISCONNECTED')){b.active=false;this.usage.invalidate(b.selected);this.usage.refresh([b.selected]);}this.#fail(b,error);throw error;}
  finally{this.changed();}
 }
 async #confirmIdle(b:Binding,origin:'send'|'poll'|'check'):Promise<OutcomeObservation>{
  const started=performance.now(),active=b.active,nativeActive=turnIsActive(b.managed.manager.getConversation(b.id)),epoch=b.epoch;
  runtimeEvent('accounts','account.admission','checking',{origin,active,nativeActive,prepared:b.prepared,taskSent:false});
  try{
   const result=await this.#call<OutcomeObservation>({action:'shared.reconcile',conversationId:b.id});
   if(!result.reconciled)throw Error('ACCOUNT_IDLE_UNCONFIRMED: The previous executor has not confirmed idle. No turn was sent.');
   this.#verifyObservation(b,epoch);
   b.active=false;if(result.executorReusable!==true)b.prepared=false;
   this.#info.activeConversations=this.#info.activeConversations.filter(id=>id!==b.id);
   // Only after the owned executor confirms idle/exited may stale UI records
   // be marked interrupted. Do not invent completed outcomes or replay input.
   const update=(c:NativeConversation)=>{for(const t of conversationTurns(c))if(t.status==='inProgress'){const matched=!!result.previousTurnId&&t.turnId===result.previousTurnId;t.status=matched&&terminal(result.previousOutcome??'')?result.previousOutcome!:'interrupted';}};
   if(typeof b.managed.manager.updateConversationState==='function')b.managed.manager.updateConversationState(b.id,update);else update(b.managed.manager.getConversation(b.id)!);
   this.#recordOutcome(b.id,result);
   runtimeEvent('accounts','account.admission','confirmed',{origin,previousActive:active,previousNativeActive:nativeActive,executorReusable:result.executorReusable===true,previousOutcome:result.previousOutcome??'idle',durationMs:Math.round(performance.now()-started),taskReplayed:false});
   return result;
  }catch(error){runtimeEvent('accounts','account.admission','failed',{origin,errorCode:String(error).match(/ACCOUNT_[A-Z_]+/)?.[0]??'ACCOUNT_BACKEND',durationMs:Math.round(performance.now()-started),taskSent:false});throw error;}
 }
 #verifyObservation(b:Binding,epoch:number):void{
  if(this.#disposed||this.#profileError)throw Error('ACCOUNT_OWNER_CHANGED: The account session changed during observation. No turn was sent.');
  if(epoch!==b.epoch||b.stopping)throw Error(b.manualStop?'ACCOUNT_SEND_CANCELLED: Stop superseded this observation. No turn was sent.':'ACCOUNT_OBSERVATION_STALE: A newer preparation superseded this observation. No turn was sent.');
 }
 async #readEvents(b:Binding):Promise<void>{
  const existing=this.#eventReads.get(b.id);if(existing?.epoch===b.epoch)return existing.job;
  const entry={epoch:b.epoch,job:this.#consumeEvents(b)};this.#eventReads.set(b.id,entry);
  try{await entry.job;}finally{if(this.#eventReads.get(b.id)===entry)this.#eventReads.delete(b.id);}
 }
 async #consumeEvents(b:Binding):Promise<void>{
  const epoch=b.epoch,started=performance.now();let backlog=false;
  for(let page=0;page<8;page++){
   const after=this.#cursor.get(b.id)??0;
   let result:EventsResult;
   try{result=await this.#call<EventsResult>({action:'shared.events',conversationId:b.id,after});}catch(error){this.#verifyObservation(b,epoch);throw error;}
   this.#verifyObservation(b,epoch);
   for(const {sequence,message} of result.events){const p=message.params as Native;
    if(message.method==='account/rateLimits/updated'){this.usage.observeNotification(b.selected,p);this.#cursor.set(b.id,sequence);continue;}
    if((p?.threadId??p?.thread?.id)!==b.id){this.#cursor.set(b.id,sequence);continue;}
    try{if(message.id!==undefined){b.pending.add(String(message.id));b.managed.manager.onRequest(message);}else{b.managed.notification.call(b.managed.manager,message.method,p);this.#turnNotification(b,message.method,p);}}
    catch(error){throw Error(`ACCOUNT_EVENT_CONSUMER: A native event consumer failed. cursor=${after}; sequence=${sequence}; cause=${accountErrorCode(error)}. Verify the previous task before continuing.`);}
    this.#cursor.set(b.id,sequence);
   }
   this.#cursor.set(b.id,result.cursor);backlog=!!result.hasMore;
   if(b.stalled||backlog)runtimeEvent('accounts','account.stream','read',{recoveryId:b.streamFault?.id,cursorBefore:after,cursor:result.cursor,events:result.events.length,queuedEvents:result.queuedEvents,queuedBytes:result.queuedBytes,hasMore:backlog,durationMs:Math.round(performance.now()-started),taskReplayed:false});
   if(result.disconnected)throw Error('ACCOUNT_DISCONNECTED: The shared executor stopped. Verify the previous task before continuing.');
   if(!backlog)break;
  }
  if(backlog)runtimeEvent('accounts','account.stream','draining',{cursor:this.#cursor.get(b.id)??0,active:b.active});
 }
 #streamFailed(b:Binding,error:unknown):void{
  if(this.#disposed||this.#profileError||b.stopping||['ACCOUNT_OBSERVATION_STALE','ACCOUNT_SEND_CANCELLED'].includes(accountErrorCode(error)))return;
  const previous=b.streamFault;this.#cancelAuto(b);b.stalled=true;b.streamFault=streamFault(error,++this.#operation,previous);
  const f=b.streamFault;runtimeEvent('accounts','account.stream','failed',{recoveryId:f.id,errorCode:f.code,error:String(error),cursor:this.#cursor.get(b.id)??0,active:b.active,nativeActive:turnIsActive(b.managed.manager.getConversation(b.id)),attempt:f.failures,retryable:f.retryable,nextRetryMs:f.retryable&&f.failures<=5?f.nextRetryAt-Date.now():null,requiresExplicitCheck:!f.retryable||f.failures>5,taskReplayed:false});
  if(!previous)this.#fail(b,Error(`ACCOUNT_SHARED_RECONNECT: Event observation failed. cause=${f.code}; recoveryId=${f.id}; cursor=${this.#cursor.get(b.id)??0}; active=${b.active}; retryable=${f.retryable}. Reconnection will preserve the event cursor. Use Check task status or Stop if recovery remains blocked. No task was replayed.`));
 }
 async #recover(b:Binding,origin:'send'|'check'):Promise<void>{
  const started=performance.now(),fault=b.streamFault,epoch=b.epoch;
  if(b.stalled){
   runtimeEvent('accounts','account.recovery','checking',{origin,recoveryId:fault?.id,errorCode:fault?.code,stage:'event-stream',cursor:this.#cursor.get(b.id)??0,active:b.active,taskSent:false});
   if(fault?.retryable){try{await this.#readEvents(b);b.stalled=false;b.streamFault=undefined;this.#clearError(b);runtimeEvent('accounts','account.recovery','recovered',{origin,recoveryId:fault.id,stage:'event-stream',cursor:this.#cursor.get(b.id)??0,durationMs:Date.now()-fault.startedAt,taskReplayed:false});}catch(error){this.#verifyObservation(b,epoch);this.#streamFailed(b,error);}}
  }
  try{
   const observation=await this.#confirmIdle(b,origin);
   if(b.stalled){b.epoch++;b.prepared=false;b.pending.clear();b.stalled=false;b.streamFault=undefined;this.#clearError(b);if(!observation.previousOutcome)this.#showNotice('ACCOUNT_STREAM_RECONCILED: The previous executor is idle or exited. Its last streamed result may be incomplete; review the conversation and project. No previous request was replayed.');}
   b.error=undefined;
   if(fault)runtimeEvent('accounts','account.recovery','recovered',{origin,recoveryId:fault.id,stage:'idle-confirmed',prepared:b.prepared,durationMs:Math.round(performance.now()-started),taskReplayed:false});
  }catch(error){if(fault)runtimeEvent('accounts','account.recovery','blocked',{origin,recoveryId:fault.id,stage:'confirm-idle',errorCode:accountErrorCode(error),durationMs:Math.round(performance.now()-started),taskSent:false});throw error;}
 }
 async #send(managed:Managed,method:string,params:Native,rest:any[]):Promise<any>{
  if(this.#selecting&&['thread/settings/update','turn/settings/update'].includes(method))await this.#selectionDone;
  const b=managed.bindings.get(params?.threadId);
  if(b&&['turn/interrupt','thread/stop','thread/queue/add','thread/queue/start','turn/steer'].includes(method)){this.#cancelAuto(b);if(['turn/interrupt','thread/stop'].includes(method)){b.manualStop=true;if(b.autoPending&&!b.active){runtimeEvent('accounts','account.auto','cancelled',{duringPreparation:true,taskSent:false});return {};}}}
  if(!b?.shared)return managed.send.call(managed.manager.requestClient,method,params,...rest);
  if(method==='turn/interrupt'||method==='thread/stop')return this.#stop(b,params.turnId);
  if(method==='thread/backgroundTerminals/clean'&&!b.prepared)return {};
  if(!b.prepared){if(['turn/interrupt','turn/steer','thread/settings/update','turn/settings/update'].includes(method))throw Error('ACCOUNT_SHARED_RECONNECT: Reconcile the previous execution before using this control.');return managed.send.call(managed.manager.requestClient,method,params,...rest);}
  if(!RPC.has(method)){const safeMethod=/^[a-zA-Z0-9/_-]{1,100}$/.test(method)?method:'invalid-method';runtimeEvent('accounts','account.rpc','rejected',{method:safeMethod,prepared:b.prepared,active:b.active,stalled:!!b.stalled});throw Error(`ACCOUNT_METHOD_UNSUPPORTED: method=${safeMethod}; prepared=${b.prepared}; active=${b.active}; stalled=${!!b.stalled}. This operation is unavailable in the shared executor. No other account was used.`);}
  if(this.#profileError)throw Error(this.#profileError);
  return this.#call({action:'shared.rpc',conversationId:b.id,method,params});
 }
 async #stop(b:Binding,turnId?:string):Promise<Record<string,never>>{
  if(b.stopping)throw Error('ACCOUNT_STOP_PENDING: A stop confirmation is already pending.');
  b.epoch++;b.stopping=true;this.changed();const started=performance.now();runtimeEvent('accounts','account.stop','requested',{hasTurnId:!!turnId,active:b.active,stalled:!!b.stalled,cursor:this.#cursor.get(b.id)??0});
  try{
   const result=await this.#call<{stopped:boolean;executorReusable:boolean;cursor:number;previousOutcome:string;operationId:number}>({action:'shared.stop',conversationId:b.id,...(turnId?{turnId}:{})});
   if(!result.stopped)throw Error('ACCOUNT_STOP_UNCONFIRMED: The selected executor has not confirmed stopping.');
   if(this.#disposed||this.#profileError)throw Error('ACCOUNT_OWNER_CHANGED: The account session changed during Stop.');
   b.active=false;b.prepared=result.executorReusable;b.stalled=false;b.streamFault=undefined;b.pending.clear();b.error=undefined;this.#cursor.set(b.id,result.cursor);this.#info.activeConversations=this.#info.activeConversations.filter(id=>id!==b.id);
   const update=(c:NativeConversation)=>{for(const turn of conversationTurns(c))if(turn.status==='inProgress')turn.status='interrupted';};
   if(typeof b.managed.manager.updateConversationState==='function')b.managed.manager.updateConversationState(b.id,update);else update(b.managed.manager.getConversation(b.id));
   this.usage.invalidate(b.selected);this.usage.refresh([b.selected]);runtimeEvent('accounts','account.stop','confirmed',{durationMs:Math.round(performance.now()-started),operationId:result.operationId,previousOutcome:result.previousOutcome,executorReusable:result.executorReusable,taskReplayed:false});
   if(result.previousOutcome==='unverified')this.#showNotice(`ACCOUNT_STOPPED_UNVERIFIED: The selected executor exited. Its last task outcome is unverified; review the conversation before continuing. operationId=${result.operationId}. No task was replayed.`);
   return {};
  }catch(error){this.#fail(b,error);throw error;}finally{b.stopping=false;this.changed();}
 }
 #accountOrder():string[]{return ['host',...this.#info.connections.filter(c=>c.email||this.#rpcMode&&c.api).map(c=>c.id)];}
 #turnNotification(b:Binding,method:string,p:Native):void{
  if(method==='turn/started'){this.#cancelQuotaWaiter(b.id);b.active=true;b.turnId=p.turn?.id;this.usage.markUsed(b.selected);return;}
  if(method==='error'&&p.turnId===b.turnId&&p.willRetry===false&&p.error?.codexErrorInfo==='usageLimitExceeded'){b.quotaErrorTurn=p.turnId;return;}
  if(method!=='turn/completed'||!terminal(p.turn?.status)||typeof p.turn?.id!=='string')return;
  const turnId=p.turn.id;if(b.handled.has(turnId)||b.turnId&&b.turnId!==turnId)return;
  b.handled.add(turnId);if(b.handled.size>64)b.handled.delete(b.handled.values().next().value!);
  b.active=false;this.#info.activeConversations=this.#info.activeConversations.filter(id=>id!==b.id);this.usage.invalidate(b.selected);this.usage.refresh([b.selected]);
  const exhausted=isQuotaExhausted(p.turn)||(p.turn.status==='failed'&&b.quotaErrorTurn===turnId);
  b.quotaErrorTurn=undefined;
   if(!exhausted||!this.#autoEnabled||this.#disposed||this.#profileError||b.manualStop||b.stopping||b.preparing){if(this.#autoEnabled&&p.turn.status==='failed')runtimeEvent('accounts','account.auto','not-triggered',{reason:b.manualStop||b.stopping?'user-stop':b.preparing?'explicit-verification':!exhausted?'not-usage-limit':'session-unavailable',taskRetry:false});this.#cancelAuto(b);return;}
  try{
   // A switch enabled during a running turn may start its traversal here.
   b.cycle??=new AccountContinuationCycle(this.#accountOrder(),b.selected);
   b.settings??=continuationSettings(b.managed.manager.getConversation(b.id)?.latestThreadSettings??{});
   const cycle=b.cycle;
   runtimeEvent('accounts','account.auto','quota-terminal',{currentOrdinal:cycle.order.indexOf(b.selected)+1,attempted:cycle.attempted.size,accountCount:cycle.order.length});
   this.#queueContinuation(b,cycle);
  }catch(error){this.#fail(b,error);}
 }
 #queueContinuation(b:Binding,cycle:AccountContinuationCycle):void{
  const job={};b.autoJob=job;b.autoPending=true;b.autoPhase='checking';this.changed();
  this.#autoQueue=this.#autoQueue.then(()=>this.#continue(b,cycle,job));
 }
 async #continue(b:Binding,cycle:AccountContinuationCycle,job:object):Promise<void>{
  const current=()=>!this.#disposed&&this.#autoEnabled&&!this.#profileError&&b.cycle===cycle&&!cycle.cancelled;
  try{
   if(!current())return;
   const info=await this.request<AccountsInfo>({action:'info'});
   if(info.owner.id!==this.#info.owner.id)throw Error('ACCOUNT_AUTO_OWNER_CHANGED: The host login changed. No continuation was sent.');
   this.#info=info;
   if(normalizeSelection(info.selected[b.id],info.connections)!==b.selected){this.#cancelAuto(b);return;}
   const result=await continueAfterQuota(cycle,{
    current,available:id=>id==='host'||this.#info.connections.some(c=>c.id===id&&c.email),
    model:typeof b.settings?.model==='string'?b.settings.model:undefined,
    phase:phase=>{b.autoPhase=phase;this.changed();},
    event:(stage,details)=>runtimeEvent('accounts','account.auto',stage,details),
    quota:async id=>{this.#selectionTarget={id,conversationId:b.id};this.#preparation={phase:'check-quota',elapsedMs:0};this.changed();let timer:ReturnType<typeof setTimeout>|undefined;try{const raw=await Promise.race([this.#readUsage(id),new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(Error('ACCOUNT_AUTO_QUOTA_TIMEOUT: A fresh candidate quota could not be verified within 15 seconds.')),15000);})]);if(current())this.usage.observe(id,raw);return raw;}finally{if(timer!==undefined)clearTimeout(timer);}},
    prepare:async id=>{
     await this.#selectionDone;if(!current())return;
     if(b.active||turnIsActive(b.managed.manager.getConversation(b.id)))throw Error('ACCOUNT_AUTO_TURN_ACTIVE: A new turn is already running. No continuation was sent.');
     let finish=()=>{};this.#selectionDone=new Promise<void>(resolve=>{finish=resolve;});this.#selecting=true;b.preparing=true;
     try{
      if(b.shared){const check=await this.#call<{previousOutcome?:string}>({action:'shared.reconcile',conversationId:b.id});if(check.previousOutcome==='unverified')throw Error('ACCOUNT_AUTO_OUTCOME_UNVERIFIED: The previous execution outcome is unknown. No continuation was sent.');}
      if(!current())return;
      const prepared=await this.#prepare(b,id);
      // Native prepare commits identity; reflect it even if the opt-in was cancelled meanwhile.
      this.#info.selected[b.id]=id;b.selected=id;b.shared=true;b.prepared=true;this.#cursor.set(b.id,prepared.cursor);
     }finally{b.preparing=false;this.#selecting=false;finish();this.changed();}
    },
    resume:async()=>{
     if(!current())return;
     const messageId=crypto.randomUUID();b.autoMessageId=messageId;
     try{await b.managed.manager.startTurn(b.id,continuationOperation(b.id,b.settings??{},messageId));}
     finally{b.autoMessageId=undefined;}
    },
   });
   if(result==='unavailable'&&current()){
    if(this.#waitForQuota(b.id,cycle,b.settings?.model as string|undefined,()=>this.#queueContinuation(b,cycle)))return;
    this.#cancelAuto(b);this.#showNotice('ACCOUNT_AUTO_NO_QUOTA: Every account in this traversal is exhausted, unavailable, or has unverified quota. No continuation was sent.');
   }
   if(result==='cancelled')runtimeEvent('accounts','account.auto','cancelled',{taskSent:false});
  }catch(error){this.#cancelAuto(b);runtimeEvent('accounts','account.auto','failed',{errorCode:String(error).match(/ACCOUNT_[A-Z_]+/)?.[0]??'ACCOUNT_AUTO_FAILED',taskRetry:false});this.#fail(b,error);}
  finally{
   if(b.autoJob===job){b.autoPending=false;b.autoPhase=undefined;b.autoJob=undefined;if(this.#selectionTarget?.conversationId===b.id&&!this.#selecting)this.#selectionTarget=undefined;this.changed();}
  }
 }
 async #poll():Promise<void>{
  if(this.#disposed||!this.#enabled||this.#polling)return;this.#polling=true;
  try{
   // A native host turn can predate hot activation. Observe it without rerouting
   // or restarting it, so its completion still refreshes the account quota once.
   const current=resolveActiveThread();
   if(Date.now()-this.#quotaSweepAt>=1000){this.#quotaSweepAt=Date.now();this.usage.refresh(['host',...this.#info.connections.filter(c=>c.email).map(c=>c.id)]);}
   if(this.#rpcMode){
    for(const id of this.#rpcActive)this.usage.refresh([this.#info.nativeRoutes?.[id]??'host']);
    if(current!==this.#rpcStateThread){this.#rpcStartupAttempts.clear();this.#rpcStateThread=current;this.#rpcStateAt=0;}
    if(current&&this.#rpcObserver&&!this.#rpcStateRead&&(current!==this.#rpcStateThread||Date.now()-this.#rpcStateAt>=5000)){
     this.#rpcStateRead=true;this.#rpcStateAt=Date.now();this.#rpcStateThread=current;
     void this.#rpcObserver.state(current).then(async state=>{if(!this.#disposed&&resolveActiveThread()===current&&state){this.#rpcActivity(current,state.inProgress);if(this.#enabled&&!this.#disabling&&this.#info.nativeRouting){await this.#rpcRouteStatus(current);if(resolveActiveThread()!==current)return;const preferred=this.#info.selected[current],key=current+':'+preferred;if(!state.inProgress&&preferred&&preferred!=='host'&&this.#info.nativeRoutes?.[current]!==preferred&&!this.#selecting&&!this.#rpcSendPreparing&&!this.#rpcAutomatic.size&&!this.#profileError&&!this.#rpcStartupAttempts.has(key)){this.#rpcStartupAttempts.add(key);if(this.#rpcStartupAttempts.size>128)this.#rpcStartupAttempts.delete(this.#rpcStartupAttempts.values().next().value!);await this.#rpcSelect(current,preferred);}}}},error=>{if(!this.#disposed)runtimeEvent('accounts','account.routing','observation-failed',{stage:'rpc-turn-state',errorCode:accountErrorCode(error),taskSent:false});}).catch(error=>{if(!this.#disposed)runtimeEvent('accounts','account.routing','observation-failed',{stage:'native-route-status',errorCode:accountErrorCode(error),taskSent:false});}).finally(()=>{this.#rpcStateRead=false;});
    }
    return;
   }
   // Cache deadlines/retries remain independent of composer DOM updates.
   // refresh is owner-scoped, suspended when disabled, and reads only if due.
   const visible=this.status();if(visible.supported)this.usage.refresh([visible.selected]);
   if(current&&!this.#bindings.has(current)&&!this.#info.sharedConversations?.includes(current)){
    const managed=[...this.#managed].find(m=>turnIsActive(m.manager.getConversation(current)));
    if(managed){const b=this.#ensure(managed,current);b.active=true;this.usage.markUsed('host');}
   }
   const observe=async(b:Binding):Promise<void>=>{
    if(!b.shared){if(b.active&&!turnIsActive(b.managed.manager.getConversation(b.id))){b.active=false;this.usage.invalidate('host');this.usage.refresh(['host']);}return;}
    if(!b.prepared||b.preparing||b.stopping)return;
    if(b.stalled&&(!b.streamFault||!shouldRetryStream(b.streamFault)))return;
    try{
    const fault=b.streamFault;
    await this.#readEvents(b);
    if(fault){b.stalled=false;b.streamFault=undefined;this.#clearError(b);runtimeEvent('accounts','account.recovery','recovered',{origin:'poll',recoveryId:fault.id,stage:'event-stream',cursor:this.#cursor.get(b.id)??0,attempt:fault.failures,durationMs:Date.now()-fault.startedAt,taskReplayed:false});}
    // A native Stop can optimistically mark the UI interrupted before its
    // terminal event arrives. Read-only reconciliation confirms backend idle.
    if(b.active&&!turnIsActive(b.managed.manager.getConversation(b.id))&&Date.now()-(b.lastCheck??0)>3000){b.lastCheck=Date.now();try{await this.#confirmIdle(b,'poll');this.usage.invalidate(b.selected);this.usage.refresh([b.selected]);runtimeEvent('accounts','account.reconcile','confirmed',{active:false});}catch(error){runtimeEvent('accounts','account.reconcile','pending',{errorCode:accountErrorCode(error)});}}
    this.usage.refresh([b.selected]);
    }catch(error){this.#streamFailed(b,error);}
   };
   // Each conversation owns its single flight. A slow read cannot hold the
   // scheduler; at most four observations can be in flight across conversations.
   const bindings=[...this.#bindings.values()],offset=this.#pollOffset%Math.max(1,bindings.length);
   for(const b of [...bindings.slice(offset),...bindings.slice(0,offset)]){
    if(this.#observing.size>=4)break;
    if(this.#observing.has(b.id))continue;
    this.#observing.add(b.id);
    void observe(b).finally(()=>{this.#observing.delete(b.id);if(!this.#disposed)this.changed();});
   }
   this.#pollOffset=(offset+4)%Math.max(1,bindings.length);
  }catch(error){this.#showNotice(String(error));}
  finally{this.#polling=false;this.changed();if(!this.#disposed&&this.#enabled)this.#timer=setTimeout(()=>void this.#poll(),350);}
 }
 #rpcActivity(id:string,active:boolean):void{
  const prior=this.#rpcActive.has(id);
  const selected=this.#info.nativeRoutes?.[id]??'host';
  if(active&&!prior){this.#cancelQuotaWaiter(id);this.#rpcActive.add(id);this.usage.markUsed(selected);if(!this.#rpcAutomatic.has(id)&&this.#autoEnabled){const prepared=this.#rpcCycles.get(id),entry=prepared?.prepared&&!prepared.cycle.cancelled?prepared:{cycle:new AccountContinuationCycle(this.#accountOrder(),selected),settings:{},...(prepared?.proof?.turn?{proof:prepared.proof,operation:prepared.operation}:{})};entry.prepared=false;this.#rpcCycles.set(id,entry);entry.settingsRead=this.#rpcObserver?.settings(id).then(settings=>{if(this.#rpcCycles.get(id)===entry)entry.settings={model:settings.latestModel,effort:settings.latestReasoningEffort};});void entry.settingsRead?.catch(()=>{});}}
  else if(!active&&prior){this.#rpcActive.delete(id);this.usage.invalidate(selected);this.usage.refresh([selected]);}
  if(prior!==active)this.changed();
 }
 requiresSendPreparation():boolean{const id=resolveActiveThread();return this.#rpcMode&&this.#info.nativeRouting===true&&(!!id||this.#draft!=='host');}
 async prepareSend():Promise<void>{
  if(!this.requiresSendPreparation())return;
  if(this.#disabling||this.#rpcSendPreparing||this.#selecting||this.#draftPreparing||this.#rpcAutomatic.size)throw Error('ACCOUNT_SELECTION_PENDING: Account preparation is already in progress. No turn was sent.');
  let finish=()=>{};this.#sendDone=new Promise<void>(resolve=>{finish=resolve;});
  const preparation=this.#beginPreparation(resolveActiveThread());
  this.#rpcSendPreparing=true;this.changed();
  try{
  if(!resolveActiveThread()){
   const selected=this.#draft;
   if(!this.#draftReady)throw Error(this.#draftError??'ACCOUNT_DRAFT_CAPABILITY_UNAVAILABLE: New-conversation routing is unavailable.');
   await this.#assertCreditPermission(selected,preparation.controller.signal);
   if(this.#disposed||!this.#enabled||this.#disabling||this.#profileError||resolveActiveThread()||this.#draft!==selected)throw Error('ACCOUNT_DRAFT_CHANGED: The draft selection changed. No first turn was sent.');
   this.#draftArmed=Date.now();return;
  }
  const id=resolveActiveThread()!,next=this.#nextSelections.get(id);this.#cancelQuotaWaiter(id);
  const selectedNow=()=>normalizeSelection(this.#nextSelections.get(id)?.connectionId??this.#info.selected[id],this.#info.connections);
  const selected=selectedNow();this.#selectionTarget={id:selected,conversationId:id};this.#preparation={phase:'native-history',elapsedMs:0};this.changed();
   const signal=preparation.controller.signal;
   const current=()=>!this.#disposed&&this.#enabled&&!this.#disabling&&!this.#profileError&&!signal.aborted&&resolveActiveThread()===id;
   let checkedQuota=false;
   if(this.#autoEnabled&&selected!=='host'&&this.usage.diagnostics(selected)?.phase==='ready'&&(this.usage.remaining(selected).fiveHour===0||this.usage.remaining(selected).weekly===0)&&(await this.#rpcObserver?.state(id))?.inProgress===false){
    const raw=await this.#sendQuota(selected,signal);checkedQuota=true;
    if(!current()||selectedNow()!==selected)throw Error('ACCOUNT_SEND_PREPARATION_CHANGED: The account changed during quota verification. No turn was sent.');
    if(quotaEligibility(raw)==='exhausted'){
     const cycle=new AccountContinuationCycle(this.#accountOrder(),selected);
     const nativeSettings=await this.#rpcObserver!.settings(id);let settings:Native={model:next?.model??nativeSettings.latestModel,effort:next?.model?'medium':nativeSettings.latestReasoningEffort};
     const continuing=()=>current()&&this.#autoEnabled;
     const result=await continueAfterQuota(cycle,{current:continuing,model:settings.model,available:c=>c==='host'||this.#info.connections.some(v=>v.id===c&&(v.email||v.api)),isApi:c=>this.#info.connections.some(v=>v.id===c&&!!v.api),quota:async c=>{const raw=await this.usage.observeRead(c,()=>this.#readUsage(c,signal));await this.#assertCreditPermission(c,signal,true);return raw;},prepare:async c=>{settings=await this.#prepareContinuation(id,c,settings,continuing);},resume:async()=>{},phase:()=>{},event:(stage,details)=>runtimeEvent('accounts','account.auto',stage,{...details,origin:'pre-send',taskSent:false})});
     if(result!=='continued')throw Error('ACCOUNT_AUTO_NO_QUOTA: No account in this traversal has verified available quota. The message was not sent.');
     this.#rpcCycles.set(id,{cycle,settings,prepared:true});
     if(next&&this.#nextSelections.get(id)===next)this.#nextSelections.delete(id);
     return;
    }
   }
   await this.#assertCreditPermission(selected,signal,checkedQuota);
   if(!current()||selectedNow()!==selected)throw Error('ACCOUNT_SEND_PREPARATION_CHANGED: Account preparation was cancelled. No turn was sent.');
   if(next){await this.#applyNextNative(id,next,current);return;}
   const result=await this.#call<Native>({action:'native.ensure',conversationId:id,connectionId:selected,preparationId:preparation.id});
   if(!current()||selectedNow()!==selected||result.ready!==true||result.threadId!==id||result.selected!==selected)throw Error('ACCOUNT_SEND_PREPARATION_CHANGED: The execution connection could not be verified for this conversation. No turn was sent.');
   this.#info.nativeRoutes??={};if(selected==='host'&&result.routed!==true)delete this.#info.nativeRoutes[id];else this.#info.nativeRoutes[id]=selected;
   this.#rpcRouteFaults.delete(id);
  }
  finally{this.#finishPreparation(preparation.id);this.#rpcSendPreparing=false;if(!this.#selecting)this.#selectionTarget=undefined;finish();this.changed();}
 }
 async #applyNextNative(id:string,next:NextSelection,current:()=>boolean=()=>!this.#disposed&&this.#enabled&&!this.#disabling&&!this.#profileError):Promise<void>{
  const unchanged=()=>current()&&this.#nextSelections.get(id)===next;
  if(!unchanged())throw Error('ACCOUNT_SEND_PREPARATION_CHANGED: The next selection changed. No turn was sent.');
  const api=this.#info.connections.find(c=>c.id===next.connectionId)?.api;
  if(next.model&&(!api||!(api.models??[api.model]).includes(next.model)))throw Error('ACCOUNT_API_MODELS: The next model is unavailable. No turn was sent.');
  await this.#rpcSelect(id,next.connectionId,next.model?{settings:{model:next.model,effort:'medium'},current:unchanged}:undefined);
  if(!unchanged())throw Error('ACCOUNT_SEND_PREPARATION_CHANGED: The next selection changed. No turn was sent.');
  if(!next.model&&this.#apiChoices.get(id)?.connectionId!==next.connectionId)this.#apiChoices.delete(id);
  this.#nextSelections.delete(id);
  this.changed();
 }
 async #rpcSelect(id:string,selected:string,continuation?:{settings:Native;current:()=>boolean}):Promise<void>{
  await this.#selectionDone;
  if(this.#disabling||!this.#enabled||this.#disposed)throw Error('ACCOUNT_DISABLE_PENDING: Account selection is unavailable while the plugin is stopping. No turn was sent.');
  let finish=()=>{};this.#selectionDone=new Promise<void>(resolve=>{finish=resolve;});
  this.#rpcRouteRevision.set(id,(this.#rpcRouteRevision.get(id)??0)+1);
  const preparation=this.#beginPreparation(id);
  this.#selecting=true;this.#selectionTarget={id:selected,conversationId:id};this.#progress=5;this.#preparation={phase:'queued',elapsedMs:0};this.changed();
  let ended=false,polling=false;
  const timer=setInterval(()=>{if(ended||polling)return;polling=true;void this.#call<Native>({action:'shared.status',conversationId:id}).then(p=>{if(!ended&&p.status==='preparing'){this.#progress=p.progress;this.#preparation={phase:p.phase,elapsedMs:p.elapsedMs,operationId:p.operationId};this.changed();}},()=>{}).finally(()=>{polling=false;});},700);
  try{
   const state=await this.#rpcObserver?.state(id,preparation.controller.signal);if(this.#disabling||preparation.controller.signal.aborted)throw Error('ACCOUNT_OBSERVATION_CANCELLED: Account selection ended before preparation. No turn was sent.');if(state?.inProgress!==false)throw Error('ACCOUNT_TURN_ACTIVE: The native turn must be confirmed idle before switching.');
    const action=this.#info.selected[id]===selected&&this.#info.nativeRoutes?.[id]===selected?'native.ensure':'native.prepare';
    const result=await this.#call<Native>({action,conversationId:id,connectionId:selected,preparationId:preparation.id});
   if(this.#disposed||this.#disabling||preparation.controller.signal.aborted||this.#profileError||result.ready!==true||result.threadId!==id||result.selected!==selected)throw Error('ACCOUNT_NATIVE_ROUTE_PROTOCOL: Native account preparation could not be confirmed. No turn was sent.');
   this.#info.selected[id]=selected;this.#info.nativeRoutes??={};if(selected==='host'&&result.routed!==true)delete this.#info.nativeRoutes[id];else this.#info.nativeRoutes[id]=selected;
   if(continuation?.current()){
    if(this.#info.connections.some(c=>c.id===selected&&c.api)){
     const choice={connectionId:selected,model:String(continuation.settings.model),effort:String(continuation.settings.effort)};
     await this.#rpcObserver!.setSettings(id,{model:choice.model,effort:choice.effort});
     this.#apiChoices.set(id,choice);
     if(this.#apiChoices.size>256)this.#apiChoices.delete(this.#apiChoices.keys().next().value!);
    }else this.#apiChoices.delete(id);
   }
   this.#rpcRouteFaults.delete(id);this.#progress=100;this.#preparation={phase:'ready',elapsedMs:0};this.usage.refresh([selected]);
   runtimeEvent('accounts','account.routing','prepared',{stage:'native-route-committed',accountOrdinal:this.#accountOrder().indexOf(selected)+1,tools:'native',history:'shared',taskSent:false});
  }catch(error){this.#progress=0;if(!preparation.controller.signal.aborted){const message=String(error);this.#rpcRouteFaults.set(id,message);this.#showNotice(message);}throw error;}
  finally{this.#finishPreparation(preparation.id);ended=true;clearInterval(timer);this.#selecting=false;this.#selectionTarget=undefined;this.#rpcRouteRevision.set(id,(this.#rpcRouteRevision.get(id)??0)+1);finish();this.changed();}
 }
 async #rpcRouteStatus(id:string){
  if(this.#selecting||this.#disabling||!this.#enabled)return;const generation=this.#rpcRouteRevision.get(id)??0;
  const value=await this.#call<Native>({action:'native.status',conversationId:id});
  if(this.#disposed||!this.#enabled||this.#selecting||this.#disabling||generation!==(this.#rpcRouteRevision.get(id)??0))return;
  this.#rpcRouteDiagnostics.set(id,{conversationId:id,connectionId:value.connectionId,routed:value.routed===true,ready:value.ready===true,observationRevision:generation,...(value.diagnostics?{relay:value.diagnostics}:{})});
  if(this.#rpcRouteDiagnostics.size>32)this.#rpcRouteDiagnostics.delete(this.#rpcRouteDiagnostics.keys().next().value!);
  const selected=value.connectionId;if(typeof selected!=='string'||value.ready!==true)throw Error('ACCOUNT_NATIVE_ROUTE_UNAVAILABLE: The prepared account connection is unavailable. Re-select the account before sending.');
  if(selected!=='host'&&!this.#info.connections.some(c=>c.id===selected))throw Error('ACCOUNT_NATIVE_ROUTE_IDENTITY: The prepared account is not in this owner session. No fallback is permitted.');
  this.#info.nativeRoutes??={};if(selected==='host'&&value.routed!==true)delete this.#info.nativeRoutes[id];else this.#info.nativeRoutes[id]=selected;
  if(value.quota)this.usage.observeCached(selected,value.quota);this.changed();return value;
 }
 async #prepareContinuation(id:string,connectionId:string,settings:Native,current:()=>boolean):Promise<Native>{
  const api=this.#info.connections.find(c=>c.id===connectionId)?.api;
  const next=api?apiContinuationSettings(settings,api):settings;
  if(!current())return next;
  await this.#rpcSelect(id,connectionId,{settings:next,current});
  return next;
 }
 async #rpcContinue(id:string,operation:"compact"|"turn"="turn"):Promise<void>{
  if(this.#rpcAutomatic.has(id)){this.#rpcPendingTerminal.add(id);return;}
  const selected=this.#info.nativeRoutes?.[id]??'host';
  const entry:ContinuationEntry=this.#rpcCycles.get(id)??{cycle:new AccountContinuationCycle(this.#accountOrder(),selected),settings:{}};entry.operation??=operation;this.#rpcCycles.set(id,entry);this.#rpcAutomatic.add(id);this.changed();
  const operationStart=performance.now();
  const current=()=>!this.#disposed&&this.#autoEnabled&&!this.#profileError&&this.#rpcCycles.get(id)===entry&&!entry.cycle.cancelled;
  try{
   await entry.settingsRead;
   if(!current())return;
   if(!entry.settings.model){const settings=await this.#rpcObserver!.settings(id);entry.settings={model:settings.latestModel,effort:settings.latestReasoningEffort};}
   const result=await continueAfterQuota(entry.cycle,{
    current,available:c=>c==='host'||this.#info.connections.some(v=>v.id===c&&(v.email||entry.operation==="turn"&&v.api)),
    isApi:c=>this.#info.connections.some(v=>v.id===c&&!!v.api),
    model:entry.settings.model,
    quota:async c=>{this.#selectionTarget={id:c,conversationId:id};this.#preparation={phase:'check-quota',elapsedMs:0};this.changed();const raw=await this.usage.observeRead(c,()=>this.#readUsage(c));if(current())await this.#assertCreditPermission(c,undefined,true);return raw;},
    prepare:async c=>{if(current())entry.settings=await this.#prepareContinuation(id,c,entry.settings,current);},
    resume:async target=>{if(current()){const state=await this.#rpcObserver?.state(id);if(state?.inProgress!==false)throw Error('ACCOUNT_AUTO_TURN_ACTIVE: Another native turn is active. No continuation was sent.');if(current()){
      const proof:NonNullable<ContinuationEntry['proof']>={target,operationStart,accepted:false};
      entry.proof=proof;
      if(entry.operation==="compact")await this.#rpcObserver!.compact(id);
      else await this.#rpcObserver!.start(id,continuationOperation(id,entry.settings,crypto.randomUUID()));
      proof.accepted=true;
    }}},
    phase:phase=>{this.#preparation={phase:phase==='checking'?'check-quota':phase==='preparing'?'native-transport':'continue-task',elapsedMs:0};this.changed();},
    event:(stage,details)=>runtimeEvent('accounts','account.auto',stage,{...details,operation:entry.operation,conversationId:id,executionMode:'native-relay'}),
   });
   if(result==='unavailable'&&current()){
    if(this.#waitForQuota(id,entry.cycle,entry.settings.model,()=>{if(current())void this.#rpcContinue(id,operation);}))return;
    entry.cycle.cancel();this.#showNotice('ACCOUNT_AUTO_NO_QUOTA: Every account in this traversal is exhausted, unavailable, or has unverified quota. No continuation was sent.');
   }
  }catch(error){delete entry.proof;entry.cycle.cancel();this.#showNotice(String(error));runtimeEvent('accounts','account.auto','failed',{stage:'continuation-terminal',operationStart,errorCode:accountErrorCode(error),executionMode:'native-relay',taskRetry:false});}
  finally{this.#rpcAutomatic.delete(id);if(!this.#selecting)this.#selectionTarget=undefined;this.changed();if(this.#rpcPendingTerminal.delete(id)&&current())void this.#rpcContinue(id);}
 }
 #identityChanged():void{
   this.#hostIdentityRevision++;
   this.usage.forgetCreditEvidence('host');
   window.dispatchEvent(new Event('code-codex:account-identity-changed'));
 }
 #rpcNotification(method:string,p:Native):void{
  if(this.#disposed)return;
  if(method==='account/updated'){this.#identityChanged();return;}
  if(method==='account/rateLimits/updated'){this.usage.observeNotification('host',p);const remaining=this.usage.remaining('host'),signature=JSON.stringify(remaining);if(signature!==this.#rpcQuotaSignature){this.#rpcQuotaSignature=signature;runtimeEvent('accounts','account.quota','observed',{stage:'native-rpc-notification',accountOrdinal:1,...remaining,taskSent:false});}return;}
  if(typeof p?.threadId!=='string')return;
  if((method==='item/started'||method==='item/completed')&&p.item?.type==='userMessage'&&typeof p.turnId==='string')this.#rpcUserTurns.set(p.threadId,p.turnId);
  if(method==='thread/compacted'||(method==='item/started'||method==='item/completed')&&p.item?.type==='contextCompaction'){
   if(typeof p.turnId==='string'){
    const compact=this.#rpcCompactTurns.get(p.threadId);
    if(method==='item/started')this.#rpcCompactTurns.set(p.threadId,{id:p.turnId,operationStart:performance.now(),completed:false});
    else if(compact&&compact.id===p.turnId)compact.completed=true;
   }
   runtimeEvent('accounts','account.native-compaction',method==='item/started'?'started':'completed',{conversationId:p.threadId,turnId:p.turnId,sourceMethod:method,requestReplayed:false});return;
  }
  if(method==='error'||method==='turn/completed'&&p.turn?.status==='failed'){
   const error=p.error??p.turn?.error,info=error?.codexErrorInfo;
   if((method==='turn/completed'||p.willRetry===false)&&p.threadId===resolveActiveThread()&&typeof error?.message==='string'&&accountFailureMessage(error.message,'send')!==error.message)this.#showNotice(error.message);
   const kind=typeof info==='string'?info:info&&typeof info==='object'?Object.keys(info)[0]:undefined;
   const known=['contextWindowExceeded','usageLimitExceeded','httpConnectionFailed','responseStreamConnectionFailed','responseStreamDisconnected','responseTooManyFailedAttempts','internalServerError','unauthorized','badRequest','sandboxError'];
   const status=info&&typeof info==='object'?Object.values(info).find(v=>v&&typeof v==='object'&&'httpStatusCode'in v) as Native|undefined:undefined;
   runtimeEvent('accounts','account.native-error','observed',{conversationId:p.threadId,turnId:p.turnId??p.turn?.id,sourceMethod:method,errorKind:kind&&known.includes(kind)?kind:'unclassified',httpStatus:typeof status?.httpStatusCode==='number'?status.httpStatusCode:undefined,officialWillRetry:typeof p.willRetry==='boolean'?p.willRetry:undefined,executionConnection:this.#info.nativeRoutes?.[p.threadId]??'host',taskReplayed:false,rawMessageLogged:false});
  }
  if(method==='thread/closed'){this.#rpcCompactTurns.delete(p.threadId);this.#rpcUserTurns.delete(p.threadId);}
  if(method==='thread/closed')runtimeEvent('accounts','account.native-lifecycle','closed',{conversationId:p.threadId,executionConnection:this.#info.nativeRoutes?.[p.threadId]??'host',taskReplayed:false});
  if(method!=='turn/started'&&method!=='turn/completed')return;
  const pending=this.#rpcCycles.get(p.threadId);
  if(method==='turn/started'){
   if(pending?.proof&&!pending.cycle.cancelled&&typeof p.turn?.id==='string')pending.proof.turn??=p.turn.id;
   this.#rpcActivity(p.threadId,true);
  }
  if(method==='turn/completed'&&terminal(p.turn?.status)){
   const key=p.threadId+':'+p.turn.id;
   if(this.#rpcTerminals.has(key))return;
   const compact=this.#rpcCompactTurns.get(p.threadId);
   const isCompact=compact&&compact.id===p.turn.id;
   const userTurn=this.#rpcUserTurns.get(p.threadId)===p.turn.id||(Array.isArray(p.turn.items)&&p.turn.items.some((item:Native)=>item.type==='userMessage'));
   const operation=isCompact&&!userTurn?'compact':'turn';
   if(isCompact&&!userTurn){
    const result=p.turn.status==='failed'?'failed':p.turn.status==='completed'&&compact.completed?'confirmed':'unconfirmed';
    runtimeEvent('accounts','account.native-compaction',result,{stage:'compact-terminal',operationStart:compact.operationStart});
   }
   this.#rpcCompactTurns.delete(p.threadId);this.#rpcUserTurns.delete(p.threadId);
   this.#rpcActivity(p.threadId,false);
   if(this.#info.nativeRouting){
    const route=this.#rpcRouteStatus(p.threadId).catch(()=>undefined);
    const proof=pending?.proof;
    if(proof&&proof.turn&&proof.turn===p.turn.id){
     delete pending.proof;
     void route.then(value=>{
      if(this.#disposed)return;
      const result=!proof.accepted||!value||p.turn.status!=='completed'?'unconfirmed':
       value.connectionId!==proof.target||operation!==pending.operation?'failed':
       proof.target!=='host'&&value.routed!==true?'contract-mismatch':
       value.routed===true&&!(typeof value.diagnostics?.requests==='number'&&value.diagnostics.requests>0)?'unconfirmed':'confirmed';
      runtimeEvent('accounts','account.auto',result,{stage:'continuation-terminal',operationStart:proof.operationStart});
     });
    }
    if(this.#autoEnabled&&!this.#disabling&&isQuotaExhausted(p.turn)){this.#rpcTerminals.add(key);if(this.#rpcTerminals.size>128)this.#rpcTerminals.delete(this.#rpcTerminals.values().next().value!);void this.#rpcContinue(p.threadId,operation);}
    else {this.#cancelQuotaWaiter(p.threadId);this.#rpcCycles.get(p.threadId)?.cycle.cancel();this.#rpcCycles.delete(p.threadId);}
   }else if(this.#autoEnabled&&isQuotaExhausted(p.turn))this.#showNotice('ACCOUNT_AUTO_EXECUTION_UNSUPPORTED: The native RPC execution service cannot switch to an independent account. No automatic continuation was sent.');
  }
 }
 diagnostics():Record<string,unknown>{return {mode:this.#rpcMode?'native-rpc':'legacy-manager',independentExecution:!this.#rpcMode||this.#info.nativeRouting===true,attachedManagers:this.#managed.size,observedNativeTurns:this.#rpcActive.size,preparedNativeRoutes:Object.keys(this.#info.nativeRoutes??{}).length,observationReady:!!this.#rpcObserver,enabled:this.#enabled,nativeRouteObservations:[...this.#rpcRouteDiagnostics.values()]};}
 #recordOutcome(id:string,result:OutcomeObservation):void{
  if(result.previousOutcome!=='unverified'){if(result.previousOutcome)this.#outcomes.delete(id);return;}
  const reason=/^[a-z-]{1,64}$/.test(result.outcomeReason??'')?result.outcomeReason!:'legacy-unverified';
  const turnId=/^[a-zA-Z0-9_:-]{1,128}$/.test(result.previousTurnId??'')?result.previousTurnId!:undefined;
  const key=(result.outcomeKey??turnId??reason).slice(0,256);
  if(this.#outcomes.get(id)?.key===key)return;
  const message=`ACCOUNT_PREVIOUS_OUTCOME: The previous execution ended without a verified terminal record. Review this conversation and project before continuing. reason=${reason}; conversationId=${id}${turnId?'; turnId='+turnId:''}. No previous request was replayed.`;
  this.#outcomes.set(id,{key,message});
  runtimeEvent('accounts','account.outcome','unverified',{conversationId:id,previousTurnId:turnId,reason,bytesRead:result.outcomeEvidence?.bytesRead,tailOffset:result.outcomeEvidence?.tailOffset,limitBytes:result.outcomeEvidence?.limitBytes,taskReplayed:false});
 }
 #showNotice(message:string):void{this.#lastNotice=message;this.notice(accountFailureMessage(message,'send'));}
 #clearError(b:Binding):void{if(b.error&&b.error===this.#lastNotice)this.#showNotice('');b.error=undefined;}
 #fail(b:Binding,error:unknown):void{b.error=error instanceof Error?error.message:String(error);this.#showNotice(b.error);this.changed();}
 changed():void{
  const signature=JSON.stringify([this.status(),this.#info.owner,this.#info.connections,this.usage.revision,this.#autoEnabled,this.#prewarmEnabled,this.#resumeEnabled,this.#quotaWaiters.size]);
  if(signature===this.#uiSignature)return;
  this.#uiSignature=signature;window.dispatchEvent(new Event(ACCOUNT_UI_CHANGED));
 }
 async dispose():Promise<void>{
  if(!this.canDisable())throw Error('ACCOUNT_TURN_ACTIVE: Finish or stop the active turns before disabling this plugin.');
  const current=await this.request<AccountsInfo>({action:'info'});if(current.owner.id===this.#info.owner.id)await this.#call({action:'release'});
  this.#disposed=true;this.#cancelQuotaWaiters();for(const p of this.#pendingPreparations.values())p.controller.abort();this.#usageReads.reset();this.usage.dispose();clearTimeout(this.#timer);for(const dispose of this.#disposers.reverse())dispose();this.#disposers=[];this.#bindings.clear();this.#outcomes.clear();this.#managed.clear();this.#rpcRouteDiagnostics.clear();this.#apiChoices.clear();this.#nextSelections.clear();this.changed();
 }
}
