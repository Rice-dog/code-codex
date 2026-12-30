import {ApiConnectionEditor} from './features/accounts/api-editor';
import {AccountList,accountListCss,type AccountCheckResult} from './features/accounts/account-list';
import {t,subscribeLanguage} from './i18n';
import {requestAccounts,accountRequestSnapshot} from './host/bridge/accounts';
import {ComposerAccountSelector} from './features/accounts/composer-selector';
import {NativeUsageBanner} from './features/accounts/native-usage-banner';
import {NativeAccountAdapter} from './features/accounts/native-adapter';
import {hostProfileQuotaRead} from './features/accounts/host-assets';
import {AccountUsageStore} from './features/accounts/quota';
import {ACCOUNT_ENABLED_KEY,ACCOUNT_AUTO_CONTINUE_KEY,ACCOUNT_AUTO_PREWARM_KEY,ACCOUNT_AUTO_RESUME_KEY,ACCOUNT_UI_CHANGED,type AccountsInfo} from './features/accounts/contracts';
import {runtimeEvent} from './runtime-events';
import {primaryStatusText} from './features/accounts/primary-status';
import {accountActionMessage,logAccountError} from './features/accounts/error-presentation';
import {accountErrorCode} from './features/accounts/stream-recovery';
import {connectAvatarColorWheel} from './features/accounts/avatar-color-wheel';
import type {PrimarySwitch} from './features/accounts/contracts';
import {accountAvatarEffectsCss,accountAvatarKey,accountInitial,HIDE_COMPOSER_EMAIL_KEY,paintAccountAvatar,readAccountAvatars,saveAccountAvatar,type AccountAvatar} from './features/accounts/appearance';

// Document ownership is independent of the market/file-tree panel's lifetime.
const key=Symbol.for('code-codex:multi-account-runtime:v1');
interface Session {selector?:ComposerAccountSelector;selectorRevision?:string;adapter?:NativeAccountAdapter;enabled:boolean;pending?:Promise<void>;error?:string|undefined;viewRevision?:string;generation?:number;}
const REVISION='account-native-routing-v35';
const SELECTOR_REVISION='account-composer-quota-sync-v20';
const session=():Session=>((window as unknown as Record<symbol,Session>)[key]??={enabled:localStorage.getItem(ACCOUNT_ENABLED_KEY)==='true'});
const emit=()=>window.dispatchEvent(new Event(ACCOUNT_UI_CHANGED));
const element=<K extends keyof HTMLElementTagNameMap>(tag:K,text?:string)=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=text;return node;};

