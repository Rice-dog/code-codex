import {UPDATE_MOUNT_READY} from './host-update-mount';
import {inspectComposerBackdrop} from './native-composer-backdrop';
import {inspectSidePanelOpacity} from './native-side-panel-opacity';
import {nativeSettingsBackgroundCss,NATIVE_SETTINGS_PAGE,NATIVE_SETTINGS_PANEL} from './native-background-surfaces';
import {NativePaintTargets} from './native-paint-targets';
import {CONVERSATION_TRANSPARENCY_SELECTOR,NATIVE_CONVERSATION_TOP_FADE_SELECTOR,NATIVE_DOT_BACKINGS,NATIVE_DOT_BROWSER_BACKING,NATIVE_DOT_COMPOSER_INSET,NATIVE_DOT_COMPOSER_PAINT,NATIVE_DOT_CUSTOMIZE,NATIVE_DOT_EDITOR,NATIVE_DOT_EDITOR_SCRIM,NATIVE_DOT_PAINT_SCOPE,NATIVE_DOT_PROFILE_PAINT,NATIVE_DOT_TOOL_DECORATION,NATIVE_DOT_TRANSCRIPT,NATIVE_DOT_TOP_FADE,NATIVE_SHELL_FADE,NATIVE_PAGE_FRAME_SELECTOR,NATIVE_TURN_CHANGE_CARD_SELECTOR,NATIVE_TURN_CHANGE_ROW_SELECTOR,NATIVE_WORKSPACE_SELECTOR} from './native-workspace-background';
import {BACKGROUND_SURFACE_ATTRIBUTES} from './components/styles/background-surfaces';
import {unexpectedPaint,workspaceBackings} from './host-paint-inspection';
import {activePageElements,MAIN_SURFACE_SELECTOR,SPLIT_MAIN_VIEW_SELECTOR,SPLIT_MAIN_FRAME_SELECTOR} from './adapters/codex-26.715';
import {inspectNavigationDestination, inspectConversationToolbar, inspectSecondaryPaint, inspectSecondaryPaintCoverage, inspectToolbarPanelPaint} from './host-navigation-inspection';
import {inspectClosedMenuIndicators} from './host-update-feature-inspection';
import {nativeMenuCheckSvg} from './components/menu-check';
import {DOT_SETUP_MARKERS,NATIVE_SECONDARY_PAINT_SCOPE,NATIVE_DOT_BACKGROUND_CSS} from './native-workspace-background';
import {isNativeDotView} from './host/native-dot-view';
import {inspectPreviewTitlebarClearance} from './host/native-preview-titlebar';
import {BackgroundHoverPreview} from './components/background-hover-preview';
import {ResourceScope} from './core/lifecycle/resource-scope';
import {MarketFirstLook, MARKET_SEEN_PLUGINS_KEY} from './components/market-first-look';
import type {PreviewMarketCategory} from './contracts/explorer-model';

export type ProbeResult = {status:'passed'|'issue'|'manual';detail:string};
export type UpdateCheck = ProbeResult & {id:string;scope:string;evidenceFor?:string};
const treeSelector = '[data-code-codex-owned="true"]';
const scope = 'isolated-mounted-regression';
const backgroundAttribute = 'data-code-codex-glow-horizon-background';
const sceneTargets = [
  'host.nav-scheduled','host.nav-sites','host.nav-explore','host.background-hover-preview',
  'host.market-scroll','host.tree-rail-paint','host.split-layout','host.composer-backdrop',
  'host.conversation-top-paint','host.settings-paint','host.page-frame-paint','host.turn-change-paint',
  'host.workspace-backing-paint','host.toolbar-summary','host.toolbar-share-paint','host.toolbar-summary-paint',
  'host.toolbar-tabs-paint','host.menu-closed-indicators','host.nav-page-header','host.nav-page-edge',
  'host.nav-page-content','host.nav-region-paint','host.side-panel-paint',
  'host.dot-tree-visibility','host.dot-onboarding-paint','host.dot-background-paint','host.dot-panels-paint',
  'host.preview-titlebar-clearance',
] as const;

export function mountedExplorer(): HTMLElement | undefined {
  const trees = [...document.querySelectorAll<HTMLElement>(treeSelector)].filter(tree =>
    tree.isConnected && !tree.closest('[inert],[aria-hidden="true"]') && tree.shadowRoot?.querySelector('.preview-market-popover'));
  return trees.length === 1 ? trees[0] : undefined;
}

export async function waitForUpdateMount(expectedVersion: string): Promise<void> {
  const ready = () => {
    const owner = Reflect.get(window, Symbol.for('code-codex:document-connection-owner:v2'));
    return owner?.version === expectedVersion && !owner.pending && (isNativeDotView() || !!mountedExplorer());
  };
  if (ready()) return;
  // The existing native probe also has a deadline. This earlier limit only
  // releases a missing mount and lets the available results reach the ledger.
  await new Promise<void>(resolve => {
    const listeners = new AbortController();
    const finish = () => {
      listeners.abort();
      clearTimeout(deadline);
      resolve();
    };
    const deadline = setTimeout(finish, 4000);
    window.addEventListener(UPDATE_MOUNT_READY, () => { if (ready()) finish(); }, {signal:listeners.signal});
    window.addEventListener('pagehide', finish, {once:true,signal:listeners.signal});
  });
}

export function inspectSplitLayout(doc: Document): ProbeResult {
  const visible = (el:Element) => {
    const r=el.getBoundingClientRect();
    return r.width>0 && r.height>0 && !el.closest('[data-app-shell-active-page="false"],[inert],[aria-hidden="true"]');
  };
  const views = [...doc.querySelectorAll(SPLIT_MAIN_VIEW_SELECTOR)]
    .filter(v => v.closest('main') && visible(v));
  const panels = [...doc.querySelectorAll('aside[data-app-shell-focus-area="right-panel"]')].filter(visible);
  if (views.length !== 1 || panels.length !== 1) return {
    status:'manual',detail:'A unique visible native split and right panel are required for live geometry validation.'
  };
  const view = views[0]!;
  const frames = [...view.children].filter(el => el.matches(SPLIT_MAIN_FRAME_SELECTOR) && visible(el));
  if (frames.length !== 1) return {status:'manual',detail:'The mounted split does not expose a unique measurable main frame.'};
  const viewport = view.getBoundingClientRect();
  const boxes = [frames[0]!, ...frames[0]!.querySelectorAll('[data-codex-composer-root]')].filter(visible).map(el=>el.getBoundingClientRect());
  const left = Math.max(0, ...boxes.map(box=>viewport.left-box.left));
  const right = Math.max(0, ...boxes.map(box=>box.right-viewport.right));
  return {status:left<=1&&right<=1?'passed':'issue',detail:`Main frame and visible composers: leftOverflow=${left.toFixed(2)}px, rightOverflow=${right.toFixed(2)}px.`};
}

