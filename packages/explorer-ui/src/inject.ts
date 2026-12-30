import { BACKGROUND_HANDOFF_ATTRIBUTE, BACKGROUND_HANDOFF_COLOR } from './components/styles/background-surfaces';
import {recordCaughtRuntimeError} from './runtime-operations';
import {installOfficialUpdateHandoff} from './official-update-handoff';
import {nativeSettingsBackgroundCss} from './native-background-surfaces';
import {NATIVE_DOT_BACKGROUND_CSS, NATIVE_WORKSPACE_BACKGROUND_CSS} from './native-workspace-background';
import {NativePaintTargets} from './native-paint-targets';
import {NATIVE_COMPOSER_BACKDROP_CSS} from './native-composer-backdrop';
import {NATIVE_SIDE_PANEL_OPACITY_CSS} from './native-side-panel-opacity';
import {NATIVE_PREVIEW_RESERVATION_CSS} from './host/native-preview-titlebar';
import { optionalPluginExport } from './utility-plugin-facade';
import { isPluginPackageLoaded, PLUGIN_PACKAGES } from './plugin-runtime';
import { monitorStartupReadiness } from './startup-readiness';
import { disposeWelcome, openReleaseNotes, openWelcomeFromMenu, reconcileFirstRunWelcome } from './first-run-welcome';
import { disposeQuickTour, openQuickTour } from './quick-tour';
import { getBootstrapConfig } from "./bridge";
import { languagePreference } from "./i18n";
import { prepareStartupTransitionHandoff, getEarlyStartupTransition } from "./startup-transition-plugin";
import { showDeveloperScenes } from './components/developer-scenes';
import { reconcileApplicationMenu, showFeedbackMenuInTour } from "./application-menu";
import { disposeProblemFeedback, openProblemFeedback } from './problem-feedback';
import { requestApplicationMenu } from './host/bridge/application-menu';
import { flushRuntimeEvents, openRuntimeInformation, observeCodexRuntime } from "./runtime-information";
import { runtimeEvent } from "./runtime-events";
import { CodeCodexElement } from "./app/explorer-element";
import { GLOW_HORIZON_BACKGROUND_ATTRIBUTE, GLOW_HORIZON_BACKGROUND_COLOR_PROPERTY, PARTICLE_BACKGROUND_ATTRIBUTE, PARTICLE_BACKGROUND_COLOR_PROPERTY, TRANSPARENT_BACKGROUND_ATTRIBUTE, TRANSPARENT_BACKGROUND_COLOR_PROPERTY } from "./core/configuration/explorer";
import {
  codex26715Adapter,
  activePageElements,
  isTemporaryLocalThreadAlias,
  MAIN_SURFACE_SELECTOR,
  NATIVE_FIXED_TITLEBAR_SELECTOR,
  plausibleThreadId,
  qualifiedAppShellForMain,
  qualifiedWorkspaceRowForMain,
  SPLIT_MAIN_VIEW_SELECTOR,
} from "./adapters/codex-26.715";
import { isWorkspaceDestination } from "./host/sidebar-navigation";
import { isNativeDotView } from './host/native-dot-view';
import { LOGIN_BACKGROUND_CSS, reconcileLoginBackground, isNativeLoginView } from "./native-login";
import {observeNativeStructure} from './native-structure-changes';
import {canRetainWorkspaceMount, NATIVE_PAGE_SLOT, workspaceAnchor, UPDATE_MOUNT_READY} from './host-update-mount';
import {
  clearExplorerDismissalForSession,
  isExplorerDismissedForSession,
} from "./session-state";

