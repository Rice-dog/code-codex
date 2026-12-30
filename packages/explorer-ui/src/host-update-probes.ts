import {PULSE_ENABLED,shareAnchor} from './host/pulse-anchor';
import {dotSetupRoot,inspectDotSetup,inspectCollapsedTreePaint,inspectConversationTopPaint,inspectDotBackgroundPaint,inspectDotPanelsPaint,visibleDotPanels,visibleDotPaint,inspectDotTree,inspectNativeSurfaceLayers,inspectSettingsPaint,inspectSplitLayout,inspectTreeTopAlignment,inspectWorkspaceBackingPaint,mountedExplorer,runBackgroundChecks,waitForUpdateMount} from './host-update-background';
import {AccountUsageStore,quotaRemaining} from './features/accounts/quota';
import {quotaElement,updateQuota} from './features/accounts/quota-view';
import {AccountContinuationCycle,apiContinuationSettings,continueAfterQuota,isQuotaExhausted} from './features/accounts/auto-continue';
// Separate, on-demand read-only entry. Never imported by the switch/send path.
import {qualifyHostModules,managerRole,dispatcherRole,rpcManagerService,loadHostResetClient} from '../../../resources/account-host-capabilities.js';
import {ACTIVE_LOCAL_THREAD_SELECTOR,COMPOSER_THREAD_SELECTOR,codex26715Adapter,activePageElements,RIGHT_PANEL_SELECTOR,MAIN_SURFACE_SELECTOR} from './adapters/codex-26.715';
import {nativeFiberChain,pickerOf} from './features/accounts/native-model-menu';
import {capabilities as nativeQuotaCapabilities,composerQuotaSubscriptions,nativeSendState,SEND} from './features/accounts/native-composer-quota';
import {inspectComposerBackdrop} from './native-composer-backdrop';
import {inspectSidePanelOpacity} from './native-side-panel-opacity';
import {welcomeSurfaceState} from './welcome-surface';
import {missingQuickTourTargets} from './quick-tour';
import {discoverCodexAppearanceAdapter,readCodexAppearanceTheme,selectCodexAppearanceAdapter,runCodexAppearanceAction} from './host/appearance/appearance-actions';
import {BACKGROUND_PLUGIN_IDS,inspectComposerAccountLayout,inspectAccountExecution,inspectAccountPanel,inspectClosedMenuIndicators,inspectMarketCards,inspectMenuActions,inspectTreeControl,inspectTreeShortcuts,inspectTreeTitlebarClearance,inspectTreeVersionControl} from './host-update-feature-inspection';
import {wrapOfficialUpdateService} from './official-update-service';
import {UpdatesController,type UpdatesControllerPorts} from './features/workspace/updates';
import {DEFAULT_STARTUP_TRANSITION_SETTINGS,settingsForStartupVideo,startupDefaultClip,startupPlaybackVideoId} from './startup-transition-settings';
import {clipFadeOpacity,moveTimelineBoundary,startupTimelineGeometry} from './startup-transition-timeline';
import {inspectConversationToolbar,inspectNavigationDestination,inspectSecondaryPaint,inspectSecondaryPaintCoverage,inspectToolbarPanelPaint} from './host-navigation-inspection';
import {compatibilityPreviewFile,inspectPreviewTitlebarClearance} from './host/native-preview-titlebar';
import {AccountList} from './features/accounts/account-list';
import {planBadge,updatePlanBadge} from './features/accounts/plan-badge';
import {normalizeLunarSettings} from './effects/lunar-earthrise/model';
import {ACCOUNT_UI_CHANGED,type AccountsInfo} from './features/accounts/contracts';
import {canRetainWorkspaceMount,workspaceAnchor} from './host-update-mount';
import {ApplicationDialog} from './components/application-dialog';
import {showCompatibilityProgress,updateCompatibilityProgress} from './components/compatibility-progress';
import {observeNativeStructure} from './native-structure-changes';
import {DOT_DESTINATION,isNativeDotView} from './host/native-dot-view';
import {NATIVE_DOT_EDITOR,NATIVE_DOT_EDIT_ACTION,NATIVE_DOT_PROFILE_PAINT,NATIVE_DOT_PAINT_SCOPE} from './native-workspace-background';

const documentOwnerKey=Symbol.for('code-codex:document-connection-owner:v2');
const livePromptKey=Symbol.for('code-codex:compatibility-live-prompt:v1');
const visibleNative = (element: HTMLElement): boolean => element.checkVisibility({checkVisibilityCSS:true}) &&
 !element.closest('[inert],[aria-hidden="true"],[data-app-shell-active-page="false"]');
const nativeThreadRows = () => activePageElements<HTMLElement>(document,
 'aside.app-shell-left-panel [data-app-action-sidebar-thread-id]').filter(visibleNative);
const currentRows = () => nativeThreadRows().filter(row => row.matches(ACTIVE_LOCAL_THREAD_SELECTOR + ',[aria-current="page"]'));
const activeNativeThread = (rows=currentRows()): HTMLElement | undefined => {
 const keys = new Set(rows.map(row=>row.getAttribute('data-app-action-sidebar-thread-id')));
 if (keys.size !== 1) return undefined;
 return rows.find(row=>nativeThreadAction(row));
};
function nativeThreadAction(row: HTMLElement): HTMLElement | undefined {
 const controls = [...row.querySelectorAll<HTMLElement>(
  '[data-interactive-row-button],[data-interactive-row-link]:not([tabindex="-1"])')].filter(visibleNative);
 if (controls.length > 0) return controls.length === 1 ? controls[0] : undefined;
 return row.matches('button:enabled,a[href],[data-app-action-sidebar-thread-id][role="button"]:not([aria-disabled="true"]):not([data-sidebar-thread-actions-disabled="true"])') ? row : undefined;
}
function hasUnboundDraft(thread: string): boolean {
 return activePageElements<HTMLElement>(document, '[data-codex-composer-root] :is(textarea,[contenteditable="true"])')
  .some(node => {
   if (!visibleNative(node)) return false;
   // Thread composers persist drafts under the native conversation key across navigation.
   if (node.matches('[data-codex-composer-root][data-composer-placement="thread"] [data-codex-composer]')) {
    const main = node.closest('main');
    const markers = main && activePageElements<HTMLElement>(main, COMPOSER_THREAD_SELECTOR);
    if (markers?.length === 1 && 'local:' + markers[0]!.dataset.aboveComposerConversationId === thread) return false;
   }
   return Boolean((node instanceof HTMLTextAreaElement ? node.value : node.textContent)?.trim() ||
    node.querySelector('img') || node.closest('form')?.querySelector('[data-attachment-id]'));
  });
}
function nativeNavigationBlocker(thread: string | null | undefined): string | undefined {
 if (!thread) return 'The original conversation does not have a unique compatible return target.';
 if (hasUnboundDraft(thread)) return 'An unsent draft or attachment is not bound to the original conversation.';
}
const liveQueueKey=Symbol.for('code-codex:compatibility-live-queue:v1');

export function offerLiveDotCheck(report:string):void {
 const owner=Reflect.get(window,documentOwnerKey);
 const slot=Reflect.get(window,Symbol.for('code-codex:application-menu-capability:v1'));
 if(!owner||owner.pending||typeof slot?.request!=='function'
   ||Reflect.get(window,livePromptKey)===report||document.querySelector('dialog:modal'))return;
 Reflect.get(window,liveQueueKey)?.abort();
 Reflect.set(window,livePromptKey,report);
 const dialog=new ApplicationDialog();
 const lifetime=new AbortController();
 window.addEventListener('pagehide',()=>dialog.dispose(),{once:true,signal:lifetime.signal});
 const show=()=>{
  if(Reflect.get(window,documentOwnerKey)!==owner||owner.pending||document.querySelector('dialog:modal')){lifetime.abort();return;}
  const decision=dialog.confirm('compatibility.liveTitle','compatibility.liveDotDescription');
  const origin=document.querySelector('dialog[data-code-codex-application-dialog]:modal')?.getBoundingClientRect();
  void decision.then(async confirmed=>{
   const ownsDocument=()=>Reflect.get(window,documentOwnerKey)===owner&&!owner.pending&&Reflect.get(window,livePromptKey)===report;
   if(!confirmed||!ownsDocument())return;
   Reflect.set(window,liveQueueKey,lifetime);
   const finish=showCompatibilityProgress(origin);
   try{
    updateCompatibilityProgress('compatibility.progressWaiting');
    const method='explorer.host.updates.observe';
    const params={scope:'live-dot',report};
    const plan=await slot.request(method,params);
    if(plan.status!=='ready'||!ownsDocument()){finish(plan.status==='unchanged'?'skipped':'unsaved');return;}
    const batch=await runLiveWindowChecks(plan.ids,plan.document);
    // A route change can replace the transport. Only the completed receipt crosses it.
    if(lifetime.signal.aborted||Reflect.get(window,liveQueueKey)!==lifetime){finish('unsaved');return;}
    Object.assign(lifetime,{receipt:(key:string)=>key===report && sameDocument(batch.document)
      ? {...batch,requested:plan.ids} : null});
    const result=await slot.request(method,{...params,save:true});
    const {liveOutcome,liveChecked,liveTotal}=result;
    if(result.liveOutcome===undefined){
     finish('unsaved');return;
    }
    const pending=batch.checks.find(c=>c.status==='manual' && plan.ids.includes(c.id));
    finish(liveOutcome==='passed'?'complete':liveOutcome==='issue'?'error':'pending',liveChecked,liveTotal,batch.reason ?? pending?.id ?? (!liveChecked?'focus':undefined));
   }catch(error){
    finish('error');
    console.warn('Code-Codex live compatibility check failed.',error);
   }
  }).finally(()=>{
   if(Reflect.get(window,liveQueueKey)===lifetime)Reflect.deleteProperty(window,liveQueueKey);
   lifetime.abort();
  });
 };
 if(document.hidden)document.addEventListener('visibilitychange',()=>{if(!document.hidden)show();},{once:true,signal:lifetime.signal});
 else show();
}

function afterNativeMount(test:()=>boolean,root:Node=document.body):Promise<boolean>{
 if(test())return Promise.resolve(true);
 return new Promise(resolve=>{
  let frame=0;
  const observer=new MutationObserver(()=>{if(!frame)frame=requestAnimationFrame(()=>{frame=0;if(test())finish(true);});});
  // A busy renderer can service the deadline before the queued animation frame.
  const timeout=setTimeout(()=>finish(test()),4000);
  function finish(ok:boolean){cancelAnimationFrame(frame);observer.disconnect();clearTimeout(timeout);resolve(ok);}
  observer.observe(root,{subtree:true,childList:true,attributes:true,attributeFilter:['aria-current','aria-hidden','inert','aria-busy','data-app-shell-active-page','data-app-action-sidebar-thread-active','data-state','aria-expanded','aria-controls','disabled','aria-disabled','data-disabled','hidden']});
 });
}

async function restoreNativeThread(thread: string, pageClosed: () => boolean, allowBack = true): Promise<boolean> {
 const isRestored = () => pageClosed() && activeNativeThread()?.getAttribute('data-app-action-sidebar-thread-id') === thread;
 if (isRestored()) return true;
 const rows = nativeThreadRows().filter(row => row.getAttribute('data-app-action-sidebar-thread-id') === thread);
 const action = rows.map(nativeThreadAction).find(control=>control!==undefined);
 if (action) action.click();
 else if (allowBack) {
  const back = activePageElements<HTMLElement>(document,'button[aria-label="Back"],button[aria-label="返回"]').filter(visibleNative);
  if (pageClosed() || back.length !== 1) return false;
  back[0]!.click();
 } else return false;
 return afterNativeMount(isRestored);
}

function dismissNativePopup(): void {
 document.activeElement?.dispatchEvent(new KeyboardEvent('keydown',{
  key:'Escape',bubbles:true,cancelable:true
 }));
}