export function inspectTreeTopAlignment(tree: HTMLElement | undefined): ProbeResult {
  const workspace = tree?.parentElement;
  if (tree?.dataset.placement !== 'inline' || tree.dataset.mountStrategy !== 'known:workspace-row'
      || !workspace?.matches(NATIVE_WORKSPACE_SELECTOR)) {
    return {status:'manual',detail:'An inline file tree in a qualified native workspace is required.'};
  }
  const frame = tree.getBoundingClientRect();
  if (!frame.width || !frame.height) {
    return {status:'manual',detail:'The inline file tree is not visible.'};
  }
  const offset = frame.top - workspace.getBoundingClientRect().top;
  return {status:Math.abs(offset)<=1?'passed':'issue',
    detail:`File tree top relative to the native workspace: ${offset.toFixed(2)} CSS px.`};
}

export function inspectWorkspaceBackingPaint(doc: Document, main: Element | undefined, tree: HTMLElement | undefined): ProbeResult {
  const root = doc.documentElement;
  const workspace = main?.closest(NATIVE_WORKSPACE_SELECTOR);
  const nodes = workspace ? workspaceBackings(workspace) : [];
  if (!root.matches(NATIVE_SECONDARY_PAINT_SCOPE) || !main || nodes.length!==1) {
    return {status:'manual',detail:'An active background and a unique mounted native workspace backing are required.'};
  }
  if (root.hasAttribute('data-code-codex-ui-mask-active')) {
    const style = doc.defaultView!.getComputedStyle(root);
    if (style.getPropertyValue('--code-codex-mask-conversation').trim()==='0') nodes.push(main);
    const treeFrame = tree && tree.parentElement===workspace
      ? tree.shadowRoot?.querySelector(tree.dataset.collapsed==='true'?'.collapsed-tab':'.frame') : null;
    if (treeFrame?.getBoundingClientRect().height && style.getPropertyValue('--code-codex-mask-tree').trim()==='0') nodes.push(treeFrame);
  }
  const painted = unexpectedPaint(nodes);
  return {status:painted.length?'issue':'passed',detail:painted.length
    ? `Unexpected workspace backing paint: ${painted.join(' | ')}`
    : 'The shared native backing and any mounted zero-opacity surfaces are transparent.'};
}

export function inspectConversationTopPaint(doc: Document): ProbeResult {
  if (!doc.documentElement.matches(CONVERSATION_TRANSPARENCY_SELECTOR)) {
    return {status:'manual',detail:'No conversation transparency mode is active.'};
  }
  const fades = activePageElements(doc,NATIVE_CONVERSATION_TOP_FADE_SELECTOR).filter(el=>{
    if (el.matches(NATIVE_SHELL_FADE) && !el.closest('main')?.querySelector('[data-codex-composer-root],.messaging-embedded')) return false;
    const box = el.getBoundingClientRect();
    return box.width>0 && box.height>0 && !el.closest('[inert]')
      && doc.defaultView!.getComputedStyle(el).visibility==='visible';
  });
  // Inspect the shell wrappers, not the transcript or its message history.
  const painted = unexpectedPaint(fades,false,true);
  for (const pane of activePageElements(doc,'[data-app-shell-main-pane]')) {
    if (!pane.querySelector('[data-codex-composer-root],.messaging-embedded') || pane.closest('[inert]')) continue;
    const bounds = pane.getBoundingClientRect();
    if (!bounds.width) continue;
    for (const node of pane.querySelectorAll(':scope > *, :scope > * > *, :scope > * > * > *')) {
      if (fades.includes(node) || doc.defaultView!.getComputedStyle(node).pointerEvents !== 'none') continue;
      const rect = node.getBoundingClientRect();
      if (rect.width >= .85*bounds.width && rect.height > 0 && Math.abs(rect.top-bounds.top) <= 2)
        painted.push(...unexpectedPaint([node],false,true));
    }
  }
  if (!fades.length && !painted.length) return {status:'manual',detail:'No visible native top scroll decoration is mounted.'};
  return painted.length
    ? {status:'issue',detail:`Native top scroll decoration adds paint above the conversation mask: ${painted.join(' | ')}`}
    : {status:'passed',detail:'Mounted native top scroll decoration adds no color or gradient above the conversation mask.'};
}

export function inspectNativeSurfaceLayers(doc: Document, main: Element | undefined): [ProbeResult, ProbeResult] {
  const root = doc.documentElement;
  const inactive: ProbeResult = {status:'manual',detail:'Surface Opacity and a visible native conversation are required.'};
  if (!main || !root.hasAttribute('data-code-codex-ui-mask-active')) return [inactive,inactive];
  const frame = main.closest(NATIVE_PAGE_FRAME_SELECTOR);
  const shell = paintResult(frame?[frame]:[],'native page-frame backing');
  const cards = activePageElements(doc,NATIVE_TURN_CHANGE_CARD_SELECTOR).filter(el=>main.contains(el) && el.getBoundingClientRect().height>0);
  const rows = activePageElements(doc,NATIVE_TURN_CHANGE_ROW_SELECTOR).filter(el=>main.contains(el)
    && el.getBoundingClientRect().height>0 && !el.matches(':hover'));
  const zero = doc.defaultView!.getComputedStyle(root).getPropertyValue('--code-codex-mask-changes').trim()==='0';
  return [shell, rows.length ? paintResult(zero?[...cards,...rows]:rows,'turn-change backing and file rows')
    : {status:'manual',detail:'No visible, non-hovered turn-change file rows are mounted.'}];
}

