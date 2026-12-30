import { startManagedStartup, type StartupPresentation } from './startup-transition-managed';
import { DEFAULT_STARTUP_TRANSITION_SETTINGS, STARTUP_TRANSITION_PACKAGE_ID, startupTransitionModule } from './startup-transition-plugin';

declare const __CODE_CODEX_PREVIEW_SAMPLE_VIDEO__: string;
declare const __CODE_CODEX_STARTUP_COMPOSITION_MARK__: string;

function expect(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}

async function untilFrame(test: () => boolean, signal: AbortSignal): Promise<void> {
  while (!test()) {
    signal.throwIfAborted();
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
  }
}

export async function runStartupAcceptance(version: string | null) {
  if (!version) return { status: 'manual', detail: 'The startup animation package is absent from the catalog.' };
  try {
    const response = await fetch('packages/' + STARTUP_TRANSITION_PACKAGE_ID);
    if (response.status === 404) return { status: 'manual', detail: 'The startup animation package is not cached.' };
    if (!response.ok) throw new Error(await response.text());
    (0, eval)(await response.text());
    const player = startupTransitionModule();
    const registered = Reflect.get(window, Symbol.for('code-codex:plugin-modules:v1'))?.get(STARTUP_TRANSITION_PACKAGE_ID);
    expect(player && registered?.version === version, 'The verified startup animation package did not register.');
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return { status: 'manual', detail: 'Reduced motion intentionally disables startup playback in this browser.' };
    }

    const lease: StartupPresentation = { expiresAt: Date.now() + 12_000, committed: false };
    const signal = AbortSignal.timeout(12_000);
    const settings = { ...DEFAULT_STARTUP_TRANSITION_SETTINGS, enabled: true, selectedVideoId: 'compatibility-startup',
      clipStart: 0.15, clipEnd: 1.25, minimumVisiblePercent: 0, fadePercent: 35, videoBrightness: 1 };
    const hostSelector = '[data-code-codex-startup-presentation]';
    const native = document.createElement('main');
    native.className = 'main-surface';
    native.style.cssText = 'position:fixed;inset:0;background:rgb(83,84,85)';
    const navigation = document.createElement('nav');
    navigation.setAttribute('data-app-navigation-rail', '');
    navigation.style.cssText = 'width:24px;height:24px';
    const loader = document.createElement('div');
    loader.className = 'startup-loader';
    const shellStyle = document.createElement('style');
    shellStyle.textContent = 'body[data-desktop-starting] > :not(.startup-loader){opacity:0;pointer-events:none} body > .startup-loader{position:fixed;inset:0} body[data-desktop-starting] > .startup-loader{z-index:1}';
    loader.append(Object.assign(document.createElement('div'), { className: 'startup-loader__logo' }));
    let controller: Awaited<ReturnType<typeof startManagedStartup>>;
    try {
      const missing = await startManagedStartup(player, settings, lease);
      if (missing) missing.dispose();
      expect(!missing && !document.querySelector(hostSelector), 'Missing media covered the native page.');
      const bytes = Uint8Array.from(atob(__CODE_CODEX_PREVIEW_SAMPLE_VIDEO__), c => c.charCodeAt(0));
      const sample = await player.saveStartupVideo(new File([bytes], 'sample.webm', { type: 'video/webm' }));
      settings.selectedVideoId = sample.id;
      const expired = await startManagedStartup(player, settings, { expiresAt: 0, committed: false });
      if (expired) expired.dispose();
      expect(!expired && !document.querySelector(hostSelector), 'An expired presentation covered the native page.');

      document.head.append(shellStyle);
      document.body.dataset.desktopStarting = '';
      document.body.append(loader, native, navigation);
      controller = await startManagedStartup(player, settings, lease);
      const host = document.querySelector<HTMLElement>(hostSelector);
      const video = host?.shadowRoot?.querySelector('video');
      const layer = host?.shadowRoot?.querySelector<HTMLElement>('.codex-startup');
      expect(controller && host && video && layer, 'The managed full-window player did not mount.');
      expect(lease.reveal?.() === 'not-ready', 'The window could be released before preparing a frame.');
      await untilFrame(() => lease.prepare?.() === 'frame-ready', signal);
      expect(host.parentElement === document.body && getComputedStyle(host).opacity === '1',
        'The player inherited the native loading surface visibility.');
      const frame = layer.querySelector<HTMLCanvasElement>('canvas:not([hidden])');
      const pixels = frame?.getContext('2d')?.getImageData(0, 0, 1, 1).data;
      expect(video.paused && video.currentTime >= settings.clipStart - 0.02 && pixels?.[3] === 255,
        `Invalid startup frame: paused=${video.paused}, time=${video.currentTime}, start=${settings.clipStart}, alpha=${pixels?.[3]}.`);

      const width = Math.round(innerWidth * devicePixelRatio);
      const height = Math.round(innerHeight * devicePixelRatio);
      const mark = new Function('width', 'height', 'return ' + __CODE_CODEX_STARTUP_COMPOSITION_MARK__ + '(width,height)') as
        (width: number, height: number) => { x: number; y: number } | null;
      expect(mark(width + 160, height + 90) === null, 'The native gate accepted a restored-size layer in a larger window.');
      const clip = mark(width, height);
      const probe = layer.querySelector('[data-code-codex-paint-probe]');
      expect(clip && probe && clip.x >= innerWidth - 8 && clip.y >= innerHeight - 8, 'The native gate did not select the viewport’s bottom-right edge.');
      expect(mark(width, height) && layer.querySelector('[data-code-codex-paint-probe]') === probe,
        'The pending first frame changed its composition marker.');
      const bounds = frame?.getBoundingClientRect();
      expect(frame && bounds && getComputedStyle(frame).objectFit === 'cover' && bounds.left <= 1 && bounds.top <= 1
        && bounds.right >= innerWidth - 1 && bounds.bottom >= innerHeight - 1,
        'The decoded frame left a right or bottom gap.');
      expect(([ [1, 1], [innerWidth - 2, 1], [1, innerHeight - 2], [innerWidth - 2, innerHeight - 2] ] as const)
        .every(([x, y]) => document.elementFromPoint(x, y) === host),
      'The native loading surface was exposed at a viewport corner before reveal.');

      expect(lease.reveal?.() === 'revealed', 'The first frame could not be released to playback.');
      expect(!probe.isConnected, 'The composition marker remained during playback.');
      await untilFrame(() => !video.paused && !frame.isConnected, signal);
      delete document.body.dataset.desktopStarting;
      native.style.zIndex = '1';
      native.style.opacity = '0.5';
      await new Promise(requestAnimationFrame);
      expect(document.elementFromPoint(innerWidth / 2, innerHeight / 2) === host && getComputedStyle(layer).opacity === '1',
        'The incoming native page covered the player before the startup fade.');
      native.style.opacity = '1';
      loader.remove();
      expect(host.isConnected && host.shadowRoot?.querySelector('video') === video && !video.paused,
        'The loading surface handoff interrupted playback.');
      const readyContent = document.createElement('form');
      readyContent.style.height = '48px';
      const contentAt = performance.now();
      native.append(readyContent);
      await untilFrame(() => controller?.phase === 'exiting' || controller?.phase === 'complete', signal);
      const readyMs = Math.round(performance.now()-contentAt);
      expect(readyMs < 3200, 'Startup exit delayed after content mounted: '+readyMs+' ms.');
      const fading = layer.getAnimations().some(animation => animation.effect instanceof KeyframeEffect
        && animation.effect.getKeyframes().map(keyframe => Number(keyframe.opacity)).join(',') === '1,0');
      expect(fading, 'The startup layer did not fade into the ready page.');
      await untilFrame(() => controller?.phase === 'complete', signal);
      expect(!host.isConnected && video.paused && !lease.reveal && native.contains(document.elementFromPoint(1, 1)),
        'The startup layer or video remained after the fade.');
      return { status: 'passed', detail: 'Content to fade: '+readyMs+' ms. Production startup playback passed missing and expired media, paused trimmed first frame, restored-size rejection, full-viewport coverage, native crossfade, playback, fade and cleanup.' };
    } finally {
      controller?.dispose();
      delete document.body.dataset.desktopStarting;
      shellStyle.remove();
      native.remove();
      navigation.remove();
      loader.remove();
    }
  } catch (error) {
    return { status: 'issue', detail: String(error) };
  }
}
