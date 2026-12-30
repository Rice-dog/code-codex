import { runtimeEvent } from './runtime-events';
import type { StartupTransitionController } from './startup-transition';
import { observeNativeLogin, paintedNativeElement, activeNativeElement } from './native-login-observation';

const READINESS_MONITOR = Symbol.for('code-codex:startup-readiness-monitor:v1');
const STABLE_MS = 500;
const STABILITY_LIMIT_MS = 2500;
const MAX_FRAME_GAP_MS = 80;

// The composer can paint before the expanded chat list has finished fading in.
function sidebarSettled(): boolean {
  for (const nav of document.querySelectorAll('aside.app-shell-left-panel .sidebar-navigation')) {
    const panel = nav.closest('aside.app-shell-left-panel');
    if (!activeNativeElement(panel) || !panel.offsetWidth || !nav.checkVisibility()) continue;
    for (let node: Element | null = nav; node; node = node.parentElement) {
      if (Number(getComputedStyle(node).opacity) < 1) return false;
      if (node === panel) break;
    }
  }
  return true;
}

function nativeContent() {
  const login = observeNativeLogin();
  const loginEvidence = { loginLayout: login.layout, loginCandidates: login.candidates,
    loginControls: login.controls, loginEnabledControls: login.enabledControls, loginReason: login.reason };
  if (login.surface) return { painted: !!login.control, kind: 'sign-in', shell: false, ...loginEvidence };
  const mains = [...document.querySelectorAll('main:is(.main-surface, [data-app-shell-main-surface="default"])')].filter(paintedNativeElement);
  const main = mains.length === 1 ? mains[0] : undefined;
  const navigation = [...document.querySelectorAll('nav[data-app-navigation-rail], [data-app-shell-sidebar-trigger], aside.app-shell-left-panel')].some(activeNativeElement);
  const shell = !!main && navigation;
  const content = main?.querySelector('form, [data-composer-layout], [contenteditable="true"], [data-response-annotation-conversation], [data-app-action-timeline-scroll]');
  const busy = main?.querySelector('[data-app-startup-loading], [data-app-shell-loading], [data-app-initializing="true"]');
  return { painted: shell && paintedNativeElement(content ?? null) && !busy, kind: 'main-content', shell, ...loginEvidence };
}

export function startupContentVisible(): boolean { return nativeContent().painted; }

