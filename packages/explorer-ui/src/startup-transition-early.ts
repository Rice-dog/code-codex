import './core/localization/preference';
import { startEarlyStartupTransition, readStartupTransitionSettings, startupDocumentReady, startupTransitionModule, getStartupTransitionController } from "./startup-transition-plugin";
import { runtimeEvent, lastStartupFailureOrSkip } from "./runtime-events";
import { startManagedStartup, type StartupPresentation } from './startup-transition-managed';

const valid = window === window.top && location.protocol === "app:" && location.host === "-"
  && location.pathname === "/index.html" && (!location.search || Reflect.get(window,'__CODE_CODEX_STARTUP_PRESENTATION__')?.managed === true);
const state = window as unknown as Record<string, unknown>;
const lease = state.__CODE_CODEX_STARTUP_PRESENTATION__ as StartupPresentation | undefined;
const entered = Symbol.for("code-codex:early-startup-entry:v2");
const shared = window as unknown as Record<symbol, unknown>;
if (valid && !shared[entered]) {
  shared[entered] = true;
  state.__CODE_CODEX_EARLY_STARTUP_STATUS__ = {stage:"awaiting-body",readyState:document.readyState,bodyPresent:!!document.body};
  const start = () => {
    const expired = () => Boolean(lease && !lease.committed && Date.now() >= lease.expiresAt);
    const lateReason = "Native first-window presentation expired before the animation was shown";
    if (expired()) {
      state.__CODE_CODEX_EARLY_STARTUP_STATUS__ = {stage:"skipped",reason:lateReason};
      runtimeEvent("startup-animation","early entry","skipped",{reason:lateReason});
      return;
    }
    const settings = readStartupTransitionSettings();
    if (!settings.enabled) {
      state.__CODE_CODEX_EARLY_STARTUP_STATUS__ = { stage: "skipped", reason: "plugin disabled", networkRequested: false };
      runtimeEvent("startup-animation", "early entry", "skipped", { reason: "plugin disabled", networkRequested: false });
      return;
    }
    const player = startupTransitionModule();
    if (!player) {
      state.__CODE_CODEX_EARLY_STARTUP_STATUS__ = { stage: "skipped", reason: "startup package is not downloaded or verified", networkRequested: false };
      runtimeEvent("startup-animation", "early entry", "skipped", { reason: "startup package is not downloaded or verified", networkRequested: false });
      return;
    }
    const status = { stage: "preparing", enabled: settings.enabled, readyAtEntry: startupDocumentReady(), controller: false, phase: "none", reason:"", enteredAt:Date.now() };
    state.__CODE_CODEX_EARLY_STARTUP_STATUS__ = status;
    let preparing = true;
    let lateCover: HTMLStyleElement | undefined;
    const expire = () => {
      if (!expired() || status.stage === "skipped" || status.stage === "failed" || status.stage === "complete") return;
      status.stage = "skipped";
      status.reason = lateReason;
      getStartupTransitionController()?.dispose();
      if (preparing) {
        // A pending media lookup can still create its host before its promise resolves.
        lateCover = document.createElement("style");
        lateCover.textContent = ".code-codex-startup-host{display:none!important}";
        document.head.append(lateCover);
      }
      runtimeEvent("startup-animation","early playback","skipped",{reason:lateReason});
    };
    const presentationLimit = lease ? window.setTimeout(expire, Math.max(0,lease.expiresAt - Date.now())) : undefined;
    runtimeEvent("startup-animation", "early entry", "observed", {enabled:status.enabled,readyAtEntry:status.readyAtEntry});
    const pending = lease?.managed ? startManagedStartup(player,settings,lease) : startEarlyStartupTransition();
    if (lease?.managed) shared[Symbol.for('code-codex:startup-transition:early-promise:v1')] = pending;
    void pending.then(controller => {
      preparing = false;
      expire();
      if (status.stage === "skipped") {
        controller?.dispose();
        lateCover?.remove();
        return;
      }
      status.controller = !!controller;
      status.stage = controller ? "playing" : "skipped";
      const terminal = controller ? undefined : lastStartupFailureOrSkip();
      status.reason = controller ? "" : typeof terminal?.details.reason === 'string' ? terminal.details.reason
        : !status.enabled ? "plugin disabled" : status.readyAtEntry ? "native document already ready at entry" : "player unavailable; inspect video lookup and player events";
      runtimeEvent("startup-animation", "early playback", status.stage, {readyAtEntry:status.readyAtEntry,enabled:status.enabled,reason:status.reason});
      if (!controller) { window.clearTimeout(presentationLimit); return; }
      // Optional animation must not conceal an unready native page indefinitely.
      // This is an overlay lifetime, not an application readiness/failure timer.
      const overlayLimit = window.setTimeout(() => {
        if (controller.phase === "complete") return;
        controller.dispose();
        status.stage = "waiting-native";
        status.reason = "Animation lifetime elapsed; native initialization continues";
        runtimeEvent("startup-animation", "early overlay", "released", {
          code: "CC-START-ANIMATION-WAIT-001", failureInferred: false, nativeReadyInferred: false,
        });
      }, 120_000);
      const tick = () => {
        status.phase = controller.phase;
        if (controller.phase === "complete") { window.clearTimeout(overlayLimit); window.clearTimeout(presentationLimit); if (status.stage === "waiting-native" || status.stage === "skipped") return; status.stage = "complete"; runtimeEvent("startup-animation","early playback","complete"); return; }
        requestAnimationFrame(tick);
      };
      tick();
    }).catch(error => { window.clearTimeout(presentationLimit); lateCover?.remove(); status.stage = "failed"; status.reason = error instanceof Error ? `${error.name}: ${error.message}` : String(error);runtimeEvent("startup-animation","early playback","failed",{reason:status.reason}); });
  };
  if (document.body) start();
  else document.addEventListener("DOMContentLoaded", start, { once: true });
}
