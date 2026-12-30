import {HoldReorder} from '../../components/hold-reorder';
import {planBadge,planBadgeCss} from './plan-badge';
import {icons} from '../../icons';
import {t,getLocale} from '../../i18n';
import type {AccountUsageStore} from './quota';
import {quotaElement,updateQuota,accountQuotaCss} from './quota-view';
import type {AccountsInfo} from './contracts';
import { accountAvatarDefaultFill, accountAvatarDefaultRim, accountAvatarKey, paintAccountAvatar, readAccountAvatars } from './appearance';

const node=<K extends keyof HTMLElementTagNameMap>(tag:K,text?:string)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
const plus='<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10"/></svg>';
const more='<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="3" cy="8" r=".7"/><circle cx="8" cy="8" r=".7"/><circle cx="13" cy="8" r=".7"/></svg>';
const monitor='<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="2.5" width="12" height="8" rx="1.5"/><path d="M8 10.5v3m-3 0h6"/></svg>';
const primaryAccount='<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><circle cx="5.5" cy="4.5" r="2.25"/><path d="M1.75 13v-1.25A3.75 3.75 0 0 1 5.5 8h1M8.5 10.5h5.75m-2.5-2.5 2.5 2.5-2.5 2.5"/></svg>';

export type AccountCheckResult='signedIn'|'signedOut'|'idle'|'cleared'|'running';

