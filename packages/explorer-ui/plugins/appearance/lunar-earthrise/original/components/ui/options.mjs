export const DEFAULTS = Object.freeze({
  earthScale: 1.0,
  earthOffsetY: 0.0,
  rotationSpeed: 0.16,
  cloudDensity: 0.5,
  continentWarmth: 1.05,
  atmosphereIntensity: 1.2,
  atmosphereThickness: 1.0,
  glintIntensity: 1.25,
  sunElevation: 0.16,
  horizonHeight: 0.185,
  rockDensity: 1.05,
  rockSharpness: 1.2,
  horizonRimGlow: 1.3,
  earthshine: 0.42,
  sceneBrightness: 1.0,
  bloomStrength: 0.95,
  filmGrain: 0.18,
  cursorGlitch: 1.0,
  cursorRadius: 1.0,
  cursorTrailDecay: 0.42,
  cursorSlice: 1.0,
  cursorChromatic: 1.0,
  cursorStrobe: 28,
  cursorClickPulse: 1.35,
  parallaxStrength: 0.01,
  dpr: 1.75,
  stationScale: 1.18,
  stationOrbitSpeed: 0.45,
  stationOffsetX: -0.36,
  stationOffsetY: 0.45,
  stationTilt: -35,
  stationPitch: 0,
  stationGlow: 1.2,
  missileRate: 1.0,
  missileSalvo: 3,
  missileScale: 1.0,
  missileSpeed: 1.0,
  missileArc: 1.0,
  missileTrail: 1.0,
  missileImpact: 1.15,
  missileOriginMix: 0.32,
  introDuration: 3.0,
  introLogoScale: 1.0,
  introGlitch: 1.0,
  introChromatic: 1.0,
  introScanlines: 1.0,
  atmosphereColor: "#28d7ff",
  landTintColor: "#787d56",
  cursorPrimaryColor: "#00f0ff",
  cursorSecondaryColor: "#ff1e5a",
  missileColor: "#ffd480",
  missileImpactColor: "#ff5a1f",
  introPrimaryColor: "#fcee0a",
  introAccentColor: "#00f0ff",
});

export const RANGES = Object.freeze({
  earthScale: [0.55, 1.45, 0.01],
  earthOffsetY: [-0.22, 0.25, 0.005],
  rotationSpeed: [0, 2.0, 0.02],
  cloudDensity: [0.1, 0.5, 0.01],
  continentWarmth: [0.2, 2.0, 0.02],
  atmosphereIntensity: [0, 2.5, 0.02],
  atmosphereThickness: [0.35, 2.0, 0.02],
  glintIntensity: [0, 2.5, 0.02],
  sunElevation: [-0.08, 0.45, 0.01],
  horizonHeight: [0.08, 0.32, 0.005],
  rockDensity: [0, 2.0, 0.02],
  rockSharpness: [0.3, 2.0, 0.02],
  horizonRimGlow: [0, 2.5, 0.02],
  earthshine: [0, 1.5, 0.02],
  sceneBrightness: [0.25, 1.5, 0.01],
  bloomStrength: [0, 2.0, 0.02],
  filmGrain: [0, 1.0, 0.01],
  cursorGlitch: [0, 2.5, 0.02],
  cursorRadius: [0.35, 2.4, 0.02],
  cursorTrailDecay: [0.12, 1.2, 0.02],
  cursorSlice: [0, 2.5, 0.02],
  cursorChromatic: [0, 2.5, 0.02],
  cursorStrobe: [6, 60, 1],
  cursorClickPulse: [0, 2.5, 0.02],
  parallaxStrength: [0, 1.0, 0.01],
  dpr: [0.5, 2.5, 0.05],
  stationScale: [0, 6.0, 0.02],
  stationOrbitSpeed: [0, 2.5, 0.02],
  stationOffsetX: [-0.46, 0.46, 0.005],
  stationOffsetY: [0.24, 0.86, 0.005],
  stationTilt: [-90, 90, 1],
  stationPitch: [-90, 90, 1],
  stationGlow: [0, 2.2, 0.02],
  missileRate: [0, 2.5, 0.05],
  missileSalvo: [1, 6, 1],
  missileScale: [0.45, 2.2, 0.05],
  missileSpeed: [0.35, 2.5, 0.05],
  missileArc: [0.3, 2.5, 0.05],
  missileTrail: [0.25, 2.2, 0.05],
  missileImpact: [0.2, 2.5, 0.05],
  missileOriginMix: [0, 1.0, 0.05],
  introDuration: [1.2, 6.0, 0.1],
  introLogoScale: [0.45, 1.65, 0.02],
  introGlitch: [0, 2.2, 0.02],
  introChromatic: [0, 2.5, 0.02],
  introScanlines: [0, 2.0, 0.02],
});