import { UI_TAG_SUFFIX, UI_VERSION } from "./core/configuration/ui-identity";
export const EXPLORER_TAG = `code-codex-${UI_TAG_SUFFIX}`;
const RESELECTION_LISTENER_STATE = Symbol.for("code-codex:reselection-listener:v1");
const SHELL_LAYOUT_STYLE_SELECTOR = 'style[data-code-codex-shell-layout="codex-26.715"]';
const PARTICLE_BACKGROUND_STYLE_SELECTOR = 'style[data-code-codex-particle-background="v1"]';
const GLOW_HORIZON_BACKGROUND_STYLE_SELECTOR = 'style[data-code-codex-glow-horizon-background="v1"]';
const TRANSPARENT_BACKGROUND_STYLE_SELECTOR = 'style[data-code-codex-transparent-background="v1"]';
const OWNED_EXPLORER_SELECTOR = '[data-code-codex-owned="true"]';
// New page surfaces add a second translucent sidebar, opaque workspace
// pseudo-surface and gradient fades. Keep one mask on each outer surface.
const PAGE_SURFACE_BACKGROUND_CSS = `
html:is([data-code-codex-particle-image-background], [data-code-codex-glow-horizon-background]) [data-app-shell-page-surface="true"] :is(
  .sidebar-navigation,
  [data-app-shell-main-content-top-fade] [class*="MainContentTopFade"],
  [data-thread-scroll-footer="true"],
  [data-thread-scroll-footer="true"] > .pointer-events-none.bg-surface
) {
  background-color: transparent !important;
  background-image: none !important;
}
html:is([data-code-codex-particle-image-background], [data-code-codex-glow-horizon-background]) [data-app-shell-page-surface="true"] [class*="WorkspaceContent"]::before {
  background-color: transparent !important;
  background-image: none !important;
}
`;
const CURRENT_LAYOUT_EXPLORER_SELECTOR = `${OWNED_EXPLORER_SELECTOR}[data-placement="inline"][data-mount-strategy="known:workspace-row"]`;
const CURRENT_LAYOUT_HEADER_LEFT_PROPERTY = "--code-codex-current-layout-header-left";
const SHELL_LAYOUT_CSS = `
${NATIVE_COMPOSER_BACKDROP_CSS}
${NATIVE_SIDE_PANEL_OPACITY_CSS}
${NATIVE_WORKSPACE_BACKGROUND_CSS}
${NATIVE_PREVIEW_RESERVATION_CSS}
/* Native split motion width is based on the shell, before our inline tree.
 * Let the native frame fit its actual viewport; preserve native single/full views. */
${CURRENT_LAYOUT_EXPLORER_SELECTOR} ~ :not([data-app-shell-active-page="false"]) ${MAIN_SURFACE_SELECTOR} ${SPLIT_MAIN_VIEW_SELECTOR} > [data-code-codex-native-split-frame] {
  max-width: 100% !important;
}

/* The new page shell keeps the conversation title in a fixed body header,
 * outside the flex row that our file tree widens. Shift that header by the
 * measured panel width; the legacy title lives inside main and is untouched. */
html:has(${CURRENT_LAYOUT_EXPLORER_SELECTOR}:not([data-home-view-hidden])) ${NATIVE_FIXED_TITLEBAR_SELECTOR}:not([data-app-shell-active-page="false"] *) {
  left: var(${CURRENT_LAYOUT_HEADER_LEFT_PROPERTY}) !important;
}

/* The injected tree fills the workspace; the native content owns its inset. */
${CURRENT_LAYOUT_EXPLORER_SELECTOR} {
  height: 100% !important;
  min-height: 0;
}

/* Cached pages can mount while Chromium pauses their animation timeline.
 * Keep the inline tree at its flex position instead of leaving it at the
 * entrance animation's translated, transparent first frame. */
:is([data-app-shell-workspace-row="true"], [data-app-shell-workspace="true"]):has(> ${NATIVE_PAGE_SLOT}) > ${CURRENT_LAYOUT_EXPLORER_SELECTOR} {
  animation: none !important;
}

html:is([data-code-codex-particle-image-background], [data-code-codex-glow-horizon-background]) body ${OWNED_EXPLORER_SELECTOR}[data-placement="inline"][data-collapsed="true"] + ${MAIN_SURFACE_SELECTOR} {
  border-left-color: transparent !important;
  background-clip: border-box !important;
}

html:is([data-code-codex-particle-image-background], [data-code-codex-glow-horizon-background]) body ${OWNED_EXPLORER_SELECTOR}[data-placement="inline"][data-collapsed="true"][data-mount-strategy="known:main-content-clip"] + * > ${MAIN_SURFACE_SELECTOR} {
  border-left-color: transparent !important;
  background-clip: border-box !important;
}

html:is([data-code-codex-particle-image-background], [data-code-codex-glow-horizon-background]) body ${OWNED_EXPLORER_SELECTOR}[data-placement="inline"][data-collapsed="true"][data-mount-strategy="known:workspace-row"] ~ :not([data-app-shell-active-page="false"]) ${MAIN_SURFACE_SELECTOR} {
  border-left-color: transparent !important;
  background-clip: border-box !important;
}

${OWNED_EXPLORER_SELECTOR}[data-placement="inline"][data-mount-strategy="known:main.main-surface"] + ${MAIN_SURFACE_SELECTOR} > header[data-app-shell-header-edge-scroll] {
  position: absolute !important;
  top: 0 !important;
  right: 0 !important;
  left: 0 !important;
  width: auto !important;
}

@container thread-content (min-width: 600px) {
  ${OWNED_EXPLORER_SELECTOR}[data-placement="inline"][data-mount-strategy="known:main.main-surface"]:not([data-collapsed="true"]) + ${MAIN_SURFACE_SELECTOR} .thread-scroll-container[data-app-action-timeline-scroll] > div > [data-mcp-app-portal-target="true"],
  ${OWNED_EXPLORER_SELECTOR}[data-placement="inline"][data-mount-strategy="known:main.main-surface"]:not([data-collapsed="true"]) + ${MAIN_SURFACE_SELECTOR} .thread-scroll-container[data-app-action-timeline-scroll] [data-pip-obstacle="thread-footer"] {
    max-width: min(var(--thread-content-max-width), calc(100% - 100px)) !important;
  }
}
`;