function paintResult(nodes: Element[], label: string, includeBottomBorder = false): ProbeResult {
  if (!nodes.length) return {status:'manual',detail:`No mounted ${label} to inspect.`};
  const painted = unexpectedPaint(nodes,includeBottomBorder);
  return painted.length ? {status:'issue',detail:`Unexpected paint on ${label}: ${painted.join(' | ')}`}
    : {status:'passed',detail:`No extra paint on ${label}.`};
}

export const visibleDotPaint = (node: Element) => node.getBoundingClientRect().width > 0 && node.checkVisibility({checkVisibilityCSS:true});

export function dotSetupRoot(doc:Document):Element|undefined {
  const marker=activePageElements(doc,DOT_SETUP_MARKERS).find(node=>!node.closest('[inert],[role="dialog"],[popover]')&&visibleDotPaint(node));
  return marker?.closest('section.h-full,div.isolate.h-full')??undefined;
}

function outerPaint(node:Element):ProbeResult|undefined {
  const main=node.closest(MAIN_SURFACE_SELECTOR);
  if (!main?.closest(NATIVE_WORKSPACE_SELECTOR)) return;
  const result=inspectWorkspaceBackingPaint(node.ownerDocument,main,undefined);
  return result.status==='passed'?undefined:result;
}

export function inspectDotSetup(doc:Document):ProbeResult {
  const stage=dotSetupRoot(doc);
  if(!stage||!doc.documentElement.matches(NATIVE_SECONDARY_PAINT_SCOPE))
    return {status:'manual',detail:'Dot setup with a background has not been observed. No permissions were changed.'};
  const nodes=[stage,...stage.querySelectorAll('footer')];
  const bounds=stage.getBoundingClientRect();
  for(let parent=stage.parentElement;parent&&!parent.matches('body,main,[data-app-shell-main-pane]');parent=parent.parentElement){
    const r=parent.getBoundingClientRect();
    if(r.width>=bounds.width*.9&&r.height>=bounds.height*.9)nodes.push(parent);
  }
  return outerPaint(stage) ?? paintResult(nodes,'Dot setup page, outer backings and footer');
}

export function inspectDotBackgroundPaint(doc: Document): ProbeResult {
  if (!doc.documentElement.matches(NATIVE_DOT_PAINT_SCOPE)) {
    return {status:'manual',detail:'An active background and a selected native Dot conversation are required.'};
  }
  const transcripts = activePageElements(doc,NATIVE_DOT_TRANSCRIPT).filter(visibleDotPaint);
  if (transcripts.length !== 1) {
    return {status:'manual',detail:'A unique visible native Dot transcript is required for live paint inspection.'};
  }
  const parts = [
    [NATIVE_DOT_BACKINGS, 'Dot transcript backings'],
    [NATIVE_DOT_COMPOSER_PAINT, 'Dot composer decoration'],
    [NATIVE_DOT_PROFILE_PAINT, 'Dot profile badge backing'],
    [NATIVE_DOT_COMPOSER_INSET, 'Dot composer bottom inset', true],
  ] as const;
  const results = parts.map(([selector,label,includeBottomBorder]) => paintResult(activePageElements(doc,selector).filter(visibleDotPaint),label,includeBottomBorder));
  const outer = outerPaint(transcripts[0]!);
  if (outer) results.push(outer);
  const top = activePageElements(doc,`:is(${NATIVE_DOT_TOP_FADE},${NATIVE_SHELL_FADE})`).filter(visibleDotPaint);
  if (top.length) results.push(paintResult(top,'Dot top fade'));
  const issues = results.filter(result => result.status === 'issue');
  if (issues.length) return {status:'issue',detail:issues.map(result => result.detail).join(' ')};
  const missing = results.filter(result => result.status === 'manual');
  if (missing.length) return {status:'manual',detail:missing.map(result => result.detail).join(' ')};
  return {status:'passed',detail:'The native Dot page, transcript, composer decoration, composer bottom inset and profile badge add no unwanted paint.'};
}

export function inspectDotTree(doc: Document): ProbeResult {
  if (!isNativeDotView(doc)) return {status:'manual',detail:'Open the native Dot conversation to check file-tree visibility.'};
  const visible = [...doc.querySelectorAll('[data-code-codex-owned][data-placement]')]
    .some(tree => tree.checkVisibility({checkVisibilityCSS:true}));
  return visible
    ? {status:'issue',detail:'The file tree is visible in the native Dot conversation.'}
    : {status:'passed',detail:'The active native Dot conversation has no visible file tree.'};
}

export function visibleDotPanels(doc: Document) {
  return activePageElements<HTMLElement>(doc,`:is(${NATIVE_DOT_CUSTOMIZE},${NATIVE_DOT_EDITOR})`).filter(visibleDotPaint);
}

export function inspectDotPanelsPaint(doc: Document): ProbeResult {
  if (!doc.documentElement.matches(NATIVE_DOT_PAINT_SCOPE)) {
    return {status:'manual',detail:'An active background and native Dot conversation are required.'};
  }
  const surfaces = visibleDotPanels(doc);
  const backings = activePageElements(doc,`:is(${NATIVE_DOT_TOOL_DECORATION},${NATIVE_DOT_BROWSER_BACKING},${NATIVE_DOT_EDITOR_SCRIM})`).filter(visibleDotPaint);
  if (!surfaces.length && !backings.length) return {status:'manual',detail:'Open a native Dot panel to inspect its paint.'};
  const paint = paintResult(backings,'Dot editor and tool decoration');
  const win = doc.defaultView!;
  const alpha = Number(win.getComputedStyle(doc.documentElement).getPropertyValue('--code-codex-mask-utility').trim() || '.66');
  if (surfaces.some(node => {
    const style = win.getComputedStyle(node);
    const color = /^rgba?\(([^)]+)\)$/.exec(style.backgroundColor)?.[1]?.split(',').map(Number);
    return !color || Math.abs((color[3] ?? 1)-alpha)>.005 || style.backgroundImage !== 'none';
  })) return {status:'issue',detail:'A mounted Dot panel backing does not follow utility opacity.'};
  if (paint.status === 'issue') return paint;
  if (surfaces.some(node => node.matches(NATIVE_DOT_EDITOR))) {
    if (!backings.some(node => node.matches(NATIVE_DOT_EDITOR_SCRIM))) return {status:'manual',detail:'The Dot editor scrim could not be identified.'};
    const transcript = inspectDotBackgroundPaint(doc);
    if (transcript.status !== 'passed') return transcript;
  }
  return {status:'passed',detail:'Mounted Dot panel surfaces follow the shared opacity without additional decorative paint.'};
}

