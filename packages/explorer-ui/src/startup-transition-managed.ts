import { setStartupBackgroundHold } from './background-startup-hold';
import { runtimeEvent } from './runtime-events';
import { startupContentVisible } from './startup-readiness';
import { settingsForStartupVideo, startupTransitionModule } from './startup-transition-plugin';
import { startupPlaybackVideoId, type StartupTransitionSettings } from './startup-transition-settings';
import type { StartupTransitionController } from './startup-transition';

export interface StartupPresentation {
  managed?: true;
  expiresAt: number;
  committed: boolean;
  prepare?: () => string;
  reveal?: () => string;
}

function watchManagedReadiness(controller: StartupTransitionController, host: HTMLElement | undefined): () => void {
  // The full UI uses the same readiness ownership key when it arrives.
  Reflect.set(window, Symbol.for('code-codex:startup-readiness-monitor:v1'), true);
  let frame = 0;
  let ready = false;
  const check = () => {
    if (host && !host.isConnected) document.body.append(host);
    if (ready || frame) return;
    if (!startupContentVisible()) return;
    frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (startupContentVisible()) {
          ready = true;
          runtimeEvent('startup-animation','readiness evidence','native frame ready');
          controller.signalReady();
        }
      });
    });
  };
  const observer = new MutationObserver(check);
  observer.observe(document.body,{subtree:true,childList:true,attributes:true});
  check();
  return () => { observer.disconnect(); cancelAnimationFrame(frame); };
}