export const PRESETS = Object.freeze({
  reference: { ...DEFAULTS },
  sapphire: {
    ...DEFAULTS,
    continentWarmth: 0.78,
    atmosphereIntensity: 1.48,
    atmosphereThickness: 1.18,
    atmosphereColor: "#3be2ff",
    landTintColor: "#667559",
    earthshine: 0.65,
  },
  amber: {
    ...DEFAULTS,
    continentWarmth: 1.45,
    sunElevation: 0.08,
    glintIntensity: 1.55,
    atmosphereColor: "#38c8f2",
    landTintColor: "#f7ad45",
    bloomStrength: 1.12,
  },
  apollo: {
    ...DEFAULTS,
    horizonHeight: 0.22,
    rockDensity: 1.42,
    rockSharpness: 1.55,
    horizonRimGlow: 1.55,
    earthshine: 0.22,
    bloomStrength: 0.78,
    stationScale: 0,
  },
  perigee: {
    ...DEFAULTS,
    earthScale: 1.2,
    earthOffsetY: 0.06,
    atmosphereIntensity: 1.35,
    glintIntensity: 1.38,
    bloomStrength: 1.08,
    stationOffsetX: -0.39,
    stationOffsetY: 0.43,
  },
});

export function normalizeHex(value, fallback) {
  if (typeof value !== "string") return fallback;
  const s = value.trim();
  if (/^#[\da-f]{6}$/i.test(s)) return s.toLowerCase();
  if (/^#[\da-f]{3}$/i.test(s)) {
    const [, r, g, b] = s.toLowerCase();
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  return fallback;
}

export function normalizeOptions(input = {}, defaults = DEFAULTS) {
  const result = { ...defaults };
  for (const key of Object.keys(RANGES)) {
    const [min, max] = RANGES[key];
    const v = input[key];
    if (typeof v === "number" && Number.isFinite(v)) {
      result[key] = Math.min(max, Math.max(min, v));
    }
  }
  result.atmosphereColor = normalizeHex(input.atmosphereColor, defaults.atmosphereColor);
  result.landTintColor = normalizeHex(input.landTintColor, defaults.landTintColor);
  result.cursorPrimaryColor = normalizeHex(input.cursorPrimaryColor, defaults.cursorPrimaryColor);
  result.cursorSecondaryColor = normalizeHex(input.cursorSecondaryColor, defaults.cursorSecondaryColor);
  result.missileColor = normalizeHex(input.missileColor, defaults.missileColor);
  result.missileImpactColor = normalizeHex(input.missileImpactColor, defaults.missileImpactColor);
  result.introPrimaryColor = normalizeHex(input.introPrimaryColor, defaults.introPrimaryColor);
  result.introAccentColor = normalizeHex(input.introAccentColor, defaults.introAccentColor);
  return result;
}

export function hexToRgb(hex) {
  const clean = normalizeHex(hex, "#ffffff");
  return [
    parseInt(clean.slice(1, 3), 16) / 255,
    parseInt(clean.slice(3, 5), 16) / 255,
    parseInt(clean.slice(5, 7), 16) / 255,
  ];
}

export function renderColors(options) {
  return {
    atmosphere: hexToRgb(options.atmosphereColor),
    land: hexToRgb(options.landTintColor),
    cursorPrimary: hexToRgb(options.cursorPrimaryColor),
    cursorSecondary: hexToRgb(options.cursorSecondaryColor),
    missile: hexToRgb(options.missileColor),
    impact: hexToRgb(options.missileImpactColor),
  };
}