export function inspectSettingsPaint(doc:Document): ProbeResult {
  const root = doc.documentElement;
  const active = BACKGROUND_SURFACE_ATTRIBUTES.some(attribute=>root.hasAttribute(attribute));
  const targets = activePageElements(doc,`main :is(${NATIVE_SETTINGS_PANEL},${NATIVE_SETTINGS_PAGE})`)
    .filter(el => el.getBoundingClientRect().width>0 && el.getBoundingClientRect().height>0);
  if (!active || !targets.length) return {status:'manual',detail:'An active supported background and a mounted native Settings shell are required for live paint validation.'};
  const outer = outerPaint(targets[0]!);
  if (outer) return outer;
  const painted = unexpectedPaint(targets);
  return {status:painted.length?'issue':'passed',detail:painted.length?`Unexpected Settings shell paint: ${painted.join(' | ')}`:'The mounted Settings shell and generated layers are transparent.'};
}

export function inspectCollapsedTreePaint(root:Document):ProbeResult {
 const alpha=root.defaultView!.getComputedStyle(root.documentElement).getPropertyValue('--code-codex-mask-tree').trim();
 const rails=Array.from(root.querySelectorAll<HTMLElement>('[data-code-codex-owned="true"][data-collapsed="true"]')).flatMap(h=>Array.from(h.shadowRoot?.querySelectorAll<HTMLElement>('.collapsed-tab')??[])).filter(e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&root.defaultView!.getComputedStyle(e).visibility==='visible';});
 if(!root.documentElement.hasAttribute('data-code-codex-ui-mask-active')||!alpha||!rails.length)return {status:'manual',detail:'Collapse the file tree with UI Surface Opacity and a background active to inspect its expand rail.'};
 const bad=rails.some(e=>{const s=root.defaultView!.getComputedStyle(e),parts=s.backgroundColor.match(/^rgba?\(([^)]+)\)$/)?.[1]?.split(',').map(Number);return !parts||Math.abs((parts[3]??1)-Number(alpha))>.005||s.backgroundImage!=='none';});
 return {status:bad?'issue':'passed',detail:bad?'Collapsed file-tree expand rail does not follow the file-tree opacity.':'Mounted collapsed file-tree expand rail follows the file-tree opacity.'};
}
function withFrame<T>(run:(doc:Document)=>T):T|undefined {
  if (!document.body) return;
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox','allow-same-origin');
  frame.setAttribute('aria-hidden','true');
  frame.setAttribute('data-code-codex-update-sandbox','');
  frame.inert = true;
  frame.style.cssText = 'position:fixed;left:-2000px;top:0;width:800px;height:480px;border:0;visibility:hidden;pointer-events:none;';
  document.body.append(frame);
  try {
    const doc = frame.contentDocument;
    if (!doc?.body || !doc.head) return;
    const policy = doc.createElement('meta');
    policy.httpEquiv = 'Content-Security-Policy';
    policy.content = "default-src 'none'; style-src 'unsafe-inline'; img-src data:";
    doc.head.append(policy);
    return run(doc);
  } finally { frame.remove(); }
}

function addStyle(root:Document|ShadowRoot, text:string):void {
  const doc = 'head' in root ? root : root.ownerDocument;
  const style = doc.createElement('style');
  style.textContent = text;
  if ('head' in root) root.head.append(style);
  else root.append(style);
}

function dotEvidence(doc:Document, stage:HTMLElement, evidence:(id:string,result:ProbeResult)=>void):void {
  addStyle(doc,NATIVE_DOT_BACKGROUND_CSS);
  const sample=doc.createElement('section');
  sample.innerHTML=`<section><aside class="app-shell-left-panel"><button data-sidebar-cycle-item data-sidebar-destination="builtin:orbit:sample" aria-current="page">Dot</button></aside>
    <div data-app-shell-workspace-row="true"><div data-app-shell-active-page="true"><div data-app-shell-page-surface="true">
    <div data-app-shell-surface-backing="true" class="pointer-events-none contract-viewport contract-backing"></div>
    <main class="main-surface">
      <div aria-hidden="true" class="contract-top pointer-events-none w-[anchor-size(width)] bg-[image:var(--app-shell-content-fade)]"></div>
      <div data-app-shell-main-pane="true"><div class="messaging-root messaging-embedded contract-paint">
        <div class="thread-pane contract-paint"><div class="composer-wrap" style="border-bottom:16px solid black">
          <div data-codex-composer-root><div class="pointer-events-none transcriptBackdrop-sample contract-footer contract-viewport"></div></div>
        </div></div></div></div>
      <div class="group/orbit-profile"><button data-orbit-profile-trigger aria-expanded="false">Dot</button><button class="group/edit-appearance">Edit</button><div class="isolate">
        <span aria-hidden="true" class="pointer-events-none absolute bg-surface contract-viewport contract-paint" style="display:block;width:50px"></span>
      </div></div>
    </main></div></div></div></section>
    <div class="codex-dialog-overlay contract-paint" data-state="open">
      <div class="codex-dialog bg-surface contract-paint" role="dialog" aria-modal="true" data-state="open">
        <div role="group" aria-label="Characters" class="grid"><button aria-pressed="true">Character</button><button aria-pressed="false">Other</button></div>
      </div>
    </div>`;
  const trees=[...doc.querySelectorAll<HTMLElement>('[data-code-codex-owned][data-placement]')];
  const visibility=trees.map(tree=>tree.hidden);
  trees.forEach(tree=>{tree.hidden=true;});
  stage.after(sample);
  try {
    evidence('host.dot-tree-visibility',inspectDotTree(doc));
    evidence('host.dot-background-paint',inspectDotBackgroundPaint(doc));
    const wizard=doc.createElement('div');
    wizard.className='isolate h-full w-full overflow-hidden bg-surface contract-paint';
    wizard.innerHTML='<section class="h-full bg-surface contract-paint" aria-labelledby="dot-connector-title"><h2 id="dot-connector-title">Connect</h2><footer class="bg-surface contract-paint">Next</footer></section>';
    sample.querySelector('main')!.append(wizard);
    evidence('host.dot-onboarding-paint',inspectDotSetup(doc));
    wizard.remove();
    const overlay=sample.lastElementChild!;
    sample.firstElementChild!.setAttribute('aria-hidden','true');
    sample.firstElementChild!.setAttribute('inert','');
    const open=inspectDotPanelsPaint(doc);
    overlay.remove();
    const closed=inspectDotPanelsPaint(doc);
    evidence('host.dot-panels-paint',open.status === 'passed' && closed.status !== 'manual'
      ? {status:'issue',detail:'The closed Dot editor was still reported as mounted.'} : open);
  } finally {
    sample.remove();
    trees.forEach((tree,index)=>{tree.hidden=visibility[index]!;});
  }
}

