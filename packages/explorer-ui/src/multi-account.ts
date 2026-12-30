import {icons} from './icons';
import {requireConstructor} from './plugin-host/api1';
import {ensurePluginPackage,isPluginPackageLoaded,pluginExport} from './plugin-runtime';
import type {MultiAccountPlugin as Runtime} from './multi-account-runtime';
import {runtimeEvent} from './runtime-events';
import {MULTI_ACCOUNT_AVAILABLE} from './core/configuration/optional-features';

export function multiAccountCardMarkup():string {
 // The availability gate retains saved bindings when the local feature is hidden.
 return `<article class="preview-extension" data-tool-plugin="code-codex.multi-account"${MULTI_ACCOUNT_AVAILABLE?'':' hidden'}><span class="preview-extension-icon" aria-hidden="true">${icons.sliders}</span><div class="preview-extension-copy"><div class="preview-extension-title-row"><div class="accounts-plugin-title"><h4 data-plugin-name>Multi-account Tasks</h4><span class="plugin-beta" data-i18n-key="plugin.beta">Beta</span></div><span class="preview-extension-status accounts-status">Disabled</span></div></div><div class="preview-extension-actions"><button type="button" class="preview-extension-action accounts-enable" aria-pressed="false">Enable</button><button type="button" class="particle-settings-trigger accounts-settings-trigger" aria-label="Configure multi-account tasks" aria-haspopup="dialog" aria-controls="cle-accounts-settings" aria-expanded="false">${icons.sliders}</button></div></article>`;
}
export function multiAccountPanelMarkup():string {
 return `<section class="particle-settings-panel accounts-panel" id="cle-accounts-settings" popover="manual" role="dialog" aria-modal="false" aria-labelledby="cle-accounts-title"><header class="particle-settings-header"><div class="particle-settings-heading"><div class="accounts-plugin-title"><h3 id="cle-accounts-title" data-i18n-key="plugin.name.multi-account">Multi-account Tasks</h3><span class="plugin-beta" data-i18n-key="plugin.beta">Beta</span></div><p data-i18n-key="accounts.help">Choose an execution account beside the model selector.</p></div><div class="particle-settings-header-actions"><button type="button" class="particle-settings-close accounts-close" aria-label="Close settings">${icons.close}</button></div></header><div class="particle-settings-scroll"><div class="accounts-feedback" hidden><p class="accounts-message" role="status" aria-live="polite"></p><span class="accounts-elapsed"></span></div><fieldset class="particle-settings-group accounts-connections-group"><legend data-i18n-key="accounts.connections">Connected accounts</legend><div class="accounts-list"></div></fieldset><details class="accounts-advanced"><summary><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 2h4l.6 2.6 2.5 1.5 2.6-.8 2 3.4-2 1.9v2.8l2 1.9-2 3.4-2.6-.8-2.5 1.5L14 22h-4l-.6-2.6-2.5-1.5-2.6.8-2-3.4 2-1.9v-2.8l-2-1.9 2-3.4 2.6.8 2.5-1.5Z"/><circle cx="12" cy="12" r="3.5"/></svg><span data-i18n-key="accounts.advanced">高级设置</span>${icons.chevron}</summary><div class="accounts-global-controls"><label class="particle-control-row accounts-auto-row"><span data-i18n-key="accounts.hideComposerEmail">Hide email in the message box</span><input class="accounts-hide-email" type="checkbox" role="switch"></label><label class="particle-control-row accounts-auto-row"><span data-i18n-key="accounts.autoContinue">Continue with the next account when quota runs out</span><input class="accounts-auto-continue" type="checkbox" role="switch" disabled></label><label class="particle-control-row accounts-auto-row"><span data-i18n-key="accounts.autoResume">额度恢复后自动继续未完成任务</span><input class="accounts-auto-resume" type="checkbox" role="switch" disabled></label><label class="particle-control-row accounts-auto-row"><span data-i18n-key="accounts.autoPrewarm">Prewarm a full 5-hour window</span><input class="accounts-auto-prewarm" type="checkbox" role="switch" disabled></label><label class="particle-control-row accounts-auto-row"><span data-i18n-key="accounts.followLogout">Sign out child accounts with the primary account</span><input class="accounts-follow-logout" type="checkbox" role="switch" checked disabled></label></div></details><button type="button" class="accounts-primary-cancel" hidden data-i18n-key="accounts.primaryCancel">Cancel primary-account authorization</button></div></section>${accountAvatarEditorMarkup()}`;
}
function accountAvatarEditorMarkup(): string {
 const colorFields=[['ink','avatarInk','Letter color'],['fill','avatarFill','Circle color'],['rim','avatarRim','Border color']];
 return `<section class="accounts-avatar-editor" id="cle-account-avatar-editor" popover="manual" role="dialog" aria-label="Edit account avatar">
 <div class="accounts-avatar-grid">
 <label class="accounts-avatar-field"><span data-i18n-key="accounts.avatarInitial">Initial</span><input type="text" name="initial" autocomplete="off" spellcheck="false"></label>
 ${colorFields.map(([name,key,label])=>`<div class="accounts-avatar-field"><span id="cle-avatar-color-${name}" data-i18n-key="accounts.${key}">${label}</span><button type="button" data-avatar-color="${name}" aria-labelledby="cle-avatar-color-${name}" aria-pressed="false"></button></div>`).join('')}
 </div>
 <div class="accounts-avatar-palette">
 <div class="accounts-avatar-picker">
 <button class="accounts-avatar-wheel" type="button" aria-label="Color wheel"><span aria-hidden="true"></span></button>
 <input type="range" name="brightness" min="0" max="255" value="255" aria-label="Brightness">
 </div>
 </div>
 <div class="accounts-avatar-effects">
 <label class="accounts-auto-row"><span data-i18n-key="accounts.avatarBreathe">Breathing</span><input type="checkbox" name="breathe" role="switch"></label>
 <label class="accounts-auto-row"><span data-i18n-key="accounts.avatarRainbow">Color cycle</span><input type="checkbox" name="rainbow" role="switch"></label>
 </div>
 </section>`;
}
export class MultiAccountPlugin {
 #instance?:Runtime;
 #started=false;
 #generation=0;
 #retry?:ReturnType<typeof setTimeout>;
 #attempt=0;
 constructor(private readonly shadow:ShadowRoot,private readonly notice:(message:string)=>void){}
 #loaded=()=>this.attach();
 #connected=()=>{this.#attempt=0;this.#load();};
 #load():void {
  if(!this.#started)return;
  clearTimeout(this.#retry);const generation=++this.#generation,attempt=++this.#attempt;
  void ensurePluginPackage('multi-account').then(()=>{if(this.#started&&generation===this.#generation)this.attach();},error=>{
   if(!this.#started||generation!==this.#generation)return;
   const retryMs=attempt<=5?Math.min(15000,1000*2**(attempt-1)):null;
   runtimeEvent('accounts','account.startup','failed',{stage:'package-load',attempt,retryMs,error:String(error),taskSent:false});
   if(localStorage.getItem('code-codex:multi-account-enabled:v1')!=='true')return;
   this.notice(`ACCOUNT_STARTUP_LOAD: The account plugin could not load. attempt=${attempt}; retryMs=${retryMs??'manual'}. ${String(error)}`);
   if(retryMs!==null)this.#retry=setTimeout(()=>this.#load(),retryMs);
  });
 }
 attach():void {
  if(!MULTI_ACCOUNT_AVAILABLE||!this.#started||!isPluginPackageLoaded('multi-account'))return;
  if(!this.#instance){const C=requireConstructor<typeof Runtime>('multi-account','MultiAccountPlugin',pluginExport('multi-account','MultiAccountPlugin'));this.#instance=new C(this.shadow,this.notice);}
  this.#instance.start();
 }
 start():void{if(!MULTI_ACCOUNT_AVAILABLE||this.#started)return;this.#started=true;window.addEventListener('code-codex:plugin-loaded',this.#loaded);window.addEventListener('code-codex:plugin-connection-ready',this.#connected);this.#load();}
 stop():void{this.#started=false;this.#generation++;clearTimeout(this.#retry);window.removeEventListener('code-codex:plugin-loaded',this.#loaded);window.removeEventListener('code-codex:plugin-connection-ready',this.#connected);this.#instance?.stop();}
 render():void{this.#instance?.render();}
 close():void{this.#instance?.close();}
 containsEvent(event:Event):boolean{return this.#instance?.containsEvent(event)??false;}
}
