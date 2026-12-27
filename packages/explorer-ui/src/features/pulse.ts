import type {WorkspaceBridge} from '../bridge';
import {ensurePluginPackage,isPluginPackageLoaded,pluginExport} from '../plugin-runtime';
import {requireCallable} from '../plugin-host/api1';
import {pluginDisplayName} from '../core/localization/plugin-names';
import {t,translate,parameterLanguage,subscribeLanguage} from '../i18n';
import {PULSE_ENABLED,shareAnchor,observeShareAnchor} from '../host/pulse-anchor';
import {runtimeEvent} from '../runtime-events';
import {runtimeErrorDetails} from '../runtime-operations';
import type {FirstEnableGuide} from '../components/first-enable-guide';
import type {mount} from '../pulse-runtime';

export function pulseCardMarkup(){
 return `<article class="preview-extension" data-tool-plugin="code-codex.pulse"><span class="preview-extension-icon" aria-hidden="true"></span><div class="preview-extension-copy"><div class="preview-extension-title-row"><h4 data-plugin-name>X News</h4><span class="preview-extension-status pulse-status">Disabled</span></div><div class="preview-extension-hint"></div></div><div class="preview-extension-actions"><button type="button" class="preview-extension-action pulse-enable" aria-pressed="false">Enable</button></div></article>`;
}
export class Pulse {
 private bridge:WorkspaceBridge|undefined;
 private runtime:ReturnType<typeof mount>|undefined;
 private button:HTMLButtonElement;
 private status:HTMLElement;
 private hint:HTMLElement;
 constructor(root:ShadowRoot,private guide:FirstEnableGuide,private notice:(error:string)=>void){
  this.button=root.querySelector('.pulse-enable')!;
  this.status=root.querySelector('.pulse-status')!;
  this.hint=root.querySelector('[data-tool-plugin="code-codex.pulse"] .preview-extension-hint')!;
  this.button.addEventListener('click',()=>{
   if(this.enabled)localStorage.removeItem(PULSE_ENABLED);
   else localStorage.setItem(PULSE_ENABLED,'true');
   void this.restore().then(()=>{
    if(this.runtime)this.showGuide();
   }).catch(error=>{localStorage.removeItem(PULSE_ENABLED);this.render();this.notice(String(error));});
  });
 }
 showGuide(preview=false){
  this.guide.request({
   id:'pulse',preview,
   target:()=>document.querySelector<HTMLElement>('[data-code-codex-pulse]'),
   hint:()=>parameterLanguage()==='zh'?'点击这里查看最新动态':'Click here to see the latest posts'
  });
 }
 previews(){
  const runtime=this.runtime;
  if(!runtime||!document.querySelector('[data-code-codex-pulse]')?.checkVisibility({checkVisibilityCSS:true}))return;
  return {
   news:runtime.hasPosts()?()=>runtime.preview():undefined,
   guide:()=>this.showGuide(true)
  };
 }
 get enabled(){return localStorage.getItem(PULSE_ENABLED)==='true';}
 private sync=(e:StorageEvent)=>{if(e.key===PULSE_ENABLED)void this.restore().catch(err=>this.notice(String(err)));};
 connect(bridge:WorkspaceBridge){
  this.bridge=bridge;
  window.addEventListener('storage',this.sync);
  // Try the verified local package before market inventory. The market still handles missing packages.
  if(this.enabled&&!this.runtime)void this.restore().catch(error=>runtimeEvent('plugin-market','restore cached Pulse','skipped',runtimeErrorDetails(error)));
 }
 async restore(){
  if(!this.enabled){this.guide.dismiss('pulse');this.runtime?.();this.runtime=undefined;}
  else if(!this.runtime){
   if(!isPluginPackageLoaded('pulse'))await ensurePluginPackage('pulse');
   if(!this.bridge||!this.enabled||this.runtime)return;
   this.runtime=requireCallable<typeof mount>('pulse','mount',pluginExport('pulse','mount'))({
    anchor:()=>shareAnchor(document),observe:attach=>observeShareAnchor(()=>{attach();this.guide.sync();}),zh:()=>parameterLanguage()==='zh',
    // Include the initial WebView startup, guest bootstrap and the overlapping profile read.
    read:(handle,seen,root,burst)=>this.bridge!.request('explorer.pulse.read',{handle,seen,root,burst},60000),
    subscribeLanguage,
    translation:(outcome,details)=>runtimeEvent('pulse','translation',outcome,details),
    error:this.notice
   });
  }
  this.render();
 }
 render(){
  const hint=parameterLanguage()==='zh'?'启用后，点击对话右上角的心跳图标查看动态。':'After enabling, click the pulse icon at the top right of a chat to see posts.';
  if(this.hint.textContent!==hint)this.hint.textContent=hint;
  const b=this.button;
  if(b.dataset.packageAction==='download'||b.dataset.packageLoadingOwner)return;
  const on=!!this.runtime;
  const action=translate(on?'Disable':'Enable'), status=translate(on?'Enabled':'Disabled');
  if(b.textContent!==action)b.textContent=action;
  const label=t(on?'Disable {name}':'Enable {name}',{name:pluginDisplayName('pulse')});
  if(b.ariaLabel!==label)b.ariaLabel=label;
  if(b.ariaPressed!==String(on))b.ariaPressed=String(on);
  if(b.dataset.enabled!==String(on))b.dataset.enabled=String(on);
  if(this.status.dataset.enabled!==String(on))this.status.dataset.enabled=String(on);
  if(this.status.textContent!==status)this.status.textContent=status;
 }
 dispose(){window.removeEventListener('storage',this.sync);this.runtime?.();this.runtime=undefined;this.bridge=undefined;}
}