function mountExplorerStyles(doc:Document, tree:HTMLElement|undefined):ShadowRoot|undefined {
  if (!tree?.shadowRoot) return;
  const host = doc.createElement('div');
  host.style.cssText = 'width:324px; position:relative; margin-top:400px;';
  doc.body.append(host);
  const shadow = host.attachShadow({mode:'open'});
  for (const style of tree.shadowRoot.querySelectorAll('style')) addStyle(shadow, style.textContent ?? '');
  return shadow;
}

function checkMarket(doc:Document, tree:HTMLElement|undefined, shadow:ShadowRoot|undefined, firstLook: boolean):[ProbeResult,ProbeResult,ProbeResult|undefined] {
  const incomplete=(status:'manual'|'issue',detail:string):[ProbeResult,ProbeResult,ProbeResult]=>[{status,detail},{status,detail},{status,detail}];
  const market = tree?.shadowRoot?.querySelector<HTMLElement>('.preview-market-popover');
  if (!shadow || !market) return incomplete('manual','The production market template is unavailable in this installation.');
  const copy = doc.importNode(market,true);
  copy.querySelectorAll('.market-first-look-cloud').forEach(layer=>layer.remove());
  copy.hidden = false;
  shadow.append(copy);
  const list = copy.querySelector<HTMLElement>('.preview-market-list');
  const sections = [...copy.querySelectorAll<HTMLElement>('[data-preview-market-section]')];
  if (!list || sections.length !== 3) return incomplete('issue','The production market layout lacks its list or three categories.');
  const results = sections.map(section => {
    const category = section.dataset.previewMarketSection;
    for (const candidate of sections) candidate.hidden = candidate !== section;
    list.dataset.previewMarketCategory = category;
    const viewport = list.clientHeight;
    const range = Math.max(0,list.scrollHeight-viewport);
    const overflow = doc.defaultView!.getComputedStyle(list).overflowY;
    const start = list.scrollTop;
    list.scrollTop = range;
    const traversable = range === 0 || list.scrollTop > 0;
    list.scrollTop = start;
    return {category,viewport,range,ok:viewport>0&&['auto','scroll'].includes(overflow),traversable};
  });
  const detail=results.map(item=>
    `${item.category}: viewport=${item.viewport}px, verticalRange=${item.range}px${item.ok?'':' (blocked)'}`).join('. ');
  return [{status:results.every(item=>item.ok)?'passed':'issue',detail},
    {status:results.every(item=>item.ok&&item.traversable)?'passed':'issue',detail:detail+'. Verified movement in the isolated list where overflow exists.'},
    firstLook ? checkMarketFirstLook(list, sections) : undefined];
}

function checkMarketFirstLook(list:HTMLElement, sections:HTMLElement[]):ProbeResult {
  const cards = sections.flatMap(section => [...section.querySelectorAll<HTMLElement>('.preview-extension:not([hidden])')]
    .map(card=>({card,section,id:card.querySelector<HTMLElement>('[data-plugin-icon]')?.dataset.pluginIcon}))
    .filter((item):item is typeof item & {id:string}=>!!item.id));
  const target = cards.filter(item=>item.section.dataset.previewMarketSection==='file-preview').at(-1);
  const other = sections.find(section=>section.dataset.previewMarketSection==='appearance');
  if (!target || !other) return {status:'manual',detail:'The production market has no identifiable preview card or appearance category.'};
  const ids = cards.map(item=>item.id);
  const storage = new Map([[MARKET_SEEN_PLUGINS_KEY,JSON.stringify(ids.filter(id=>id!==target.id))]]);
  let now = 0;
  const first = new MarketFirstLook(list, ids, {getItem:key=>storage.get(key)??null,setItem:(key,value)=>{storage.set(key,value);}}, ()=>now);
  const enter = (section:HTMLElement) => {
    for (const candidate of sections) candidate.hidden = candidate !== section;
    const category = section.dataset.previewMarketSection as PreviewMarketCategory;
    list.dataset.previewMarketCategory = category;
    list.scrollTop = 0;
    return first.select(category);
  };
  const layer = ()=>target.card.querySelector<HTMLCanvasElement>('.market-first-look-cloud');
  first.initialize();
  first.open();
  try {
    if (enter(other) || list.scrollTop || layer()) return {status:'issue',detail:'New preview card affected an unrelated market category.'};
    if (!enter(target.section) || list.scrollTop <= 0 || !layer())
      return {status:'issue',detail:'Entering the matching category did not reveal and paint its new card.'};
    const initial = layer()!.toDataURL();
    now = 1800;
    enter(other);
    if (layer()) return {status:'issue',detail:'The cloud layer remained mounted off category.'};
    enter(target.section);
    const resumed = layer();
    const context = resumed?.getContext('2d');
    if (!resumed || !context || resumed.toDataURL() === initial ||
        !context.getImageData(0, 0, resumed.width, resumed.height).data.some((value,index)=>index%4===3&&value>0))
      return {status:'issue',detail:'The cloud did not paint the continuing market-session phase.'};
    first.close();
    first.open();
    const saved: string[] = JSON.parse(storage.get(MARKET_SEEN_PLUGINS_KEY)!);
    if (enter(target.section) || layer() || !saved.includes(target.id))
      return {status:'issue',detail:'A card that had already been shown was replayed after market close.'};
    return {status:'passed',detail:'Isolated production cards verified category-only scrolling, visible cloud pixels, same-session continuation and quiet reopen. The fixture writes only in-memory history.'};
  } finally {
    first.close();
  }
}

