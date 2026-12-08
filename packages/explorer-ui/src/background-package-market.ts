import {pluginDownloadMessage} from './plugin-download-message';
import {translate,t} from './i18n';
import {pluginDisplayName} from './core/localization/plugin-names';
import type { WorkspaceBridge } from './contracts/bridge';
import { PLUGIN_PACKAGES, isPluginPackageLoaded } from './plugin-runtime';
import { ensurePluginPackage } from './plugin-load-diagnostics';
import { runtimeEvent } from "./runtime-events";
import { beginRuntimeOperation, runtimeErrorDetails } from "./runtime-operations";
import { ResourceScope } from './core/lifecycle/resource-scope';
import { BackgroundHoverPreview } from './components/background-hover-preview';

interface PackageState { id: string; installed: boolean; previousDownload?: boolean; phase?: string; downloaded?: number; total?: number; error?: string; errorCode?: string; }
const cardIds: Record<string, string> = { mountain:'layered-mountain', 'particle-image':'particle-image' };
const activeDownload = (phase?: string): boolean => phase==='queued'||phase==='downloading'||phase==='verifying'||phase==='committing';
interface Download {
  automatic: boolean;
  accepted: boolean;
  operation: ReturnType<typeof beginRuntimeOperation>;
}
export function appearancePackageKey(id: string): string {
  return 'code-codex.'+(id==='surface-opacity'||id==='transparent-background'||id==='white-cat-companion'
    ? id : id==='codex-startup-transition' ? 'startup-transition' : `${cardIds[id]??id}-background`);
}
const text=(node:HTMLElement,value:string)=>{if(node.textContent!==value)node.textContent=value;};
const attribute=(node:Element,name:string,value:string)=>{if(node.getAttribute(name)!==value)node.setAttribute(name,value);};
let nextLoadingOwner=0;
export class BackgroundPackageMarket {
  #states = new Map<string, PackageState>();
  #disposed = false;
  #timer?: ReturnType<typeof setTimeout>;
  #busy = new Map<string,Download>();
  #loading = new Set<string>();
  #loadingOwner=String(++nextLoadingOwner);
  #replayed = new WeakSet<Event>();
  #renderQueued = false;
  #statusFailed = false;
  #refreshJob:Promise<void>|undefined;
  #scope = new ResourceScope(error => runtimeEvent('plugin-market','cleanup','failed',runtimeErrorDetails(error)));
  #hoverPreview?: BackgroundHoverPreview;
  constructor(private root: ShadowRoot, private bridge: WorkspaceBridge, private notice: (message:string)=>void,private prepare?:(id:string,intent:'enable'|'settings')=>void|Promise<void>,
    private restore?: { enabled: () => ReadonlySet<string>; attempted: Set<string>; restoreInstalled?: (id:string)=>boolean; ready: (id:string)=>Promise<void> }) {
    this.#scope.listen(root,'click', this.#click, true);
    const market = root.querySelector<HTMLElement>('.preview-market-popover');
    if (market) this.#hoverPreview = new BackgroundHoverPreview(market, bridge, this.#scope);
    const initial = this.#refresh(false, !!restore);
    if (restore) void initial.then(() => {
      if (this.#disposed || this.#statusFailed) return;
      const enabled = restore.enabled();
      const pending: string[] = [];
      for (const state of this.#states.values()) {
        if (state.installed) {
          if (enabled.has(state.id) && (restore.attempted.has(state.id) || restore.restoreInstalled?.(state.id))) void this.#restoreReady(state.id);
          continue;
        }
        if (!enabled.has(state.id) && !state.previousDownload) continue;
        if (restore.attempted.has(state.id) && !activeDownload(state.phase)) continue;
        restore.attempted.add(state.id);
        pending.push(state.id);
      }
      this.#install(pending, true);
    });
  }
  closeHoverPreview(): void { this.#hoverPreview?.close(); }
  #card(id:string): HTMLElement | null {
    const info=PLUGIN_PACKAGES.find(p=>p.id===id);
    if(info?.category==='file-preview')return this.root.querySelector(`[data-preview-extension="code-codex.${id}"]`);
    if(info?.category==='developer-tools'&&id!=='git-history')return this.root.querySelector(`[data-tool-plugin="code-codex.${id}"]`);
    if(id==='git-history')return this.root.querySelector('.git-history-extension');
    return this.root.querySelector(`[data-appearance-plugin="${appearancePackageKey(id)}"]`);
  }
  #click = (event:Event) => {
    if(this.#replayed.has(event))return;
    const button=(event.target as Element)?.closest<HTMLButtonElement>('button.preview-extension-action,button.particle-settings-trigger');
    if (!button) return;
    const info=PLUGIN_PACKAGES.find(p=>this.#card(p.id)?.contains(button));
    if (!info) return;
    const state=this.#states.get(info.id);
    const intent=button.matches('.preview-extension-action')?'enable':'settings';
    if(!state||this.#disposed||this.#loading.has(info.id)){
      event.stopImmediatePropagation();event.preventDefault();return;
    }
    // Verified modules delegate both enable and stop directly to their runtime.
    const busy=this.#isBusy(info.id);
    if(!busy&&isPluginPackageLoaded(info.id))return;
    event.stopImmediatePropagation();event.preventDefault();
    if(state.installed&&!busy){
      this.#loading.add(info.id);this.render();
      void ensurePluginPackage(info.id).then(async()=>{
        if(this.#disposed||!button.isConnected)return;
        this.#releaseLoading(info.id);this.render();
        if(intent==='enable'){button.setAttribute('aria-pressed','false');button.dataset.enabled='false';button.textContent='Enable';}
        await this.prepare?.(info.id,intent);
        if(this.#disposed||!button.isConnected)return;
        const replay=new MouseEvent('click',{bubbles:true,composed:true,cancelable:true});
        this.#replayed.add(replay);button.dispatchEvent(replay);
      }).catch(error=>{if(!this.#disposed)this.notice(error instanceof Error?error.message:String(error));}).finally(()=>{
        this.#releaseLoading(info.id);
        if(!this.#disposed)this.render();
      });
      return;
    }
    if(!button.matches('.preview-extension-action'))return;
    if (busy) {
      void this.bridge.request('explorer.plugins.cancel',{id:info.id}).catch(e=>this.notice(String(e)));return;
    }
    this.#install([info.id]);
  };
  #releaseLoading(id:string):void {
    this.#loading.delete(id);
    const button=this.#card(id)?.querySelector<HTMLButtonElement>('button.preview-extension-action');
    if(button?.dataset.packageLoadingOwner!==this.#loadingOwner)return;
    delete button.dataset.packageLoadingOwner;
    const active=button.getAttribute('aria-pressed')==='true'||button.dataset.enabled==='true';
    button.textContent=translate(active?'Disable':'Enable');button.disabled=false;
  }
  #isBusy(id:string):boolean {
    return this.#busy.has(id)||activeDownload(this.#states.get(id)?.phase);
  }
  async #restoreReady(id:string):Promise<void> {
    if(this.#disposed || !this.restore?.enabled().has(id))return;
    try{await this.restore.ready(id);}
    catch(error){runtimeEvent('plugin-market','restore enabled package','failed',{id,...runtimeErrorDetails(error)});}
  }
  #install(ids:readonly string[],automatic=false):void {
    const jobs = new Map<string,Download>();
    for(const id of ids){
      const info=PLUGIN_PACKAGES.find(p=>p.id===id);
      if(!info||this.#busy.has(id))continue;
      const operation=beginRuntimeOperation('plugin-market','download',{id,version:info.version,category:info.category,automatic});
      const job:Download={automatic,operation,accepted:false};
      this.#busy.set(id,job);
      jobs.set(id,job);
    }
    if(!jobs.size)return;
    this.render();
    const selected=[...jobs.keys()];
    const params=selected.length===1?{id:selected[0],enqueueOnly:true}:{ids:selected,enqueueOnly:true};
    void this.bridge.request<{accepted?:boolean}>('explorer.plugins.install',params,130_000).then(result=>{
      for(const [id,job] of jobs){
        if(result?.accepted)job.accepted=true;
        else this.#finishInstall(id,job);
      }
      void this.#refresh(true);
    },error=>{
      for(const [id,job] of jobs)this.#finishInstall(id,job,error);
      void this.#refresh(true);
    });
    void this.#refresh();
  }
  #finishInstall(id:string,job:Download,error?:unknown):void {
    this.#busy.delete(id);
    if(error){
      job.operation.finish('failed',runtimeErrorDetails(error));
      if(!job.automatic&&!this.#disposed)this.notice(pluginDownloadMessage(error));
    }else{
      job.operation.finish('installed');
      void this.#restoreReady(id);
    }
  }
  refresh():void {void this.#refresh();}
  async #refresh(afterChange=false,includePreviousTools=false):Promise<void> {
    const prior=this.#refreshJob;
    if(prior){
      await prior;
      if(!afterChange)return;
      if(this.#refreshJob&&this.#refreshJob!==prior)return this.#refreshJob;
    }
    const job=this.#readStates(includePreviousTools);this.#refreshJob=job;
    try{await job;}finally{if(this.#refreshJob===job)this.#refreshJob=undefined;}
  }
  async #readStates(includePreviousTools:boolean):Promise<void> {
    if(this.#disposed)return;
    clearTimeout(this.#timer);
    const accepted = new Map([...this.#busy].filter(([,job])=>job.accepted));
    try {
      const states=await this.bridge.request<PackageState[]>('explorer.plugins.status',includePreviousTools?{includePreviousTools:true}:{});
      if(this.#disposed)return;
      if(this.#statusFailed){runtimeEvent('plugin-market','status','recovered');this.#statusFailed=false;}
      for(const state of states){
        const previous=this.#states.get(state.id);
        if(!previous || previous.installed!==state.installed || previous.phase!==state.phase || previous.error!==state.error)runtimeEvent('plugin-market','package state','changed',{id:state.id,installed:state.installed,phase:state.phase??'idle',downloadedBytes:state.downloaded,totalBytes:state.total,error:state.error});
        this.#states.set(state.id,state);
        const job=accepted.get(state.id);
        if(job && this.#busy.get(state.id)===job){
          if(state.phase==='installed')this.#finishInstall(state.id,job,state.installed?undefined:{code:'PLUGIN_CACHE',message:'The downloaded package could not be verified.'});
          if(state.phase==='failed'||state.phase==='cancelled')
            this.#finishInstall(state.id,job,{code:state.errorCode,message:state.error});
        }
      }
      this.render();
    } catch(error) {
      if(this.#disposed)return;
      if(!this.#statusFailed)runtimeEvent('plugin-market','status','failed',runtimeErrorDetails(error));
      this.#statusFailed=true;
      for(const info of PLUGIN_PACKAGES)this.#states.set(info.id,{id:info.id,installed:false,error:String(error)});
      this.render();
    }
    // Only a live download needs progress observations. Idle state is refreshed
    // on opening and completion, not by a permanent status/hash loop.
    if(this.#busy.size||[...this.#states.values()].some(state=>activeDownload(state.phase)))this.#timer=setTimeout(()=>void this.#refresh(),600);
  }
  render():void {
    if(this.#disposed)return;
    for(const info of PLUGIN_PACKAGES) {
      const card=this.#card(info.id),button=card?.querySelector<HTMLButtonElement>('button.preview-extension-action');
      if(!card||!button)continue;
      const state=this.#states.get(info.id),busy=this.#isBusy(info.id),queued=state?.phase==='queued';
      // An unanswered status poll must not overwrite a verified running runtime.
      const installed=state?state.installed:isPluginPackageLoaded(info.id);
      attribute(card,'data-package-installed',String(installed));
      attribute(card,'data-package-pending',String(!installed||busy));
      const wasDownload=button.dataset.packageAction==='download';
      attribute(button,'data-package-action',!installed||busy?'download':'enable');
      const status=card.querySelector<HTMLElement>('.preview-extension-status');
      if(status&&status.hidden!==(!installed||busy))status.hidden=!installed||busy;
      let download=card.querySelector<HTMLElement>('.preview-extension-download');
      const copy=card.querySelector<HTMLElement>('.preview-extension-copy')!;
      const actions=button.closest<HTMLElement>('.preview-extension-actions')??button;
      if(installed&&!busy){
        download?.remove();
        if(actions.parentElement===copy)card.append(actions);
      }
      else {
        if(!download){
          download=document.createElement('div');download.className='preview-extension-download';
          const label=document.createElement('span');label.className='preview-extension-download-label';
          const progress=document.createElement('progress');progress.max=100;
          download.append(label,progress);
          copy.append(download);
        }
        // Keep all three rows in the text column, independent of icon height.
        if(download.parentElement!==copy)copy.append(download);
        if(actions.parentElement!==copy)copy.append(actions);
        const label=download.querySelector<HTMLElement>('span')!;
        const progress=download.querySelector('progress')!;
        if(progress.hidden!==(!busy||queued))progress.hidden=!busy||queued;
        attribute(progress,'aria-label',t('Download {name}',{name:pluginDisplayName(info.id)}));
        const packageBytes=info.size+(info.resources??[]).reduce((sum,asset)=>sum+asset.size,0);
        const percent=state?.total?Math.min(100,Math.max(0,Math.floor((state.downloaded??0)/state.total*100))):null;
        if(busy){
          if(percent===null)progress.removeAttribute('value');else progress.value=percent;
          const phase=translate(state?.phase==='verifying'?'Verifying':'Downloading');
          text(label,queued?t('plugin.download.queued'):`${phase}${percent===null?'…':` · ${percent}%`}`);
        } else text(label,`${(packageBytes/1024).toFixed(0)} KB · ${translate(state?.error?'Download failed':state?'Not installed':'Checking…')}`);
        attribute(download,'title',state?.error?pluginDownloadMessage(state):'');
      }
      const active=button.getAttribute('aria-pressed')==='true'||button.dataset.enabled==='true';
      if(this.#loading.has(info.id)){attribute(button,'data-package-loading-owner',this.#loadingOwner);text(button,translate('Loading…'));if(!button.disabled)button.disabled=true;continue;}
      const releasedLoading=button.dataset.packageLoadingOwner!==undefined;
      if(releasedLoading){delete button.dataset.packageLoadingOwner;button.disabled=false;}
      if(!installed||busy) {
        text(button,translate(busy?'Cancel':state?'Download':'Checking…'));
        // Checking is guarded by the capture handler, not a disabled lease:
        // a runtime renderer may replace its label before status resolves.
        // Preserve any legitimate runtime busy state while status is unknown.
        if(state&&button.disabled)button.disabled=false;
        attribute(button,'data-enabled','false');attribute(button,'aria-pressed','false');
        attribute(button,'aria-label',t(busy?'Cancel download of {name}':'Download {name}',{name:pluginDisplayName(info.id)}));
      } else if(!isPluginPackageLoaded(info.id)) {
        // A saved enabled preference is not proof of a loaded package. Keep
        // this card actionable while preserving the user's preference bytes.
        text(button,translate('Enable'));if(button.disabled)button.disabled=false;attribute(button,'data-enabled','false');attribute(button,'aria-pressed','false');
        attribute(button,'aria-label',t('Enable {name}',{name:pluginDisplayName(info.id)}));
        const status=card.querySelector<HTMLElement>('.preview-extension-status');
        if(status){text(status,translate('Installed'));attribute(status,'data-enabled','false');}
      } else if(wasDownload||releasedLoading) {
        text(button,translate(active?'Disable':'Enable'));if(button.disabled)button.disabled=false;attribute(button,'aria-label',t(active?'Disable {name}':'Enable {name}',{name:pluginDisplayName(info.id)}));
        const status=card.querySelector<HTMLElement>('.preview-extension-status');if(status&&!active)text(status,translate('Installed'));
      }
      const settings=card.querySelector<HTMLButtonElement>('.particle-settings-trigger');
      if(settings){if(settings.disabled!==(!installed||busy))settings.disabled=!installed||busy;attribute(settings,'title',translate(installed?'Configure plugin':'Download this plugin first'));}
    }
    const select=this.root.querySelector<HTMLSelectElement>('#cle-startupTransition-background');
    if(select)for(const option of select.options){const info=PLUGIN_PACKAGES.find(p=>p.id===option.value);if(info){const available=!!this.#states.get(info.id)?.installed;if(option.disabled!==!available)option.disabled=!available;attribute(option,'title',available?'':translate('Download this background in Preview Market first'));}}
    this.#hoverPreview?.refresh();
  }
  queueRender():void {
    if(this.#disposed||this.#renderQueued)return;
    this.#renderQueued=true;
    queueMicrotask(()=>{this.#renderQueued=false;if(!this.#disposed)this.render();});
  }
  dispose():void {this.#disposed=true;clearTimeout(this.#timer);this.#scope.dispose();for(const id of [...this.#loading])this.#releaseLoading(id);}
}
