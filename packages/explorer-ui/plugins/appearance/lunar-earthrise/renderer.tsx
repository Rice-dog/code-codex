import {createRoot, type Root} from 'react-dom/client';
import {LunarEarthrise} from './original/components/ui/lunar-earthrise';
import {normalizeLunarSettings, readLunarSettings, type LunarBackgroundRenderer, type LunarSettings} from '../../../src/effects/lunar-earthrise/model';
import {backgroundStartupHeld} from '../../../src/background-startup-hold';
import {ResourceScope} from '../../../src/core/lifecycle/resource-scope';

export class LunarEarthriseRenderer implements LunarBackgroundRenderer {
  readonly ready: Promise<void>;
  readonly openingComplete?: Promise<void>;
  readonly #root: Root;
  readonly #scope: ResourceScope;
  readonly #mount: HTMLDivElement;
  #settings: LunarSettings;
  #sceneReady = false;
  #stationReady = false;
  #themeReady = true;
  #phase = 'preparing';
  #disposed = false;
  #intro = 0;
  #deadline: ReturnType<typeof setTimeout>;
  #resolve!: () => void;
  #reject!: (error: Error) => void;
  #resolveOpening?: () => void;

  constructor(private readonly host: HTMLElement, placeholder: HTMLCanvasElement, settings: LunarSettings,
              private readonly onError: (message?: string) => void = () => {},
              private readonly startup = false) {
    this.#settings = normalizeLunarSettings(settings);
    this.#scope = new ResourceScope(error => this.onError(String(error)));
    this.#mount = document.createElement('div');
    this.#mount.dataset.lunarEarthriseOriginal = 'true';
    this.#mount.style.cssText = 'position:absolute;inset:0;pointer-events:none';
    placeholder.replaceWith(this.#mount);
    this.ready = new Promise<void>((resolve, reject) => { this.#resolve = resolve; this.#reject = reject; });
    void this.ready.catch(() => {});
    if (startup) this.openingComplete = new Promise<void>(resolve => { this.#resolveOpening = resolve; });
    this.#root = createRoot(this.#mount, {onUncaughtError: this.#error});
    this.#deadline = setTimeout(() => this.#error(new Error('LUNAR_FIRST_FRAME_TIMEOUT: The original scene did not prepare its first frame.')), 30000);
    this.#scope.own(() => clearTimeout(this.#deadline));
    if (!startup) {
      this.#scope.listen(window, 'code-codex:background-hold-changed', () => {
        this.#render();
        this.#checkReady();
      });
    }
    this.#scope.listen(this.#mount, 'webglcontextlost', () => this.#error(new Error('LUNAR_WEBGL_CONTEXT_LOST: Enable the background again to retry.')), true);
    this.#render();
  }

  waitForPresentation(themeReady: Promise<void>): void {
    this.#themeReady = false;
    void themeReady.then(() => {
      this.#themeReady = true;
      this.#checkReady();
    }, this.#error);
  }

  get diagnostics() {
    return {mode: 'original-webgl' as const, phase: this.#phase, frames: Number(this.#sceneReady), stationRendered: this.#stationReady};
  }

  #error = (error: unknown): void => {
    if (this.#disposed || this.#phase === 'failed') return;
    this.#phase = 'failed';
    const failure = error instanceof Error ? error : Error(String(error));
    this.#reject(failure);
    this.onError(failure.message);
  };

  #checkReady(): void {
    // The strike layer can be ready to animate without a visible station or an active strike.
    const stationNeeded = this.#settings.stationScale > 0.01;
    if (this.#phase !== 'preparing' || !this.#sceneReady || (stationNeeded && !this.#stationReady)) return;
    clearTimeout(this.#deadline);
    if (!this.#themeReady || backgroundStartupHeld(this.host) || this.#intro > 0) return;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      this.#finishOpening();
      return;
    }
    // The scene is prepared underneath the opening. Publish only after its cover has drawn.
    this.#intro = 1;
    this.#render();
  }

  #finishReady = (): void => {
    if (this.#phase !== 'preparing') return;
    this.#phase = 'running';
    this.#resolve();
  };

  #finishOpening = (): void => {
    this.#finishReady();
    this.#resolveOpening?.();
  };

  #markSceneReady = (): void => {
    this.#sceneReady = true;
    this.#checkReady();
  };

  #markStationReady = (): void => {
    this.#stationReady = true;
    this.#checkReady();
  };

  #render = (): void => {
    if (this.#disposed) return;
    const held = this.#phase !== 'preparing' && backgroundStartupHeld(this.host);
    this.#root.render(<LunarEarthrise {...this.#settings}
      interactive={!this.startup}
      paused={this.#settings.paused || held}
      introReplay={this.#intro}
      onError={this.#error}
      onSceneReady={this.#markSceneReady}
      onStationReady={this.#markStationReady}
      onOpeningFrame={this.#finishReady}
      onBootComplete={this.#finishOpening}
    />);
  };

  setSettings(settings: LunarSettings): void {
    this.#settings = normalizeLunarSettings(settings);
    this.#render();
    this.#checkReady();
  }

  replay(): void {
    if (this.#phase !== 'running') return;
    this.#intro += 1;
    this.#render();
  }

  resumeOpening(): void {
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) this.replay();
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#phase = 'disposed';
    this.#scope.dispose();
    this.#reject(new DOMException('Lunar Earthrise was cancelled.', 'AbortError'));
    this.#resolveOpening?.();
    // A failure can reach the owner during a React effect. Avoid unmounting a
    // root that is still committing and detach its presentation immediately.
    this.#mount.remove();
    queueMicrotask(() => this.#root.unmount());
  }
}

export function mountLunarEarthriseStartup(target: HTMLElement, onError: (message?: string) => void): LunarEarthriseRenderer {
  const placeholder = document.createElement('canvas');
  target.append(placeholder);
  return new LunarEarthriseRenderer(target, placeholder, readLunarSettings(), onError, true);
}