export function runBackgroundChecks(requested: ReadonlySet<string>, tree:HTMLElement|undefined):UpdateCheck[] {
  if (!requested.size) return [];
  const checks = withFrame(doc => {
    const result:UpdateCheck[] = [];
    const add = (id:string, test:()=>ProbeResult) => {
      if (!requested.has(id)) return;
      try {result.push({id,scope,...test()});}
      catch {result.push({id,scope,status:'manual',detail:'The isolated layout could not be measured.'});}
    };
    const evidence = (id:string, observation:ProbeResult) => {
      if (requested.has('background.surface-transitions'))
        result.push({id:'isolated.'+id,scope,evidenceFor:id,...observation});
    };
    const linked = (id:string, observation:ProbeResult):ProbeResult => {
      evidence(id,observation);
      return observation;
    };
    if (requested.has('background.surface-transitions')) {
      const sample=doc.createElement('div');
      sample.innerHTML=`<aside class="app-shell-left-panel"><div id="app-shell-sidebar"><nav role="navigation">
        <button data-slot="popover-trigger" aria-haspopup="dialog">Search</button>
        <button id="more" aria-haspopup="menu" aria-expanded="true" aria-controls="destinations">More</button>
        </nav></div></aside><div role="menu" id="destinations" aria-labelledby="other">
        <div role="menuitem" data-sidebar-destination="builtin:automations">Tasks</div>
        <div role="menuitem" data-sidebar-destination="builtin:sites">Sites</div></div>`;
      doc.body.append(sample);
      try {
        const entries=[['scheduled','automations'],['sites','sites'],['explore','explore']] as const;
        const absent=entries.map(([,id])=>inspectNavigationDestination(doc,id).status==='manual');
        sample.querySelector('[role=menu]')!.setAttribute('aria-labelledby','more');
        sample.querySelector('button')!.textContent='Explore';
        entries.forEach(([key,id],index)=>evidence('host.nav-'+key,{
          status:absent[index]&&inspectNavigationDestination(doc,id).status==='passed'?'passed':'issue',
          detail:`Tested ${id} on an isolated sidebar, excluding unrelated menus and Search.`,
        }));
      } finally {sample.remove();}
    }
    const firstLook = requested.has('background.market-first-look');
    const explorer = firstLook || requested.has('background.market-layout') || requested.has('background.tree-rail-paint') || requested.has('background.surface-transitions')
      ? mountExplorerStyles(doc,tree) : undefined;
    let market: ReturnType<typeof checkMarket> | undefined;
    const marketChecks = () => market ??= checkMarket(doc,tree,explorer,firstLook);
    add('background.market-layout',()=>{
      const [layout,scroll]=marketChecks();
      const copy=explorer?.querySelector<HTMLElement>('.preview-market-popover');
      if(copy){
        delete copy.dataset.backgroundHoverPreview;
        const scope=new ResourceScope(error=>{throw error;});
        let ready=false;
        try {
          new BackgroundHoverPreview(copy,{available:false,request:async()=>{throw Error('Unexpected preview request');}},scope);
          ready=copy.getAttribute('data-background-hover-preview')==='ready';
        } finally {scope.dispose();}
        evidence('host.background-hover-preview',{status:ready&&!copy.hasAttribute('data-background-hover-preview')?'passed':'issue',
          detail:'Mounted and disposed the production hover controller on the market copy. No video request was sent.'});
      }
      evidence('host.market-scroll',scroll);
      return layout;
    });
    add('background.market-first-look',()=>marketChecks()[2]!);
    add('background.tree-rail-paint',()=>{
      const rail = tree?.shadowRoot?.querySelector('.collapsed-tab');
      if (!explorer || !rail) return {status:'manual',detail:'The production collapsed tree control is unavailable.'};
      const host = explorer.host as HTMLElement;
      host.dataset.codeCodexOwned = 'true';
      host.dataset.collapsed = 'true';
      explorer.append(doc.importNode(rail,true));
      doc.documentElement.setAttribute('data-code-codex-ui-mask-active','');
      for (const alpha of [0,.5,1]) {
        doc.documentElement.style.setProperty('--code-codex-mask-tree',String(alpha));
        const sample = inspectCollapsedTreePaint(doc);
        if (sample.status !== 'passed') return linked('host.tree-rail-paint',sample);
      }
      return linked('host.tree-rail-paint',{status:'passed',detail:'The production collapsed rail follows tree opacity 0%, 50%, and 100%.'});
    });
    const nativeChecks = ['background.split-layout','background.composer-backdrop','background.conversation-top-paint','background.side-panel-paint','background.settings-paint','background.nav-page-paint','background.surface-transitions'];
    if (!nativeChecks.some(id=>requested.has(id))) return result;
    const shell = document.querySelector<HTMLStyleElement>('style[data-code-codex-shell-layout]');
    if (!shell?.textContent) return result;
    addStyle(doc,shell.textContent);
    addStyle(doc,nativeSettingsBackgroundCss(backgroundAttribute));
    addStyle(doc,`body {margin:0} .contract-view {width:260px} .MainContentFrame-contract {width:700px}
      .contract-viewport {height:20px} .contract-paint {background-color:#272727}
      .contract-backing::before {content:'';background:black}
      .contract-footer::before {content:'';background-image:linear-gradient(black, transparent)}
      .contract-top {width:100%;height:40px;background-image:var(--app-shell-content-fade,linear-gradient(black,transparent))}`);
    doc.documentElement.setAttribute('data-code-codex-ui-mask-active','');
    doc.documentElement.setAttribute(backgroundAttribute,'');
    const stage = doc.createElement('section');
    stage.innerHTML = `<div data-code-codex-owned="true" data-placement="inline" data-mount-strategy="known:workspace-row"></div>
      <div data-app-shell-workspace="true" data-app-shell-frame="true" data-app-shell-page-surface="true">
        <div data-app-shell-surface-backing="true" class="pointer-events-none contract-viewport contract-paint"></div><main class="main-surface">
        <header data-app-shell-titlebar="true" data-pip-obstacle="app-shell-header" style="display:flex;gap:10px;width:240px">
          <button aria-label="Share">Share</button><button aria-pressed="false" aria-label="Toggle pinned summary">Summary</button>
          <button data-app-shell-workspace-layout-toggle="main" aria-label="Show tabs">Tabs</button></header>
        <div data-app-shell-main-pane="true"><div data-app-shell-fade="true" class="contract-top pointer-events-none" aria-hidden="true"></div>
        <div class="contract-view" data-app-shell-workspace-layout="split" data-app-shell-right-panel-full-width="false"><div class="MainContentFrame-contract contract-viewport"><div data-codex-composer-root class="contract-viewport"></div></div></div></div>
        <div data-app-shell-main-content-layout="thread-edge-scroll"><div class="contract-top pointer-events-none absolute top-0 h-[var(--app-shell-content-fade-height)]"></div></div>
        <div><div class="group/turn-diff-header">Change</div><div class="group/turn-diff-file-row"><div data-state="ready"><button class="contract-paint">File</button></div></div></div>
        <div class="thread-scroll-container"><div class="pointer-events-none contract-footer"><div class="contract-viewport" data-thread-scroll-footer="true"></div></div></div>
        <div data-app-shell-focus-area="main"><div class="electron:bg-surface rounded-tl-lg contract-viewport contract-paint"></div></div>
      </main><aside class="contract-viewport contract-paint" data-app-shell-focus-area="right-panel"><div class="contract-paint contract-viewport" data-new-tab-scroll-root></div></aside></div>`;
    doc.body.append(stage);
    const paintTargets=new NativePaintTargets(doc);paintTargets.update();
    add('background.split-layout',()=>linked('host.split-layout',inspectSplitLayout(doc)));
    add('background.composer-backdrop',()=>linked('host.composer-backdrop',inspectComposerBackdrop(doc)));
    add('background.conversation-top-paint',()=>linked('host.conversation-top-paint',inspectConversationTopPaint(doc)));
    add('background.settings-paint',()=>linked('host.settings-paint',inspectSettingsPaint(doc)));
    if (requested.has('background.surface-transitions')) {
      dotEvidence(doc,stage,evidence);
      const main=stage.querySelector('main')!;
      const preview=doc.createElement('code-codex-main-preview-vsample');
      preview.style.display='block';
      preview.attachShadow({mode:'open'}).innerHTML='<div class="tab-strip"><button data-tab-kind="file">sample.txt</button></div>';
      main.querySelector('header')!.after(preview);
      const opened=inspectPreviewTitlebarClearance(doc);
      preview.remove();
      const closed=inspectPreviewTitlebarClearance(doc);
      evidence('host.preview-titlebar-clearance',opened.status==='passed' && closed.status!=='manual'
        ? {status:'issue',detail:'The closed preview was still reported as mounted.'} : opened);
      const root=doc.documentElement;
      root.style.setProperty('--code-codex-mask-changes','0');
      for (const [i,sample] of inspectNativeSurfaceLayers(doc,main).entries()) evidence(i?'host.turn-change-paint':'host.page-frame-paint',sample);
      evidence('host.workspace-backing-paint',inspectWorkspaceBackingPaint(doc,main,undefined));
      const summary=doc.createElement('aside');
      summary.dataset.summaryPanelVariant='summary';
      summary.dataset.summaryPanelDensity='comfortable';
      summary.style.cssText='position:absolute;top:20px;left:390px;width:180px;height:100px';
      summary.innerHTML='<header class="sticky bg-surface-elevated-secondary contract-paint">Changes</header>';
      doc.body.append(summary);
      const toolbar=inspectConversationToolbar(doc);
      evidence('host.toolbar-summary',toolbar('summary'));
      evidence('host.toolbar-share-paint',toolbar('share',true));
      root.style.setProperty('--code-codex-mask-utility','0');
      evidence('host.toolbar-summary-paint',inspectToolbarPanelPaint(doc,'summary'));
      evidence('host.toolbar-tabs-paint',inspectToolbarPanelPaint(doc,'tabs'));
      summary.remove();
      const language=document.getElementById('code-codex-language-popup');
      const menuStyle=document.querySelector('style[data-code-codex-application-menu-style]');
      if (language && menuStyle?.textContent) {
        addStyle(doc,menuStyle.textContent);
        const copy=doc.importNode(language,true);
        copy.hidden=true;
        const marker=doc.createElement('span');
        marker.dataset.codeCodexMenuCheck='true';
        marker.innerHTML=nativeMenuCheckSvg;
        copy.querySelector('[role="menuitemradio"]')?.append(marker);
        doc.body.append(copy);
        evidence('host.menu-closed-indicators',inspectClosedMenuIndicators(doc));
        copy.remove();
      }
    }
    add('background.nav-page-paint',()=>{
      const secondary = doc.createElement('main');
      secondary.className='main-surface';
      secondary.innerHTML = `<div data-app-shell-main-pane="true"><div data-app-shell-fade="true" class="contract-top pointer-events-none" aria-hidden="true"></div>
          <div data-app-shell-focus-area="main" class="contract-viewport"><div class="contents"><main class="bg-surface flex h-full contract-viewport contract-paint"><canvas></canvas><button>Set up</button></main></div></div></div>
        <div data-app-shell-main-content-layout="default">
        <div class="contract-top pointer-events-none absolute top-0 h-[var(--app-shell-content-fade-height)]"></div>
        <div data-app-shell-focus-area="main"><div data-app-shell-inline-page-header>
          <div data-sticky="true" data-expand-search="true" class="contract-viewport contract-sticky"><button>Search</button></div>
          <div data-sticky="true" data-collapsible="true" class="contract-viewport contract-sticky">Legacy</div>
        </div></div>
        </div><div data-app-shell-main-content-layout="full-bleed"><div data-app-shell-focus-area="main">
          <div class="contents"><main class="bg-surface flex h-full contract-viewport contract-paint"></main></div>
          <div role="dialog" class="contract-paint contract-viewport"></div>
        </div></div>`;
      addStyle(doc,'.contract-sticky::before {content:"";background:black}');
      doc.body.append(secondary);
      try{
        const samples:ProbeResult[]=[];
        for(const kind of ['header','edge','content'] as const){
          const sample=inspectSecondaryPaint(doc,kind);
          evidence('host.nav-page-'+kind,sample);
          samples.push(sample);
        }
        const failed=samples.find(sample=>sample.status!=='passed');
        if(failed)return failed;
        if(!unexpectedPaint([secondary.querySelector('[role="dialog"]')!]).length)
          return {status:'issue',detail:'The independent dialog lost its own backing.'};
        return {status:'passed',detail:'New and legacy sticky headers, secondary top gradient, full-bleed backing and the Code Review setup shell were measured with production CSS. A neighboring dialog kept its native backing.'};
      }finally{secondary.remove();}
    });
    add('background.surface-transitions', () => {
      const root = doc.documentElement;
      const secondary = doc.createElement('main');
      secondary.className = 'main-surface';
      secondary.style.cssText = 'position:relative;width:480px;height:240px';
      secondary.innerHTML = `<div data-app-shell-main-pane="true"><div data-app-shell-fade="true" class="contract-top pointer-events-none" aria-hidden="true"></div></div>
        <div data-app-shell-main-content-layout="default" class="contract-viewport">
        <div data-app-shell-focus-area="main"><div data-app-shell-inline-page-header>
          <div data-sticky data-expand-search class="contract-viewport contract-sticky"></div>
        </div></div></div>`;
      addStyle(doc, '.contract-sticky::before {content:"";background:black}');
      doc.body.append(secondary);
      try {
        const header = secondary.querySelector('.contract-sticky')!;
        root.removeAttribute(backgroundAttribute);
        if (!unexpectedPaint([header]).length) return {status:'issue',detail:'Native header paint was not restored with the background off.'};
        root.setAttribute(backgroundAttribute, '');
        const page = inspectSecondaryPaintCoverage(doc);
        evidence('host.nav-region-paint',page);
        if (page.status !== 'passed') return page;
        const unknown = doc.createElement('div');
        unknown.style.cssText = 'position:absolute;inset:0 0 auto;height:3px;background:linear-gradient(black,transparent);pointer-events:none';
        secondary.append(unknown);
        const negative = inspectSecondaryPaintCoverage(doc);
        unknown.remove();
        if (negative.status !== 'issue' || inspectSecondaryPaintCoverage(doc).status !== 'passed') {
          return {status:'issue',detail:'A renamed top-edge paint layer was missed or persisted after removal.'};
        }
      } finally {
        root.setAttribute(backgroundAttribute, '');
        secondary.remove();
      }

      const panel = stage.querySelector('aside')!;
      const split = stage.querySelector('[data-app-shell-workspace-layout]')!;
      const summary = doc.createElement('section');
      summary.dataset.summaryPanelVariant = 'summary';
      summary.dataset.summaryPanelDensity = 'comfortable';
      summary.style.cssText = 'position:fixed;top:30px;left:100px;width:180px;height:100px';
      panel.hidden = true;
      split.removeAttribute('data-app-shell-workspace-layout');
      if (inspectSplitLayout(doc).status !== 'manual') return {status:'issue',detail:'The closed split was reported as mounted.'};
      panel.hidden = false;
      split.setAttribute('data-app-shell-workspace-layout','split');
      paintTargets.update();
      if (inspectSplitLayout(doc).status !== 'passed') return {status:'issue',detail:'The opened split clipped its conversation frame.'};
      summary.innerHTML='<header class="sticky bg-surface-elevated-secondary contract-paint">Changes</header>';
      doc.body.append(summary);
      for (const alpha of [1,.5,0]) {
        root.style.setProperty('--code-codex-mask-utility',String(alpha));
        const paint = inspectSidePanelOpacity(doc);
        if (paint.status !== 'passed') return paint;
      }
      summary.remove();
      if (inspectSidePanelOpacity(doc,'summary').status !== 'manual') return {status:'issue',detail:'The closed summary was reported as mounted.'};

      const rail = tree?.shadowRoot?.querySelector('.collapsed-tab');
      if (!explorer || !rail) return {status:'manual',detail:'Page and panel transitions passed; the production collapsed-tree control was unavailable.'};
      const host = explorer.host as HTMLElement;
      host.dataset.codeCodexOwned = 'true';
      if (!explorer.querySelector('.collapsed-tab')) explorer.append(doc.importNode(rail,true));
      root.style.setProperty('--code-codex-mask-tree','0');
      for (const collapsed of [true,false,true]) {
        host.dataset.collapsed = String(collapsed);
        if (inspectCollapsedTreePaint(doc).status !== (collapsed ? 'passed' : 'manual')) {
          return {status:'issue',detail:'Tree fold and reopen did not preserve the transparent collapsed rail.'};
        }
      }
      return {status:'passed',detail:'Background off/on, an unknown painted edge, split and summary open/close, opacity changes and tree fold/reopen passed in the isolated host.'};
    });
    add('background.side-panel-paint',()=>{
      for (const alpha of [0,.5,1]) {
        doc.documentElement.style.setProperty('--code-codex-mask-utility',String(alpha));
        const sample = inspectSidePanelOpacity(doc);
        if (sample.status !== 'passed') return linked('host.side-panel-paint',sample);
      }
      return linked('host.side-panel-paint',{status:'passed',detail:'Production side-panel backings match opacity 0%, 50%, and 100% on the isolated layout.'});
    });
    return result;
  }) ?? [];
  const missing = {scope,status:'manual',detail:'The required production markup, styles or temporary layout document were unavailable.'} as const;
  const observed=new Set(checks.map(check=>check.id));
  for (const id of requested) if (!observed.has(id)) checks.push({id,...missing});
  if(requested.has('background.surface-transitions')){
    for (const id of sceneTargets) if (!observed.has('isolated.'+id)) checks.push({id:'isolated.'+id,evidenceFor:id,...missing});
  }
  return checks;
}