/** Read-only readiness evidence. It does not alter or report readiness to official Codex. */
export function monitorStartupReadiness(controller: StartupTransitionController): (() => void) | undefined {
  const state = window as unknown as Record<symbol, unknown>;
  if (state[READINESS_MONITOR]) return;
  state[READINESS_MONITOR] = true;
  const started = performance.now();
  let stableSince: number | undefined;
  let lastFrame = started;
  let frames = 0;
  let resets = 0;
  let maxGap = 0;
  let nextReport = started + 5000;
  let lastState = '';
  let fallbackReported = false;
  let frame = 0;
  let taskObserver: PerformanceObserver | undefined;
  let pendingLongTask = false;
  let candidateSince: number | undefined;
  let content=nativeContent(),nextContentCheck=started+200;
  let sidebarReady = true;
  let taskCount=0,longestTask=0,nextTaskReport=started+2000;
  const flushTasks=()=>{if(!taskCount)return;runtimeEvent('startup-animation','readiness long task','observed',{count:taskCount,longestMs:Math.round(longestTask)});taskCount=0;longestTask=0;};
  const dispose = () => { cancelAnimationFrame(frame); taskObserver?.disconnect(); flushTasks(); };
  runtimeEvent('startup-animation', 'readiness monitor', 'started', {
    strategy: 'visible native Codex content plus stable painted frames', stableMs: STABLE_MS,
    maxFrameGapMs: MAX_FRAME_GAP_MS, officialPhaseDirectlyReadable: false,
    officialPhaseFallback: 'internal first_content_visible state is not exposed by the current renderer exports',
    contentFallbackMs: 60000, stabilityFallbackMs: STABILITY_LIMIT_MS,
  });
  if (typeof PerformanceObserver !== 'undefined' && PerformanceObserver.supportedEntryTypes.includes('longtask')) {
    taskObserver = new PerformanceObserver(list => {
      const tasks = list.getEntries().filter(entry => entry.duration >= 50);
      if (!tasks.length) return;
      pendingLongTask ||= tasks.some(task => task.duration > MAX_FRAME_GAP_MS);
      taskCount+=tasks.length;longestTask=Math.max(longestTask,...tasks.map(task=>task.duration));
    });
    taskObserver.observe({ type: 'longtask' });
  }
  const tick = (now: number) => {
    if (controller.phase !== 'loading') { dispose(); return; }
    const gap = now - lastFrame; lastFrame = now; maxGap = Math.max(maxGap, gap);
    if (now >= nextContentCheck) {
      content = nativeContent();
      sidebarReady = !content.shell || sidebarSettled();
      nextContentCheck = now + 200;
    }
    if(now>=nextTaskReport){flushTasks();nextTaskReport=now+2000;}
    const elapsed = now - started;
    const contentFallback = elapsed >= 60000 && content.shell;
    const candidate = document.visibilityState === 'visible' && document.readyState === 'complete'
      && (content.painted || contentFallback);
    if (candidate && sidebarReady) candidateSince ??= now; else candidateSince = undefined;
    const currentState = `${content.painted}:${candidate}:${sidebarReady}:${content.loginLayout}:${content.loginReason}`;
    if (currentState !== lastState) {
      runtimeEvent('startup-animation', 'readiness evidence', 'changed', {
        elapsedMs: Math.round(elapsed), contentVisible: content.painted, sidebarReady, contentKind: content.kind,
        documentState: document.readyState, documentVisible: document.visibilityState === 'visible',
        loginLayout: content.loginLayout, loginCandidates: content.loginCandidates,
        loginControls: content.loginControls, loginEnabledControls: content.loginEnabledControls, loginReason: content.loginReason,
      });
      lastState = currentState;
    }
    if (contentFallback && !content.painted && !fallbackReported) {
      runtimeEvent('startup-animation', 'readiness fallback', 'used', {
        reason: 'native content selector unavailable; using visible shell and stable frames',
        elapsedMs: Math.round(elapsed),
      });
      fallbackReported = true;
    }
    if (!candidate || !sidebarReady || gap > MAX_FRAME_GAP_MS || pendingLongTask) {
      if (stableSince !== undefined) {
        resets++;
        runtimeEvent('startup-animation', 'readiness stability', 'reset', {
          reason: !sidebarReady ? 'sidebar transition' : !candidate ? 'readiness evidence changed' : pendingLongTask ? 'main thread long task' : 'frame gap',
          frameGapMs: Math.round(gap), resets,
        });
      }
      stableSince = undefined; frames = 0;
    } else {
      stableSince ??= now; frames++;
      if (now - stableSince >= STABLE_MS && frames >= 10 && controller.minimumRemainingMs <= 0) {
        runtimeEvent('startup-animation', 'readiness stability', 'passed', {
          elapsedMs: Math.round(elapsed), stableMs: Math.round(now - stableSince), waitingMs: Math.round(now - candidateSince!), frames, resets,
          maxFrameGapMs: Math.round(maxGap), fallbackUsed: fallbackReported, contentKind: content.kind,
          loginLayout: content.loginLayout,
        });
        dispose(); controller.signalReady(); return;
      }
    }
    if (candidateSince !== undefined && now - candidateSince >= STABILITY_LIMIT_MS && controller.minimumRemainingMs <= 0) {
      runtimeEvent('startup-animation', 'readiness fallback', 'used', {
        reason: 'native Codex content is visible but sustained rendering load prevents the stability window',
        elapsedMs: Math.round(elapsed), waitingMs: Math.round(now - candidateSince), maxFrameGapMs: Math.round(maxGap), resets,
      });
      dispose(); controller.signalReady(); return;
    }
    pendingLongTask = false;
    if (now >= nextReport) {
      runtimeEvent('startup-animation', 'readiness monitor', 'waiting', {
        elapsedMs: Math.round(elapsed), contentVisible: content.painted, frames, resets,
        stableMs: stableSince === undefined ? 0 : Math.round(now - stableSince), maxFrameGapMs: Math.round(maxGap),
        contentKind: content.kind, loginLayout: content.loginLayout, loginCandidates: content.loginCandidates,
        loginEnabledControls: content.loginEnabledControls, loginReason: content.loginReason,
      });
      nextReport = now + 5000;
    }
    frame = requestAnimationFrame(tick);
  };
  frame = requestAnimationFrame(tick);
  return dispose;
}
