import {backgroundConstructor} from '../../background-plugin-runtime';
import {DEFAULTS, LUNAR_EARTHRISE_ID, LUNAR_EARTHRISE_KEY, normalizeLunarSettings, readLunarSettings, type LunarBackgroundRenderer, type LunarSettings} from '../../effects/lunar-earthrise/model';
import {recordCaughtRuntimeError} from '../../runtime-operations';
import {ManagedBackgroundController} from './managed';

const Renderer = backgroundConstructor<new(layer: HTMLElement, canvas: HTMLCanvasElement, settings: LunarSettings, onError: (message?: string) => void) => LunarBackgroundRenderer>('lunar-earthrise', 'LunarEarthriseRenderer');
const controllerKey = Symbol.for('code-codex:lunar-earthrise-background-controller:v1');

class LunarEarthriseBackgroundController extends ManagedBackgroundController<LunarSettings, LunarBackgroundRenderer> {
  constructor() {
    super({
      id: LUNAR_EARTHRISE_ID, packageId: 'lunar-earthrise', label: 'Lunar Earthrise Background',
      layerAttribute: 'data-code-codex-lunar-earthrise-layer', canvasClass: 'code-codex-particle-canvas',
      defaults: DEFAULTS, read: readLunarSettings, normalize: normalizeLunarSettings,
      persist: settings => {
        try { localStorage.setItem(LUNAR_EARTHRISE_KEY, JSON.stringify(settings)); }
        catch (error) { recordCaughtRuntimeError('Lunar Earthrise settings write', error); }
      },
      color: () => '#000000', disposeOnRendererError: true, deferPresentationUntilReady: true,
      create: (...args) => new Renderer(...args),
    });
  }
}

export function getLunarEarthriseBackgroundController(): LunarEarthriseBackgroundController {
  const registry = window as unknown as Record<symbol, {dispose(): void} | undefined>;
  const previous = registry[controllerKey];
  if (previous instanceof LunarEarthriseBackgroundController) return previous;
  try { previous?.dispose(); }
  catch (error) { recordCaughtRuntimeError('Lunar Earthrise replacement', error); }
  const controller = new LunarEarthriseBackgroundController();
  registry[controllerKey] = controller;
  return controller;
}