/** The window owner decides when playback becomes visible. Decode can complete without rAF. */
export async function startManagedStartup(
  player: NonNullable<ReturnType<typeof startupTransitionModule>>,
  settings: StartupTransitionSettings,
  lease: StartupPresentation,
): Promise<StartupTransitionController | undefined> {
  const background = settings.source === 'background';
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return undefined;
  let url: string | undefined;
  let controller: StartupTransitionController | undefined;
  let stopPreparing: (() => void) | undefined;
  let stopReadiness: (() => void) | undefined;
  setStartupBackgroundHold(true);
  try {
    if (!background) runtimeEvent('startup-animation','video lookup','started',{source:'video'});
    const video = background ? null : await player.loadStartupVideo(startupPlaybackVideoId(settings));
    if (Date.now() >= lease.expiresAt) return undefined;
    if (!background && !video) {
      runtimeEvent('startup-animation','video lookup','failed',{reason:'no stored video'});
      return undefined;
    }
    if (video) {
      settings = settingsForStartupVideo(settings,video.id,video.duration);
      url = URL.createObjectURL(video.blob);
      runtimeEvent('startup-animation','video lookup','passed',{bytes:video.blob.size,duration:video.duration,
        clipStart:settings.clipStart,clipEnd:settings.clipEnd,playbackRate:settings.playbackRate});
    }
    controller = player.mountStartupTransition({target:document.body,fullScreen:true,
      ...(background ? {backgroundId:settings.backgroundId,clipStart:0,clipEnd:4,minimumVisiblePercent:100,
        fadeDurationMs:settings.backgroundFadeSeconds*1000} : {videoSrc:url!,
        clipStart:Math.min(settings.clipStart,Math.max(0,video!.duration-.1)),clipEnd:Math.min(settings.clipEnd,video!.duration),
        playbackRate:settings.playbackRate,videoBrightness:settings.videoBrightness,videoFit:settings.videoFit,
        minimumVisiblePercent:settings.minimumVisiblePercent,fadePercent:settings.fadePercent}),
      onComplete:()=>{
        stopPreparing?.();
        stopReadiness?.();
        if (url) URL.revokeObjectURL(url);
        delete lease.prepare;
        delete lease.reveal;
        setStartupBackgroundHold(false);
      },
    });
    const active = controller;
    (window as unknown as Record<symbol,unknown>)[Symbol.for('code-codex:startup-transition:controller:v1')] = active;
    const host = document.querySelector<HTMLElement>('.code-codex-startup-host[popover]');
    // Keep the opener in the main document's scene as the official loading view is replaced.
    if (host?.matches(':popover-open')) host.hidePopover();
    host?.removeAttribute('popover');
    if (host) {
      host.dataset.codeCodexStartupPresentation = '';
      host.style.width = 'auto';
      host.style.height = 'auto';
    }
    const root = host?.shadowRoot;
    const overlay = root?.querySelector('.codex-startup');
    const media = root?.querySelector('video');
    let poster: HTMLCanvasElement | undefined;
    let prepared = false;
    let backgroundReady = false;
    const marker = document.createElement('span');
    marker.dataset.codeCodexPaintProbe = '';
    marker.style.cssText = 'position:absolute;inset:auto 0 0 auto;width:8px;height:8px;background:#233c4c;z-index:2147483647;pointer-events:none';
    // Reuse the existing element; keep its first frame in place until the native window is revealed.
    const pauseUntilReveal = () => { if (!lease.committed) media?.pause(); };
    if (media) { media.autoplay=false; media.addEventListener('play',pauseUntilReveal); }
    lease.prepare = () => {
      if (active.phase === 'complete' || !overlay?.isConnected) return 'player-ended';
      if (lease.committed) return 'revealed';
      if (Date.now() >= lease.expiresAt) return 'expired';
      // loadeddata can start playback after the poster was captured but before the play listener pauses it.
      if (prepared) return media && !media.paused ? 'video-decoding' : 'frame-ready';
      if (background) {
        if (!backgroundReady || !overlay.classList.contains('codex-startup--has-video')) return 'background-preparing';
      } else {
        if (!media || media.error) return 'video-unavailable';
        if (media.seeking || media.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || !media.videoWidth
          || media.currentTime + .02 < Math.min(settings.clipStart, Math.max(0, video!.duration-.1))) return 'video-decoding';
        media.pause();
        const frame = document.createElement('canvas');
        const context = frame.getContext('2d');
        if (!context) return 'frame-unavailable';
        frame.width = media.videoWidth;
        frame.height = media.videoHeight;
        context.drawImage(media,0,0);
        const {objectFit,filter} = getComputedStyle(media);
        frame.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;z-index:2;pointer-events:none';
        frame.style.objectFit = objectFit;
        frame.style.filter = filter;
        media.parentElement!.append(frame);
        poster = frame;
        // The cached player can reach its loading timer before loadeddata on an occluded window.
        overlay.classList.add('codex-startup--has-video');
      }
      const loadingSurface = document.querySelector('.startup-loader__logo')?.parentElement;
      if (host && loadingSurface) loadingSurface.append(host);
      overlay.append(marker);
      prepared = true;
      runtimeEvent('startup-animation','first media frame','prepared for composition',{
        source:settings.source,readyState:media?.readyState,currentTime:media?.currentTime,width:media?.videoWidth,height:media?.videoHeight,
      });
      return 'frame-ready';
    };
    const prepare = () => { lease.prepare?.(); };
    stopPreparing = () => {
      media?.removeEventListener('loadeddata',prepare);
      media?.removeEventListener('seeked',prepare);
      media?.removeEventListener('play',pauseUntilReveal);
    };
    media?.addEventListener('loadeddata',prepare);
    media?.addEventListener('seeked',prepare);
    void active.mediaReady.then(()=>{
      backgroundReady = background;
      prepare();
    });
    lease.reveal = () => {
      if (lease.committed) return 'revealed';
      if (!prepared || Date.now() >= lease.expiresAt || active.phase === 'complete') return 'not-ready';
      lease.committed = true;
      stopPreparing?.();
      marker.remove();
      if (media) void media.play().then(()=>{
        if (typeof media.requestVideoFrameCallback === 'function') media.requestVideoFrameCallback(()=>poster?.remove());
        else poster?.remove();
      },()=>{
        runtimeEvent('startup-animation','video play','failed',{reason:'play promise rejected after native reveal'});
        active.dispose();
      });
      active.markRevealed();
      runtimeEvent('startup-animation','first media frame','committed for reveal',{source:settings.source});
      return 'revealed';
    };
    stopReadiness = watchManagedReadiness(active, host ?? undefined);
    return active;
  } finally {
    if (!controller) {
      if (url) URL.revokeObjectURL(url);
      setStartupBackgroundHold(false);
    }
  }
}