const PARTICLE_SURFACE_ROOT = `html:is([${PARTICLE_BACKGROUND_ATTRIBUTE}],[${BACKGROUND_HANDOFF_ATTRIBUTE}])`;
const PARTICLE_BACKGROUND_CSS = `
${NATIVE_DOT_BACKGROUND_CSS}
${PARTICLE_SURFACE_ROOT} {
  background-color: var(${PARTICLE_BACKGROUND_COLOR_PROPERTY}, var(${BACKGROUND_HANDOFF_COLOR}, #000)) !important;
  --code-codex-particle-ui-surface: rgba(11, 12, 15, .58);
  --code-codex-particle-ui-surface-strong: rgba(16, 17, 20, .66);
}

${PARTICLE_SURFACE_ROOT} body {
  isolation: isolate;
  background-color: transparent !important;
}

${PARTICLE_SURFACE_ROOT} body :is(
  main.main-surface,
  [data-app-shell-main-surface="default"]
) {
  background-color: var(--code-codex-particle-ui-surface) !important;
}

/*
 * Codex renders Settings in the same app-shell surface, but its Settings
 * route is a separate full-page panel. Keep the conversation surface's
 * normal translucent treatment while allowing the Settings page itself to
 * show the particle layer through it. The focus-area and utility-class
 * markers are emitted by Codex's Settings shell; avoid depending on hashed
 * class names such as MainContentSurface_*.
 */
${nativeSettingsBackgroundCss(PARTICLE_BACKGROUND_ATTRIBUTE)}

${PARTICLE_SURFACE_ROOT} body :is(
  aside.app-shell-left-panel,
  aside[data-testid="app-shell-floating-left-panel"].bg-surface,
  aside[data-app-shell-focus-area="right-panel"]
) {
  background-color: var(--code-codex-particle-ui-surface-strong) !important;
}

${PARTICLE_SURFACE_ROOT} body :is(
  aside[data-app-shell-focus-area="right-panel"] .bg-surface,
  [data-app-shell-header-edge-scroll],
  .thread-scroll-container[data-app-action-timeline-scroll]
) {
  background-color: transparent !important;
}

/* Project conversations place the composer fade in the thread scroll content,
 * beside the footer rather than inside it. Cover both native layouts. */
${PARTICLE_SURFACE_ROOT} body .thread-scroll-container[data-app-action-timeline-scroll] [class*="bg-gradient-to-t"],
${PARTICLE_SURFACE_ROOT} body [data-thread-scroll-footer="true"] [class*="bg-gradient-to-t"],
${PARTICLE_SURFACE_ROOT} body [data-above-composer-portal] [class*="bg-gradient-to-t"] {
  background-image: none !important;
}

${PARTICLE_SURFACE_ROOT} body ${OWNED_EXPLORER_SELECTOR}[data-placement="inline"] {
  position: relative !important;
  z-index: 3 !important;
  opacity: 1 !important;
  visibility: visible !important;
}

${PARTICLE_SURFACE_ROOT} body ${OWNED_EXPLORER_SELECTOR}[data-placement="drawer"] {
  z-index: 2147483000 !important;
  opacity: 1 !important;
  visibility: visible !important;
}

${PARTICLE_SURFACE_ROOT} [data-code-codex-particle-layer] {
  position: fixed !important;
  inset: 0 !important;
  width: 100vw !important;
  height: 100vh !important;
  z-index: -1 !important;
  pointer-events: none !important;
  background: var(${PARTICLE_BACKGROUND_COLOR_PROPERTY}, var(${BACKGROUND_HANDOFF_COLOR}, #000));
  contain: strict;
  overflow: hidden !important;
}

${PARTICLE_SURFACE_ROOT} [data-code-codex-particle-layer] > :is(
  .code-codex-particle-source,
  .code-codex-particle-canvas
) {
  position: absolute !important;
  inset: 0 !important;
  display: block !important;
  width: 100% !important;
  height: 100% !important;
  pointer-events: none !important;
}

${PARTICLE_SURFACE_ROOT} .code-codex-particle-source {
  object-fit: contain !important;
  filter: grayscale(1) !important;
  user-select: none !important;
  will-change: opacity, transform;
}

${PARTICLE_SURFACE_ROOT} .code-codex-particle-canvas {
  z-index: 2 !important;
}

${PARTICLE_SURFACE_ROOT} .code-codex-black-hole-canvas[hidden] {
  display: none !important;
}
`;