async function inspectLiveDotPanel(): Promise<Pick<Check,'status'|'detail'>> {
 const panel = () => visibleDotPanels(document)[0];
 if (panel()) return inspectDotPanelsPaint(document);
 const controls = activePageElements<HTMLButtonElement>(document,
  'main button[data-orbit-profile-trigger]').filter(button=>!button.disabled&&visibleNative(button));
 const avatars = controls.length > 1 ? controls.filter(button=>button.matches('[class~="group/orbit-profile"] > [aria-expanded]')) : controls;
 const headers = activePageElements<HTMLButtonElement>(document,'button:is([data-dot-sidebar],[data-dot-activity-header-control])[aria-expanded]')
  .filter(button=>!button.disabled&&visibleNative(button));
 const control = headers.length===1 ? headers[0] : avatars.length===1 ? avatars[0] : undefined;
 if (!control) return {status:'manual',detail:'A unique native Dot profile control was not available.'};
 const group = control.closest('[class~="group/orbit-profile"]');
 const edit = () => {
  const button = group?.querySelector<HTMLButtonElement>(NATIVE_DOT_EDIT_ACTION);
  return button && !button.disabled && visibleNative(button) ? button : undefined;
 };
 if (control.ariaExpanded==='true') return {status:'manual',detail:'The Dot activity panel was already open.'};
 let paint: Pick<Check,'status'|'detail'>;
 try {
  control.click();
  const opened = await afterNativeMount(()=>Boolean(panel() || edit()));
  if (opened && !panel()) {
   edit()?.click();
   await afterNativeMount(()=>Boolean(panel()));
  }
  paint = panel() ? inspectDotPanelsPaint(document)
   : {status:'manual',detail:`The native Dot ${control===headers[0]?'sidebar':'profile'} panel did not mount (expanded=${control.ariaExpanded}, connected=${control.isConnected}).`};
 } finally {
  const surface=panel();
  if (surface?.matches(NATIVE_DOT_EDITOR)) dismissNativePopup();
  else {
   // The avatar may remount when Activity docks. Close only the toggle for this panel.
   const id=surface?.closest('[role="region"][id],[role="dialog"][id]')?.id ?? control.getAttribute('aria-controls');
   const toggles=id ? activePageElements<HTMLButtonElement>(document,'button[aria-expanded="true"][aria-controls]')
    .filter(button=>button.getAttribute('aria-controls')===id && !button.hasAttribute('data-orbit-profile-trigger') &&
     !button.disabled && visibleNative(button)) : [];
   if(toggles.length===1) toggles[0]!.click();
   else if (control.isConnected && control.ariaExpanded==='true') control.click();
  }
 }
 if (!await afterNativeMount(()=>!panel()&&(!control.isConnected||control.ariaExpanded!=='true')))
  return {status:'issue',detail:'The test could not close the native Dot profile panel.'};
 return paint;
}

export async function runLiveDotCheck(ids: readonly string[] = ['host.dot-tree-visibility']) {
 const owner = Reflect.get(window,documentOwnerKey);
 const checks: Check[] = [];
 const add = (id: string, result: Pick<Check,'status'|'detail'>) =>
  checks.push({id,...result,scope:'actual-host-confirmed-action'});
 const id = 'host.dot-tree-visibility';
 const dot = activePageElements<HTMLElement>(document,DOT_DESTINATION).filter(visibleNative);
 const original = activeNativeThread();
 const thread = original?.getAttribute('data-app-action-sidebar-thread-id');
 const mounted = () => isNativeDotView() && activePageElements<HTMLElement>(document,'.messaging-root.messaging-embedded').some(visibleNative);
 const result = () => ({document:documentObservation(),checks});
 if (!owner || owner.pending || !document.hasFocus() || document.querySelector('dialog:modal')) return result();
 const alreadyOnDot = mounted() || !!dotSetupRoot(document);
 if (!alreadyOnDot) {
  const blocked = nativeNavigationBlocker(thread) ??
   (dot.length!==1 ? 'No unique native Dot destination was visible.' : undefined);
  if (blocked) {
   add(id,{status:'manual',detail:blocked});
   for (const paint of ['host.dot-background-paint','host.dot-panels-paint'])
    if (ids.includes(paint)) add(paint,{status:'manual',detail:blocked});
   return result();
  }
 }
 if (!alreadyOnDot) dot[0]!.click();
 let opened = false;
 let tree = {status:'manual',detail:'The official Dot conversation did not mount.'} as Pick<Check,'status'|'detail'>;
 try {
 opened = await afterNativeMount(()=>mounted()||!!dotSetupRoot(document));
 if (opened && dotSetupRoot(document)) {
  add('host.dot-onboarding-paint',inspectDotSetup(document));
  tree.detail='Dot setup is awaiting the user. No authorization or configuration was changed.';
 } else if (opened) {
  // The tree and the profile label can mount on different frames of the same route.
  const needsBadge = ids.includes('host.dot-background-paint') &&
   document.documentElement.matches(NATIVE_DOT_PAINT_SCOPE);
  await afterNativeMount(() => inspectDotTree(document).status === 'passed' &&
   (!needsBadge || activePageElements<HTMLElement>(document,NATIVE_DOT_PROFILE_PAINT).some(visibleDotPaint)));
  tree = inspectDotTree(document);
  if (ids.includes('host.dot-background-paint')) add('host.dot-background-paint', inspectDotBackgroundPaint(document));
  if (ids.includes('host.dot-panels-paint')) add('host.dot-panels-paint', await inspectLiveDotPanel());
 }
 } finally {
 if (!alreadyOnDot && (opened || isNativeDotView()) &&
     (Reflect.get(window,documentOwnerKey) !== owner || owner.pending || !await restoreNativeThread(thread!, () => !isNativeDotView() && !dotSetupRoot(document)))) {
  tree = {status:'issue',detail:'The original conversation could not be confirmed after the official Dot action.'};
 } else if (tree.status === 'passed') {
  tree.detail += alreadyOnDot ? ' The original Dot page remained open.' : ' The original conversation was restored.';
 }
 }
 if (ids.includes(id) || tree.status === 'issue') checks.unshift({id,...tree,scope:'actual-host-confirmed-action'});
 return result();
}

async function runLiveSettingsPage(inspectPaint: () => void): Promise<Pick<Check,'status'|'detail'>> {
 const original = activeNativeThread();
 const thread = original?.getAttribute('data-app-action-sidebar-thread-id');
 const settingsLabel = /^(settings|设置)$/i;
 const settingsNavigation = () => activePageElements<HTMLElement>(document,'nav[aria-label]')
  .filter(nav=>visibleNative(nav)&&settingsLabel.test(nav.getAttribute('aria-label')??''));
 const settingsPanels = () => activePageElements<HTMLElement>(document,'[data-settings-panel]').filter(visibleNative);
 const settingsPage = () => settingsPanels().length > 0 || settingsNavigation().length > 0;
 const settingsReady = () => settingsPage() &&
  !settingsNavigation().some(nav=>nav.getAttribute('aria-busy')==='true');
 if (settingsPage()) {
  inspectPaint();
  return {status:'passed',detail:'The original official Settings page was mounted and remained open.'};
 }
 const blocked = nativeNavigationBlocker(thread);
 if (blocked || !thread)
  return {status:'manual',detail:blocked??'The official conversation identity was not available.'};
 const menuLabel = /^(open settings|open profile menu|打开设置|打开个人资料菜单|打开个人信息菜单)$/i;
 const triggers = activePageElements<HTMLButtonElement>(document,'button[aria-label]').filter(node =>
  visibleNative(node) && menuLabel.test(node.getAttribute('aria-label') ?? ''));
 if (triggers.length !== 1) return {status:'manual',detail:'No unique official profile or Settings control was visible.'};
 const owner = Reflect.get(window,documentOwnerKey);
 const trigger = triggers[0]!;
 const opensMenu = trigger.getAttribute('aria-haspopup') === 'menu';
 if (opensMenu) {
  if (trigger.getAttribute('aria-expanded') !== 'true') {
   // The native profile popover has both standard pointer-down and hover-enabled click variants.
   trigger.dispatchEvent(new PointerEvent('pointerdown',{pointerType:'mouse',button:0,bubbles:true,cancelable:true}));
   if (trigger.getAttribute('aria-expanded') !== 'true') trigger.dispatchEvent(new MouseEvent('click',{button:0,detail:1,bubbles:true,cancelable:true}));
  }
  const menu = () => {
   const popup = document.getElementById(trigger.getAttribute('aria-controls') ?? '');
   const scopes = popup ? [popup] : activePageElements<HTMLElement>(document,'[role="menu"][aria-labelledby]')
    .filter(node=>trigger.id && node.getAttribute('aria-labelledby')===trigger.id);
   return scopes.flatMap(scope=>[...scope.querySelectorAll<HTMLElement>('[role="menuitem"]')]).filter(node =>
    visibleNative(node) && !node.matches('[data-disabled],[aria-disabled="true"]') &&
    (settingsLabel.test(node.getAttribute('aria-label')?.trim() ?? '') ||
     [...node.querySelectorAll('span:not([aria-hidden="true"])')].some(label=>settingsLabel.test(label.textContent?.trim()??'')) ||
     settingsLabel.test((node.textContent ?? '').replace(/(?:Ctrl|Control|⌘)\s*\+?\s*,$/i,'').trim())));
  };
  if (!await afterNativeMount(() => menu().length === 1)) {
   if (trigger.getAttribute('aria-expanded') === 'true')
    dismissNativePopup();
   return {status:'manual',detail:'The official profile menu did not expose a unique Settings command.'};
  }
  menu()[0]!.click();
 } else {
  trigger.click();
 }
 const opened = await afterNativeMount(settingsReady);
 if (opened) inspectPaint();
 if (Reflect.get(window,documentOwnerKey) !== owner)
  return {status:'issue',detail:'The window changed ownership before the official Settings action could restore it.'};
 const restored = () => !settingsPage() && activeNativeThread()?.getAttribute('data-app-action-sidebar-thread-id') === thread;
 if (!restored() && settingsPage()) {
  const enabled = (control: HTMLElement) => visibleNative(control) && !control.matches(':disabled,[aria-disabled="true"],[data-disabled]');
  const label = (control: HTMLElement) => (control.getAttribute('aria-label') || control.textContent || '').trim();
  const findOfficialBack = () => {
   const settingsBack = activePageElements<HTMLElement>(document,'button,[role="link"],a[href]').filter(control=>
    enabled(control) && /^(back to app|返回应用|返回应用程序)$/i.test(label(control)));
   if (settingsBack.length === 1) return settingsBack[0];
   const shellBack = activePageElements<HTMLButtonElement>(document,
    ':is([data-app-shell-titlebar],[data-app-shell-application-menu-bar]) button[aria-label]').filter(control=>
    enabled(control) && !control.closest('main,[data-settings-panel],nav[aria-label]') && /^(back|返回|后退)$/i.test(label(control)));
   return shellBack.length === 1 ? shellBack[0] : undefined;
  };
  // The settings content can mount before its active shell has replaced the retained toolbar.
  const canRestore = () => Reflect.get(window,documentOwnerKey) === owner &&
   !owner.pending && document.hasFocus() && !document.querySelector('dialog:modal') && !hasUnboundDraft(thread);
  const hasOriginalRow = () => nativeThreadRows().some(row=>
   row.getAttribute('data-app-action-sidebar-thread-id')===thread && !!nativeThreadAction(row));
  await afterNativeMount(() => !canRestore() || !settingsPage() || !!findOfficialBack() || hasOriginalRow());
  const officialBack = canRestore() && settingsPage() ? findOfficialBack() : undefined;
  officialBack?.click();
  if (officialBack) await afterNativeMount(() => !canRestore() || !settingsPage());
  if (canRestore() && settingsPage() && !hasOriginalRow()) {
   const home = activePageElements<HTMLButtonElement>(document,
    '[data-app-navigation-rail] button[data-sidebar-destination="builtin:home"]').filter(enabled);
   if (home.length === 1) {
    home[0]!.click();
    await afterNativeMount(() => !canRestore() || restored() || (!settingsPage() && hasOriginalRow()));
   }
  }
  const returned = restored();
  if (!returned && (!canRestore() || !await restoreNativeThread(thread,() => !settingsPage(),false))) {
   const detail = officialBack ? 'Official Settings opened, but its Back action did not restore the original conversation.'
    : 'Official Settings opened, but the native navigation could not restore the original conversation.';
   return {status:'issue',detail};
  }
 }
 if (!await afterNativeMount(restored))
  return {status:'issue',detail:'The original conversation could not be confirmed after the official Settings action.'};
 return opened ? {status:'passed',detail:'The official Settings page mounted and the original conversation was restored.'}
  : {status:'manual',detail:'The official Settings action did not mount its navigation.'};
}

function sameDocument(expected:ReturnType<typeof documentObservation>){
 const current=documentObservation();
 return !!current && current.owner===expected?.owner && current.buildId===expected?.buildId &&
  current.documentStartedAt===expected?.documentStartedAt;
}

