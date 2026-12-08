import {DEFAULTS as WEB_DEFAULTS, normalizeOptions, type LunarEarthriseOptions} from '../../../plugins/appearance/lunar-earthrise/original/components/ui/options.mjs';
import {recordCaughtRuntimeError} from '../../runtime-operations';

export {RANGES} from '../../../plugins/appearance/lunar-earthrise/original/components/ui/options.mjs';
export const LUNAR_EARTHRISE_ID = 'code-codex.lunar-earthrise-background';
export const LUNAR_EARTHRISE_KEY = 'code-codex:lunar-earthrise-background:v2';
const LEGACY_KEY = 'code-codex:lunar-earthrise-background:v1';
export const DEFAULTS = {
  ...WEB_DEFAULTS,
  atmosphereIntensity: 0.96,
  atmosphereThickness: 0.89,
  glintIntensity: 0.4,
  horizonRimGlow: 0.44,
  earthshine: 0,
  sceneBrightness: 0.8,
  bloomStrength: 1.3,
  cursorGlitch: 0.94,
  cursorRadius: 0.65,
  dpr: 1.25,
  stationScale: 0,
  stationOrbitSpeed: 0.02,
  stationOffsetX: -0.46,
  stationTilt: -15,
  introDuration: 6,
  introLogoScale: 1.65,
  introGlitch: 2.2,
  introChromatic: 2.5,
  introScanlines: 2,
  paused: false,
};
export type LunarSettings = typeof DEFAULTS;

export function normalizeLunarSettings(value: unknown): LunarSettings {
  const input = value && typeof value === 'object' ? value as Partial<LunarSettings> : {};
  return {...normalizeOptions(input, DEFAULTS), paused: input.paused === true};
}

function migratePreviousSettings(value: unknown): LunarSettings {
  if (!value || typeof value !== 'object') return {...DEFAULTS};
  const legacy = value as Partial<LunarEarthriseOptions> & {
    stationSize?: number; pointerGlitch?: number; interactive?: boolean; paused?: boolean;
  };
  const migrated = {...legacy};
  // The first desktop release had different defaults and two different ranges.
  // Preserve explicit deviations and use the current desktop defaults for untouched fields.
  if (typeof legacy.stationSize === 'number' && legacy.stationSize !== 1.35) migrated.stationScale = legacy.stationSize;
  if (typeof legacy.pointerGlitch === 'number' && legacy.pointerGlitch !== 0.7) migrated.cursorGlitch = legacy.pointerGlitch;
  if (legacy.interactive === false) migrated.cursorGlitch = 0;
  return normalizeLunarSettings(migrated);
}

export function readLunarSettings(): LunarSettings {
  try {
    const current = localStorage.getItem(LUNAR_EARTHRISE_KEY);
    return current === null
      ? migratePreviousSettings(JSON.parse(localStorage.getItem(LEGACY_KEY) ?? '{}'))
      : normalizeLunarSettings(JSON.parse(current));
  } catch (error) {
    recordCaughtRuntimeError('Lunar Earthrise settings read', error);
    return {...DEFAULTS};
  }
}

export interface LunarBackgroundRenderer {
  readonly ready: Promise<void>;
  readonly diagnostics: {mode: 'original-webgl'; phase: string; frames: number; stationRendered: boolean};
  setSettings(settings: LunarSettings): void;
  replay(): void;
  resumeOpening(): void;
  dispose(): void;
}