export class MultiAccountPlugin {
 #abort:AbortController|undefined;
 #unsubscribe?:()=>void;
 #busy=false;
 #knownInfo:AccountsInfo|undefined;
 #panelQuota?:{owner:string;store:AccountUsageStore}|undefined;
 #primaryStartedAt:number|undefined;
 #primaryTimer:ReturnType<typeof setInterval>|undefined;
 #primaryPolling=false;
 #primaryPollEpoch=0;
 #primaryStatus:PrimarySwitch|null|undefined;
 #primaryOwner?:string;
 #primaryReadFailed=false;
 #list:AccountList|undefined;
 #usageBanner=new NativeUsageBanner();
 #avatarClose:(()=>void)|undefined;
 #avatarPosition:(()=>void)|undefined;
 #apiEditor:ApiConnectionEditor|undefined;
 #refreshing=false;
 #refreshJob:Promise<void>|undefined;
 #epoch=0;
 #refreshEpoch=0;
 #operation=0;
 #queryError:string|undefined;
 #panelResize:ResizeObserver|undefined;
 constructor(private readonly shadow:ShadowRoot,private readonly notice:(message:string)=>void){}
 #el<T extends HTMLElement=HTMLElement>(selector:string):T{return this.shadow.querySelector<T>(selector)!;}
 #error=(error:unknown)=>{const code=accountErrorCode(error);if(!this.#abort||code==='ACCOUNT_QUERY_STALE')return;logAccountError('settings-action',error);session().error=code;this.render();};
 #accountNotice=(message:string)=>{if(message)logAccountError('runtime-notice',message);session().error=message||undefined;emit();};
 #current(epoch:number,generation:number):boolean{return !!this.#abort&&!this.#abort.signal.aborted&&epoch===this.#epoch&&generation===(session().generation??0);}
 #check(epoch:number,generation:number):void{if(!this.#current(epoch,generation))throw Error('ACCOUNT_QUERY_STALE: The account query belongs to a retired controller or login session. No state was committed.');}
 start():void {
  if(this.#abort)return;
  const controller=this.#abort=new AbortController(),options={signal:controller.signal};
  this.#epoch++;session().generation=(session().generation??0)+1;
  this.#el('.accounts-enable').addEventListener('click',()=>void this.#toggle().catch(this.#error),options);
  this.#el('.accounts-settings-trigger').addEventListener('click',()=>this.open(),options);
  this.#el<HTMLInputElement>('.accounts-auto-continue')?.addEventListener('change',event=>{const enabled=(event.currentTarget as HTMLInputElement).checked;try{localStorage.setItem(ACCOUNT_AUTO_CONTINUE_KEY,String(enabled));session().adapter?.setAutoContinue(enabled);this.render();}catch(error){this.#error(error);}},options);
  this.#el<HTMLInputElement>('.accounts-auto-prewarm')?.addEventListener('change',event=>{const enabled=(event.currentTarget as HTMLInputElement).checked;try{localStorage.setItem(ACCOUNT_AUTO_PREWARM_KEY,String(enabled));session().adapter?.setAutoPrewarm(enabled);this.render();}catch(error){this.#error(error);}},options);
  this.#el<HTMLInputElement>('.accounts-auto-resume')?.addEventListener('change',event=>{const enabled=(event.currentTarget as HTMLInputElement).checked;try{localStorage.setItem(ACCOUNT_AUTO_RESUME_KEY,String(enabled));session().adapter?.setAutoResume(enabled);this.render();}catch(error){this.#error(error);}},options);
  this.#el<HTMLInputElement>('.accounts-follow-logout')?.addEventListener('change',()=>void this.#policy().catch(this.#error),options);
  this.#el<HTMLInputElement>('.accounts-hide-email')?.addEventListener('change',event=>{
   try{localStorage.setItem(HIDE_COMPOSER_EMAIL_KEY,String((event.currentTarget as HTMLInputElement).checked));emit();}catch(error){this.#error(error);}
  },options);
  this.#el('.accounts-primary-cancel')?.addEventListener('click',()=>void this.#cancelPrimary().catch(this.#error),options);
  this.#el('.accounts-close').addEventListener('click',()=>{this.close();this.#el('.accounts-settings-trigger').focus();},options);
  this.#el('.accounts-panel').addEventListener('toggle',()=>{if(!this.#el('.accounts-panel').matches(':popover-open')){this.#avatarClose?.();this.#panelQuota?.store.suspend(true);}},options);
  this.#el('.accounts-panel').addEventListener('keydown',event=>{if(event.key==='Escape'){event.stopPropagation();if(this.#avatarClose){this.#avatarClose();return;}this.close();this.#el('.accounts-settings-trigger').focus();}},options);
  this.#apiEditor=new ApiConnectionEditor(this.shadow,{
   loadKey:async id=>{const owner=(session().adapter?.info??this.#knownInfo)?.owner.id;if(!owner)throw Error('ACCOUNT_OWNER_CHANGED: Refresh the connection list before editing.');return requestAccounts<{apiKey:string}>({action:'api.editor',owner,connectionId:id});},
   fetchModels:async value=>{const owner=(session().adapter?.info??this.#knownInfo)?.owner.id;if(!owner)throw Error('ACCOUNT_OWNER_CHANGED: Refresh the connection list before fetching models.');return requestAccounts<{models:string[]}>({action:'api.catalog',owner,...value});}
  });
  this.#list=new AccountList(this.shadow,this.#el('.accounts-list'),async(action,id)=>{
   if(action==='avatar'){this.#editAvatar(id);return;}
   if(action==='verify'){
    try{return await this.#verify(id);}catch(error){logAccountError('verify-sign-in',error);throw error;}
   }
   try{if(action==='api.add'||action==='api.edit'){this.#editApi(action==='api.edit'?id:undefined);return;}return await (action==='add'?this.#add():this.#action(action,id));}catch(error){this.#error(error);if(action==='reconcile')throw error;}
  },ids=>this.#reorder(ids));
  const fence=(event:Event)=>{
   if(this.#primaryStartedAt===undefined&&this.#primary(session().adapter?.info??this.#knownInfo)?.state!=='pending')return;
   const target=event.target as Element;
   if(event.type==='click'&&!target?.closest?.('button[data-testid=send-button],button[aria-label="Send message"],button[aria-label="Send"],button[aria-label="发送消息"],button[aria-label="发送"]'))return;
   if(event instanceof KeyboardEvent&&(event.key!=='Enter'||event.shiftKey||event.isComposing||!target?.closest?.('[contenteditable=true],textarea')))return;
   if(event.type==='submit'&&!target?.querySelector?.('[contenteditable=true],textarea'))return;
   event.preventDefault();event.stopImmediatePropagation();this.notice('Wait for the primary account to finish switching before sending.');
  };
  for(const type of ['click','keydown','submit'])document.addEventListener(type,fence,{...options,capture:true});
  window.addEventListener(ACCOUNT_UI_CHANGED,()=>this.render(),options);
  // A same-version document may reuse this panel/controller. Native publication
  // must wake it directly; background renderer intervals can be suspended.
  window.addEventListener('code-codex:accounts-connected',()=>{
   const documentVersion=(window as unknown as Record<symbol,{version?:string}>)[Symbol.for('code-codex:document-connection-owner:v2')]?.version;
   const hostVersion=this.shadow.host?.tagName?.match(/^CODE-CODEX-V(\d+)-(\d+)-(\d+)(?:-B[0-9A-F]+)?$/)?.slice(1).join('.');
   // During a cross-version upgrade the old panel can still be connected briefly.
   // Only a panel belonging to the published document may eagerly bind it.
   if(hostVersion&&documentVersion&&hostVersion!==documentVersion)return;
   this.#epoch++;this.#refreshEpoch++;this.#refreshing=false;this.#refreshJob=undefined;
   this.#knownInfo=undefined;
   this.#releasePanelQuota();
   this.#queryError=undefined;
   const state=session();state.generation=(state.generation??0)+1;delete state.pending;
   if(state.enabled&&this.#primaryStartedAt===undefined)void this.#enable().catch(this.#error);
   else if(!state.enabled&&this.#el('.accounts-panel').matches(':popover-open'))void this.#refresh().catch(this.#error);
   this.render();
  },options);
  window.addEventListener('resize',()=>this.#position(),options);
  window.addEventListener('code-codex:account-session-ended',()=>{const state=session();state.generation=(state.generation??0)+1;delete state.pending;state.adapter?.endSession();state.selector?.dispose();delete state.selector;delete state.adapter;state.error=undefined;this.#knownInfo=undefined;this.#releasePanelQuota();this.#queryError=undefined;this.render();},options);
  window.addEventListener('code-codex:account-session-error',event=>this.#error((event as CustomEvent).detail),options);
  window.addEventListener('code-codex:account-identity-changed',()=>{if(this.#primaryStartedAt===undefined)void this.#refresh(true).catch(this.#error);},options);
  window.addEventListener('online',()=>{if(this.#queryError&&this.#primaryStartedAt===undefined)void this.#refresh().catch(this.#error);},options);
  this.#unsubscribe=subscribeLanguage(()=>this.render());
  this.#installStyles();
  if(typeof ResizeObserver==='function'){this.#panelResize=new ResizeObserver(()=>this.#position());this.#panelResize.observe(this.#el('.accounts-panel'));}
  if(session().enabled)void this.#enable().catch(this.#error);
  this.render();

 }
 #editAvatar(id:string):void {
  const info=session().adapter?.info??this.#knownInfo;
  if(!info)return;
  const primary=id==='host',connection=info.connections.find(account=>account.id===id);
  if(!primary&&!connection)return;
  const findAnchor=()=>[...this.shadow.querySelectorAll<HTMLButtonElement>('button[data-account-action=avatar]')].find(button=>button.dataset.connection===id);
  let anchor=findAnchor();
  if(!anchor)return;
  if(anchor.getAttribute('aria-expanded')==='true'){this.#avatarClose?.();return;}
  this.#avatarClose?.();
  const email=primary?info.owner.label:connection?.email, label=email??connection?.label??'';
  const key=accountAvatarKey(id,email),avatar={...readAccountAvatars()[key]};
  const form=this.#el('.accounts-avatar-editor');
  const scroll=this.#el('.accounts-panel .particle-settings-scroll');
  const initial=form.querySelector<HTMLInputElement>('[name=initial]')!;
  const colorButtons=[...form.querySelectorAll<HTMLButtonElement>('[data-avatar-color]')];
  const anchorStyle=getComputedStyle(anchor);
  const defaults={ink:anchorStyle.color,fill:anchorStyle.backgroundColor,rim:anchorStyle.getPropertyValue('--account-avatar-default-rim').trim()};
  const breathe=form.querySelector<HTMLInputElement>('[name=breathe]')!;
  const rainbow=form.querySelector<HTMLInputElement>('[name=rainbow]')!;
  let color:keyof typeof defaults='ink';
  initial.value=avatar.initial??'';
  initial.placeholder=accountInitial(label);
  breathe.checked=avatar.breathe===true;
  rainbow.checked=avatar.rainbow===true;
  form.setAttribute('aria-label',t('accounts.avatarEdit'));
  const paint=()=>{
   if(anchor)paintAccountAvatar(anchor,label,primary,avatar);
   for(const button of colorButtons){
    const field=button.dataset.avatarColor as keyof typeof defaults;
    const fallback=field==='rim'&&!defaults.rim?(avatar.breathe?'#7389c4':'transparent'):defaults[field];
    button.style.setProperty('--field-color',avatar[field]??fallback);
    button.setAttribute('aria-pressed',String(field===color));
   }
  };
  const listeners=new AbortController(),options={signal:listeners.signal};
  form.querySelector('.accounts-avatar-wheel')!.setAttribute('aria-label',t('accounts.avatarColorWheel'));
  form.querySelector('[name=brightness]')!.setAttribute('aria-label',t('accounts.avatarBrightness'));
  const close=(focus=true)=>{
   listeners.abort();
   this.#avatarClose=undefined;this.#avatarPosition=undefined;
   form.hidePopover();
   const current=findAnchor();
   if(current){
    current.setAttribute('aria-expanded','false');
    if(focus)current.focus({preventScroll:true});
   }
  };
  const apply=<K extends keyof AccountAvatar>(field:K,value:AccountAvatar[K])=>{
   if(avatar[field]===value)return;
   const current=session().adapter?.info??this.#knownInfo;
   if(current?.owner.id!==info.owner.id||(!primary&&!current.connections.some(account=>account.id===id&&accountAvatarKey(id,account.email)===key))){close(false);return;}
   const next={...avatar,[field]:value};
   try{
    saveAccountAvatar(key,next);
    avatar[field]=value;
    paint();
    session().selector?.requestUpdate();
   }catch(error){this.#error(error);}
  };
  const selectWheelColor=connectAvatarColorWheel(form,value=>apply(color,value),listeners.signal);
  this.#avatarClose=()=>close();
  const position=()=>{
   const current=findAnchor();
   if(!current){close(false);return;}
   if(current!==anchor){anchor=current;anchor.setAttribute('aria-expanded','true');paint();}
   const a=current.getBoundingClientRect(),bounds=scroll.getBoundingClientRect();
   if(a.bottom<=bounds.top||a.top>=bounds.bottom){close(false);return;}
   const box=form.getBoundingClientRect();
   const left=a.right+8+box.width<=innerWidth-12?a.right+8:a.left-8-box.width;
   form.style.left=Math.max(12,Math.min(innerWidth-box.width-12,left))+'px';
   form.style.top=Math.max(12,Math.min(innerHeight-box.height-12,a.top-6))+'px';
  };
  this.#avatarPosition=position;
  form.addEventListener('input',event=>{
   const field=event.target as HTMLInputElement;
   if(field===initial){
    if((event as InputEvent).isComposing)return;
    const value=[...initial.value.trim()][0]??'';
    initial.value=value;
    apply('initial',value);
   }else if(field===breathe)apply('breathe',breathe.checked);
   else if(field===rainbow)apply('rainbow',rainbow.checked);
  },options);
  form.addEventListener('click',event=>{
   const button=(event.target as Element).closest<HTMLButtonElement>('button[data-avatar-color]');
   if(!button)return;
   color=button.dataset.avatarColor as keyof typeof defaults;
   paint();
   selectWheelColor(button);
  },options);
  form.addEventListener('keydown',event=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();close();}},options);
  scroll.addEventListener('scroll',position,options);
  document.addEventListener('pointerdown',event=>{
   if(!event.composedPath().includes(form)&&(!anchor||!event.composedPath().includes(anchor)))close(false);
  },{...options,capture:true});
  paint();
  anchor.setAttribute('aria-expanded','true');
  form.showPopover();position();
  if(form.matches(':popover-open')){
   selectWheelColor(form.querySelector('[data-avatar-color=ink]')!);
   initial.focus({preventScroll:true});initial.select();
  }
 }
 async #enable(known?:AccountsInfo):Promise<void>{
  const state=session(),epoch=this.#epoch,generation=state.generation??0;
  if(state.pending)return state.pending;
  const pending=(async()=>{
   const info=known??await requestAccounts<AccountsInfo>({action:'info'});this.#check(epoch,generation);
   const status=state.adapter?.status();
   if(state.adapter&&state.viewRevision===REVISION&&state.adapter.info.owner.id===info.owner.id&&status?.active&&status.supported){
    state.adapter.setEnabled(true);state.adapter.updateInfo(info);
    // A running turn belongs to the retained adapter. Only preparation owns the composer.
    if(!state.selector||state.selectorRevision!==SELECTOR_REVISION&&!status.preparing){state.selector?.dispose();state.selector=new ComposerAccountSelector(state.adapter,this.#accountNotice);state.selectorRevision=SELECTOR_REVISION;}
    return;
   }
   // Hot upgrades retain document ownership. Retire only an idle old adapter;
   // disposal refuses an active independent turn and never changes GUI login.
   if(state.adapter){if(state.adapter.info.owner.id!==info.owner.id||!status?.active||!status.supported)state.adapter.endSession();else await state.adapter.dispose();this.#check(epoch,generation);state.selector?.dispose();delete state.selector;delete state.adapter;}
   const adapter=new NativeAccountAdapter(accountRequestSnapshot(),info,this.#accountNotice);
   try{await adapter.start();this.#check(epoch,generation);state.adapter=adapter;state.selector=new ComposerAccountSelector(adapter,this.#accountNotice);state.selectorRevision=SELECTOR_REVISION;state.viewRevision=REVISION;state.error=undefined;this.#queryError=undefined;}
   catch(error){adapter.endSession();throw error;}
  })();
  state.pending=pending;
  try{await pending;}finally{if(state.pending===pending)delete state.pending;this.render();}
 }
 async #toggle():Promise<void>{
  if(this.#busy)return;this.#busy=true;this.render();
  const epoch=this.#epoch,generation=session().generation??0;
  try{
   const state=session();state.error=undefined;
   if(state.enabled){await state.adapter?.useOfficialIdentity();this.#check(epoch,generation);state.adapter?.setEnabled(false);state.selector?.dispose();delete state.selector;state.enabled=false;localStorage.setItem(ACCOUNT_ENABLED_KEY,'false');}
    else{
    try{await this.#enable();}
    catch(error){
     this.#check(epoch,generation);
     if(accountErrorCode(error)!=='ACCOUNT_HOST_TIMEOUT')throw error;
     // Remember intent only. Reopening settings retries the authenticated read.
     this.#error(error);
    }
    state.enabled=true;localStorage.setItem(ACCOUNT_ENABLED_KEY,'true');
   }
  }finally{this.#busy=false;this.render();}
 }
 async #refresh(fresh=false):Promise<void>{
  const prior=this.#refreshJob;
  if(prior){if(!fresh)return prior;await prior.catch(()=>{});if(!this.#abort)throw Error('ACCOUNT_QUERY_STALE: The account panel ended before refresh.');return this.#refresh();}
  const job=this.#readInfo();this.#refreshJob=job;
  try{await job;}finally{if(this.#refreshJob===job)this.#refreshJob=undefined;}
 }
 async #readInfo():Promise<void>{
  if(this.#refreshing)return;this.#refreshing=true;const epoch=this.#epoch,generation=session().generation??0,operationId=++this.#operation,started=performance.now(),refreshEpoch=++this.#refreshEpoch;
  try{const state=session(),info=await requestAccounts<AccountsInfo>({action:'info'});this.#check(epoch,generation);
   const usage=state.enabled?state.adapter?.usage:this.#panelQuota?.store;
   if(info.verifiedLogin)usage?.invalidate(info.verifiedLogin);
   this.#knownInfo=info;
   if(state.adapter&&state.adapter.info.owner.id!==info.owner.id){state.adapter.endSession();state.selector?.dispose();delete state.adapter;delete state.selector;}
   if(!state.enabled)state.adapter?.updateInfo(info);
   if(state.enabled){const status=state.adapter?.status();if(!state.selector||!state.adapter||!status?.supported||!status.active||(state.viewRevision!==REVISION?!status.busy:state.selectorRevision!==SELECTOR_REVISION)&&!status.preparing)await this.#enable(info);else state.adapter.updateInfo(info);}
   this.#check(epoch,generation);if(state.error==='ACCOUNT_HOST_TIMEOUT'||(this.#queryError&&state.error===this.#queryError))state.error=undefined;this.#queryError=undefined;
   runtimeEvent('accounts','account.query','confirmed',{operationId,stage:'info',durationMs:Math.round(performance.now()-started),taskSent:false});this.render();
  }catch(error){if(this.#current(epoch,generation)){this.#queryError=error instanceof Error?error.message:String(error);runtimeEvent('accounts','account.query','failed',{operationId,stage:'info',durationMs:Math.round(performance.now()-started),error:String(error),taskSent:false});}throw error;}
  finally{if(refreshEpoch===this.#refreshEpoch)this.#refreshing=false;}
 }
 #releasePanelQuota():void{
  this.#panelQuota?.store.dispose();
  this.#panelQuota=undefined;
 }
 #readOnlyQuota(info:AccountsInfo):AccountUsageStore{
  const owner=info.owner.id;
  if(this.#panelQuota?.owner===owner)return this.#panelQuota.store;
  this.#releasePanelQuota();
  const request=accountRequestSnapshot();
  const current=()=>this.#panelQuota?.owner===owner&&this.#knownInfo?.owner.id===owner;
  const read=async(id:string)=>{
   if(id!=='host')return request({action:'usage',owner,connectionId:id});
   const before=await request<AccountsInfo>({action:'info'});
   if(!current()||before.owner.id!==owner)throw Error('ACCOUNT_USAGE_OWNER: The host login changed before quota could be read.');
   const result=await hostProfileQuotaRead(before.profile.shared);
   const after=await request<AccountsInfo>({action:'info'});
   if(!current()||after.owner.id!==owner)throw Error('ACCOUNT_USAGE_OWNER: The account session changed while quota was being read.');
   return result;
  };
  const store=new AccountUsageStore(read,()=>this.render(),Date.now,(id,outcome,details)=>{
   const index=this.#knownInfo?.connections.findIndex(connection=>connection.id===id)??-1;
   runtimeEvent('accounts','account.quota',outcome,{...details,mode:'settings-read-only',accountOrdinal:id==='host'?1:index<0?null:index+2,taskSent:false});
  });
  this.#panelQuota={owner,store};
  return store;
 }
 async #add():Promise<void>{
  if(this.#busy)return;this.#busy=true;this.render();
  let id:string;
  const epoch=this.#epoch,generation=session().generation??0;
  try{session().enabled=true;localStorage.setItem(ACCOUNT_ENABLED_KEY,'true');await this.#enable();this.#check(epoch,generation);const result=await requestAccounts<{id:string}>({action:'add',owner:session().adapter!.info.owner.id,label:t('accounts.add')});this.#check(epoch,generation);id=result.id;await this.#refresh(true);this.#check(epoch,generation);}
  finally{this.#busy=false;this.render();}
  await this.#action('login',id);
 }
 #editApi(id?:string):void{
  if(this.#busy)return;const info=session().adapter?.info??this.#knownInfo;if(!info)return;
  const epoch=this.#epoch,generation=session().generation??0;
  const connection=id?info.connections.find(c=>c.id===id):undefined;
  this.#apiEditor?.open(connection,async value=>{
   this.#check(epoch,generation);this.#busy=true;this.render();
   try{await requestAccounts({action:id?'api.update':'api.add',owner:info.owner.id,...(id?{connectionId:id}:{}),...value});this.#check(epoch,generation);await this.#refresh(true);}finally{this.#busy=false;this.render();}
  });
 }
 async #policy():Promise<void>{
  const toggle=this.#el<HTMLInputElement>('.accounts-follow-logout'),info=session().adapter?.info??this.#knownInfo;if(!info)return;
  const value=toggle.checked;this.#busy=true;this.render();
  try{await requestAccounts({action:'session.policy',owner:info.owner.id,followLogout:value});info.followLogout=value;await this.#refresh(true);}finally{this.#busy=false;this.render();}
 }
 async #readPrimary():Promise<void>{
  const info=session().adapter?.info??this.#knownInfo;if(!info||this.#primaryPolling||!this.#abort)return;
  const epoch=this.#epoch,generation=session().generation??0,pollEpoch=this.#primaryPollEpoch;this.#primaryPolling=true;
  const legacy=this.#primaryStartedAt===undefined&&(this.#primaryStatus??info.primarySwitch)?.stage?.startsWith('authorization-');
  try{
   const value=await requestAccounts<PrimarySwitch|null>({action:legacy?'primary.status':'primary.progress',owner:info.owner.id});
   this.#check(epoch,generation);
   if(pollEpoch!==this.#primaryPollEpoch||(session().adapter?.info??this.#knownInfo)?.owner.id!==info.owner.id)return;
   if(value!==null&&(!value||!['pending','completed','cancelled','mismatch','failed','interrupted'].includes(value.state)))throw Error('ACCOUNT_PRIMARY_STATUS_PROTOCOL: The primary-account status response is invalid.');
   if(this.#primaryStartedAt!==undefined&&value?.state!=='pending')return;
   this.#primaryStatus=value;
   this.#primaryOwner=info.owner.id;
   this.#primaryReadFailed=false;
   if(legacy&&info.primarySwitch?.state!==value?.state){info.primarySwitch=value;session().adapter?.updateInfo(info);}
  }
  catch(error){
   if(this.#current(epoch,generation)&&pollEpoch===this.#primaryPollEpoch&&!this.#primaryReadFailed){
    this.#primaryReadFailed=true;
    logAccountError('primary-status-read',error);
   }
  }
  finally{if(pollEpoch===this.#primaryPollEpoch){this.#primaryPolling=false;if(this.#current(epoch,generation))this.render();}}
 }
 #watchPrimary(watch:boolean):void{
  if(watch&&!this.#primaryTimer){this.#primaryTimer=setInterval(()=>{if(this.#primaryStartedAt!==undefined)this.#renderPrimaryElapsed();void this.#readPrimary();},1000);}
  else if(!watch&&this.#primaryTimer){clearInterval(this.#primaryTimer);this.#primaryTimer=undefined;this.#primaryPollEpoch++;this.#primaryPolling=false;}
 }
 async #cancelPrimary():Promise<void>{const info=session().adapter?.info??this.#knownInfo;if(!info||this.#busy)return;this.#busy=true;this.render();try{await requestAccounts({action:'primary.cancel',owner:info.owner.id});this.#watchPrimary(false);this.#primaryStatus=undefined;await this.#readPrimary();await this.#refresh(true);}finally{this.#busy=false;this.render();}}
 async #reorder(connectionIds:string[]):Promise<void>{
  const info=session().adapter?.info??this.#knownInfo;if(!info||this.#busy)throw Error('ACCOUNT_QUERY_BUSY: Wait for the account action before reordering.');
  const epoch=this.#epoch,generation=session().generation??0;this.#busy=true;
  try{await requestAccounts({action:'connections.reorder',owner:info.owner.id,connectionIds});this.#check(epoch,generation);await this.#refresh(true);}
  catch(error){this.#error(error);throw error;}finally{this.#busy=false;this.render();}
 }
 async #verify(id:string):Promise<AccountCheckResult>{
  const state=session(),epoch=this.#epoch,generation=state.generation??0,adapter=state.adapter,info=adapter?.info??this.#knownInfo;
  if(this.#busy||state.pending)throw Error('ACCOUNT_QUERY_BUSY: Wait for the pending account action.');
  if(!info)throw Error('ACCOUNT_CONNECTION: Connected account information is unavailable.');
  let signedIn:boolean;
  const connection=info.connections.find(value=>value.id===id);
  let changed=false;
  try{
   const result=await requestAccounts<{signedIn:boolean;email?:string|null;plan?:string|null}>({action:'verify',owner:info.owner.id,connectionId:id});
   if(typeof result.signedIn!=='boolean')throw Error('ACCOUNT_QUERY_PROTOCOL: The sign-in result is unavailable.');
   signedIn=result.signedIn;
   changed=!!connection&&(!signedIn||!connection.email||connection.reauthorizationRequired===true||
    result.email!=null&&result.email!==connection.email||result.plan!==undefined&&result.plan!==connection.plan);
  }catch(error){
   const code=accountErrorCode(error);
   if(id!=='host'&&code==='ACCOUNT_AUTH_REQUIRED'&&this.#current(epoch,generation))void this.#refresh(true).catch(error=>logAccountError('verify-account-list-refresh',error));
   if(id!=='host'||code!=='ACCOUNT_SIGN_IN')throw error;
   signedIn=false;
  }
  this.#check(epoch,generation);
  if(session().adapter!==adapter)throw Error('ACCOUNT_QUERY_STALE: The queried account runtime was replaced.');
  const usage=state.enabled?adapter?.usage:this.#panelQuota?.store;
  if(signedIn){usage?.invalidate(id);usage?.refresh([id]);}
  if(changed)void this.#refresh(true).catch(error=>logAccountError('verify-account-list-refresh',error));
  return signedIn?'signedIn':'signedOut';
 }
 async #action(action:string,id:string):Promise<AccountCheckResult|void>{
  if(this.#busy)throw Error('ACCOUNT_QUERY_BUSY: Wait for the pending account action.');this.#busy=true;session().error=undefined;if(action!=='primary.start')this.#primaryStatus=undefined;this.render();
  const epoch=this.#epoch,generation=session().generation??0,adapter=session().adapter,info=adapter?.info??this.#knownInfo;
  if(!info){this.#busy=false;throw Error('ACCOUNT_CONNECTION: Connected account information is unavailable.');}
  const check=()=>{this.#check(epoch,generation);if(session().adapter!==adapter)throw Error('ACCOUNT_QUERY_STALE: The queried account runtime was replaced.');};
  try{let feedback:AccountCheckResult|undefined;
   if(action==='primary.start'){
    check();
    // Cached turn activity can outlive a response. The native handoff owns
    // the authoritative idle check across both official and plugin tasks.
    if(adapter?.primaryPreparationPending?.())
      throw Error('ACCOUNT_PRIMARY_PREPARING: An account change or a send is still being prepared. No sign-in change was attempted.');
    this.#watchPrimary(false);
    const operationStart=this.#primaryStartedAt=performance.now();
    this.#primaryOwner=info.owner.id;
    this.#primaryStatus=undefined;
    this.#primaryReadFailed=false;
    this.render();
    const target=info.connections.find(c=>c.id===id)?.email;
    let result:{completed?:boolean;pending?:boolean;targetEmail?:string};
    try{result=await requestAccounts({action:'primary.promote',owner:info.owner.id,connectionId:id});}
    catch(error){
      const code=accountErrorCode(error);
      if(!['ACCOUNT_PRIMARY_OUTCOME_UNKNOWN','ACCOUNT_QUERY_STALE','ACCOUNT_DISCONNECTED','ACCOUNT_STALE_SESSION','ACCOUNT_OWNER_CHANGED','ACCOUNT_STREAM_UNCLASSIFIED'].includes(code)){
       runtimeEvent('accounts','account.primary-result',/BUSY|CANCEL/.test(code)?'cancelled':'failed',{stage:'identity-readback',operationStart});
       throw error;
      }
      const progress=await requestAccounts<PrimarySwitch|null>({action:'primary.progress',owner:info.owner.id}).catch(()=>null);
      if(target&&progress?.state==='completed'&&progress.targetEmail===target&&this.#isCurrentPrimaryProgress(progress)){
       result={completed:true,targetEmail:target};
      }else{
       // An interrupted receipt can outlive the old Bridge. Verify the current
       // identity without replaying the login, using that read to update the list.
       const refreshed=await this.#refresh(true).then(()=>true,()=>false);
       const observed=refreshed?this.#knownInfo:undefined;
       if(!observed||!target||observed.owner.id===info.owner.id||observed.owner.label.toLowerCase()!==target.toLowerCase()){
        runtimeEvent('accounts','account.primary-result','unconfirmed',{stage:'identity-readback',operationStart});throw error;
       }
       this.#primaryStartedAt=undefined;
       this.#primaryStatus={state:'completed',targetEmail:target};
       logAccountError('primary-promote-reconciled',error);
       runtimeEvent('accounts','account.primary-result','confirmed',{stage:'identity-readback',operationStart});
       return;
      }
      logAccountError('primary-promote-reconciled',error);
    }
    if(result.completed){
     this.#primaryStartedAt=undefined;
     const email=result.targetEmail??target;
     this.#primaryStatus=email?{state:'completed',targetEmail:email}:{state:'completed'};
     this.render();
    }
    if(result.pending){this.#primaryStartedAt=undefined;await this.#readPrimary();return;}
    const refreshed=await this.#refresh(true).then(()=>true,()=>false);
    if(!result.completed||!target){
     runtimeEvent('accounts','account.primary-result','contract-mismatch',{stage:'identity-readback',operationStart});
    }else{
     const current=this.#knownInfo?.owner;
     const matched=current&&current.id!==info.owner.id&&current.label.toLowerCase()===target.toLowerCase();
     runtimeEvent('accounts','account.primary-result',!refreshed?'unconfirmed':matched?'confirmed':'failed',{stage:'identity-readback',operationStart});
    }
    return;
   }
   if(action==='reconcile'){if(adapter)feedback=await adapter.reconcile(id);else{await requestAccounts({action:'reconcile',owner:info.owner.id,connectionId:id});feedback='idle';}}
   else await requestAccounts({action,owner:info.owner.id,connectionId:id});
   check();
   const usage=session().enabled?adapter?.usage:this.#panelQuota?.store;
   if(action==='login'||action==='remove')usage?.forgetCreditEvidence(id);
   if(action==='remove')usage?.invalidate(id);
   await this.#refresh(true);check();return feedback;
  }
  catch(error){if(action==='primary.start')this.#primaryStatus=undefined;if(String(error).includes('ACCOUNT_AUTH_REQUIRED'))await this.#refresh().catch(()=>{});throw error;}
  finally{if(action==='primary.start')this.#primaryStartedAt=undefined;this.#busy=false;this.render();}
 }
 #isCurrentPrimaryProgress(value:PrimarySwitch):boolean{
  return !!value.operationId&&value.operationId===this.#primaryStatus?.operationId;
 }
 #primary(info:AccountsInfo|undefined){
  const displayed=this.#primaryStatus?.state==='completed'||this.#primaryOwner===info?.owner.id?this.#primaryStatus:undefined;
  return displayed===undefined?info?.primarySwitch:displayed;
 }
 #renderPrimaryElapsed(elapsedMs?:number):void{
  const elapsed=this.#primaryStartedAt===undefined?elapsedMs:performance.now()-this.#primaryStartedAt;
  const node=this.#el('.accounts-elapsed'),value=elapsed===undefined?'':t('accounts.primaryElapsed',{seconds:String(Math.max(0,Math.floor(elapsed/1000)))});
  if(node.textContent!==value)node.textContent=value;
 }
 render():void{
  if(!this.#abort)return;
  const state=session(),adapter=state.adapter,info=adapter?.info??this.#knownInfo,ready=state.enabled&&!!state.selector&&!!adapter?.status().active&&!!adapter.status().supported;
  this.#usageBanner.setEnabled(ready);
  const text=(selector:string,value:string)=>{const node=this.#el(selector);if(node.textContent!==value)node.textContent=value;};
  const button=this.#el<HTMLButtonElement>('.accounts-enable'),caption=t(state.enabled?'accounts.disable':'accounts.enable');if(button.textContent!==caption)button.textContent=caption;const pressed=String(state.enabled);if(button.getAttribute('aria-pressed')!==pressed)button.setAttribute('aria-pressed',pressed);if(button.disabled!==(this.#busy||!!state.pending))button.disabled=this.#busy||!!state.pending;
  text('.accounts-status',state.enabled?(ready?t('accounts.enabled'):state.error?'Unavailable':t('accounts.connecting')):t('accounts.disabled'));
  text('[data-tool-plugin="code-codex.multi-account"] h4',t('plugin.name.multi-account'));
  const auto=adapter?.autoStatus(),toggle=this.#el<HTMLInputElement>('.accounts-auto-continue'),prewarm=this.#el<HTMLInputElement>('.accounts-auto-prewarm'),resume=this.#el<HTMLInputElement>('.accounts-auto-resume');
  if(toggle){toggle.checked=localStorage.getItem(ACCOUNT_AUTO_CONTINUE_KEY)==='true';toggle.disabled=!state.enabled||!!state.pending||!adapter;}
  if(prewarm){prewarm.checked=localStorage.getItem(ACCOUNT_AUTO_PREWARM_KEY)==='true';prewarm.disabled=!state.enabled||!!state.pending||typeof adapter?.setAutoPrewarm!=='function';}
  if(resume){resume.checked=localStorage.getItem(ACCOUNT_AUTO_RESUME_KEY)==='true';resume.disabled=!toggle.checked||!state.enabled||!!state.pending||typeof adapter?.setAutoResume!=='function';}
  const follow=this.#el<HTMLInputElement>('.accounts-follow-logout');if(follow){const checked=info?.followLogout!==false,disabled=this.#busy||!!state.pending||!info;if(follow.checked!==checked)follow.checked=checked;if(follow.disabled!==disabled)follow.disabled=disabled;}
  const hideEmail=this.#el<HTMLInputElement>('.accounts-hide-email');if(hideEmail)hideEmail.checked=localStorage.getItem(HIDE_COMPOSER_EMAIL_KEY)==='true';
  const starting=this.#primaryStartedAt!==undefined;
  const primary=this.#primary(info),waiting=primary?.state==='pending';
  const displayed=primary===this.#primaryStatus?primary:undefined;
  const cancel=this.#el<HTMLButtonElement>('.accounts-primary-cancel');
  cancel.hidden=starting||!(waiting||primary?.state==='interrupted'&&primary.authorizationRequested);
  cancel.disabled=this.#busy;
  const primaryText=starting?primaryStatusText(waiting?primary:{state:'pending'}):primaryStatusText(waiting?primary:displayed);
  const notice=state.error??adapter?.status().recoveryNotice;
  const message=primaryText||(notice?accountActionMessage(notice):state.pending?t('accounts.connecting'):auto?t(auto==='checking'?'accounts.autoChecking':auto==='preparing'?'accounts.autoPreparing':auto==='waiting'?'accounts.autoWaiting':'accounts.autoContinuing'):'');
  text('.accounts-message',message);
  this.#renderPrimaryElapsed(waiting?primary.elapsedMs:undefined);
  this.#el('.accounts-feedback').hidden=!message;
  const open=this.#el('.accounts-panel').matches(':popover-open');
  if(state.enabled||this.#panelQuota&&this.#panelQuota.owner!==this.#knownInfo?.owner.id)this.#releasePanelQuota();
  const preview=!state.enabled&&open&&this.#knownInfo?this.#readOnlyQuota(this.#knownInfo):this.#panelQuota?.store;
  preview?.suspend(!open||starting||waiting||!!state.pending);
  const usage=ready?adapter?.usage:preview;
  this.#watchPrimary(open&&(starting||waiting));
  if(open)this.#list?.render(info,this.#busy||!!state.pending||waiting,usage??adapter?.usage);
  if(open&&info&&!starting&&!waiting&&!state.pending)usage?.refresh(['host',...info.connections.filter(c=>c.email&&!c.reauthorizationRequired).map(c=>c.id)]);
  if(open)this.#position();
 }
 open():void{
  const panel=this.#el('.accounts-panel');if(panel.matches(':popover-open')){this.close();return;}
  for(const other of this.shadow.querySelectorAll<HTMLElement>('.particle-settings-panel'))if(other!==panel&&other.matches(':popover-open'))other.hidePopover();
  panel.showPopover();this.render();this.#position();
  this.#el('.accounts-settings-trigger').setAttribute('aria-expanded','true');this.#el('.accounts-close').focus();
  if(this.#primaryStartedAt===undefined)void this.#refresh().catch(this.#error);
 }
 #position():void{
  const panel=this.#el('.accounts-panel');if(!panel.matches(':popover-open'))return;
  const anchor=this.#el('.accounts-settings-trigger').getBoundingClientRect(),box=panel.getBoundingClientRect();
  panel.style.left=Math.max(12,Math.min(innerWidth-box.width-12,anchor.right+12))+'px';
  const height=panel.getBoundingClientRect().height;
  panel.style.top=Math.max(12,Math.min(innerHeight-height-12,anchor.top))+'px';
  this.#avatarPosition?.();
 }
 close():void{this.#avatarClose?.();if(this.#primaryStatus?.state!=='pending')this.#primaryStatus=undefined;this.#watchPrimary(false);this.#panelQuota?.store.suspend(true);this.#list?.close();const panel=this.#el('.accounts-panel');if(panel.matches(':popover-open'))panel.hidePopover();this.#el('.accounts-settings-trigger').setAttribute('aria-expanded','false');}
 containsEvent(event:Event):boolean{return event.composedPath().some(n=>n instanceof HTMLElement&&(n.hasAttribute('data-account-assets-dialog')||n.hasAttribute('data-account-api-editor')))||event.composedPath().includes(this.#el('.accounts-avatar-editor'))||event.composedPath().includes(this.#el('.accounts-panel'))||event.composedPath().includes(this.#el('.accounts-settings-trigger'))||!!this.#list?.containsEvent(event);}
 stop():void{this.#usageBanner.setEnabled(false);this.#apiEditor?.dispose();this.#epoch++;this.#refreshEpoch++;this.#refreshing=false;this.#refreshJob=undefined;this.close();this.#knownInfo=undefined;this.#releasePanelQuota();this.#panelResize?.disconnect();this.#panelResize=undefined;this.#list?.dispose();this.#list=undefined;this.#abort?.abort();this.#abort=undefined;this.#unsubscribe?.();}
 #installStyles():void{
  if(this.shadow.querySelector('[data-account-styles]'))return;
  const style=element('style');style.dataset.accountStyles='';style.textContent=accountListCss+accountAvatarEffectsCss+`
.accounts-advanced{margin-top:14px;border-radius:12px;background:color-mix(in srgb,var(--cle-hover) 55%,transparent);interpolate-size:allow-keywords}
.accounts-advanced>summary{display:flex;align-items:center;gap:9px;padding:12px 16px;border-radius:12px;cursor:pointer;font-weight:500;outline:none}
.accounts-advanced>summary:hover{background:var(--cle-hover)}
.accounts-advanced>summary:focus-visible{outline:2px solid var(--cle-focus);outline-offset:-2px}
.accounts-advanced>summary svg{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:1.7;stroke-linejoin:round;stroke-linecap:round;color:var(--cle-muted)}
.accounts-advanced>summary svg:last-child{margin-left:auto;transform:rotate(90deg)}
.accounts-advanced[open]>summary svg:last-child{transform:rotate(-90deg)}
.accounts-global-controls{padding:4px 16px 2px}
@media(prefers-reduced-motion:no-preference){
 .accounts-advanced>summary svg:last-child{transition:transform 160ms ease}
 .accounts-advanced::details-content{height:0;overflow:clip;transition:height 160ms ease,content-visibility 160ms allow-discrete}
 .accounts-advanced[open]::details-content{height:auto}
}
`+'.accounts-connections-group{margin-bottom:0}.accounts-auto-row{display:flex;align-items:center;justify-content:space-between;gap:12px;margin:0 0 12px}.accounts-auto-row span{min-width:0}.accounts-auto-row input{appearance:none;position:relative;flex:none;margin:0;width:30px;height:17px;border:1px solid var(--cle-rule-strong);border-radius:999px;background:var(--cle-hover);cursor:pointer}.accounts-auto-row input::before{content:"";position:absolute;width:11px;height:11px;left:2px;top:2px;border-radius:50%;background:var(--cle-muted);transition:transform 120ms ease}.accounts-auto-row input:checked{background:var(--cle-signal)}.accounts-auto-row input:checked::before{transform:translateX(13px);background:#fff}.accounts-auto-row input:focus-visible{outline:2px solid var(--cle-focus);outline-offset:2px}.accounts-auto-row input:disabled{opacity:.5;cursor:default}@media(prefers-reduced-motion:reduce){.accounts-auto-row input::before{transition:none}}';this.shadow.append(style);
 }
}