export async function runLiveWindowChecks(ids:readonly string[],expected?:ReturnType<typeof documentObservation>){
 const owner=Reflect.get(window,documentOwnerKey);
 const checks:Check[]=[];
 const batch=(reason?:string)=>({document:documentObservation(),checks,reason});
 if(expected && !sameDocument(expected))return batch('changed');
 if(!isNativeDotView() || ids.every(id=>id==='host.dot-tree-visibility'))return runWorkspaceChecks(ids);
 const dot=document.querySelector<HTMLElement>(DOT_DESTINATION+'[aria-current="page"]')!;
 const destination=dot.dataset.sidebarDestination;
 const currentDot=()=>activePageElements<HTMLElement>(document,DOT_DESTINATION).find(n=>n.dataset.sidebarDestination===destination && visibleNative(n));
 const onDot=()=>currentDot()?.ariaCurrent==='page';
 const blocked=(reason:string)=>{
  for(const id of ids) checks.push({id,status:'manual',scope:'actual-host-confirmed-action',detail:'Dot workspace check pending: '+reason});
  return batch(reason);
 };
 if(!document.hasFocus() || document.querySelector('dialog:modal'))return blocked('focus');
 if(hasUnboundDraft(''))return blocked('draft');
 const rows=nativeThreadRows().filter(n=>n.dataset.appActionSidebarThreadId?.startsWith('local:') && nativeThreadAction(n));
 const previous=[...document.querySelectorAll<HTMLElement>(COMPOSER_THREAD_SELECTOR)]
  .map(n=>rows.find(row=>row.dataset.appActionSidebarThreadId==='local:'+n.dataset.aboveComposerConversationId)).find(Boolean);
 const row=previous??rows[0];
 if(!row)return blocked('thread');
 const thread=row.dataset.appActionSidebarThreadId;
 try {
  nativeThreadAction(row)!.click();
  if(!await afterNativeMount(()=>!isNativeDotView() && activeNativeThread()?.dataset.appActionSidebarThreadId===thread && !!mountedExplorer()))
   return blocked('workspace');
  checks.push(...(await runWorkspaceChecks(ids)).checks);
 } finally {
  if(!onDot()){
   if(Reflect.get(window,documentOwnerKey)===owner && activeNativeThread()?.dataset.appActionSidebarThreadId===thread && !hasUnboundDraft(thread!))currentDot()?.click();
   if(!await afterNativeMount(onDot)){
    const id=ids[0]!;
    const existing=checks.find(c=>c.id===id);
    const failure:Check={id,status:'issue',scope:'actual-host-confirmed-action',detail:'Could not restore the original Dot page.'};
    if(existing)Object.assign(existing,failure);else checks.push(failure);
   }
  }
 }
 return batch();
}
async function runWorkspaceChecks(ids:readonly string[]){
 const owner=Reflect.get(window,documentOwnerKey);
 const allowed=()=>owner&&!owner.pending&&Reflect.get(window,documentOwnerKey)===owner&&document.hasFocus()
  &&!document.querySelector('dialog:modal');
 const checks:Check[]=[];
 const record = (id: string, result: Pick<Check,'status'|'detail'>) => {
  if (ids.includes(id)) checks.push({id,...result,scope:'actual-host-confirmed-action'});
 };
 // Attribute overlap only. A long task may also include native application work.
 const phases:{name:string;start:number;end:number}[]=[];
 const tasks:PerformanceEntry[]=[];
 const resizeTimes:number[]=[];
 const resize=(event:ErrorEvent)=>{if(event.message.startsWith('ResizeObserver loop'))resizeTimes.push(performance.now());};
 const observer=PerformanceObserver.supportedEntryTypes.includes('longtask')
  ? new PerformanceObserver(entries=>tasks.push(...entries.getEntries())):undefined;
 const measure=async<T>(name:string,action:()=>Promise<T>|T)=>{
  const phase={name,start:performance.now(),end:0};
  phases.push(phase);
  try{return await action();}finally{phase.end=performance.now();}
 };
 const runStep = async (stepIds:readonly string[], detail:string, run:()=>void|Promise<void>) => {
  try { await measure(stepIds[0]!,run); }
  catch {
   for (const id of stepIds)
    if (!checks.some(check=>check.id===id)) record(id,{status:'issue',detail});
  }
 };
 observer?.observe({type:'longtask'});
 window.addEventListener('error',resize);
 try{
 if(ids.includes('host.preview-titlebar-clearance')&&allowed()){
  await runStep(['host.preview-titlebar-clearance'],'The confirmed file preview operation did not finish.',async()=>{
   updateCompatibilityProgress('compatibility.progressPreview');
   const id='host.preview-titlebar-clearance';
   const add=(status:Check['status'],detail:string)=>checks.push({id,status,detail,scope:'actual-host-confirmed-action'});
   const getTree=()=>mountedExplorer() as (HTMLElement & {compatibilityPreviewReady?:boolean;openCompatibilityPreview?(index:number,path:string):void})|undefined;
   const readyTree=()=>getTree()?.compatibilityPreviewReady!==false;
   if(!readyTree())await afterNativeMount(readyTree);
   const tree=getTree();
   if(!allowed()||tree?.compatibilityPreviewReady===false){
    add('manual','The active workspace or its preview surface is not ready.');
    return;
   }
   const rows=[...tree?.shadowRoot?.querySelectorAll<HTMLElement>('.tree-row[data-node-kind="file"]')??[]]
    .filter(row=>row.dataset.inaccessible!=='true'&&row.dataset.change!=='deleted'&&row.checkVisibility()&&compatibilityPreviewFile(row.dataset.path??''));
   const selected=rows.find(row=>row.getAttribute('aria-selected')==='true');
   const candidate=selected??(tree?.openCompatibilityPreview?rows[0]:undefined);
   const preview=()=>activePageElements(document,'main > *').find(node=>node.localName.startsWith('code-codex-main-preview-v'))?.shadowRoot;
   const tab=(root:ShadowRoot|null|undefined,path:string)=>[...root?.querySelectorAll<HTMLElement>('[data-tab-kind="file"]')??[]]
    .find(node=>node.dataset.path===path);
   const path=candidate?.dataset.path;
   if(!candidate||!path||tree?.dataset.placement!=='inline'||preview()){
    add('manual','A mounted text file in the inline tree and an empty preview workspace are required.');
   }else{
    const active=tree?.shadowRoot?.activeElement;
    if(tree.openCompatibilityPreview)tree.openCompatibilityPreview(Number(candidate.dataset.index),path);
    else candidate.click();
    if(!tree.openCompatibilityPreview)await afterNativeMount(()=>!!tab(preview(),path));
    const root=preview();
    if(root&&tab(root,path)){
     const ready=await afterNativeMount(()=>!!root.querySelector('.preview-content')&&!root.querySelector('[aria-busy="true"]'),root);
     const result=!ready?{status:'manual' as const,detail:'The file preview did not report a rendered panel.'}
      :root.querySelector('.view-state.error,.view-state.unsupported')
       ?{status:'issue' as const,detail:'The selected file opened a preview error or unsupported-file state.'}
       :inspectPreviewTitlebarClearance(document);
     const close=[...root.querySelectorAll<HTMLButtonElement>('button[data-close-path]')].find(node=>node.dataset.closePath===path);
     if(close&&Reflect.get(window,documentOwnerKey)===owner){
      close.click();
      const restored=await afterNativeMount(()=>!tab(preview(),path));
      if(active instanceof HTMLElement&&active.isConnected)active.focus({preventScroll:true});
      add(restored?result.status:'issue',restored?result.detail+' The test tab closed.':'The test file preview did not close.');
     }else add('manual','The original preview ownership could not be confirmed.');
    }else add('manual','The selected file did not mount a matching preview tab in the active workspace.');
   }
  });
 }
 const marketIds=['host.market-scroll-action','host.background-hover-playback'];
 if(marketIds.some(id=>ids.includes(id))&&allowed()){
  await runStep(marketIds,'The confirmed market operation did not finish.',async()=>{
   updateCompatibilityProgress('compatibility.progressMarket');
   const result=await exerciseMarket(allowed,ids.includes('host.background-hover-playback'));
   record('host.market-scroll-action',result.scroll);
   record('host.background-hover-playback',result.hover);
  });
 }
 const dotIds = ['host.dot-tree-visibility','host.dot-background-paint','host.dot-panels-paint'];
 const paintIds = ['host.workspace-backing-paint','host.conversation-top-paint','host.toolbar-share-paint'];
 const needsBackground = ['host.live-background-switch','host.dot-background-paint','host.dot-panels-paint','host.settings-paint',...paintIds]
  .some(id=>ids.includes(id));
 const explorer = mountedExplorer() as (HTMLElement & {
  checkCompatibilityAppearance?(kind:'settings'|'background', inspect?:()=>void|Promise<void>):Promise<Pick<Check,'status'|'detail'>>
 })|undefined;
 let settings: Pick<Check,'status'|'detail'> | undefined;
 let viewsRan = false;
 const inspectViews = async () => {
  viewsRan = true;
  if (dotIds.some(id=>ids.includes(id)) && allowed()) {
   updateCompatibilityProgress('compatibility.progressDot');
   await runStep(dotIds,'The confirmed Dot operation did not finish.',async()=>{
    checks.push(...(await runLiveDotCheck(ids)).checks);
   });
  }
  if ((ids.includes('host.live-appearance-setting') || ids.includes('host.settings-paint')) && allowed()) {
   updateCompatibilityProgress('compatibility.progressSettings');
   await runStep(['host.live-appearance-setting','host.settings-paint'],'The confirmed Settings operation did not finish.',async()=>{
    settings = await runLiveSettingsPage(()=>{
     try { record('host.settings-paint',inspectSettingsPaint(document)); }
     catch { record('host.settings-paint',{status:'issue',detail:'The mounted Settings paint could not be inspected.'}); }
    });
    if (settings.status !== 'passed' && !checks.some(c=>c.id==='host.settings-paint'))
     record('host.settings-paint',settings);
   });
  }
 };
 if (needsBackground && allowed()) {
  updateCompatibilityProgress('compatibility.progressBackground');
  let background: Pick<Check,'status'|'detail'> = {status:'manual',detail:'The reversible background check is unavailable.'};
  try {
   if (explorer?.checkCompatibilityAppearance) {
    background = await measure('host.live-background-switch',()=>explorer.checkCompatibilityAppearance!('background',async()=>{
     const mains=activePageElements(document,MAIN_SURFACE_SELECTOR);
     record('host.workspace-backing-paint',inspectWorkspaceBackingPaint(document,mains.length===1?mains[0]:undefined,mountedExplorer()));
     record('host.conversation-top-paint',inspectConversationTopPaint(document));
     record('host.toolbar-share-paint',inspectConversationToolbar(document)('share',true));
     await inspectViews();
    }));
   }
  } catch {
   background = {status:'issue',detail:'The confirmed background operation did not finish.'};
  }
  record('host.live-background-switch',background);
 }
 if (!viewsRan) await inspectViews();
 if (settings && ids.includes('host.live-appearance-setting')) {
  const restoredExplorer=mountedExplorer() as typeof explorer;
  if (settings.status==='passed' && allowed() && restoredExplorer?.checkCompatibilityAppearance) {
   try {
    const appearance=await measure('host.live-appearance-setting',()=>restoredExplorer.checkCompatibilityAppearance!('settings'));
    settings={status:appearance.status,detail:`${settings.detail} ${appearance.detail}`};
   } catch {
    settings={status:'issue',detail:'The confirmed appearance preference check did not finish.'};
   }
  } else if (settings.status==='passed') {
   settings={status:'manual',detail:settings.detail+' The official theme change and restoration were not exercised.'};
  }
  record('host.live-appearance-setting',settings);
 }
 }finally{
  window.removeEventListener('error',resize);
  if(observer){tasks.push(...observer.takeRecords());observer.disconnect();}
 }
 for(const {name,start,end} of phases){
  const check=checks.find(c=>c.id===name);
  if(!check)continue;
  const longest=observer?Math.max(0,...tasks.filter(t=>t.startTime<end&&t.startTime+t.duration>start).map(t=>t.duration)):null;
  const resizeLoops=resizeTimes.filter(t=>t>=start&&t<=end).length;
  check.detail+=` Elapsed ${Math.round(end-start)}ms, overlapping long task max ${longest===null?'unavailable':Math.round(longest)+'ms'}, ResizeObserver loops ${resizeLoops}. Overlap does not establish cause.`;
 }
 updateCompatibilityProgress('compatibility.progressSaving');
 return {document:documentObservation(),checks,reason:undefined};
}
export function inspectCompanionDock(tree:HTMLElement|undefined):Pick<Check,'status'|'detail'> {
 if (!tree && isNativeDotView()) {
  const hosts=document.querySelectorAll<HTMLElement>('[data-code-codex-owned="true"][data-placement]');
  if(hosts.length===1) tree=hosts[0];
 }
 const choices=[...tree?.shadowRoot?.querySelectorAll<HTMLElement>('[data-pixel-character]')??[]];
 const partners=activePageElements<HTMLElement>(document,'[data-pixel-companion]').filter(visibleNative);
 if (!partners.length) return {status:'manual',detail:'No pixel companion is visible on the current composer.'};
 if (!choices.length) return {status:'manual',detail:'The companion selection controls are unavailable.'};
 const selected=new Set(choices.filter(n=>n.getAttribute('aria-pressed')==='true').map(n=>n.dataset.pixelCharacter));
 const surfaces=activePageElements<HTMLElement>(document,'[data-codex-composer-root] :is([data-composer-surface-variant],[data-composer-radius-variant])').filter(visibleNative);
 if (surfaces.length!==1) return {status:'manual',detail:'The active composer edge is not unique.'};
 const edge=surfaces[0]!.getBoundingClientRect();
 const valid=partners.length===selected.size && partners.every(node=>{
  const rect=node.getBoundingClientRect();
  return !!node.dataset.pixelCompanion && selected.delete(node.dataset.pixelCompanion) && rect.width>0 &&
   Math.abs(rect.bottom-edge.top)<=1 && rect.left>=edge.left-1 && rect.right<=edge.right+1 &&
   !!node.shadowRoot?.querySelector('canvas')?.checkVisibility();
 });
 return {status:valid?'passed':'issue',detail:valid?`All ${partners.length} selected companion hosts align with the current composer edge. Gesture and task events were not simulated.`:'The visible companion identities, canvases or bounds disagree with the selection and active composer.'};
}