/** Connection presentation only. Authorization and task ownership stay outside this view. */
export class AccountList {
 #abort=new AbortController();
 #menu:HTMLDivElement;
 #anchor:HTMLButtonElement|undefined;
 #info:AccountsInfo|undefined;
 #busy=false;
 #signature='';
 #check:{id:string;action:string;key:string;pending:boolean}|undefined;
 #reset?:ReturnType<typeof setTimeout>;
 #epoch=0;
 #sort:HoldReorder;
 #announcement:HTMLSpanElement;
 constructor(private readonly root:ShadowRoot,private readonly list:HTMLElement,private readonly action:(action:string,id:string)=>void|Promise<AccountCheckResult|void>,reorder:(ids:string[])=>Promise<void>=async()=>{}){
  const menu=this.#menu=node('div');menu.className='accounts-actions-menu';menu.setAttribute('popover','manual');menu.setAttribute('role','menu');root.append(menu);
  this.#announcement=node('span');this.#announcement.className='accounts-reorder-announcement';this.#announcement.setAttribute('aria-live','polite');root.append(this.#announcement);list.setAttribute('role','list');
  this.#sort=new HoldReorder(list,()=>!this.#busy,reorder,saved=>{this.#announcement.textContent=saved?t('accounts.orderSaved'):'Could not save the account order.';});
  const options={signal:this.#abort.signal};
  list.addEventListener('click',event=>{const button=(event.target as Element).closest<HTMLButtonElement>('button[data-account-action]');if(!button||button.disabled)return;const name=button.dataset.accountAction!;if(name==='menu')this.#open(button);else if(name==='add')this.#openAdd(button);else if(name==='verify')void this.#runCheck(name,button.dataset.connection!);else void action(name,button.dataset.connection??'');},options);
  menu.addEventListener('click',event=>{const button=(event.target as Element).closest<HTMLButtonElement>('button[data-account-action]');if(!button||button.disabled)return;const name=button.dataset.accountAction!,id=button.dataset.connection!;if(name==='verify'||name==='reconcile')void this.#runCheck(name,id);else{this.close(true);void action(name,id);}},options);
  menu.addEventListener('keydown',event=>{
   const buttons=[...menu.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')],at=buttons.indexOf(root.activeElement as HTMLButtonElement);
   if(event.key==='Escape'){event.preventDefault();event.stopPropagation();this.close(true);}
   else if(['ArrowDown','ArrowUp','Home','End'].includes(event.key)){event.preventDefault();event.stopPropagation();buttons[event.key==='Home'?0:event.key==='End'?buttons.length-1:(at+(event.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length]?.focus();}
  },options);
  document.addEventListener('pointerdown',event=>{if(this.#anchor&&!event.composedPath().includes(menu)&&!event.composedPath().includes(this.#anchor))this.close();},{...options,capture:true});
  window.addEventListener('resize',()=>this.#positionMenu(),options);
 }
 render(info:AccountsInfo|undefined,busy:boolean,usage?:AccountUsageStore):void{
  // The quota result can arrive while the account list and its menu are already open.
  if(info&&usage)info={...info,connections:info.connections.map(c=>
   c.email&&!c.api&&!c.reauthorizationRequired&&usage.diagnostics?.(c.id)?.error?.startsWith('ACCOUNT_AUTH_REQUIRED:')
    ?{...c,reauthorizationRequired:true}:c)};
  this.#info=info;this.#busy=busy;
  const avatars=readAccountAvatars();
  const signature=JSON.stringify([info?.owner,info?.connections.slice().sort((a,b)=>a.id.localeCompare(b.id)),info?.primarySwitch,getLocale(),avatars]);
  if(signature===this.#signature){this.#sort.sync(info?.connections.map(c=>c.id)??[]);for(const e of this.list.querySelectorAll<HTMLElement>('.account-quota'))updateQuota(e,usage);for(const b of this.list.querySelectorAll<HTMLButtonElement>('button[data-account-action="menu"],button[data-account-action="add"]')){const disabled=busy||b.dataset.accountAction==='add'&&(info?.connections.length??0)>=16;if(b.disabled!==disabled)b.disabled=disabled;}this.#feedback();return;}this.#signature=signature;
  const reopen=this.#menu.matches(':popover-open')?this.#anchor?.dataset.connection:undefined,menuFocus=(this.root.activeElement as HTMLElement|null)?.dataset.accountAction;
  if(this.#menu.matches(':popover-open'))this.#menu.hidePopover();this.#anchor=undefined;this.#menu.replaceChildren();
  const focused=this.root.activeElement as HTMLElement|null,focusAction=focused?.dataset.accountAction,focusId=focused?.dataset.connection;
  this.#sort.cancel();this.list.replaceChildren();
  if(info)for(const connection of [{id:'host',email:info.owner.label,label:info.owner.label,plan:info.owner.plan??null},...info.connections]){
   const api='api' in connection?connection.api:undefined,host=connection.id==='host',pending=!host&&!api&&!connection.email?.trim(),required=!pending&&!host&&!api&&'reauthorizationRequired' in connection&&!!connection.reauthorizationRequired,signed=(!!connection.email||!!api)&&!required,row=node('article');row.className='accounts-connection';row.dataset.connection=connection.id;row.dataset.host=String(host);row.dataset.authRequired=String(required);row.dataset.loginPending=String(pending);row.setAttribute('role','listitem');if(!host){row.tabIndex=0;row.title=t('accounts.reorderHint');row.setAttribute('aria-label',(connection.email??connection.label)+' · '+t('accounts.reorderHint'));}row.dataset.signed=String(signed);row.dataset.primaryTarget=String(info.primarySwitch?.state==='pending'&&info.primarySwitch.targetEmail===connection.email);
   const avatar=node('button');avatar.type='button';avatar.className='accounts-avatar';avatar.dataset.accountAction='avatar';avatar.dataset.connection=connection.id;avatar.setAttribute('aria-label',t('accounts.avatarEdit'));avatar.setAttribute('aria-haspopup','dialog');avatar.setAttribute('aria-controls','cle-account-avatar-editor');avatar.setAttribute('aria-expanded','false');paintAccountAvatar(avatar,connection.email??connection.label,host,avatars[accountAvatarKey(connection.id,connection.email)]);
   const identity=node('strong',api?connection.label:connection.email??t('accounts.unsigned'));identity.className='accounts-identity';
   const dot=node('span');dot.className='accounts-login-dot';dot.setAttribute('role','img');dot.setAttribute('aria-label',t(pending?'accounts.pendingSignIn':required?'accounts.signInRequired':signed?'accounts.signed':'accounts.unsigned'));
   const quota=quotaElement(connection.id,true);updateQuota(quota,usage);if(api){const models=api.models?.length?api.models:[api.model];const summary=models.join(' · ');quota.textContent=summary;quota.title=summary;quota.setAttribute('aria-label',summary);quota.className='account-api-model';}const details=node('span');details.className='accounts-details';const identityLine=node('span');identityLine.className='account-identity-line';identityLine.append(identity,planBadge(api?'API':connection.plan));details.append(identityLine,quota);if(required||pending){const warning=node('span',t(pending?'accounts.pendingSignIn':'accounts.signInRequired'));warning.className='accounts-auth-label';details.append(warning);}row.append(avatar,details,dot);
   if(host){const button=node('button');button.type='button';button.className='accounts-icon-action accounts-host-mark';button.dataset.accountAction='verify';button.dataset.connection='host';button.innerHTML=monitor;row.append(button);}
   else{const button=node('button');button.type='button';button.className='accounts-icon-action';button.dataset.accountAction='menu';button.dataset.connection=connection.id;button.setAttribute('aria-label',t('accounts.options'));button.setAttribute('aria-haspopup','menu');button.setAttribute('aria-expanded','false');button.disabled=busy;button.innerHTML=more;row.append(button);}
   this.list.append(row);
  }
  const add=node('button');add.type='button';add.className='accounts-add-tile';add.dataset.accountAction='add';add.setAttribute('aria-label',t('accounts.add'));add.disabled=busy||(info?.connections.length??0)>=16;add.innerHTML=plus;this.list.append(add);
  if(reopen){const anchor=[...this.list.querySelectorAll<HTMLButtonElement>('button[data-account-action=menu]')].find(b=>b.dataset.connection===reopen);if(anchor){this.#open(anchor,true);this.#menu.querySelector<HTMLButtonElement>(`[data-account-action="${menuFocus}"]`)?.focus();}else this.close();}
  if(focusAction&&focusAction!=='reconcile'&&(focusAction!=='verify'||focusId==='host')){[...this.list.querySelectorAll<HTMLButtonElement>('button')].find(b=>b.dataset.accountAction===focusAction&&b.dataset.connection===focusId)?.focus();}
  this.#feedback();
 }
 #open(anchor:HTMLButtonElement,preserve=false):void{
  const menu=this.#menu;if(this.#anchor===anchor&&menu.matches(':popover-open')){this.close();return;}if(!preserve&&this.#anchor?.dataset.connection!==anchor.dataset.connection)this.close();else menu.replaceChildren();
  const connection=this.#info?.connections.find(c=>c.id===anchor.dataset.connection);if(!connection)return;
  const actions=connection.api?[['api.edit','accounts.apiEdit',icons.preview],['remove','accounts.remove',icons.trash]]:[...(connection.email?[['primary.start','accounts.makePrimary',primaryAccount]]:[]),['verify','accounts.refresh',icons.refresh],...(connection.reauthorizationRequired||!connection.email?[['login',connection.email&&connection.reauthorizationRequired?'accounts.reauthorize':'accounts.authorize',icons.link],['login.cancel','accounts.cancelLogin',icons.close]]:[]),['reconcile','accounts.reconcile',icons.preview],['remove','accounts.remove',icons.trash]];
  for(const [name,label,icon] of actions){const button=node('button');button.type='button';button.setAttribute('role','menuitem');button.dataset.accountAction=name!;button.dataset.label=label!;button.dataset.connection=connection.id;button.disabled=this.#busy||name!=='reconcile'&&!!this.#info?.activeConversations.length;const glyph=node('span');glyph.innerHTML=icon!;glyph.className='account-check-icon';const text=node('span',t(label!));text.className='account-action-label';button.append(glyph,text);menu.append(button);}
  this.#anchor=anchor;this.#feedback();anchor.setAttribute('aria-expanded','true');menu.showPopover();this.#positionMenu();menu.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
 }
 #openAdd(anchor:HTMLButtonElement):void{
  if(this.#anchor===anchor&&this.#menu.matches(':popover-open')){this.close();return;}this.close();
  this.#anchor=anchor;const menu=this.#menu;
  for(const [name,key] of [['add','accounts.addOfficial'],['api.add','accounts.apiAdd']]){const button=node('button',t(key!));button.type='button';button.setAttribute('role','menuitem');button.dataset.accountAction=name;button.dataset.connection='';menu.append(button);}
  anchor.setAttribute('aria-expanded','true');menu.showPopover();this.#positionMenu();menu.querySelector<HTMLButtonElement>('button')?.focus();
 }
 #positionMenu():void{
  const menu=this.#menu,anchor=this.#anchor;if(!menu.matches(':popover-open'))return;if(!anchor?.isConnected){this.close();return;}
  const a=anchor.getBoundingClientRect(),b=menu.getBoundingClientRect();menu.style.left=Math.max(12,Math.min(innerWidth-b.width-12,a.right-b.width))+'px';menu.style.top=(a.bottom+b.height+6<innerHeight-12?a.bottom+6:Math.max(12,a.top-b.height-6))+'px';
 }
 async #runCheck(action:string,id:string):Promise<void>{
  if(this.#busy||this.#check?.pending)return;
  clearTimeout(this.#reset);const epoch=++this.#epoch;
  this.#check={id,action,key:'accounts.checking',pending:true};this.#feedback();
  if(id==='host')this.#announcement.textContent=t('accounts.checking');
  try{const result=await this.action(action,id);if(epoch!==this.#epoch)return;this.#check={id,action,key:'accounts.check.'+(result??'idle'),pending:false};}
  catch{if(epoch!==this.#epoch)return;this.#check={id,action,key:'accounts.check.failed',pending:false};}
  if(id==='host')this.#announcement.textContent=this.#check.key==='accounts.check.failed'?'Check failed. Try again.':t(this.#check.key);
  this.#feedback();this.#reset=setTimeout(()=>{if(epoch===this.#epoch){this.#check=undefined;this.#feedback();}},4000);
 }
 #feedback():void{
  const check=this.#check;
  const host=this.list.querySelector<HTMLButtonElement>('button.accounts-host-mark');
  if(host){
   const active=check?.id==='host',pending=active&&check.pending;
   const label=active?(check.key==='accounts.check.failed'?'Check failed. Try again.':t(check.key)):t('accounts.refresh');
   const disabled=this.#busy||pending,ariaLabel=t('accounts.current')+' · '+label;
   if(host.disabled!==disabled)host.disabled=disabled;
   if(host.title!==label)host.title=label;
   if(host.getAttribute('aria-label')!==ariaLabel)host.setAttribute('aria-label',ariaLabel);
   if(host.getAttribute('aria-busy')!==String(pending))host.setAttribute('aria-busy',String(pending));
   if(host.dataset.checking!==String(pending)){host.dataset.checking=String(pending);host.innerHTML=pending?icons.refresh:monitor;}
  }
  for(const b of this.#menu.querySelectorAll<HTMLButtonElement>('button')){
   const active=!!check&&check.id===b.dataset.connection&&check.action===b.dataset.accountAction;
   const pending=active&&!!check?.pending,disabled=this.#busy||pending||b.dataset.accountAction!=='reconcile'&&!!this.#info?.activeConversations.length;
   if(b.disabled!==disabled)b.disabled=disabled;
   if(b.dataset.checking!==String(pending))b.dataset.checking=String(pending);
   if(b.getAttribute('aria-busy')!==String(pending))b.setAttribute('aria-busy',String(pending));
   const label=b.querySelector<HTMLElement>('.account-action-label');
   if(label){
    const text=active?(check!.key==='accounts.check.failed'?'Check failed. Try again.':t(check!.key)):t(b.dataset.label!);
    if(label.getAttribute('aria-live')!=='polite')label.setAttribute('aria-live','polite');
    if(label.textContent!==text)label.textContent=text;
   }
  }
 }
 close(restore=false):void{this.#epoch++;clearTimeout(this.#reset);this.#check=undefined;if(this.#menu.matches(':popover-open'))this.#menu.hidePopover();this.#anchor?.setAttribute('aria-expanded','false');if(restore&&this.#anchor?.isConnected)this.#anchor.focus();this.#anchor=undefined;this.#menu.replaceChildren();}
 containsEvent(event:Event):boolean{return event.composedPath().includes(this.#menu);}
 dispose():void{this.#sort.dispose();this.#announcement.remove();this.close();this.#abort.abort();this.#menu.remove();}
}

export const accountListCss=`
${accountQuotaCss}${planBadgeCss}
.accounts-panel{width:min(432px,calc(100vw - 24px))}
.accounts-panel .particle-settings-heading p{font-size:11px;line-height:1.5;font-weight:400;text-transform:none;margin:6px 0 0;color:var(--cle-muted)}
.accounts-list{display:grid;gap:8px}
.accounts-connection,.accounts-add-tile{box-sizing:border-box;min-height:60px;border:1px solid var(--cle-rule);border-radius:10px;background:var(--cle-paper);color:var(--cle-ink)}
.accounts-connection{display:grid;grid-template-columns:30px minmax(0,1fr) 8px 28px;align-items:center;gap:8px;padding:10px 12px}
.accounts-connection[data-auth-required=true]{border-color:var(--cle-deleted,#c43b32);box-shadow:inset 0 0 0 .5px var(--cle-deleted,#c43b32)}
.accounts-auth-label{font-size:11px;color:var(--cle-deleted,#c43b32)}
.accounts-connection[data-login-pending=true]{border-color:var(--cle-added,#198754);box-shadow:inset 0 0 0 .5px var(--cle-added,#198754)}
.accounts-connection[data-login-pending=true] .accounts-auth-label{color:var(--cle-added,#198754)}
.accounts-connection[data-login-pending=true] .accounts-login-dot{background:var(--cle-added,#198754)}
.accounts-connection[data-auth-required=true] .accounts-login-dot{background:var(--cle-deleted,#c43b32)}
.accounts-connection[data-host=false]:focus-visible{outline:2px solid var(--cle-signal);outline-offset:2px}
.accounts-connection[data-hold=true]{box-shadow:0 0 0 1px var(--cle-rule)}
.accounts-connection[data-dragging=true],.accounts-connection[data-settling=true]{opacity:0}
.accounts-connection[data-reorder-ghost]{box-shadow:0 12px 32px #0003,0 2px 8px #0002;cursor:grabbing;will-change:transform}
.accounts-list[data-reordering=true]{cursor:grabbing;user-select:none}
.accounts-reorder-announcement{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.account-api-model{font-size:11px;line-height:16px;color:var(--cle-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.accounts-details{display:grid;gap:3px;min-width:0;padding-inline-end:8px}
.accounts-identity{display:block;min-width:0;font-size:13px;line-height:20px;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.accounts-connection[data-primary-target=true]{background:color-mix(in srgb,var(--cle-signal) 8%,var(--cle-paper))}.accounts-connection[data-primary-target=true] .accounts-login-dot{animation:account-check-spin 900ms linear infinite;border:1px solid transparent;border-top-color:currentColor;background:transparent}
.accounts-avatar{display:grid;place-items:center;width:30px;height:30px;padding:0;border:0;border-radius:50%;background:var(--account-avatar-fill,${accountAvatarDefaultFill});color:var(--account-avatar-ink,var(--cle-muted));box-shadow:0 0 0 1px var(--account-avatar-rim,var(--account-avatar-default-rim,transparent));font-size:12px;line-height:1;font-weight:500}
button.accounts-avatar{cursor:pointer}
button.accounts-avatar:focus-visible{outline:2px solid var(--cle-focus);outline-offset:3px}
.accounts-avatar[data-primary-avatar]{--cle-muted:var(--cle-icon-blue);--account-avatar-default-rim:${accountAvatarDefaultRim}}
.accounts-avatar-editor{position:fixed;inset:auto;margin:0;box-sizing:border-box;width:min(280px,calc(100vw - 24px));max-height:calc(100dvh - 24px);overflow:auto;padding:16px;border:1px solid var(--cle-rule);border-radius:12px;background:var(--cle-paper);color:var(--cle-ink);box-shadow:0 6px 20px #0002;font:inherit;font-size:12px}
.accounts-avatar-editor:popover-open{display:grid;grid-template-columns:minmax(0,max-content) 32px minmax(10px,1fr) minmax(0,max-content) 32px;column-gap:8px}
.accounts-avatar-editor>div{grid-column:1/-1}
.accounts-avatar-grid,.accounts-avatar-effects{display:grid;grid-template-columns:subgrid;row-gap:10px}
.accounts-avatar-field,.accounts-avatar-effects .accounts-auto-row{display:grid;grid-template-columns:subgrid;grid-column:1/3;align-items:center}
.accounts-avatar-field:nth-child(even),.accounts-avatar-effects .accounts-auto-row:nth-child(even){grid-column:4/6}
.accounts-avatar-field :is(button,input){box-sizing:border-box;inline-size:100%;block-size:23px;padding:0;border:1px solid var(--cle-rule);border-radius:5px;color:inherit;font:inherit;text-align:center}
.accounts-avatar-field button{background:var(--field-color);cursor:pointer}
.accounts-avatar-field input{background:var(--cle-paper)}
.accounts-avatar-field button[aria-pressed=true]{outline:1px solid var(--cle-focus);outline-offset:2px}
.accounts-avatar-palette{margin-block:16px;padding:12px 10px;border-radius:9px;background:var(--cle-subtle)}
.accounts-avatar-picker{display:flex;align-items:stretch;justify-content:center;gap:16px}
.accounts-avatar-wheel{position:relative;box-sizing:border-box;inline-size:min(138px,calc(100% - 32px));aspect-ratio:1;padding:0;border:0;border-radius:50%;background:transparent;touch-action:none;cursor:crosshair}
.accounts-avatar-wheel::before{content:"";position:absolute;inset:0;border-radius:inherit;background:radial-gradient(circle closest-side,#fff,transparent),conic-gradient(#f00,#ff0,#0f0,#0ff,#00f,#f0f,#f00)}
.accounts-avatar-wheel span{position:absolute;left:var(--wheel-x);top:var(--wheel-y);box-sizing:border-box;width:7px;height:7px;transform:translate(-50%,-50%);border:1px solid #fff;border-radius:50%;box-shadow:0 0 0 1px #0009;pointer-events:none}
.accounts-avatar-picker input[type=range]{appearance:none;writing-mode:vertical-lr;direction:rtl;width:18px;min-height:0;margin:0;align-self:stretch;background:linear-gradient(var(--cle-rule-strong),var(--cle-rule-strong)) center/3px 100% no-repeat;cursor:pointer}
.accounts-avatar-picker input[type=range]::-webkit-slider-thumb{appearance:none;box-sizing:border-box;width:11px;height:11px;border:1px solid #0005;border-radius:50%;background:#fff}
.accounts-avatar-effects .accounts-auto-row{margin:0;min-height:22px;column-gap:normal;justify-content:normal}
.accounts-avatar-editor :is(button,input):focus-visible{outline:2px solid var(--cle-focus);outline-offset:2px}
.accounts-login-dot{width:6px;height:6px;border-radius:50%;background:var(--cle-muted)}
.accounts-connection[data-signed=true] .accounts-login-dot{background:var(--cle-icon-blue)}
.accounts-icon-action,.accounts-host-mark{display:grid;place-items:center;box-sizing:border-box;width:28px;height:28px;padding:6px;border:0;border-radius:6px;background:transparent;color:var(--cle-muted)}
.accounts-host-mark{color:var(--cle-icon-blue)}
.accounts-icon-action{cursor:pointer}
.accounts-icon-action:hover{background:var(--cle-subtle);color:var(--cle-ink)}
.accounts-panel svg,.accounts-actions-menu svg{display:block;width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:1.2;stroke-linecap:round;stroke-linejoin:round}
.accounts-add-tile{display:grid;place-items:center;width:100%;border-style:dashed;background:transparent;color:var(--cle-muted);cursor:pointer}
.accounts-add-tile svg{width:22px;height:22px}
.accounts-add-tile:hover{background:var(--cle-subtle);color:var(--cle-icon-blue)}
.accounts-icon-action:focus-visible,.accounts-add-tile:focus-visible{outline:2px solid var(--cle-icon-blue);outline-offset:2px}
.accounts-add-tile:disabled,.accounts-icon-action:disabled{opacity:.45;cursor:default}
.accounts-feedback{display:flex;align-items:baseline;justify-content:space-between;gap:12px;color:var(--cle-ink)}
.accounts-feedback[hidden]{display:none}
.accounts-message{overflow-wrap:anywhere}
.accounts-elapsed{flex:none;color:var(--cle-muted);font-variant-numeric:tabular-nums}
.accounts-actions-menu{position:fixed;inset:auto;margin:0;min-width:164px;max-width:calc(100vw - 24px);padding:5px;border:1px solid var(--cle-rule);border-radius:10px;background:var(--cle-paper);color:var(--cle-ink);box-shadow:0 4px 16px #0002}
.accounts-actions-menu button{display:flex;align-items:center;gap:10px;width:100%;padding:7px 9px;border:0;border-radius:5px;background:transparent;color:inherit;text-align:start;font:inherit;font-size:12px;cursor:pointer}
.accounts-actions-menu button[data-account-action="primary.start"]{margin-bottom:5px;border-bottom:1px solid var(--cle-rule);border-radius:0;padding-bottom:10px}
.accounts-actions-menu button:hover,.accounts-actions-menu button:focus-visible{outline:0;background:var(--cle-subtle)}
.accounts-actions-menu button:disabled{opacity:.45;cursor:default}
.accounts-actions-menu button[data-checking=true]{opacity:1;color:var(--cle-ink)}
.accounts-actions-menu .account-check-icon{display:grid;place-items:center;flex:0 0 16px}
.accounts-actions-menu button[data-checking=true] .account-check-icon,.accounts-host-mark[data-checking=true] svg{animation:account-check-spin 900ms linear infinite}
@keyframes account-check-spin{to{transform:rotate(360deg)}}
@media(prefers-reduced-motion:reduce){.accounts-actions-menu button[data-checking=true] .account-check-icon,.accounts-host-mark[data-checking=true] svg{animation:none}}
`;

// API metadata deliberately does not render official quota/asset controls.