// Glow Horizon uses the same translucent Codex shell treatment as the other
// dark appearance backgrounds, but keeps its own full-window presentation
// attribute and layer selector so the three plugins never interfere with one
// another's teardown.
const GLOW_HORIZON_BACKGROUND_CSS = `
html[${GLOW_HORIZON_BACKGROUND_ATTRIBUTE}] {
  background-color: var(${GLOW_HORIZON_BACKGROUND_COLOR_PROPERTY}, #050507) !important;
  --code-codex-particle-ui-surface: rgba(11, 12, 15, .58);
  --code-codex-particle-ui-surface-strong: rgba(16, 17, 20, .66);
}

html[${GLOW_HORIZON_BACKGROUND_ATTRIBUTE}] body {
  isolation: isolate;
  background-color: transparent !important;
}

html[${GLOW_HORIZON_BACKGROUND_ATTRIBUTE}] body :is(
  main.main-surface,
  [data-app-shell-main-surface="default"]
) {
  background-color: var(--code-codex-particle-ui-surface) !important;
}

${nativeSettingsBackgroundCss(GLOW_HORIZON_BACKGROUND_ATTRIBUTE)}

html[${GLOW_HORIZON_BACKGROUND_ATTRIBUTE}] body :is(
  aside.app-shell-left-panel,
  aside[data-testid="app-shell-floating-left-panel"].bg-surface,
  aside[data-app-shell-focus-area="right-panel"]
) {
  background-color: var(--code-codex-particle-ui-surface-strong) !important;
}

html[${GLOW_HORIZON_BACKGROUND_ATTRIBUTE}] body :is(
  aside[data-app-shell-focus-area="right-panel"] .bg-surface,
  [data-app-shell-header-edge-scroll],
  .thread-scroll-container[data-app-action-timeline-scroll]
) {
  background-color: transparent !important;
}

html[${GLOW_HORIZON_BACKGROUND_ATTRIBUTE}] body .thread-scroll-container[data-app-action-timeline-scroll] [class*="bg-gradient-to-t"],
html[${GLOW_HORIZON_BACKGROUND_ATTRIBUTE}] body [data-thread-scroll-footer="true"] [class*="bg-gradient-to-t"],
html[${GLOW_HORIZON_BACKGROUND_ATTRIBUTE}] body [data-above-composer-portal] [class*="bg-gradient-to-t"] {
  background-image: none !important;
}

html[${GLOW_HORIZON_BACKGROUND_ATTRIBUTE}] body ${OWNED_EXPLORER_SELECTOR}[data-placement="inline"] {
  position: relative !important;
  z-index: 3 !important;
  opacity: 1 !important;
  visibility: visible !important;
}

html[${GLOW_HORIZON_BACKGROUND_ATTRIBUTE}] body ${OWNED_EXPLORER_SELECTOR}[data-placement="drawer"] {
  z-index: 2147483000 !important;
  opacity: 1 !important;
  visibility: visible !important;
}

html[${GLOW_HORIZON_BACKGROUND_ATTRIBUTE}] [data-code-codex-glow-horizon-layer] {
  position: fixed !important;
  inset: 0 !important;
  width: 100vw !important;
  height: 100vh !important;
  z-index: -1 !important;
  pointer-events: none !important;
  background: var(${GLOW_HORIZON_BACKGROUND_COLOR_PROPERTY}, #050507);
  contain: strict;
  overflow: hidden !important;
}

html[${GLOW_HORIZON_BACKGROUND_ATTRIBUTE}] [data-code-codex-glow-horizon-layer] > .code-codex-glow-horizon-horizon {
  position: absolute !important;
  inset: 0 !important;
  width: 100% !important;
  height: 100% !important;
  pointer-events: none !important;
}
`;

const nativePaintTargets=new NativePaintTargets(document);
let remountObserver: {disconnect():void} | undefined;
let remountFrame: number | undefined;

function versionParts(version: string): number[] {
  return version.split(".").map((part) => {
    const match = /^\d+/.exec(part);
    return match ? Number.parseInt(match[0], 10) : 0;
  });
}