function inspectCachedAccountCards():Check[] {
 const runtime=(window as unknown as Record<symbol,{adapter?:{info?:AccountsInfo;usage?:AccountUsageStore}}|undefined>)[Symbol.for('code-codex:multi-account-runtime:v1')];
 const info=runtime?.adapter?.info;
 const observations=(observer:(kind:'identity'|'quota')=>{status:Check['status'];detail:string}):Check[]=>
  (['identity','quota'] as const).map(kind=>{
   const id='host.account-panel-'+kind;
   return {id:'isolated.'+id,evidenceFor:id,scope:'isolated-live-cache',...observer(kind)};
  });
 if(!info?.owner.id||!info.owner.label)
  return observations(()=>({status:'manual',detail:'No previously observed account identity is available for isolated card rendering.'}));
 const host=document.createElement('div');
 const shadow=host.attachShadow({mode:'open'});
 const panel=document.createElement('div');
 panel.className='accounts-panel';
 shadow.append(panel);
 const list=new AccountList(shadow,panel,()=>{throw Error('Compatibility account cards have no actions.');});
 try{
  list.render(info,false,runtime?.adapter?.usage);
  return observations(kind=>inspectAccountPanel(host,kind,true));
 } finally{list.dispose();}
}

function checkAccountRoutingContract():Check[] {
 const info={nativeRouting:true,selected:{fixture:'child'},nativeRoutes:{fixture:'child'}};
 const globals:Record<symbol,unknown>={
  [documentOwnerKey]:{nativeBinding:'new',retainedAccounts:{nativeBinding:'old'}},
  [Symbol.for('code-codex:accounts-capability:v1')]:{request:{runtimeIdentity:'old'}},
  [Symbol.for('code-codex:multi-account-runtime:v1')]:{enabled:true,adapter:{
   request:{runtimeIdentity:'new'},info,
   status:()=>({supported:true,active:true,conversationId:'fixture',sendBlocked:false}),
  }},
 };
 const retained=inspectAccountExecution(globals);
 const handoff=globals[accountHandoffKey]={binding:'new',state:'waiting'};
 const waiting=inspectAccountHandoff(globals);
 handoff.state='committed';
 const mismatch=inspectAccountHandoff(globals);
 globals[documentOwnerKey]={nativeBinding:'new'};
 globals[Symbol.for('code-codex:accounts-capability:v1')]={request:{runtimeIdentity:'new'}};
 const committed=inspectAccountExecution(globals);
 info.nativeRoutes.fixture='host';
 const stale=inspectAccountExecution(globals);
 return [
  {id:'isolated.host.account-hot-handoff',evidenceFor:'host.account-hot-handoff',scope:'controlled-production-regression',
   status:waiting.status==='manual'&&mismatch.status==='issue'&&inspectAccountHandoff(globals).status==='passed'?'passed':'issue',
   detail:'A pending account binding, a mismatched commit and the correct commit were distinguished.'},
  {id:'isolated.host.account-execution-owner',evidenceFor:'host.account-execution-owner',scope:'controlled-production-regression',
   status:retained.owner.status==='manual'&&committed.owner.status==='passed'?'passed':'issue',
   detail:'The account owner probe distinguishes a retained executor from a committed endpoint.'},
  {id:'isolated.host.account-execution-route',evidenceFor:'host.account-execution-route',scope:'controlled-production-regression',
   status:committed.route.status==='passed'&&stale.route.status==='issue'?'passed':'issue',
   detail:'The route probe accepts a matching saved route and rejects a stale route that can still send.'},
 ];
}

export {inspectCollapsedTreePaint} from './host-update-background';

type Check={id:string;status:'passed'|'issue'|'manual';scope:string;detail:string;evidenceFor?:string;packages?:string[]};
type MarketResult=Pick<Check,'status'|'detail'>;

async function hoverIcon(icon:HTMLElement,market:HTMLElement):Promise<MarketResult>{
 const pointer=(type:string)=>icon.dispatchEvent(new PointerEvent(type,{bubbles:true,pointerType:'mouse'}));
 const controller=new AbortController();
 let video:HTMLVideoElement|undefined, frame:number|undefined,timer:number|undefined;
 let played=false;
 try{
  played=await new Promise<boolean>(resolve=>{
   const stop=()=>resolve(false);
   const {signal}=controller;
   timer=window.setTimeout(stop,5000);
   window.addEventListener('blur',stop,{signal});
   market.addEventListener('error',stop,{capture:true,signal});
   market.addEventListener('toggle',event=>{
    const target=event.target;
    if(!(target instanceof HTMLVideoElement)||!target.matches('.background-hover-preview:popover-open'))return;
    video=target;
    frame=target.requestVideoFrameCallback(()=>resolve(!target.paused&&target.videoWidth>0&&target.checkVisibility()));
   },{capture:true,signal});
   pointer('pointerover');
  });
 }finally{
  controller.abort();
  clearTimeout(timer);
  if(frame!==undefined)video?.cancelVideoFrameCallback(frame);
  pointer('pointerout');
 }
 if(!played||!video)return {status:document.hasFocus()?'issue':'manual',detail:'No visible video frame was confirmed after icon hover.'};
 return !video.isConnected&&video.paused&&!video.hasAttribute('src')
  ? {status:'passed',detail:'The installed background icon opened a video, rendered a frame and released its source on pointer exit.'}
  : {status:'issue',detail:'The market hover video was not released on pointer exit.'};
}

export async function exerciseMarket(allowed:()=>boolean,play:boolean){
 const tree=mountedExplorer() as (HTMLElement & {openPreviewMarket?(allowFirstLook:boolean):void})|undefined;
 const market=tree?.shadowRoot?.querySelector<HTMLElement>('.preview-market-popover');
 const close=market?.querySelector<HTMLButtonElement>('.preview-market-close');
 const list=market?.querySelector<HTMLElement>('.preview-market-list');
 let scroll:MarketResult={status:'manual',detail:'A closed market with a scrollable appearance list is required.'};
 let hover:MarketResult={status:'manual',detail:'No visible idle market with an installed background icon was available.'};
 if(!tree?.openPreviewMarket||!market?.hidden||!close||!list||!allowed())return {scroll,hover};
 const focus=tree.shadowRoot?.activeElement??document.activeElement;
 const original=list.scrollTop;
 try{
  tree.openPreviewMarket(false);
  const limit=list.scrollHeight-list.clientHeight;
  if(limit>0){
   const start=list.scrollTop;
   list.scrollTop=start===0?Math.min(72,limit):0;
   const moved=list.scrollTop!==start;
   list.scrollTop=start;
   scroll=moved&&list.scrollTop===start&&inspectMarketScroll(document).status==='passed'
    ? {status:'passed',detail:'The live market list moved and returned to its starting offset.'}
    : {status:'issue',detail:'The market list did not scroll and restore.'};
  }
  if(play){
   const icon=[...list.querySelectorAll<HTMLElement>('.preview-extension[data-package-installed="true"][data-package-pending="false"] .preview-extension-icon[data-plugin-icon]')]
    .find(e=>e.dataset.pluginIcon!=='custom-background'&&BACKGROUND_PLUGIN_IDS.includes(e.dataset.pluginIcon!)&&e.checkVisibility());
   if(icon){
    const box=list.getBoundingClientRect(),rect=icon.getBoundingClientRect();
    if(rect.top<box.top||rect.bottom>box.bottom)list.scrollTop+=rect.top-box.top-48;
    // Flush this scroll before the production scroll listener can dismiss the hover.
    await new Promise(requestAnimationFrame);
    if(allowed()&&!market.hidden&&icon.isConnected)hover=await hoverIcon(icon,market);
   }
  }
 }finally{
  list.scrollTop=original;
  if(!market.hidden)close.click();
  if(focus instanceof HTMLElement&&focus.isConnected)focus.focus({preventScroll:true});
 }
 if(!market.hidden)scroll={status:'issue',detail:'The compatibility check did not close the market.'};
 return {scroll,hover};
}

export function inspectMarketScroll(root:Document):Pick<Check,'status'|'detail'> {
 const roots=Array.from(root.querySelectorAll<HTMLElement>('[data-code-codex-owned="true"]'),h=>h.shadowRoot);
 const lists=roots.flatMap(r=>Array.from(r?.querySelectorAll<HTMLElement>('.preview-market-list')??[])).filter(e=>!e.hidden&&e.getBoundingClientRect().height>0);
 if(!lists.length&&roots.some(r=>r?.querySelector('.preview-market-popover:not([hidden])')?.getBoundingClientRect().height))
  return {status:'manual',detail:'Probe error: the open market has no measurable list.'};
 if(!lists.length)return {status:'manual',detail:'Open Plugin Market to inspect its native scroll container; wheel, keyboard and scrollbar interaction need their separate scenario.'};
 const blocked=lists.some(e=>!['auto','scroll'].includes(getComputedStyle(e).overflowY));
 return {status:blocked?'issue':'passed',detail:blocked?'The mounted plugin list blocks native vertical scrolling.':'The mounted plugin list permits native vertical scrolling. This read-only check does not move it.'};
}
export function inspectBackgroundHoverPreview(root: Document): Pick<Check, 'status' | 'detail'> {
 const markets = Array.from(root.querySelectorAll<HTMLElement>('[data-code-codex-owned="true"]'))
   .map(host => host.shadowRoot?.querySelector<HTMLElement>('.preview-market-popover:not([hidden])')).filter(market => market != null);
 if (!markets.length) return {status:'manual',detail:'Plugin Market is not open in the observed document.'};
 const qualified = markets.length === 1 && markets[0]?.dataset.backgroundHoverPreview === 'ready';
 return {status:qualified?'passed':'issue',detail:qualified?'The visible market has the scoped background hover preview attached. Playback and disposal are verified separately.':'The visible market has no unique scoped background hover preview.'};
}
const observationKey=Symbol.for('code-codex:host-update-observation:v1');
const accountHandoffKey=Symbol.for('code-codex:account-handoff-observation:v1');
function inspectAccountHandoff(source:object=window) {
 const owner=Reflect.get(source,documentOwnerKey);
 const observation=Reflect.get(source,accountHandoffKey);
 const capability=Reflect.get(source,Symbol.for('code-codex:accounts-capability:v1'))?.request;
 const version=(value:unknown)=>typeof value==='string'&&/^\d+\.\d+\.\d+$/.test(value)?value:'unobserved';
 const ui=version(owner?.version), endpoint=version(capability?.runtimeVersion);
 const status=owner?.nativeBinding&&observation?.binding===owner.nativeBinding?observation.state:undefined;
 const versions=`UI ${ui}, account endpoint ${endpoint}, previous account endpoint ${version(observation?.from)}.`;
 switch(status){
  case 'committed':
   return capability?.runtimeIdentity===owner.nativeBinding
    ? {status:'passed' as const,detail:`The account endpoint committed to the current UI. ${versions}`}
    : {status:'issue' as const,detail:`The account handoff completed with a different endpoint. ${versions}`};
  case 'retrying-error':{
   const code=typeof observation.code==='string'&&/^[A-Z][A-Z0-9_-]{1,63}$/.test(observation.code)?observation.code:'unclassified';
   return {status:'issue' as const,detail:`The last account handoff attempt failed (${code}); the existing retry has not settled. ${versions}`};
  }
  case 'disabled': return {status:'manual' as const,detail:`Account endpoint is disabled in this build. ${versions}`};
  default: return {status:'manual' as const,detail:`Awaiting an account handoff receipt for the live document. ${versions}`};
 }
}
const documentObservation=()=>{
 const owner=Reflect.get(window,documentOwnerKey);
 return owner&&!owner.pending?{
  owner:owner.version,documentStartedAt:performance.timeOrigin,
  buildId:window.__codeCodexRuntimeOwner?.tagName.match(/-b([a-f0-9]{12})$/)?.[1],
 }:null;
};
const receiptKey=Symbol.for('code-codex:account-acceptance-events:v1');
type AccountReceipts=Map<string,{start:number;value:string}>;
function currentReceipts():AccountReceipts|undefined {
 const observer=Reflect.get(window,receiptKey);
 return observer?.owner===Reflect.get(window,documentOwnerKey)?observer?.receipts:undefined;
}
function accountObservations():Check[]{
 const adapter=Reflect.get(window,Symbol.for('code-codex:multi-account-runtime:v1'))?.adapter as {info:AccountsInfo;usage:AccountUsageStore}|undefined;
 let known=0,missing=0,available=0,expired=0,invalid=0;
 if(adapter?.info&&!Array.isArray(adapter.info.connections))invalid++;
 else if(adapter?.info&&adapter.usage?.assets){
  const ids=['host',...adapter.info.connections.filter(c=>!c.api).map(c=>c.id)];
  for(const id of ids){
   const {cards,availableCount}=adapter.usage.assets(id);
   if(availableCount==null||cards===null){missing++;continue;}
   known++;
   if(!Array.isArray(cards)||!Number.isInteger(availableCount)||cards.some(c=>!c||typeof c.id!=='string'||typeof c.status!=='string')){invalid++;continue;}
   const usable=cards.filter(c=>c.status==='available');
   available+=usable.length;
   expired+=usable.filter(c=>c.expiresAt!==null&&c.expiresAt*1000<=Date.now()).length;
   if(new Set(cards.map(c=>c.id)).size!==cards.length||availableCount!==usable.length)invalid++;
  }
 }
 const receipts=currentReceipts();
 const receipt=(name:string,expected:string)=>{
  const value=receipts?.get(name)?.value;
  const status:Check['status']=value==='confirmed'?'passed':value==='failed'||value==='refresh-failed'||value==='contract-mismatch'?'issue':'manual';
  return {status,detail:`${expected}: ${value??'not observed in this document'}.`};
 };
 return [{id:'host.account-reset-cache',scope:'actual-host-read-only',status:invalid?'issue':known?'passed':'manual',
  detail:`Cached reset inventories: ${known} readable, ${missing} unknown, ${available} listed available, ${expired} past expiry, ${invalid} inconsistent. No request sent.`},
  {id:'host.account-primary-receipt',scope:'actual-host-read-only',...receipt('primary','Primary identity readback against requested account')},
  {id:'host.account-continuation-receipt',scope:'actual-host-read-only',...receipt('continuation','Single continuation after terminal quota exhaustion with matching execution route')},
  {id:'host.account-compaction-receipt',scope:'actual-host-read-only',...receipt('compaction','Completed compact-only turn without a user message')},
  {id:'host.account-reset-receipt',scope:'actual-host-read-only',...receipt('reset','User redemption and matching quota readback')}];
}
function surfaceChecks():Check[]{
 const checks:Check[]=[];
 const add=(id:string,result:MarketResult)=>{
  if(result.status!=='manual')checks.push({id,...result,scope:'actual-host-read-only'});
 };
 add('host.toolbar-summary-paint',inspectToolbarPanelPaint(document,'summary'));
 add('host.dot-onboarding-paint',inspectDotSetup(document));
 if(isNativeDotView()){
  add('host.dot-background-paint',inspectDotBackgroundPaint(document));
  add('host.dot-panels-paint',inspectDotPanelsPaint(document));
 }else{
  const destination=document.querySelector('[data-sidebar-destination][aria-current="page"]')?.getAttribute('data-sidebar-destination');
  const page=destination?.match(/^builtin:(space|automations|customize|skills|pull-requests|sites|explore)$/)?.[1];
  const coverage=inspectSecondaryPaintCoverage(document);
  if(coverage.status!=='manual'){
   add('host.nav-region-paint',{...coverage,detail:(page?page+': ':'')+coverage.detail});
   for(const part of ['header','edge','content'] as const)add('host.nav-page-'+part,inspectSecondaryPaint(document,part));
  }
 }
 return checks;
}

