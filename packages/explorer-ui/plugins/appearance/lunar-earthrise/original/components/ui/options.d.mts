export interface LunarEarthriseOptions {
  earthScale: number;
  earthOffsetY: number;
  rotationSpeed: number;
  cloudDensity: number;
  continentWarmth: number;
  atmosphereIntensity: number;
  atmosphereThickness: number;
  glintIntensity: number;
  sunElevation: number;
  horizonHeight: number;
  rockDensity: number;
  rockSharpness: number;
  horizonRimGlow: number;
  earthshine: number;
  sceneBrightness: number;
  bloomStrength: number;
  filmGrain: number;
  cursorGlitch: number;
  cursorRadius: number;
  cursorTrailDecay: number;
  cursorSlice: number;
  cursorChromatic: number;
  cursorStrobe: number;
  cursorClickPulse: number;
  parallaxStrength: number;
  dpr: number;
  stationScale: number;
  stationOrbitSpeed: number;
  stationOffsetX: number;
  stationOffsetY: number;
  stationTilt: number;
  stationPitch: number;
  stationGlow: number;
  missileRate: number;
  missileSalvo: number;
  missileScale: number;
  missileSpeed: number;
  missileArc: number;
  missileTrail: number;
  missileImpact: number;
  missileOriginMix: number;
  introDuration: number;
  introLogoScale: number;
  introGlitch: number;
  introChromatic: number;
  introScanlines: number;
  atmosphereColor: string;
  landTintColor: string;
  cursorPrimaryColor: string;
  cursorSecondaryColor: string;
  missileColor: string;
  missileImpactColor: string;
  introPrimaryColor: string;
  introAccentColor: string;
}

export type ColorOptionKey =
  | "atmosphereColor"
  | "landTintColor"
  | "cursorPrimaryColor"
  | "cursorSecondaryColor"
  | "missileColor"
  | "missileImpactColor"
  | "introPrimaryColor"
  | "introAccentColor";

export type NumericOptionKey = Exclude<keyof LunarEarthriseOptions, ColorOptionKey>;

export type PresetKey = "reference" | "sapphire" | "amber" | "apollo" | "perigee";

export const DEFAULTS: Readonly<LunarEarthriseOptions>;
export const RANGES: Readonly<Record<NumericOptionKey, readonly [number, number, number]>>;
export const PRESETS: Readonly<Record<PresetKey, Readonly<LunarEarthriseOptions>>>;

export function normalizeHex(value: unknown, fallback: string): string;
export function normalizeOptions(input?: Partial<LunarEarthriseOptions>, defaults?: Readonly<LunarEarthriseOptions>): LunarEarthriseOptions;
export function hexToRgb(hex: string): [number, number, number];
export function renderColors(options: LunarEarthriseOptions): Record<
  "atmosphere" | "land" | "cursorPrimary" | "cursorSecondary" | "missile" | "impact", [number, number, number]
>;