function compareVersions(left: string, right: string): number {
  const a = versionParts(left);
  const b = versionParts(right);
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const difference = (a[index] ?? 0) - (b[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

function claimRuntimeOwnership(): boolean {
  const current = window.__codeCodexRuntimeOwner;
  if (current && compareVersions(current.version, UI_VERSION) > 0) return false;
  window.__codeCodexRuntimeOwner = {
    version: UI_VERSION,
    tagName: EXPLORER_TAG,
    verifiedPluginVersions: () => PLUGIN_PACKAGES.filter(info=>isPluginPackageLoaded(info.id)).map(info=>info.id+"@"+info.version),
    inject: injectExplorer,
  };
  return true;
}

function removeSupersededExplorers(): void {
  for (const explorer of document.querySelectorAll<HTMLElement>(OWNED_EXPLORER_SELECTOR)) {
    if (explorer.localName !== EXPLORER_TAG) explorer.remove();
  }
}

interface MountPoint {
  parent: Element;
  before: Element | null;
  placement: "inline" | "drawer";
  strategy: string;
  mainSurface: HTMLElement | null;
}

interface ReselectionListenerState {
  document: Document;
  listener: (event: MouseEvent) => void;
}

function isVisibleMount(element: Element): boolean {
  let current: Element | null = element;
  while (current && current !== document.documentElement) {
    const style = getComputedStyle(current);
    if (current.getAttribute("data-app-shell-active-page") === "false" ||
      (current as HTMLElement).hidden || style.display === "none" || style.visibility === "hidden") return false;
    current = current.parentElement;
  }
  return true;
}

function qualifiedMainSurface(): HTMLElement | null {
  const mains = activePageElements<HTMLElement>(document, MAIN_SURFACE_SELECTOR);
  if (mains.length !== 1 || !codex26715Adapter.qualifiesRenderer(document)) return null;
  const main = mains[0];
  if (!main || !isVisibleMount(main)) return null;
  return main;
}

function stableInlineMount(mainSurface: HTMLElement | null): MountPoint | null {
  const explicit = document.querySelector<HTMLElement>("[data-code-codex-mount]");
  if (explicit && isVisibleMount(explicit)) {
    return { parent: explicit, before: null, placement: "inline", strategy: "declared-slot", mainSurface };
  }

  const verifiedMain = mainSurface;
  if (verifiedMain) {
    const current = qualifiedWorkspaceRowForMain(verifiedMain, document);
    if (current && isVisibleMount(current.row) && isVisibleMount(current.workspace)) {
      return {
        parent: current.row,
        before: workspaceAnchor(current.row, current.workspace),
        placement: "inline",
        strategy: "known:workspace-row",
        mainSurface,
      };
    }
    const parent = verifiedMain.parentElement;
    const verifiedShell = qualifiedAppShellForMain(verifiedMain, document);
    if (parent && verifiedShell && isVisibleMount(parent)) {
      return { parent, before: verifiedMain, placement: "inline", strategy: "known:main.main-surface", mainSurface };
    }
    return null;
  }

  const mainSelectors = [
    '[data-testid="conversation-pane"]',
    '[data-testid="thread-view"]',
    '[data-testid="conversation-view"]',
    "main[data-codex-main]",
  ];
  for (const selector of mainSelectors) {
    const main = document.querySelector<HTMLElement>(selector);
    const parent = main?.parentElement;
    if (main && parent && parent !== document.body && isVisibleMount(parent)) {
      return { parent, before: main, placement: "inline", strategy: `known:${selector}`, mainSurface };
    }
  }

  const main = document.querySelector<HTMLElement>('main, [role="main"]');
  const parent = main?.parentElement;
  if (main && parent && parent !== document.body) {
    const display = getComputedStyle(parent).display;
    const hasTaskRail = [...parent.children].some(
      (child) => child !== main && (child.matches("aside, nav") || child.getAttribute("aria-label")?.toLocaleLowerCase().includes("task")),
    );
    if ((display === "flex" || display === "grid") && hasTaskRail) {
      return { parent, before: main, placement: "inline", strategy: "verified-layout", mainSurface };
    }
  }
  return null;
}

function canShowExplorer(): boolean {
  return isWorkspaceDestination() && !isNativeDotView();
}

function chooseMount(): MountPoint | null {
  if (!document.body) return null;
  const bootstrap = getBootstrapConfig();
  const mainSurface = qualifiedMainSurface();
  if (!bootstrap.forceDrawer && window.innerWidth > 820) {
    const inline = stableInlineMount(mainSurface);
    if (inline) return inline;
  }
  return { parent: document.body, before: null, placement: "drawer", strategy: "safe-drawer", mainSurface };
}

function installShellLayoutStyle(): void {
  let style = document.querySelector<HTMLStyleElement>(SHELL_LAYOUT_STYLE_SELECTOR);
  if (!style) {
    style = document.createElement("style");
    style.dataset.codeCodexShellLayout = "codex-26.715";
    (document.head ?? document.documentElement).append(style);
  }
  if (style.textContent !== SHELL_LAYOUT_CSS) style.textContent = SHELL_LAYOUT_CSS;
}

let currentLayoutObservedExplorer: CodeCodexElement | null = null;
let currentLayoutWidthObserver: ResizeObserver | null = null;

function updateCurrentLayoutHeader(explorer: CodeCodexElement): void {
  const main = qualifiedMainSurface();
  if (!explorer.isConnected || explorer.hasAttribute("data-home-view-hidden") || !main) return;
  const style=document.documentElement.style;
  const left=`${main.getBoundingClientRect().left}px`;
  if(style.getPropertyValue(CURRENT_LAYOUT_HEADER_LEFT_PROPERTY)!==left)style.setProperty(CURRENT_LAYOUT_HEADER_LEFT_PROPERTY,left);
}

function reconcileCurrentLayoutHeader(explorer: CodeCodexElement | null, strategy: string): void {
  if (!explorer || strategy !== "known:workspace-row") {
    currentLayoutWidthObserver?.disconnect();
    currentLayoutWidthObserver = null;
    currentLayoutObservedExplorer = null;
    document.documentElement.style.removeProperty(CURRENT_LAYOUT_HEADER_LEFT_PROPERTY);
    return;
  }
  if (currentLayoutObservedExplorer === explorer) {
    updateCurrentLayoutHeader(explorer);
    return;
  }
  currentLayoutWidthObserver?.disconnect();
  currentLayoutObservedExplorer = explorer;
  let frame=0;
  const update = () => {
    if(!frame)frame=requestAnimationFrame(()=>{
      frame=0;
      if(currentLayoutObservedExplorer===explorer)updateCurrentLayoutHeader(explorer);
    });
  };
  currentLayoutWidthObserver = new ResizeObserver(update);
  currentLayoutWidthObserver.observe(explorer);
  const sidebar = explorer.parentElement?.querySelector<HTMLElement>(":scope > aside.app-shell-left-panel");
  if (sidebar) currentLayoutWidthObserver.observe(sidebar);
  updateCurrentLayoutHeader(explorer);
}

function installTransparentBackgroundStyle(): void {
  optionalPluginExport<() => void>('transparent-background','installTransparentBackgroundStyle')?.();
}

function installParticleBackgroundStyle(): void {
  let style = document.querySelector<HTMLStyleElement>(PARTICLE_BACKGROUND_STYLE_SELECTOR);
  if (!style) {
    style = document.createElement("style");
    style.dataset.codeCodexParticleBackground = "v1";
    (document.head ?? document.documentElement).append(style);
  }
  const css = PARTICLE_BACKGROUND_CSS + PAGE_SURFACE_BACKGROUND_CSS + LOGIN_BACKGROUND_CSS;
  if (style.textContent !== css) style.textContent = css;
}

function installGlowHorizonBackgroundStyle(): void {
  let style = document.querySelector<HTMLStyleElement>(GLOW_HORIZON_BACKGROUND_STYLE_SELECTOR);
  if (!style) {
    style = document.createElement("style");
    style.dataset.codeCodexGlowHorizonBackground = "v1";
    (document.head ?? document.documentElement).append(style);
  }
  const css = GLOW_HORIZON_BACKGROUND_CSS + PAGE_SURFACE_BACKGROUND_CSS + LOGIN_BACKGROUND_CSS;
  if (style.textContent !== css) style.textContent = css;
}

function revealExplorer(): CodeCodexElement | null {
  if (isNativeDotView()) return null;
  if (sessionDismissed()) {
    clearExplorerDismissalForSession();
    runtimeEvent("file-tree", "lifecycle", "reopened", { reason: "menu" });
  }
  installRemountObserver();
  const explorer = injectExplorer();
  if (canShowExplorer() && explorer?.isConnected && explorer.dataset.collapsed === "true") explorer.collapse(false);
  return explorer;
}

function startQuickTour(): void {
  openQuickTour({
    explorerRoot: () => document.querySelector(EXPLORER_TAG)?.shadowRoot ?? null,
    revealFeedback: showFeedbackMenuInTour,
    ...(canShowExplorer() ? { revealExplorer } : {}),
  });
}

const applicationMenuActions = {
  openDeveloperScenes: (dialog: Parameters<typeof showDeveloperScenes>[0]) => {
    const explorer = document.querySelector<CodeCodexElement>(EXPLORER_TAG);
    showDeveloperScenes(dialog, explorer?.developerPreviews(), () => revealExplorer(), startQuickTour);
  },
  openQuickTour: () => {
    disposeQuickTour();
    openWelcomeFromMenu(getBootstrapConfig().welcomeBanner ?? '', startQuickTour);
  },
  openReleaseNotes: () => {
    disposeQuickTour();
    openReleaseNotes(getBootstrapConfig().welcomeBanner ?? '');
  },
  openProblemFeedback: () => {
    void openProblemFeedback(requestApplicationMenu, getBootstrapConfig().codexVersion, flushRuntimeEvents);
  },
  getLoginStartup: () => {
    return requestApplicationMenu<import('./contracts/login-startup').LoginStartupStatus>('explorer.login.startup.get');
  },
  setLoginStartup: (enabled: boolean) => {
    return requestApplicationMenu<import('./contracts/login-startup').LoginStartupStatus>('explorer.login.startup.set', { enabled });
  },
  retryHostUpdates: () => requestApplicationMenu<{scheduled:boolean}>('explorer.host.updates.retry'),
  hostUpdateStatus: () => requestApplicationMenu<Awaited<ReturnType<NonNullable<Parameters<typeof reconcileApplicationMenu>[0]['hostUpdateStatus']>>>>('explorer.host.updates.status'),
  setHostCompatibility: (preference: {enabled:boolean;skipPrompt:boolean}) => requestApplicationMenu<typeof preference>('explorer.host.updates.preference', { ...preference }),
  openHostUpdates: () => requestApplicationMenu<{opened:boolean}>('explorer.host.updates.open'),
  restartCodeCodex: () => requestApplicationMenu<{ scheduled: boolean; confirmation: string }>('explorer.installation.restart'),
  confirmRestartCodeCodex: (confirmation: string) => requestApplicationMenu('explorer.installation.restart.confirm', { confirmation }),
  openUninstaller: () => requestApplicationMenu<{ opened: boolean; windowReady?: boolean }>('explorer.installation.uninstall'),
  openRuntimeInformation: () => { void openRuntimeInformation(); },
  openInstallationFolder: () => {
    const explorer = document.querySelector<CodeCodexElement>(EXPLORER_TAG) ?? revealExplorer();
    if (explorer?.isConnected) explorer.openInstallationFolder();
  },
  isExplorerVisible: () => {
    const explorer = document.querySelector<CodeCodexElement>(EXPLORER_TAG);
    return !sessionDismissed() && Boolean(explorer?.isConnected && !explorer.hasAttribute("data-home-view-hidden") && explorer.dataset.collapsed !== "true");
  },
  toggleExplorer: () => {
    runtimeEvent("renderer", "file tree", "toggle requested");
    if (!canShowExplorer()) return;
    const explorer = document.querySelector<CodeCodexElement>(EXPLORER_TAG);
    if (sessionDismissed() || !explorer?.isConnected) {
      revealExplorer();
    } else {
      explorer.collapse(explorer.dataset.collapsed !== "true");
    }
  },
  openPreviewMarket: () => {
    const explorer = revealExplorer();
    if (explorer?.isConnected && canShowExplorer()) {
      requestAnimationFrame(() => {
        if (explorer.isConnected && canShowExplorer()) explorer.openPreviewMarket();
      });
    }
  },
  checkForUpdates: async () => {
    const explorer = revealExplorer();
    if (!explorer?.isConnected || !canShowExplorer()) return false;
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    return explorer.isConnected && canShowExplorer() ? explorer.checkForUpdates() : false;
  },
};

export function injectExplorer(): CodeCodexElement | null {
  nativePaintTargets.update();
  if (document.body) observeCodexRuntime();
  reconcileLoginBackground();
  reconcileApplicationMenu(applicationMenuActions);
  installTransparentBackgroundStyle();
  installParticleBackgroundStyle();
  installGlowHorizonBackgroundStyle();
  const existing = document.querySelector<CodeCodexElement>(EXPLORER_TAG);
  if (sessionDismissed()) return existing;
  const homeView = canShowExplorer();
  existing?.setHomeViewActive(homeView);
  existing?.reconcileLoginSession(isNativeLoginView(document));
  if (!homeView) {
    reconcileCurrentLayoutHeader(existing, "");
    if (existing || !document.body) return existing;
    // The hidden host restores saved background controllers even when the
    // application starts at sign-in. It must never create a login drawer.
    if (!customElements.get(EXPLORER_TAG)) customElements.define(EXPLORER_TAG, CodeCodexElement);
    const backgroundHost = document.createElement(EXPLORER_TAG) as CodeCodexElement;
    backgroundHost.reconnectNative(getBootstrapConfig());
    backgroundHost.dataset.codeCodexOwned = "true";
    backgroundHost.setHomeViewActive(false);
    if (!backgroundHost.isConnected) document.body.append(backgroundHost);
    window.dispatchEvent(new Event(UPDATE_MOUNT_READY));
    return backgroundHost;
  }
  const mount = chooseMount();
  if (!mount) return existing;

  if (existing) {
    if (mount.strategy === "safe-drawer" && !mount.mainSurface &&
        canRetainWorkspaceMount(existing, window.innerWidth, getBootstrapConfig().forceDrawer === true)) {
      existing.reconcileMainPreview(null);
      return existing;
    }
    const responsiveDrawer =
      mount.placement === "drawer" &&
      existing.dataset.placement === "drawer" &&
      existing.dataset.mountStrategy !== "safe-drawer";
    if (!responsiveDrawer) {
      existing.reconcileMount(mount.parent, mount.before, mount.placement, mount.strategy);
    }
    existing.reconcileMainPreview(mount.mainSurface);
    reconcileCurrentLayoutHeader(existing, mount.strategy);
    return existing;
  }

  if (!customElements.get(EXPLORER_TAG)) customElements.define(EXPLORER_TAG, CodeCodexElement);
  const explorer = document.createElement(EXPLORER_TAG) as CodeCodexElement;
  explorer.reconnectNative(getBootstrapConfig());
  explorer.dataset.placement = mount.placement;
  explorer.dataset.mountStrategy = mount.strategy;
  explorer.dataset.codeCodexOwned = "true";
  if (mount.before) mount.parent.insertBefore(explorer, mount.before);
  else mount.parent.append(explorer);
  explorer.reconcileMainPreview(mount.mainSurface);
  reconcileCurrentLayoutHeader(explorer, mount.strategy);
  window.dispatchEvent(new Event(UPDATE_MOUNT_READY));
  return explorer;
}

function retireRemountObserver(): void {
  remountObserver?.disconnect();
  remountObserver = undefined;
  nativePaintTargets.clear();
  if (remountFrame !== undefined) cancelAnimationFrame(remountFrame);
  remountFrame = undefined;
  document.removeEventListener("visibilitychange", resumeExplorer);
  window.removeEventListener("focus", resumeExplorer);
}

function resumeExplorer(): void {
  if (document.hidden || sessionDismissed()) return;
  const tree = document.querySelector(EXPLORER_TAG);
  if (!tree || tree.hasAttribute("data-home-view-hidden")) scheduleMountReconciliation();
}

function sessionDismissed(): boolean {
  return isExplorerDismissedForSession();
}

function isValidatedLocalSidebarClick(event: MouseEvent): boolean {
  if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return false;
  const target = event.target;
  if (!(target instanceof Element)) return false;

  const sidebar = target.closest("aside.app-shell-left-panel");
  if (!sidebar?.isConnected) return false;
  const row = target.closest<HTMLElement>("[data-app-action-sidebar-thread-id]");
  if (!row || !sidebar.contains(row)) return false;
  const nestedControl = target.closest("button, a, input, select, textarea, [role='button'], [role^='menuitem']");
  if (nestedControl && nestedControl !== row) return false;

  const encoded = row.getAttribute("data-app-action-sidebar-thread-id");
  if (
    row.getAttribute("data-app-action-sidebar-thread-host-id") !== "local" ||
    row.getAttribute("data-app-action-sidebar-thread-kind") !== "local" ||
    !encoded?.startsWith("local:")
  ) {
    return false;
  }
  return plausibleThreadId(encoded.slice("local:".length)) || isTemporaryLocalThreadAlias(encoded);
}

function restoreAfterConversationReselection(event: MouseEvent): void {
  if (!sessionDismissed() || !isValidatedLocalSidebarClick(event)) return;
  clearExplorerDismissalForSession();
  runtimeEvent("file-tree", "lifecycle", "reopened", { reason: "sidebar" });
  installRemountObserver();
  scheduleMountReconciliation();
}

function installReselectionListener(): void {
  const state = window as unknown as Record<PropertyKey, unknown>;
  const previous = state[RESELECTION_LISTENER_STATE] as ReselectionListenerState | undefined;
  try {
    previous?.document.removeEventListener("click", previous.listener, true);
  } catch {
    // The ownership check below also makes an unremovable stale listener inert.
  }

  let next: ReselectionListenerState;
  const listener = (event: MouseEvent) => {
    if (state[RESELECTION_LISTENER_STATE] === next) restoreAfterConversationReselection(event);
  };
  next = { document, listener };
  try {
    state[RESELECTION_LISTENER_STATE] = next;
  } catch {
    return;
  }
  if (state[RESELECTION_LISTENER_STATE] !== next) return;
  document.addEventListener("click", next.listener, true);
}

function scheduleMountReconciliation(): void {
  if (remountFrame !== undefined) return;
  remountFrame = requestAnimationFrame(() => {
    remountFrame = undefined;
    if (window.__codeCodexInject !== injectExplorer) {
      retireRemountObserver();
      return;
    }
    if (document.body) injectExplorer();
  });
}

function installRemountObserver(): void {
  if (remountObserver || !document.documentElement) return;
  remountObserver = observeNativeStructure(scheduleMountReconciliation);
  document.addEventListener("visibilitychange", resumeExplorer);
  window.addEventListener("focus", resumeExplorer);
}

export function installInjector(): void {
  if (!claimRuntimeOwnership()) return;
  disposeWelcome();
  disposeQuickTour();
  disposeProblemFeedback();
  const startupSplashActive = getBootstrapConfig().startupSplashActive === true;
  prepareStartupTransitionHandoff(startupSplashActive);
  window.__codeCodexInject = injectExplorer;
  installTransparentBackgroundStyle();
  installParticleBackgroundStyle();
  installGlowHorizonBackgroundStyle();
  installShellLayoutStyle();
  installReselectionListener();
  const start = () => {
    const startupTransitionPromise = getEarlyStartupTransition();
    removeSupersededExplorers();
    const existing = document.querySelector<CodeCodexElement>(EXPLORER_TAG);
    const explorer = injectExplorer();
    if (existing && explorer === existing && !sessionDismissed()) {
      existing.reconnectNative(getBootstrapConfig());
    }
    installRemountObserver();
    void startupTransitionPromise.then((startupTransition) => {
      if (startupTransition) monitorStartupReadiness(startupTransition);
      if (window.__codeCodexInject === injectExplorer) {
        const { welcomePending, welcomeBanner } = getBootstrapConfig();
        reconcileFirstRunWelcome(welcomePending ? welcomeBanner : undefined, startQuickTour);
      }
    });
  };
  if (document.body) start();
  else document.addEventListener("DOMContentLoaded", start, { once: true });
}

void installOfficialUpdateHandoff(()=>requestApplicationMenu('explorer.official.update.prepare')).catch(error=>recordCaughtRuntimeError('official update handoff',error));