export function observeHostUpdate(scope:'account'|'market'|'surfaces'){
 if(scope==='surfaces')return {document:documentObservation(),checks:surfaceChecks()};
 const observed=scope==='account'?(()=>{
   const account=inspectAccountExecution(window as unknown as Record<symbol,unknown>);
   return [['host.account-execution-owner',account.owner],['host.account-execution-route',account.route],
    ['host.account-hot-handoff',inspectAccountHandoff()]] as const;
 })():[['host.market-scroll',inspectMarketScroll(document)],['host.background-hover-preview',inspectBackgroundHoverPreview(document)]] as const;
 const checks:Check[]=observed.map(([id,result])=>({id,...result,scope:'actual-host-read-only'}));
 if(scope==='account')checks.push(...accountObservations());
 return {document:documentObservation(),checks};
}
function observePendingScenes(checks:Check[]):void {
 const receipts:AccountReceipts=currentReceipts()??new Map();
 Reflect.get(window,observationKey)?.abort();
 const controller=new AbortController(),{signal}=controller;
 Reflect.set(window,observationKey,controller);
 window.addEventListener('pagehide',()=>controller.abort(),{once:true,signal});
 const request=(scope:string)=>Reflect.get(window,Symbol.for('code-codex:application-menu-capability:v1'))?.request?.('explorer.host.updates.observe',{scope});
 if(checks.some(c=>['host.market-scroll','host.background-hover-preview'].includes(c.id)&&c.status==='manual'))
  window.addEventListener('code-codex:update-market-opened',()=>void request('market')?.catch(()=>undefined),{once:true,signal});
 const owner=Reflect.get(window,documentOwnerKey);
 let pendingFrame=0,lastSurface='';
 const schedule=()=>{
  if(pendingFrame||document.hidden)return;
  pendingFrame=requestAnimationFrame(()=>{
   pendingFrame=0;
   if(owner!==Reflect.get(window,documentOwnerKey)){controller.abort();return;}
   const key=['[data-sidebar-destination][aria-current="page"]','[data-summary-panel-variant="summary"] header',
    '[data-dot-copy],#dot-connector-title,#dot-notifications-title,#orbit-introduction-title','.messaging-embedded',
    '[data-orbit-profile-trigger][aria-expanded="true"],.codex-dialog [aria-pressed]',
    '[data-app-shell-main-content-layout="full-bleed"],[data-app-shell-inline-page-header]']
    .map(selector=>activePageElements(document,selector).find(node=>node.checkVisibility()));
   const signature=key.map((node,i)=>!node?'':i===0?node.getAttribute('data-sidebar-destination'):node.id||node.tagName).join('|');
   if(lastSurface===signature)return;
   lastSurface=signature;
   if(key.slice(1).some(Boolean))void request('surfaces')?.catch(()=>undefined);
  });
 };
 const structure=observeNativeStructure(schedule);
 document.addEventListener('click',event=>{
  if(event.target instanceof Element&&event.target.closest('[data-sidebar-destination],[data-orbit-profile-trigger],button[aria-pressed],button[class~="group/edit-appearance"]'))schedule();
 },{capture:true,signal});
 signal.addEventListener('abort',()=>{structure.disconnect();cancelAnimationFrame(pendingFrame);},{once:true});
 // Cache occupancy fluctuates during ordinary refreshes; only consistency changes warrant a new report.
 const fingerprint=(rows:Check[])=>JSON.stringify(rows.map(row=>row.id==='host.account-reset-cache'?row.status==='issue':[row.id,row.status,row.detail]));
 let saved=fingerprint(observeHostUpdate('account').checks),pending=false,again=false;
 const refresh=async()=>{
  if(signal.aborted)return;
  if(Reflect.get(window,documentOwnerKey)!==owner){controller.abort();return;}
  if(pending){again=true;return;}
  const current=fingerprint(observeHostUpdate('account').checks);
  if(current===saved)return;
  pending=true;
  try{
   const result=await request('account');
   if(result&&!['busy','superseded','stale_document','unavailable'].includes(result.status))saved=current;
  }catch{/* The next account change can use the replacement connection. */}
  finally{pending=false;if(again){again=false;void refresh();}}
 };
 for(const name of [ACCOUNT_UI_CHANGED,'code-codex:accounts-connected','code-codex:account-handoff-committed','code-codex:account-handoff-observed','code-codex:validation-published'])
  window.addEventListener(name,refresh,{signal});
 const observe=(events:import('./runtime-events').RuntimeEvent[])=>{
  let changed=false;
  for(const {source,action,outcome,details} of events){
   if(source!=='accounts')continue;
   const name=action==='account.primary-result'&&details.stage==='identity-readback'?'primary':
    action==='account.quota'&&details.stage==='reset-post-read'?'reset':
    action==='account.native-compaction'&&details.stage==='compact-terminal'?'compaction':
    action==='account.auto'&&details.stage==='continuation-terminal'?'continuation':'';
   const start=details.operationStart;
   if(!name||typeof start!=='number')continue;
   const prior=receipts.get(name);
   if(prior&&start<=prior.start)continue;
   const value=['confirmed','failed','unconfirmed','alreadyRedeemed','nothingToReset','noCredit','refresh-failed','contract-mismatch','cancelled'].includes(outcome)?outcome:'contract-mismatch';
   receipts.set(name,{start,value});
   if(prior?.value!==value)changed=true;
  }
  if(changed)void refresh();
 };
 Reflect.set(window,receiptKey,Object.assign(observe,{receipts,owner}));
 signal.addEventListener('abort',()=>Reflect.deleteProperty(window,receiptKey),{once:true});
}
declare const __UPDATE_SOURCE_CHECKS__:Record<string,boolean>;
export async function probeHostUpdate(manifest:any, options?:{version:string;background:string[]}):Promise<{checks:Check[];documentVersion:string|null;document?:ReturnType<typeof documentObservation>}>{
 const checks:Check[]=[];
 const add=(id:string,status:Check['status'],detail:string,scope='actual-host-read-only')=>checks.push({id,status,scope,detail,...(id.startsWith('isolated.host.')?{evidenceFor:id.slice(9)}:{})});
 const inspect=(id:string,run:()=>Pick<Check,'status'|'detail'|'packages'>)=>{
  try{checks.push({id,scope:'actual-host-read-only',...run()});}
  catch{add(id,'manual','Probe error: the mounted surface could not be measured. Business behavior remains unverified.');}
 };
 if(location.href!=='app://-/index.html')return {checks:[{id:'host.document',status:'manual',scope:'actual-host-read-only',detail:'The qualified official main document is not available.'}],documentVersion:null};
 if(typeof __UPDATE_SOURCE_CHECKS__!=='undefined')for(const [name,valid] of Object.entries(__UPDATE_SOURCE_CHECKS__)){
  add('source.'+name,valid?'passed':'manual',valid?'Build-time source contract matched. No runtime behavior is inferred.':'Source contract changed. Review the implementation before accepting behavior.','build-source-contract');
 }
 const readiness = options ? waitForUpdateMount(options.version) : undefined;

 // Controlled regressions reuse production functions in private objects and
 // detached DOM, so future update checks execute the negative cases too.
 const assert=(v:unknown)=>{if(!v)throw Error('probe regression');};
 const refuses=(fn:()=>unknown)=>{try{fn();}catch{return true;}return false;};
 try{
  class Manager{getConversation(){}startTurn(){}getStreamRole(){}onNotification(){}onRequest(){}executeTurnStart(){}sendAppServerResponse(){}}
  const bus={subscribe(){throw Error('never subscribe');},dispatchMessage(){throw Error('never dispatch');}};
  assert(managerRole({a:Manager,alias:Manager}).value===Manager);assert(dispatcherRole({a:bus,alias:bus}).value===bus);
  class Other extends Manager{}assert(refuses(()=>managerRole({a:Manager,b:Other})));assert(refuses(()=>managerRole({a:class Missing{}})));
  let reads=0;assert(refuses(()=>dispatcherRole({a:{get subscribe(){reads++;return ()=>{};},dispatchMessage(){}}})));assert(reads===0);
  const service={dup(){throw Error('never acquire');},open(){throw Error('never open');},subscribe(){throw Error('never subscribe');}};
  const services={appServerManagers:service,executionHosts:{},clientCoordination:{},appActions:{}};
  assert(rpcManagerService({services,alias:services})===service);
  assert(refuses(()=>rpcManagerService({services,other:{...services,appServerManagers:{...service}}})));
  for(const version of ['unknown','1.0.0.0','99.9999.9999.0']){const p=await qualifyHostModules({version,initial:['./assets/app-initial-fixture.js'],shared:['./assets/app-shared-fixture.js']},async path=>path.includes('initial')?{a:Manager}:{a:bus});assert(p.compatibility==='capabilities');}
  add('regression.interfaces','passed','Executed production role alias, ambiguity, missing-method, getter exclusion and old/new/unknown-version fixtures without RPC.','controlled-production-regression');
 }catch{add('regression.interfaces','issue','A controlled production capability regression failed.','controlled-production-regression');}
 try{
  const root=document.createElement('div');root.innerHTML='<button data-app-shell-sidebar-trigger></button><div><aside class="app-shell-left-panel"></aside><main class="main-surface"></main></div>';
  assert(codex26715Adapter.qualifiesRenderer(root));assert(codex26715Adapter.supportsVersion('unknown'));
  root.querySelector('main')!.parentElement!.append(root.querySelector('main')!.cloneNode());assert(!codex26715Adapter.qualifiesRenderer(root));root.querySelectorAll('main').forEach(n=>n.remove());assert(!codex26715Adapter.qualifiesRenderer(root));
  root.innerHTML='<button data-app-shell-sidebar-trigger></button><div data-app-shell-workspace-row="true"><div data-app-shell-workspace="true"><aside class="app-shell-left-panel"></aside><div data-app-shell-active-page="true"><div class="contents"><main data-app-shell-main-surface="default" data-codex-history-swipe-page="true"></main></div></div></div></div>';
  assert(codex26715Adapter.qualifiesRenderer(root));
  root.querySelector('main')!.removeAttribute('data-codex-history-swipe-page');assert(!codex26715Adapter.qualifiesRenderer(root));
  const marker=(id:string)=>`<div data-app-action-sidebar-thread-active="true" data-app-action-sidebar-thread-host-id="local" data-app-action-sidebar-thread-kind="local" data-app-action-sidebar-thread-id="local:${id}"></div>`;
  for(const hidden of ['inert','aria-hidden="true"','inert aria-hidden="true"']){
   root.innerHTML=marker('thread_active')+`<div ${hidden}>`+marker('thread_hidden')+'</div>';
   assert(codex26715Adapter.activeThreadId(root)==='thread_active');
  }
  root.innerHTML=marker('thread_active')+marker('thread_other');assert(codex26715Adapter.activeThreadId(root)===null);
  root.innerHTML=marker('thread_active');
  const row=root.firstElementChild as HTMLElement;
  assert(!nativeThreadAction(row));
  row.setAttribute('role','button');
  assert(nativeThreadAction(row)===row);
  row.setAttribute('data-sidebar-thread-actions-disabled','true');
  assert(!nativeThreadAction(row));
  add('regression.layout','passed','Executed production layout qualification and collapsed-sidebar thread identity positive/ambiguous fixtures on detached DOM.','controlled-production-regression');
 }catch{add('regression.layout','issue','A controlled production layout regression failed.','controlled-production-regression');}
 try{
  const picker={models:[],modelOptions:[],onSelectModel(){throw Error('never select');},onOpenChange(){throw Error('never open');}};
  assert((pickerOf([{memoizedProps:picker}]) as unknown)===picker);assert(refuses(()=>pickerOf([{memoizedProps:{...picker,modelOptions:null}}])));
  add('regression.models','passed','Executed production picker prop qualification with valid and missing-array fixtures; no callback was called.','controlled-production-regression');
 }catch{add('regression.models','issue','A controlled production model-picker regression failed.','controlled-production-regression');}
 // Exercise production decision logic with local values only; no account service exists here.
 try{
  const now=Date.now(),window=(usedPercent:number,windowDurationMins:number)=>({usedPercent,windowDurationMins,resetsAt:Math.floor(now/1000)+3600});
  const raw={rateLimits:{primary:window(25,300),secondary:window(60,10080)}};
  assert(quotaRemaining(raw,now).fiveHour===75&&quotaRemaining(raw,now).weekly===40);
  assert(quotaRemaining({},now).fiveHour===null);
  assert(quotaRemaining({rateLimits:{primary:window(100,300)}},now).fiveHour===0);
  assert(!isQuotaExhausted({status:'failed',error:{codexErrorInfo:'httpConnectionFailed'}}));
  assert(isQuotaExhausted({status:'failed',error:{codexErrorInfo:'usageLimitExceeded'}}));
  const first=new AccountContinuationCycle(['a','b','b','c'],'a'),second=new AccountContinuationCycle(['a','b'],'a');
  let reads=0,prepared=0,sent=0;
  const ports={current:()=>true,available:()=>true,quota:async()=>{reads++;return raw;},prepare:async()=>{prepared++;},resume:async()=>{sent++;},phase:()=>{},event:()=>{}};
  assert(await continueAfterQuota(first,ports)==='continued');assert(reads===1&&prepared===1&&sent===1);
  assert(second.next()==='b');first.cancel();assert(await continueAfterQuota(first,ports)==='cancelled');assert(sent===1);
  const usage=new AccountUsageStore(async()=>raw,()=>{},()=>now);
  usage.observe('a',raw);assert(usage.recoveryAt('a')===undefined);
  const later=Math.floor(now/1000)+86400;
  usage.observe('a',{rateLimits:{primary:window(100,300),secondary:{...window(100,10080),resetsAt:later}}});
  assert(usage.recoveryAt('a')===later);usage.dispose();
  second.retry('a');assert(second.next()==='a'&&second.next()===undefined);
  const cancelled=new AccountContinuationCycle(['a','b'],'a');
  assert(await continueAfterQuota(cancelled,{...ports,prepare:async()=>{cancelled.cancel();}})==='cancelled');assert(sent===1);
  add('regression.account-behavior','passed','Production quota unknown/zero/window mapping, terminal classification, independent cycles, latest blocking reset and recovered account, one continuation and cancellation exercised with local ports only. Live routing/provider acceptance remain separate.','controlled-production-regression');
 }catch{add('regression.account-behavior','issue','A controlled quota/continuation behavior regression failed.','controlled-production-regression');}
 const controlled='controlled-production-regression';
 async function regression(id:string,detail:string,run:()=>unknown){
  try{await run();add(id,'passed',detail,controlled);}
  catch{add(id,'issue',detail+' The controlled scenario failed.',controlled);}
 }
 await regression('isolated.host.live-appearance-setting','Exercised the Appearance adapter with local get, change, readback and restore actions; no host setting changed.',async()=>{
  let mode='system';
  const adapter=selectCodexAppearanceAdapter({service:{clientCoordination:{invalidateQueryCache(){}},appActions:{
   runInPrimaryWindow:async({action}:{action:{type:string;mode:string}})=>{
    if(action.type==='app.appearance.set_mode')mode=action.mode;
    else assert(action.type==='app.appearance.get');
    return {mode};
   },
  }}});
  if(!adapter)throw Error('Appearance adapter not found');
  const original=await readCodexAppearanceTheme(adapter);
  for(const target of ['dark',original] as const){
   const applied=await runCodexAppearanceAction({type:'app.appearance.set_mode',mode:target},adapter);
   assert(applied.mode===target&&await readCodexAppearanceTheme(adapter)===target);
  }
 });
 await regression('regression.lunar-brightness-settings','The production lunar settings preserve explicit neutral and dim brightness values and restore the desktop default of 80 percent.',()=>{
  assert(normalizeLunarSettings({sceneBrightness:1}).sceneBrightness===1);
  assert(normalizeLunarSettings({sceneBrightness:0.55}).sceneBrightness===0.55);
  assert(normalizeLunarSettings({}).sceneBrightness===0.8);
 });
 await regression('regression.account-plan-badge','The shared production badge preserves official plan names and removes an unrecognized plan from the same element.',()=>{
  const badge=planBadge('plus');
  assert(badge.textContent==='Plus'&&!badge.hidden);
  updatePlanBadge(badge,'unknown');
  assert(badge.textContent===''&&badge.hidden);
  updatePlanBadge(badge,'PLUS');
  assert(badge.textContent==='Plus'&&!badge.hidden);
 });
 await regression('regression.tree-route-mount','The existing inline file tree keeps its slot during a conversation transition. Narrow and forced drawer modes, missing or ambiguous native rails, and retired mounts bypass retention.',()=>{
  const row=document.createElement('div');
  row.dataset.appShellWorkspaceRow='true';
  row.dataset.codeCodexOwned='true';
  row.style.cssText='position:fixed;left:-2000px;visibility:visible';
  const rail=document.createElement('aside');
  rail.className='app-shell-left-panel';
  const explorer=document.createElement('div');
  explorer.dataset.placement='inline';
  explorer.dataset.mountStrategy='known:workspace-row';
  row.append(rail,explorer);
  document.body.append(row);
  try{
   assert(canRetainWorkspaceMount(explorer,1200,false));
   assert(!canRetainWorkspaceMount(explorer,820,false)&&!canRetainWorkspaceMount(explorer,1200,true));
   const first=document.createElement('div'),second=document.createElement('div');
   first.dataset.appShellActivePage='false';
   second.dataset.appShellActivePage='true';
   row.append(first,second);
   assert(workspaceAnchor(row,second)===first && workspaceAnchor(row,first)===first);
   second.removeAttribute('data-app-shell-active-page');
   second.dataset.appShellSharedLocalFrame='true';
   assert(workspaceAnchor(row,second)===first);
   const duplicate=rail.cloneNode() as HTMLElement;
   row.prepend(duplicate);
   assert(!canRetainWorkspaceMount(explorer,1200,false));
   duplicate.remove();
   rail.hidden=true;
   assert(!canRetainWorkspaceMount(explorer,1200,false));
   rail.remove();
   assert(!canRetainWorkspaceMount(explorer,1200,false));
  }finally{row.remove();}
  assert(!canRetainWorkspaceMount(explorer,1200,false));
 });
 await regression('regression.account-api-continuation','The production continuation preserves an allowed API model, uses its safe fallback, skips official quota on API, and does not rotate on throttling, disconnect or user cancellation.',async()=>{
  const api={model:'fallback',models:['fallback','allowed']};
  const matched=apiContinuationSettings({model:'allowed',effort:'high'},api);
  const fallback=apiContinuationSettings({model:'official',effort:'high'},api);
  assert(matched.model==='allowed'&&matched.effort==='high'&&fallback.model==='fallback'&&fallback.effort==='medium');
  assert(!isQuotaExhausted({status:'failed',error:{codexErrorInfo:{httpConnectionFailed:{httpStatusCode:429}}}}));
  assert(!isQuotaExhausted({status:'failed',error:{codexErrorInfo:'responseStreamDisconnected'}}));
  assert(!isQuotaExhausted({status:'interrupted',error:{codexErrorInfo:'usageLimitExceeded'}}));
  const cycle=new AccountContinuationCycle(['official','api'],'official');
  const steps:string[]=[];
  const ports={current:()=>true,available:()=>true,isApi:(id:string)=>id==='api',quota:async()=>{throw Error('never read official quota for API');},
   prepare:async(id:string)=>{steps.push('prepare:'+id);},resume:async(id:string)=>{steps.push('send:'+id);},phase:()=>{},event:()=>{}};
  assert(await continueAfterQuota(cycle,ports)==='continued');
  assert(await continueAfterQuota(cycle,ports)==='unavailable'&&steps.join(',')==='prepare:api,send:api');
 });
 await regression('regression.account-quota-card','Production read-only usage store and card: unobserved values, complete windows, decimal and zero quota, reset labels and disabled asset actions.',async()=>{
  const now=Date.now(),reset=Math.floor(now/1000)+3600;
  const raw={rateLimits:{primary:{usedPercent:100,windowDurationMins:300,resetsAt:reset},secondary:{usedPercent:2.5,windowDurationMins:10080,resetsAt:reset}}};
  const store=new AccountUsageStore(async()=>raw,()=>{},()=>now);
  const view=quotaElement('host',true);
  updateQuota(view,store);
  assert(view.dataset.quotaPhase==='unobserved'&&view.querySelector('.account-quota-value')?.textContent==='—');
  await store.observeRead('host',async()=>raw);
  updateQuota(view,store);
  assert(view.dataset.quotaPhase==='ready'&&[...view.querySelectorAll('.account-quota-value')].map(number=>number.textContent).join(',')==='0%,97.5%');
  assert(view.querySelectorAll('.account-quota-reset').length===2&&[...view.querySelectorAll('[data-account-asset]')].every(button=>button.getAttribute('aria-disabled')==='true'));
  store.dispose();
 });
 await regression('regression.official-update-handoff','Production official update wrapper: prepare precedes install, receiver and arguments survive, and failed preparation blocks native dispatch.',async()=>{
  const steps:string[]=[];
  const original={installUpdate(...args:unknown[]){assert(this===original&&args[0]==='fixture');steps.push('install');return 'handed-off';}};
  const service={appUpdates:original};
  const stop=wrapOfficialUpdateService(service,async()=>{steps.push('prepare');});
  assert(await service.appUpdates.installUpdate('fixture')==='handed-off'&&steps.join(',')==='prepare,install');
  stop();assert(service.appUpdates===original);
  const retire=wrapOfficialUpdateService(service,async()=>{throw Error('denied fixture');});
  await Promise.resolve(service.appUpdates.installUpdate('fixture')).then(()=>assert(false),(error:unknown)=>assert(String(error).includes('denied fixture')));
  retire();assert(steps.length===2);
 });
 const calls:string[]=[],feedback:string[]=[];
 let setupWindowReady=false, tracking=false;
 const updateDocument={};
 let installerStarted: (()=>void)|undefined;
 const version=__CODE_CODEX_VERSION__,next=version.replace(/\d+$/,n=>String(Number(n)+1));
 let startupRelease: (()=>void) | undefined;
 let pauseStartup = false;
 const bridge={available:true,request:async(method:string,params:{latestVersion?:string})=>{
  calls.push(method);
  if(method==='explorer.update.install'){
   assert(params.latestVersion===next);
   installerStarted?.();
   return {latestVersion:next,launched:true,windowReady:setupWindowReady,tracking};
  }
  const startup=method==='explorer.update.startup';
  if(startup&&pauseStartup)await new Promise<void>(resolve=>{startupRelease=resolve;});
  const latest=startup&&!pauseStartup,latestVersion=latest?version:next;
  return {currentVersion:version,latestVersion,status:latest?'upToDate':'updateAvailable',tagName:`v${latestVersion}`,releaseUrl:`https://github.com/Rice-dog/code-codex/releases/tag/v${latestVersion}`};
 }};
 const noop=()=>{},updatePopover=document.createElement('div');
 const host={bridge,connected:true,state:'ready',versionFeedback:{cancel:noop,show:(kind:string)=>feedback.push(kind)},
  actionNotice:document.createElement('div'),hideActionNotice:noop,renderStatus:noop,showActionNotice:noop,showActionProgress:(message:string)=>feedback.push(message),closePreviewMarket:noop,
  updateMessage:document.createElement('p'),updatePopover,statusCode:document.createElement('button'),
  updateInstallButton:document.createElement('button'),updateLaterButton:document.createElement('button')} as unknown as UpdatesControllerPorts;
 const controller=new UpdatesController(host,noop,updateDocument);
 await regression('regression.tree-version-startup','Production startup version check: one lookup and delivery to the version feedback renderer.',async()=>{
  await controller.checkStartupVersion();
  await controller.checkStartupVersion();
  assert(calls.join()==='explorer.update.startup'&&feedback.join()==='latest');
 });
 await regression('regression.tree-version-manual','Production manual version check: release lookup, confirmation and dismissal.',async()=>{
  await controller.checkForUpdates();
  assert(calls.at(-1)==='explorer.update.check'&&!updatePopover.hidden&&controller.updateCandidate?.latestVersion===next);
  controller.closeUpdateDialog(false);assert(updatePopover.hidden);
  const joined=new UpdatesController(host,noop,updateDocument),at=calls.length;
  pauseStartup=true;
  const startup=joined.checkStartupVersion(),manual=joined.checkForUpdates();
  startupRelease?.();
  await Promise.all([startup,manual]);
  pauseStartup=false;
  assert(calls.slice(at).join()==='explorer.update.startup'&&joined.updateDialogOpen);
  joined.closeUpdateDialog(false);
 });
 await regression('regression.tree-version-install','Production update dialog stays open through setup, installation, renderer replacement and verified activation. Wrong versions, hidden or disconnected views cannot complete it.',async()=>{
  await controller.checkForUpdates();
  const before=feedback.length;
  installerStarted=()=>{
   controller.handleInstallProgress({latestVersion:next,phase:'downloading',details:{percent:42}});
   assert(host.updateMessage.textContent?.includes('42%')&&!updatePopover.hidden);
   controller.handleInstallProgress({latestVersion:version,phase:'downloading',details:{percent:99}});
   assert(host.updateMessage.textContent?.includes('42%')&&feedback.length===before);
  };
  await controller.installUpdate();
  assert(calls.at(-1)==='explorer.update.install'&&!updatePopover.hidden&&host.updateMessage.textContent?.includes('has not been confirmed'));
  setupWindowReady=true;
  tracking=true;
  await controller.installUpdate();
  assert(!updatePopover.hidden&&controller.updateInstallPending&&host.updateMessage.textContent?.includes('Installing'));
  controller.closeUpdateDialog(false);
  assert(!updatePopover.hidden);
  controller.handleInstallProgress({latestVersion:next,phase:'files installed'});
  assert(host.updateMessage.textContent?.includes('Reloading'));
  controller.handleInstallProgress({latestVersion:next,phase:'downloading',details:{percent:99}});
  assert(host.updateMessage.textContent?.includes('Reloading')&&feedback.length===before);
  const replacementHost={...host,updatePopover:document.createElement('div'),updateMessage:document.createElement('p')};
  replacementHost.updatePopover.hidden=true;
  const replacement=new UpdatesController(replacementHost,noop,updateDocument);
  replacement.restoreInstallProgress(next);
  replacement.confirmRunningVersion(false,next);
  replacement.confirmRunningVersion(true,version);
  bridge.available=false;
  replacement.confirmRunningVersion(true,next);
  assert(!replacementHost.updatePopover.hidden&&replacementHost.updateMessage.textContent?.includes('Reloading'));
  bridge.available=true;
  replacement.confirmRunningVersion(true,next);
  assert(!replacementHost.updatePopover.hidden&&replacementHost.updateMessage.textContent?.includes('installed and running'));
  assert(!replacement.updateInstallPending&&replacementHost.updateInstallButton.hidden);
  replacement.closeUpdateDialog(false);
  assert(replacementHost.updatePopover.hidden);
 });
 const start={...DEFAULT_STARTUP_TRANSITION_SETTINGS,clipStart:2,clipEnd:10,playbackRate:2,fadePercent:25,selectedVideoId:'chosen'};
 await regression('regression.startup-video-selection','Production startup media profile: chosen source and short-clip defaults.',()=>{
  assert(startupPlaybackVideoId(start)==='chosen'&&settingsForStartupVideo(start,'short',3).clipEnd===3&&startupDefaultClip(3).clipStart===0);
 });
 await regression('regression.startup-video-timeline','Production startup timeline: trim bounds, playback rate and fade at start, midpoint and end.',()=>{
  const geometry=startupTimelineGeometry(start,12);
  assert(geometry.clipPlaybackSeconds===4&&geometry.fadeMs===1000&&moveTimelineBoundary('start',99,start,12).clipStart===9.9);
  assert(clipFadeOpacity(2,2,10,geometry.fadeMs,2)===1&&clipFadeOpacity(9,2,10,geometry.fadeMs,2)===0.5&&clipFadeOpacity(10,2,10,geometry.fadeMs,2)===0);
 });
 // Qualify exactly the same interfaces used by production, without publishing
 // a profile, constructing managers, subscribing, reading accounts or sending RPC.
 let profile:any;
 const existing=(window as any)[Symbol.for('code-codex:account-host-profile:v1')];
 const observed=[existing?.initial?.split('#')[0],existing?.shared?.split('#')[0],...Array.from(document.querySelectorAll<HTMLScriptElement>('script[type="module"][src],link[rel="modulepreload"][href]'),e=>e.getAttribute('src')??e.getAttribute('href')),...performance.getEntriesByType('resource').map(e=>e.name)];
 const loaded=new Set(observed.filter(Boolean).map(p=>{try{const u=new URL(p,location.href);return u.protocol===location.protocol&&u.host===location.host&&!u.search&&!u.hash?u.href:'';}catch{return '';}}));
 const load=async(path:string)=>{if(!loaded.has(new URL(path,location.href).href))throw Error('HOST_UPDATE_MODULE_NOT_LOADED');return import(/* @vite-ignore */path);};
 if(!manifest) add('host.interfaces','manual','Official renderer discovery did not supply an entrypoint. Layout, startup and local checks can still run.');
 else try{profile=await qualifyHostModules(manifest,load);add('host.interfaces','passed',profile.managerExport?'The loaded conversation-manager and dispatcher contracts qualified.':'The loaded native RPC manager service and dispatcher contracts qualified.');}
 catch(error:any){
  const issue=['role-selection','runtime-selection','runtime-contract','runtime-role-budget'].includes(error?.stage);
  const role=['conversation-manager','dispatcher','rpc-manager-service','runtime'].includes(error?.capability)?error.capability:'unknown';
  add('host.interfaces',issue?'issue':'manual',issue?`The initialized role ${role} did not qualify (matches: ${Number.isInteger(error?.matches)?error.matches:'unknown'}).`:'Official module qualification could not complete in this document. Recheck after the native page is ready.');
 }
 if(profile?.contractRevision===2&&profile.managerExport==='') {
  add('host.account-native-channel','passed',`The loaded numbered runtime from ${manifest.archive==='webview.asar'?'webview.asar':'the official renderer archive'} exposes the account RPC manager (dup, open, subscribe) and dispatcher. No account action was sent.`);
 }else if(profile) {
  add('host.account-native-channel','passed','The loaded account runtime qualified the conversation-manager and dispatcher channel. No account action was sent.');
 }else {
  add('host.account-native-channel','manual','The account channel requires a qualified official renderer runtime. See host.interfaces and package.modules.');
 }
 try{
  if(!profile)throw Error('HOST_UPDATE_PROFILE_UNAVAILABLE');
  await loadHostResetClient(profile.shared,load);
  add('host.account-manual-reset','passed','The authenticated official manual redemption client qualified. No redemption was sent.');
 }catch(error:any){
  add('host.account-manual-reset',error?.stage==='role-selection'&&error.matches>1?'issue':'manual','The official manual redemption client could not be qualified from initialized modules. No redemption was sent.');
 }
 await readiness;
 const mains=activePageElements(document,MAIN_SURFACE_SELECTOR);
 add('host.layout',mains.length===0?'manual':codex26715Adapter.qualifiesRenderer(document)?'passed':'issue',mains.length===0?'No native workspace is mounted; check an existing conversation and New Chat.':'Production workspace qualification checked active-page ownership, native rail and main surface.');
 const rows=currentRows();
 const canReturn=activeNativeThread(rows);
 add('host.thread-return',!rows.length?'manual':canReturn?'passed':'issue',
  !rows.length?'No visible active conversation row.':canReturn?'The active conversation has an actionable return target.':'The active conversation return target is ambiguous or not actionable.');
 const explorer = mountedExplorer();
 const dotTree = inspectDotTree(document);
 add('host.dot-tree-visibility',dotTree.status,dotTree.detail);
 const setup=inspectDotSetup(document);
 add('host.dot-onboarding-paint',setup.status,setup.detail);
 const dotPaint = inspectDotBackgroundPaint(document);
 add('host.dot-background-paint',dotPaint.status,dotPaint.detail);
 const dotPanels = inspectDotPanelsPaint(document);
 add('host.dot-panels-paint',dotPanels.status,dotPanels.detail);
 const marketCards = inspectMarketCards(explorer);
 add('host.plugin-backgrounds',...marketCards(...BACKGROUND_PLUGIN_IDS));
 add('host.plugin-codex-startup-transition',...marketCards('codex-startup-transition'));
 add('host.plugin-surface-opacity',...marketCards('surface-opacity'));
 add('host.plugin-transparent-background',...marketCards('transparent-background'));
 add('host.plugin-white-cat-companion',...marketCards('white-cat-companion'));
 inspect('host.companion-dock',()=>inspectCompanionDock(explorer));
 add('host.plugin-markdown-preview',...marketCards('markdown-preview'));
 add('host.plugin-csv-preview',...marketCards('csv-preview'));
 add('host.plugin-diagram-preview',...marketCards('diagram-preview'));
 add('host.plugin-image-preview',...marketCards('image-preview'));
 add('host.plugin-video-preview',...marketCards('video-preview'));
 add('host.plugin-pdf-preview',...marketCards('pdf-preview'));
 add('host.plugin-audio-preview',...marketCards('audio-preview'));
 add('host.plugin-office-preview',...marketCards('office-preview'));
 add('host.plugin-notebook-preview',...marketCards('notebook-preview'));
 add('host.plugin-model-preview',...marketCards('model-preview'));
 add('host.plugin-git-history',...marketCards('git-history'));
 add('host.plugin-multi-account',...marketCards('multi-account'));
 add('host.plugin-lan-remote',...marketCards('lan-remote'));
 add('host.plugin-pulse',...marketCards('pulse'));
 const share=shareAnchor(document);
 const mounted=share?.previousElementSibling?.hasAttribute('data-code-codex-pulse')??false;
 const enabled=localStorage.getItem(PULSE_ENABLED)==='true';
 add('host.pulse-anchor',!share?'manual':mounted===enabled?'passed':'issue',
  share?`Pulse before Share: ${mounted}, enabled: ${enabled}.`:'Open a thread with one visible Share button.');
 const conversationTop = inspectConversationTopPaint(document);
 add('host.conversation-top-paint',conversationTop.status,conversationTop.detail);
 const [pageFrame,changeCard] = inspectNativeSurfaceLayers(document,mains.length===1?mains[0]:undefined);
 add('host.page-frame-paint',pageFrame.status,pageFrame.detail);
 add('host.turn-change-paint',changeCard.status,changeCard.detail);
 const topAlignment = inspectTreeTopAlignment(explorer);
 add('host.tree-top-alignment',topAlignment.status,topAlignment.detail);
 const fields=({status,detail}:Pick<Check,'status'|'detail'>)=>[status,detail] as const;
 add('host.nav-home',...fields(inspectNavigationDestination(document,'home')));
 add('host.nav-space',...fields(inspectNavigationDestination(document,'space')));
 add('host.nav-scheduled',...fields(inspectNavigationDestination(document,'automations')));
 add('host.nav-plugins',...fields(inspectNavigationDestination(document,'customize')));
 add('host.nav-explore',...fields(inspectNavigationDestination(document,'explore')));
 add('host.nav-code-review',...fields(inspectNavigationDestination(document,'pull-requests')));
 add('host.nav-sites',...fields(inspectNavigationDestination(document,'sites')));
 add('host.nav-page-header',...fields(inspectSecondaryPaint(document,'header')));
 add('host.nav-page-edge',...fields(inspectSecondaryPaint(document,'edge')));
 add('host.nav-page-content',...fields(inspectSecondaryPaint(document,'content')));
 add('host.nav-region-paint',...fields(inspectSecondaryPaintCoverage(document)));
 const toolbar=inspectConversationToolbar(document);
 add('host.toolbar-share',...fields(toolbar('share')));
 add('host.toolbar-summary',...fields(toolbar('summary')));
 add('host.toolbar-tabs',...fields(toolbar('tabs')));
 add('host.toolbar-share-paint',...fields(toolbar('share',true)));
 add('host.toolbar-summary-paint',...fields(inspectToolbarPanelPaint(document,'summary')));
 add('host.toolbar-tabs-paint',...fields(inspectToolbarPanelPaint(document,'tabs')));
 add('host.tree-titlebar-clearance',...fields(inspectTreeTitlebarClearance(document,explorer)));
 add('host.preview-titlebar-clearance',...fields(inspectPreviewTitlebarClearance(document)));
 add('host.tree-version-control',...fields(inspectTreeVersionControl(explorer,options?.version)));
 add('host.tree-shortcuts',...fields(inspectTreeShortcuts(explorer)));
 add('host.tree-refresh',...fields(inspectTreeControl(explorer,'.masthead button.refresh','directory refresh')));
 add('host.tree-collapse',...fields(inspectTreeControl(explorer,'.masthead button.collapse','tree collapse')));
 add('host.tree-dismiss',...fields(inspectTreeControl(explorer,'.masthead button.disable','tree dismissal')));
 add('host.tree-filter',...fields(inspectTreeControl(explorer,'input.file-filter[aria-controls="cle-tree"]','loaded-file filter')));
 add('host.tree-edit',...fields(inspectTreeControl(explorer,'button.edit-mode-toggle[aria-pressed]','editing mode')));
 add('host.tree-resize',...fields(inspectTreeControl(explorer,'.resize-handle[role="separator"][aria-valuenow]','tree resize handle')));
 add('host.account-panel-actions',...fields(inspectAccountPanel(explorer,'actions')));
 add('host.account-panel-identity',...fields(inspectAccountPanel(explorer,'identity')));
 add('host.account-panel-quota',...fields(inspectAccountPanel(explorer,'quota')));
 const updateHandoff=Reflect.get(window,Symbol.for('code-codex:official-update-handoff:v1'));
 const hookCurrent=typeof updateHandoff?.current==='function'&&updateHandoff.current();
 add('host.official-update-hook',hookCurrent?'passed':explorer&&mains.length?'issue':'manual',
   hookCurrent?'The active official update service is wrapped by the current document.':'The current official update service wrapper could not be established in this document.');
 const workspaceBacking = inspectWorkspaceBackingPaint(document,mains.length===1?mains[0]:undefined,explorer);
 add('host.workspace-backing-paint',workspaceBacking.status,workspaceBacking.detail);
 const split = inspectSplitLayout(document);
 add('host.split-layout',split.status,split.detail);
 const menubar=document.querySelector('[role="menubar"]');
 const triggers=menubar?.querySelectorAll('button[id^="application-menu-trigger-"][id$="-menu"]');
 add('host.menu',!menubar?'manual':triggers?.length?'passed':'issue',!menubar?'The native menu bar is not mounted.':'Native menu triggers and their owning menubar were inspected without opening menus.');
 const menuActions = inspectMenuActions(document,!!explorer&&(triggers?.length??0)>=2);
 add('host.menu-actions',menuActions.status,menuActions.detail);
 add('host.menu-closed-indicators',...fields(inspectClosedMenuIndicators(document)));
 const menuItem=(id:string)=>fields(menuActions.items[id]??menuActions);
 add('menu.file-tree',...menuItem('file-tree'));
 add('menu.plugin-market',...menuItem('plugin-market'));
 add('menu.quick-tour',...menuItem('quick-tour'));
 add('menu.release-notes',...menuItem('release-notes'));
 add('menu.problem-feedback',...menuItem('problem-feedback'));
 add('menu.runtime-information',...menuItem('runtime-information'));
 add('menu.installation-folder',...menuItem('installation-folder'));
 add('menu.compatibility',...menuItem('compatibility'));
 add('menu.compatibility-report',...menuItem('compatibility-report'));
 add('menu.compatibility-recheck',...menuItem('compatibility-recheck'));
 add('menu.language',...menuItem('language'));
 add('menu.language-zh-CN',...menuItem('language-zh-CN'));
 add('menu.language-en',...menuItem('language-en'));
 add('menu.check-updates',...menuItem('check-updates'));
 add('menu.repository',...menuItem('repository'));
 add('menu.login-startup',...menuItem('login-startup'));
 add('menu.restart',...menuItem('restart'));
 add('menu.uninstall',...menuItem('uninstall'));
 const anchors=activePageElements<HTMLButtonElement>(document,'[data-codex-composer-root] button[data-composer-navigation-target="reasoning"]')
   .filter(anchor=>!anchor.closest(RIGHT_PANEL_SELECTOR+',[hidden],[inert],[aria-hidden="true"]')&&anchor.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}));
 add('host.account-composer-layout',...fields(inspectComposerAccountLayout(anchors.length===1?anchors[0]:undefined)));
 if(profile?.contractRevision===2){
  try{
   const capability=await nativeQuotaCapabilities(profile.initial);
   if(anchors.length!==1)add('host.quota','manual','Quota modules qualified. A unique visible composer is required to verify mounted subscriptions.');
   else {
    const {found,conversation,root}=composerQuotaSubscriptions(anchors[0]!,capability);
    const send=root.querySelector<HTMLButtonElement>(SEND);
    const state=send?.disabled?nativeSendState(send):undefined;
    const usage=found.find(item=>item.gate==='usageStatus');
    const mismatch=usage?.signal?.committed===''&&state?.reasons.some(code=>code==='usage-limit'||code==='reserve-limit');
    const scene=conversation===null?'new-chat':'existing-chat';
    if(mismatch)add('host.quota','issue',`The ${scene} Send control still has a quota block after the quota snapshot cleared. No subscriptions were changed.`);
    else if(found.some(target=>target.signal?.stale))add('host.quota','issue',`The ${scene} composer committed a stale quota snapshot. No subscriptions were changed.`);
    else add('host.quota','passed',`The ${scene} composer has ${found.length} qualified quota subscriptions (${found.map(item=>item.gate).join(', ')}). No subscriptions were changed.`);
   }
  }catch(error){
   const stage=String(error).match(/stage=([a-z-]+)/)?.[1]??'module-import';
   const unavailable=anchors.length!==1&&['module-import','semantic-roles','quota-family'].includes(stage);
   add('host.quota',unavailable?'manual':'issue',unavailable
    ?'Quota role initialization was not established in this page. Recheck in a mounted native composer.'
    :`Production quota capability discovery rejected the native runtime at ${stage}. No subscriptions were changed.`);
  }
 }else add('host.quota','manual','The numbered native quota runtime is not initialized in this document. Check a mounted composer before judging compatibility.');
 const welcome = welcomeSurfaceState();
 const welcomeStatus = welcome === 'ready' ? 'passed' : welcome === 'unready' && anchors.length === 1 ? 'issue' : 'manual';
 add('host.welcome-surface', welcomeStatus, welcomeStatus === 'passed'
   ? 'The production welcome gate recognizes this mounted Codex workspace. No dialog or install state was changed.'
   : welcomeStatus === 'issue'
     ? 'A native home composer is mounted, but the production welcome gate did not recognize ready content.'
     : 'A visible, ready Codex home view is unavailable for the welcome gate check. First-install behavior remains separate.');
 const tourExplorer = explorer?.shadowRoot;
 if (tourExplorer && menubar && triggers?.length) {
  const missing = missingQuickTourTargets(tourExplorer);
  add('host.quick-tour-targets', missing.length ? 'issue' : 'passed', missing.length
   ? `Quick tour targets missing or ambiguous: ${missing.join(', ')}.`
   : 'Quick tour resolves the file-tree footer controls, the Code-Codex menu and its feedback row without opening the menu or drafting an issue.');
 } else {
  add('host.quick-tour-targets', 'manual', 'A mounted file tree and native menu bar are needed to verify quick tour target resolution.');
 }
 const roots=[...new Set(anchors.map(x=>x.closest('[data-codex-composer-root]')).filter(Boolean))];
 if(roots.length!==1){add('host.composer','manual','A unique mounted composer anchor was not available; check New Chat and an existing conversation separately.');add('host.models','manual','The native model picker is not mounted. Open its native menu, then recheck.');}
 else try{
  const anchor=anchors[0]!,chain=nativeFiberChain(anchor);
  const owners=chain.filter(f=>typeof f.type==='function'&&f.memoizedProps&&(f.memoizedProps.isResponseInProgress===undefined||typeof f.memoizedProps.isResponseInProgress==='boolean')&&(f.memoizedProps.submitDisabled===undefined||typeof f.memoizedProps.submitDisabled==='boolean')&&String(f.type).includes('handleSubmitLocal'));
  add('host.composer',owners.length===1?'passed':'issue','Mounted native composer owner and optional busy/disabled prop contracts were inspected. This does not certify quota projection or remote Send.');
  try{const picker=pickerOf(chain);add('host.models',Array.isArray(picker.models)?'passed':'issue','Production native model-picker prop discovery executed on the mounted owner. It did not select a model or alter the query cache.');}catch{add('host.models','manual','The native picker data component is not mounted until its menu opens. Open the native model menu, then recheck.');}
 }catch{add('host.composer','manual','The mounted anchor is not attached to a current native React owner. Check again in a native conversation.');add('host.models','manual','The mounted native React picker owner was unavailable.');}
 // Styles are read only. Settings and background transitions are separate
 // manual scenarios when those pages/modes are not mounted.
 const style=getComputedStyle(document.documentElement);
 add('host.theme',style.getPropertyValue('--color-text').trim()||style.getPropertyValue('--color-token-text-primary').trim()?'passed':'manual','Current native theme tokens were inspected; light/dark transitions and Settings pages still require their own scenarios.');
 if(!mains.length||!explorer){
  add('host.appearance-action','manual','A mounted official workspace and Code-Codex connection are required to read the Appearance preference.');
 }else try{
  await readCodexAppearanceTheme(await discoverCodexAppearanceAdapter(load));
  add('host.appearance-action','passed','The background controller’s production adapter read a recognized official Appearance preference. No setting was changed.');
 }catch(error){
  const unloaded=String(error).includes('HOST_UPDATE_MODULE_NOT_LOADED')||String(error).includes('stage=module-import');
  add('host.appearance-action',unloaded?'manual':'issue',unloaded?'An official Appearance module has not been observed in this document.':'The production background adapter could not read the official Appearance preference on the mounted workspace.');
 }
 inspect('host.settings-paint',()=>inspectSettingsPaint(document));
 add('host.live-appearance-setting','manual','Confirm the live window check to exercise and restore the official Appearance setting.');
 add('host.live-background-switch','manual','Confirm the live window check to exercise and restore the installed background.');
 inspect('host.composer-backdrop',()=>inspectComposerBackdrop(document));
 inspect('host.side-panel-paint',()=>inspectSidePanelOpacity(document));
 inspect('host.tree-rail-paint',()=>inspectCollapsedTreePaint(document));
 const owner=(window as any)[Symbol.for('code-codex:document-connection-owner:v2')];
 const retired=(window as any)[Symbol.for('code-codex:retired-document-bindings:v1')];
 add('host.ownership',!owner||owner.pending?'manual':retired?.has?.(owner.nativeBinding)?'issue':'passed',!owner||owner.pending?'Document ownership has not completed in this page. Recheck when the file tree is ready.':'The current document owner is committed and its binding is not retired. No handoff was requested.');
 inspect('host.plugin-package-registration',()=>{
  const runtime=window.__codeCodexRuntimeOwner;
  const verified=runtime?.version===owner?.version&&!owner?.pending?runtime?.verifiedPluginVersions?.():undefined;
  return verified?.length
   ?{status:'passed',detail:'Verified loaded packages: '+verified.join(', ')+'. No package was loaded by this check.',packages:verified}
   :{status:'manual',detail:'The current document has no verified loaded package receipt. Opening a market card does not confirm package registration.'};
 });
 add('host.market-scroll-action','manual','Confirm the live check to move and restore the market list.');
 add('host.background-hover-playback','manual','Confirm the live check to play an installed preview and release its video.');
 inspect('host.market-scroll',()=>inspectMarketScroll(document));
 inspect('host.background-hover-preview',()=>inspectBackgroundHoverPreview(document));
 if(options){
  checks.push(...runBackgroundChecks(new Set(options.background),explorer));
  checks.push(...inspectCachedAccountCards(),...checkAccountRoutingContract());
 }
 const accountExecution=inspectAccountExecution(window as unknown as Record<symbol,unknown>);
 for(const row of accountObservations())add(row.id,row.status,row.detail,row.scope);
 add('host.account-execution-owner',...fields(accountExecution.owner));
 add('host.account-execution-route',...fields(accountExecution.route));
 inspect('host.account-hot-handoff',inspectAccountHandoff);
 if(options&&documentObservation()?.owner===options.version)observePendingScenes(checks);
 return {checks,documentVersion:manifest?.version??null,document:documentObservation()};
}
