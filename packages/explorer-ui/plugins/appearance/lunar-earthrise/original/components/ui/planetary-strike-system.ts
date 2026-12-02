import { DEFAULTS, type LunarEarthriseOptions } from "./options.mjs";

// ============================================================================
// C²-Smooth Layered 3D Planetary Missile & Native-DPI Crater Engine
// ============================================================================
// 1. Strictly C²-Continuous Trajectory (`evalLayeredOrbitPoint`):
//    - Constant angular speed `sHoriz = u` along the great circle (ZERO speed jumps!).
//    - C²-continuous boost climb (u: 0 -> 0.24) with immediate downrange gravity-turn pitch-over,
//      seamless concentric Near-Earth Orbital Ring (u: 0.24 -> 0.50), and a long, graceful
//      50%-span C²-continuous gliding descent (u: 0.50 -> 1.00) right into the target continent!
//    - Mathematically guarantees monotonic pitch rate: ZERO sudden nose-up or nose-down jerks!
// 2. Delayed Touchdown-Confirmed Detonation:
//    - Missile shrinks smoothly as it loses altitude and burrows into the continent at u = 1.0.
//    - Touchdown pause (0.00 -> 0.22s pinpoint kinetic spark), then progressive fireball swell!
// 3. Analytical 16-Bit Native-Resolution Crater Table (`16 x 3` RGBA8 `scarData`):
//    - Stores exact 16-bit unit-sphere continental coordinates (0.015px precision!) + procedural seeds
//      so `scene.frag` renders razor-sharp 4K sub-pixel 3D sunken charcoal craters & ash streaks
//      with ZERO low-res pixelation and ZERO yellow blotches!

export const MAX_STRIKE_SLOTS = 10;
export const MAX_SHADER_LIGHT_SLOTS = 6;
export const CLOUD_LAYER_ALT = 0.0095;
export const SCAR_MAX_CRATERS = 16;
export const SCAR_TEX_W = SCAR_MAX_CRATERS;
export const SCAR_TEX_H = 3;

// C²-seamless trajectory phase landmarks along u in [0..1]
export const ORBIT_INSERT_U = 0.24;
export const DEORBIT_START_U = 0.50;

const PI = Math.PI;

export interface StrikeSlotUniformData {
  readonly sVec: Float32Array;
  readonly eVec: Float32Array;
  readonly pVec: Float32Array;
  readonly bVec: Float32Array;
}

export interface LiveStrikeTelemetry {
  active: boolean;
  id: number;
  seed: number;
  phase: "flight" | "impact";
  glitchInfected: boolean;
  glitchProg: number;
  interceptedInAir: boolean;
  interceptU: number;
  visibleLaunch: boolean;
  uPhase: number;
  ageSec: number;
  totalAgeSec: number;
  flightDur: number;
  impactDur: number;
  sWorld: [number, number, number];
  eWorld: [number, number, number];
  omega: number;
  orbitAlt: number;
  yieldScale: number;
  localCloudCover: number;
  cloudPierceUpProg: number;
  cloudPierceDownProg: number;
  cloudPierceUpWorld: [number, number, number];
  cloudPierceDownWorld: [number, number, number];
  reentryHeating: number;
  boostSmokeAlpha: number;
  boostSmokeMaxU: number;
  boostSmokeDrift: number;
}

export interface GlitchHitQuery {
  aspect: number;
  parallaxX: number;
  parallaxY: number;
  sampleClickGlitchHit: (u: number, v: number, radiusScale?: number) => number;
  stampMissileGlitch?: (u: number, v: number, energy: number, radiusScale?: number) => void;
}

interface LandSite {
  x: number;
  y: number;
  z: number;
  elev: number;
}

const ARC_LUT_STEPS = 64;

interface ActiveSlot {
  active: boolean;
  id: number;
  seed: number;
  sx: number;
  sy: number;
  sz: number;
  ex: number;
  ey: number;
  ez: number;
  omega: number;
  orbitBase: number;
  yieldScale: number;
  leavesScar: boolean;
  scarStamped: boolean;
  visibleLaunch: boolean;
  phase: "flight" | "impact";
  glitchInfected: boolean;
  glitchInfectAge: number;
  glitchDetonateDelay: number;
  nextGlitchSpasmAge: number;
  interceptedInAir: boolean;
  interceptCurveU: number;
  ageSec: number;
  totalAgeSec: number;
  flightDur: number;
  impactDur: number;
  uPierceUp: number;
  uPierceDown: number;
  pierceUpStartSec: number;
  pierceDownStartSec: number;
  prevCurveU: number;
  cachedArcAlt: number;
  arcLut: Float32Array;
}

interface CraterRecord {
  active: boolean;
  bx: number;
  by: number;
  bz: number;
  ageSec: number;
  scorch: number;
  ember: number;
  ash: number;
  radiusNorm: number;
  seedA: number;
  seedB: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp((x - e0) / Math.max(1e-5, e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

function bodyToWorld(
  bx: number,
  by: number,
  bz: number,
  cosNegRot: number,
  sinNegRot: number,
  out: [number, number, number],
): void {
  out[0] = cosNegRot * bx + sinNegRot * bz;
  out[1] = by;
  out[2] = -sinNegRot * bx + cosNegRot * bz;
}

function worldToBody(
  wx: number,
  wy: number,
  wz: number,
  cosRot: number,
  sinRot: number,
): [number, number, number] {
  return [cosRot * wx + sinRot * wz, wy, -sinRot * wx + cosRot * wz];
}

// Builds a 64-step cumulative visual 3D world-space arc-length LUT (accounting for the exact 0.294 Z-depth
// foreshortening ratio of `sphereToWorld` in Three.js!) so equal arc steps move at 100% uniform screen speed!
const lutTmpA: [number, number, number] = [0, 0, 1];
const lutTmpB: [number, number, number] = [0, 0, 1];
function buildVisualArcLut(
  S: readonly [number, number, number],
  E: readonly [number, number, number],
  omega: number,
  orbitAlt: number,
  visibleLaunch: boolean,
  outLut: Float32Array,
): number {
  evalLayeredOrbitPoint(S, E, omega, orbitAlt, visibleLaunch, 0, lutTmpA);
  outLut[0] = 0;
  let accum = 0;
  for (let k = 1; k <= ARC_LUT_STEPS; k++) {
    evalLayeredOrbitPoint(S, E, omega, orbitAlt, visibleLaunch, k / ARC_LUT_STEPS, lutTmpB);
    const dx = lutTmpB[0] - lutTmpA[0];
    const dy = lutTmpB[1] - lutTmpA[1];
    const dz = (lutTmpB[2] - lutTmpA[2]) * 0.294;
    accum += Math.hypot(dx, dy, dz) + 1e-5;
    outLut[k] = accum;
    lutTmpA[0] = lutTmpB[0];
    lutTmpA[1] = lutTmpB[1];
    lutTmpA[2] = lutTmpB[2];
  }
  const invTotal = 1.0 / Math.max(accum, 1e-4);
  for (let k = 1; k < ARC_LUT_STEPS; k++) {
    outLut[k] *= invTotal;
  }
  outLut[ARC_LUT_STEPS] = 1.0;
  return accum;
}

function invertArcLut(sTarget: number, lut: Float32Array): number {
  const s = clamp(sTarget, 0, 1);
  if (s <= 0) return 0;
  if (s >= 1) return 1;
  let lo = 0;
  let hi = ARC_LUT_STEPS;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (lut[mid] < s) lo = mid;
    else hi = mid;
  }
  const s0 = lut[lo];
  const s1 = lut[hi];
  const frac = (s - s0) / Math.max(1e-6, s1 - s0);
  return (lo + frac) / ARC_LUT_STEPS;
}

// Analytical C²-smooth Boost-to-Constant-Cruise Velocity Law:
// - Land Launch (`visibleLaunch = true`):
//   * Boost Climb (tau: 0 -> 0.22): smooth half-cosine acceleration from v0 = 0.38 up to peak cruise v = 1.00
//   * Mid-Course Cruise (tau: 0.22 -> 0.88): 100% CONSTANT velocity v = 1.00 (ZERO speed surges or stalls!)
//   * Terminal Approach (tau: 0.88 -> 1.00): gentle 12% atmospheric drag settle (1.00 -> 0.88) into impact
// - Over-the-Horizon Arrival (`visibleLaunch = false`): enters already at constant v = 1.00 cruise!
function evalSmoothFlightArcProgress(tauRaw: number, visibleLaunch: boolean): number {
  const tau = clamp(tauRaw, 0, 1);
  const v0 = visibleLaunch ? 0.38 : 1.0;
  const t1 = visibleLaunch ? 0.22 : 0.0;
  const t2 = 0.88;
  const vEnd = 0.88;

  const evalIntegral = (t: number): number => {
    if (t <= t1 && t1 > 0) {
      return 0.5 * (1.0 + v0) * t - ((1.0 - v0) * t1 * Math.sin((PI * t) / t1)) / (2.0 * PI);
    }
    const w1 = 0.5 * (1.0 + v0) * t1;
    if (t <= t2) {
      return w1 + (t - t1);
    }
    const w2 = w1 + (t2 - t1);
    const span2 = 1.0 - t2;
    const u2 = (t - t2) / span2;
    const avgEnd = 0.5 * (1.0 + vEnd);
    const halfDrop = 0.5 * (1.0 - vEnd);
    return w2 + span2 * (avgEnd * u2 + (halfDrop * Math.sin(PI * u2)) / PI);
  };

  return clamp(evalIntegral(tau) / Math.max(1e-5, evalIntegral(1.0)), 0, 1);
}

// Evaluates C²-Continuous Layered Orbital & Gradual-Descent Trajectory:
// - sHoriz(u) = u: strictly constant angular velocity along the great circle (0 speed kinks!).
// - Climb (0 -> 0.24): A_up(p) = 1 - (1 - p)³, C²-matched (alt' = 0, alt'' = 0) at u = 0.24!
// - Orbital Ring (0.24 -> 0.50): pure constant concentric altitude above clouds!
// - Gradual Gliding Descent (0.50 -> 1.00): A_down(q) = 1 - q³(2 - q), C²-matched (alt' = 0, alt'' = 0)
//   at u = 0.50 and zero curvature (alt'' = 0) at u = 1.00 — smooth monotonic pitch from start to impact!
export function evalLayeredOrbitPoint(
  S: readonly [number, number, number],
  E: readonly [number, number, number],
  omega: number,
  orbitAlt: number,
  visibleLaunch: boolean,
  uRaw: number,
  outPos: [number, number, number],
): { sHoriz: number; alt: number } {
  const u = clamp(uRaw, 0, 1);
  const sHoriz = u;

  let climbFactor = 1.0;
  if (visibleLaunch && u < ORBIT_INSERT_U) {
    const p = u / ORBIT_INSERT_U;
    const oneMinusP = 1.0 - p;
    climbFactor = 1.0 - oneMinusP * oneMinusP * oneMinusP;
  }

  let descentFactor = 1.0;
  if (u > DEORBIT_START_U) {
    const q = (u - DEORBIT_START_U) / (1.0 - DEORBIT_START_U);
    descentFactor = 1.0 - q * q * q * (2.0 - q);
  }

  const alt = Math.max(0, orbitAlt * climbFactor * descentFactor);

  const sinOm = Math.sin(omega);
  let gx: number;
  let gy: number;
  let gz: number;
  if (sinOm > 1e-4) {
    const wa = Math.sin((1 - sHoriz) * omega) / sinOm;
    const wb = Math.sin(sHoriz * omega) / sinOm;
    gx = S[0] * wa + E[0] * wb;
    gy = S[1] * wa + E[1] * wb;
    gz = S[2] * wa + E[2] * wb;
  } else {
    gx = S[0] + (E[0] - S[0]) * sHoriz;
    gy = S[1] + (E[1] - S[1]) * sHoriz;
    gz = S[2] + (E[2] - S[2]) * sHoriz;
    const gl = Math.hypot(gx, gy, gz) || 1;
    gx /= gl;
    gy /= gl;
    gz /= gl;
  }

  const r = 1.0 + alt;
  outPos[0] = gx * r;
  outPos[1] = gy * r;
  outPos[2] = gz * r;
  return { sHoriz, alt };
}

function buildCoreContinentFallback(): LandSite[] {
  const cores: ReadonlyArray<[number, number, number]> = [
    [-0.68, -0.16, 0.715],
    [0.36, -0.06, 0.931],
    [0.56, -0.22, -0.80],
    [-0.60, -0.28, -0.75],
  ];
  return cores.map(([cx, cy, cz]) => {
    const len = Math.hypot(cx, cy, cz) || 1;
    return { x: cx / len, y: cy / len, z: cz / len, elev: 0.68 };
  });
}

export interface PlanetaryStrikeSystem {
  readonly slots: ReadonlyArray<StrikeSlotUniformData>;
  readonly telemetry: ReadonlyArray<LiveStrikeTelemetry>;
  readonly scarData: Uint8Array;
  scarVersion: number;
  hasActiveStrikes: boolean;
  simTime: number;
  setPlanetLandGrid: (rgbaBytes: Uint8Array, width: number, height: number) => void;
  triggerSalvo: (simTime: number, opts: LunarEarthriseOptions) => void;
  step: (
    dt: number,
    simTime: number,
    opts: LunarEarthriseOptions,
    paused: boolean,
    glitchQuery?: GlitchHitQuery | null,
  ) => void;
}

export function createPlanetaryStrikeSystem(): PlanetaryStrikeSystem {
  let landSites: LandSite[] = buildCoreContinentFallback();
  let cloudGrid: Uint8Array | null = null;
  let gridW = 0;
  let gridH = 0;

  // 16 x 3 RGBA8 exact crater table (packed contiguously so scene.frag breaks immediately on empty slot!)
  const scarData = new Uint8Array(SCAR_TEX_W * SCAR_TEX_H * 4);
  const craters: CraterRecord[] = Array.from({ length: SCAR_MAX_CRATERS }, () => ({
    active: false,
    bx: 0,
    by: 0,
    bz: 1,
    ageSec: 0,
    scorch: 0,
    ember: 0,
    ash: 0,
    radiusNorm: 0.5,
    seedA: 0.3,
    seedB: 0.7,
  }));
  let hasLiveScars = false;
  let scarSyncAccum = 0;

  let rngState = 0x51c8b207;
  let nextStrikeId = 1;

  const rand = (): number => {
    rngState ^= rngState << 13;
    rngState ^= rngState >>> 17;
    rngState ^= rngState << 5;
    return (rngState >>> 0) / 4294967296;
  };

  const encodeCoord16 = (v: number): [number, number] => {
    const u16 = Math.round(clamp(v * 0.5 + 0.5, 0, 1) * 65535);
    return [(u16 >> 8) & 255, u16 & 255];
  };

  const packCraterTexture = () => {
    scarData.fill(0);
    let outIdx = 0;
    for (let i = 0; i < SCAR_MAX_CRATERS; i++) {
      const c = craters[i];
      if (!c.active) continue;
      // Smooth birth fade over 0.45s so crater forms organically beneath the swelling fireball
      const birth = smoothstep(0.0, 0.48, c.ageSec);
      const effScorch = c.scorch * birth;
      const effEmber = c.ember * birth;
      const effAsh = c.ash * birth;
      if (c.ageSec > 0.5 && effScorch < 0.008 && effEmber < 0.005) {
        c.active = false;
        continue;
      }

      const [xh, xl] = encodeCoord16(c.bx);
      const [yh, yl] = encodeCoord16(c.by);
      const [zh, zl] = encodeCoord16(c.bz);

      // Row 0 (y = 0): [bxHi, byHi, bzHi, scorchStrength] (alpha >= 1 marks active slot!)
      const r0 = (0 * SCAR_TEX_W + outIdx) * 4;
      scarData[r0 + 0] = xh;
      scarData[r0 + 1] = yh;
      scarData[r0 + 2] = zh;
      scarData[r0 + 3] = Math.max(2, Math.min(255, Math.round(effScorch * 255)));

      // Row 1 (y = 1): [bxLo, byLo, bzLo, emberStrength]
      const r1 = (1 * SCAR_TEX_W + outIdx) * 4;
      scarData[r1 + 0] = xl;
      scarData[r1 + 1] = yl;
      scarData[r1 + 2] = zl;
      scarData[r1 + 3] = Math.min(255, Math.round(effEmber * 255));

      // Row 2 (y = 2): [radiusNorm, seedA, seedB, ashApronStrength]
      const r2 = (2 * SCAR_TEX_W + outIdx) * 4;
      scarData[r2 + 0] = Math.min(255, Math.round(clamp(c.radiusNorm, 0, 1) * 255));
      scarData[r2 + 1] = Math.min(255, Math.round(clamp(c.seedA, 0, 1) * 255));
      scarData[r2 + 2] = Math.min(255, Math.round(clamp(c.seedB, 0, 1) * 255));
      scarData[r2 + 3] = Math.min(255, Math.round(effAsh * 255));

      outIdx++;
    }
    hasLiveScars = outIdx > 0;
    system.scarVersion++;
  };

  const stampLandScar = (bx: number, by: number, bz: number, yieldScale: number) => {
    const len = Math.hypot(bx, by, bz) || 1;
    const nx = bx / len;
    const ny = by / len;
    const nz = bz / len;

    // Merge if striking right next to an existing crater, else pick free or oldest weathered slot
    let targetIdx = -1;
    let oldestScore = 1e9;
    let oldestIdx = 0;
    for (let i = 0; i < SCAR_MAX_CRATERS; i++) {
      const c = craters[i];
      if (!c.active) {
        if (targetIdx < 0) targetIdx = i;
        continue;
      }
      if (c.bx * nx + c.by * ny + c.bz * nz > 0.99985) {
        targetIdx = i;
        break;
      }
      if (c.scorch < oldestScore) {
        oldestScore = c.scorch;
        oldestIdx = i;
      }
    }
    if (targetIdx < 0) targetIdx = oldestIdx;

    const c = craters[targetIdx];
    c.active = true;
    c.bx = nx;
    c.by = ny;
    c.bz = nz;
    c.ageSec = 0.02;
    c.scorch = 0.96;
    c.ember = 0.92;
    c.ash = 0.90;
    c.radiusNorm = clamp((yieldScale - 0.55) / 1.45, 0.15, 0.95);
    c.seedA = rand();
    c.seedB = rand();

    hasLiveScars = true;
    packCraterTexture();
  };

  const sampleCloudCoverWorld = (
    wx: number,
    wy: number,
    wz: number,
    baseRot: number,
    cloudDensityOpt: number,
  ): number => {
    if (!cloudGrid || gridW === 0 || gridH === 0) return 0.35;
    const len = Math.hypot(wx, wy, wz) || 1;
    const nx = wx / len;
    const ny = wy / len;
    const nz = wz / len;
    const cloudRot = baseRot * 1.24 - 0.015 * ny;
    const [cx, cy, cz] = worldToBody(nx, ny, nz, Math.cos(cloudRot), Math.sin(cloudRot));
    const lon = Math.atan2(cx, cz);
    const lat = Math.asin(clamp(cy, -1, 1));
    const u = ((lon / (2.0 * PI) + 0.5) % 1 + 1) % 1;
    const v = clamp(lat / PI + 0.5, 0, 0.999);
    const gx = Math.min(gridW - 1, Math.floor(u * gridW));
    const gy = Math.min(gridH - 1, Math.floor(v * gridH));
    const rawCloud = cloudGrid[(gy * gridW + gx) * 4 + 2] / 255;
    const densScale = clamp(cloudDensityOpt, 0.1, 0.5);
    return clamp(smoothstep(0.42, 0.68, rawCloud) * (densScale * 2.1), 0, 1);
  };

  const activeSlots: ActiveSlot[] = Array.from({ length: MAX_STRIKE_SLOTS }, () => ({
    active: false,
    id: 0,
    seed: 0.25,
    sx: 0,
    sy: -0.2,
    sz: 0.98,
    ex: 0.36,
    ey: -0.06,
    ez: 0.93,
    omega: 0.55,
    orbitBase: 0.032,
    yieldScale: 1.0,
    leavesScar: true,
    scarStamped: false,
    visibleLaunch: true,
    phase: "flight",
    glitchInfected: false,
    glitchInfectAge: 0,
    glitchDetonateDelay: 0.88,
    nextGlitchSpasmAge: 0.12,
    interceptedInAir: false,
    interceptCurveU: 1.0,
    ageSec: 0,
    totalAgeSec: 0,
    flightDur: 4.5,
    impactDur: 3.4,
    uPierceUp: 0.06,
    uPierceDown: 0.90,
    pierceUpStartSec: -1,
    pierceDownStartSec: -1,
    prevCurveU: 0,
    cachedArcAlt: -1,
    arcLut: new Float32Array(ARC_LUT_STEPS + 1),
  }));

  const uniformSlots: StrikeSlotUniformData[] = Array.from({ length: MAX_SHADER_LIGHT_SLOTS }, () => ({
    sVec: new Float32Array([0, 0, 1, 0]),
    eVec: new Float32Array([0, 0, 1, 0]),
    pVec: new Float32Array([0, 0, 0, 0]),
    bVec: new Float32Array([2, 2, -2, -2]),
  }));

  const telemetrySlots: LiveStrikeTelemetry[] = Array.from({ length: MAX_STRIKE_SLOTS }, () => ({
    active: false,
    id: 0,
    seed: 0.5,
    phase: "flight",
    glitchInfected: false,
    glitchProg: 0,
    interceptedInAir: false,
    interceptU: 1.0,
    visibleLaunch: true,
    uPhase: 0,
    ageSec: 0,
    totalAgeSec: 0,
    flightDur: 4.5,
    impactDur: 3.4,
    sWorld: [0, 0, 1],
    eWorld: [0, 0, 1],
    omega: 0.55,
    orbitAlt: 0.032,
    yieldScale: 1.0,
    localCloudCover: 0,
    cloudPierceUpProg: -1,
    cloudPierceDownProg: -1,
    cloudPierceUpWorld: [0, 0, 1],
    cloudPierceDownWorld: [0, 0, 1],
    reentryHeating: 0,
    boostSmokeAlpha: 0,
    boostSmokeMaxU: 0,
    boostSmokeDrift: 0,
  }));

  let spawnCooldown = 0.55;
  const tmpS: [number, number, number] = [0, 0, 1];
  const tmpE: [number, number, number] = [0, 0, 1];
  const tmpCand: [number, number, number] = [0, 0, 1];
  const tmpPierce: [number, number, number] = [0, 0, 1];
  const UNIT_DUMMY: [number, number, number] = [0, 0, 1];

  const getSunDir = (sunElevation: number): [number, number, number] => {
    const sx = 0.064;
    const sy = -0.968;
    const sz = 0.242 + (sunElevation - 0.16) * 0.85;
    const len = Math.hypot(sx, sy, sz) || 1;
    return [sx / len, sy / len, sz / len];
  };

  // Exact monotonic binary search for where alt(u) crosses CLOUD_LAYER_ALT
  const solveCloudCrossingU = (orbitAlt: number, goingUp: boolean): number => {
    if (orbitAlt <= CLOUD_LAYER_ALT + 0.001) {
      return goingUp ? 0.08 : 0.90;
    }
    let lo = goingUp ? 0.0 : DEORBIT_START_U;
    let hi = goingUp ? ORBIT_INSERT_U : 1.0;
    for (let it = 0; it < 10; it++) {
      const mid = 0.5 * (lo + hi);
      const { alt } = evalLayeredOrbitPoint(UNIT_DUMMY, UNIT_DUMMY, 0.5, orbitAlt, true, mid, tmpPierce);
      if (goingUp) {
        if (alt < CLOUD_LAYER_ALT) lo = mid;
        else hi = mid;
      } else {
        if (alt > CLOUD_LAYER_ALT) lo = mid;
        else hi = mid;
      }
    }
    return 0.5 * (lo + hi);
  };

  const spawnSingleStrike = (
    simTime: number,
    opts: LunarEarthriseOptions,
    forceOriginMode?: "land" | "limb",
  ): boolean => {
    const maxAllowed = Math.max(1, Math.min(MAX_STRIKE_SLOTS, Math.round(opts.missileSalvo || 3)));
    let liveCount = 0;
    let freeIdx = -1;
    for (let i = 0; i < MAX_STRIKE_SLOTS; i++) {
      if (activeSlots[i].active) {
        liveCount++;
      } else if (freeIdx < 0) {
        freeIdx = i;
      }
    }
    if (freeIdx < 0 || liveCount >= maxAllowed) return false;
    if (landSites.length < 2) return false;

    const rotSpeed = opts.rotationSpeed ?? DEFAULTS.rotationSpeed;
    const highSpinBoost = 1.0 + Math.max(0, rotSpeed - 0.45) * 0.52;
    const effSpeed = Math.max(0.35, opts.missileSpeed || 1.0) * highSpinBoost;

    const baseRotNow = simTime * 0.024;
    const cosNow = Math.cos(-baseRotNow);
    const sinNow = Math.sin(-baseRotNow);
    const [sunX, sunY, sunZ] = getSunDir(opts.sunElevation);

    const useLimbMode =
      forceOriginMode === "limb"
        ? true
        : forceOriginMode === "land"
          ? false
          : rand() < clamp(opts.missileOriginMix ?? 0.32, 0, 1);

    let sxBody = 0;
    let syBody = 0;
    let szBody = 1;
    let visibleLaunch = !useLimbMode;
    let foundOrigin = false;

    if (!useLimbMode) {
      let bestOriginScore = -1e9;
      const tries = Math.min(landSites.length, 140);
      for (let k = 0; k < tries; k++) {
        const site = landSites[Math.floor(rand() * landSites.length)];
        bodyToWorld(site.x, site.y, site.z, cosNow, sinNow, tmpCand);
        const wx = tmpCand[0];
        const wy = tmpCand[1];
        const wz = tmpCand[2];

        if (wz < 0.28 || wy > 0.16 || wy < -0.84 || Math.abs(wx) > 0.83) continue;
        const ndotl = wx * sunX + wy * sunY + wz * sunZ;
        if (ndotl < 0.04) continue;

        const spinMargin = rotSpeed > 0.5 ? -wx * 0.25 : 0.0;
        const inlandBonus = (site.elev - 0.52) * 2.2;
        const score = wz * 0.55 + inlandBonus + spinMargin + (ndotl > 0.16 ? 0.3 : 0.0) + rand() * 0.42;
        if (score > bestOriginScore) {
          bestOriginScore = score;
          sxBody = site.x;
          syBody = site.y;
          szBody = site.z;
          foundOrigin = true;
        }
      }
    }

    if (useLimbMode || !foundOrigin) {
      visibleLaunch = false;
      const sideSign = rand() < 0.55 ? -1 : 1;
      const rimY = clamp(-0.76 + rand() * 0.64, -0.82, -0.06);
      const rimX = sideSign * Math.sqrt(Math.max(0.05, 1.0 - rimY * rimY));
      const rimZ = -(0.04 + rand() * 0.14);
      const rLen = Math.hypot(rimX, rimY, rimZ) || 1;
      const [bx, by, bz] = worldToBody(
        rimX / rLen,
        rimY / rLen,
        rimZ / rLen,
        Math.cos(baseRotNow),
        Math.sin(baseRotNow),
      );
      sxBody = bx;
      syBody = by;
      szBody = bz;
    }

    let bestTarget: LandSite | null = null;
    let bestTargetScore = -1e9;
    let chosenOmega = 0.6;
    let chosenFlightDur = 4.4;
    const tmpCandLut = new Float32Array(ARC_LUT_STEPS + 1);
    const tmpSWorldEst: [number, number, number] = [0, 0, 1];
    bodyToWorld(sxBody, syBody, szBody, cosNow, sinNow, tmpSWorldEst);

    const targetTries = Math.min(landSites.length, 160);
    for (let k = 0; k < targetTries; k++) {
      const site = landSites[Math.floor(rand() * landSites.length)];
      const cosAng = clamp(sxBody * site.x + syBody * site.y + szBody * site.z, -0.995, 0.9995);
      const omega = Math.acos(cosAng);
      // Require sufficient arc span (omega >= 0.30) so climb, orbital cruise & gradual descent flow gracefully!
      if (omega < 0.30 || omega > 1.38) continue;

      const approxDur = clamp((1.5 + omega * 4.2) / effSpeed, 1.6, 11.5);
      const rotAtImpact = baseRotNow + approxDur * rotSpeed * 0.024;
      bodyToWorld(site.x, site.y, site.z, Math.cos(-rotAtImpact), Math.sin(-rotAtImpact), tmpCand);
      const wx = tmpCand[0];
      const wy = tmpCand[1];
      const wz = tmpCand[2];

      if (wz < 0.30 || wy > 0.15 || wy < -0.84 || Math.abs(wx) > 0.82) continue;
      const ndotl = wx * sunX + wy * sunY + wz * sunZ;
      if (ndotl < 0.08) continue;

      let tooClose = false;
      for (let s = 0; s < MAX_STRIKE_SLOTS; s++) {
        const other = activeSlots[s];
        if (!other.active) continue;
        if (other.ex * site.x + other.ey * site.y + other.ez * site.z > 0.993) {
          tooClose = true;
          break;
        }
      }
      if (tooClose) continue;

      const visLen = buildVisualArcLut(tmpSWorldEst, tmpCand, omega, 0.032, visibleLaunch, tmpCandLut);
      const candFlightDur = clamp((1.15 + visLen * 4.35) / effSpeed, 1.65, 11.5);

      const distSweet = 1.0 - Math.abs(omega - 0.72) * 0.65;
      const inlandBonus = (site.elev - 0.52) * 2.5;
      const sunBonus = ndotl > 0.18 ? 0.45 : 0.18;
      const score = wz * 0.68 + distSweet + inlandBonus + sunBonus + rand() * 0.36;
      if (score > bestTargetScore) {
        bestTargetScore = score;
        bestTarget = site;
        chosenOmega = omega;
        chosenFlightDur = candFlightDur;
      }
    }

    if (!bestTarget) {
      for (let k = 0; k < landSites.length; k++) {
        const site = landSites[k];
        const cosAng = clamp(sxBody * site.x + syBody * site.y + szBody * site.z, -0.995, 0.9995);
        const omega = Math.max(0.28, Math.acos(cosAng));
        const candFlightDur = clamp((1.5 + omega * 4.2) / effSpeed, 1.65, 11.5);
        const rotAtImpact = baseRotNow + candFlightDur * rotSpeed * 0.024;
        bodyToWorld(site.x, site.y, site.z, Math.cos(-rotAtImpact), Math.sin(-rotAtImpact), tmpCand);
        if (tmpCand[2] > 0.20 && tmpCand[1] < 0.18 && tmpCand[1] > -0.88) {
          bestTarget = site;
          chosenOmega = omega;
          chosenFlightDur = candFlightDur;
          break;
        }
      }
    }
    if (!bestTarget) return false;

    const orbitBase = (0.023 + 0.015 * Math.min(1.2, chosenOmega)) * (0.90 + rand() * 0.20);

    const slot = activeSlots[freeIdx];
    slot.active = true;
    slot.id = nextStrikeId++;
    slot.seed = rand();
    slot.sx = sxBody;
    slot.sy = syBody;
    slot.sz = szBody;
    slot.ex = bestTarget.x;
    slot.ey = bestTarget.y;
    slot.ez = bestTarget.z;
    slot.omega = chosenOmega;
    slot.orbitBase = orbitBase;
    slot.yieldScale = 0.86 + rand() * 0.30;
    slot.leavesScar = rand() < 0.85;
    slot.scarStamped = false;
    slot.visibleLaunch = visibleLaunch;
    slot.phase = "flight";
    slot.glitchInfected = false;
    slot.glitchInfectAge = 0;
    slot.glitchDetonateDelay = 0.88;
    slot.nextGlitchSpasmAge = 0.12;
    slot.interceptedInAir = false;
    slot.interceptCurveU = 1.0;
    slot.ageSec = 0;
    slot.totalAgeSec = 0;
    slot.flightDur = chosenFlightDur;
    slot.impactDur = 3.35 + rand() * 0.45;
    slot.uPierceUp = solveCloudCrossingU(orbitBase, true);
    slot.uPierceDown = solveCloudCrossingU(orbitBase, false);
    slot.pierceUpStartSec = -1;
    slot.pierceDownStartSec = -1;
    slot.prevCurveU = 0;
    slot.cachedArcAlt = -1;
    return true;
  };

  const system: PlanetaryStrikeSystem = {
    slots: uniformSlots,
    telemetry: telemetrySlots,
    scarData,
    scarVersion: 0,
    hasActiveStrikes: false,
    simTime: 0,

    setPlanetLandGrid(rgbaBytes: Uint8Array, width: number, height: number) {
      cloudGrid = new Uint8Array(rgbaBytes);
      gridW = width;
      gridH = height;

      const SECTORS = 12;
      const sectorBuckets: LandSite[][] = Array.from({ length: SECTORS }, () => []);

      for (let gy = 4; gy < height - 4; gy++) {
        const v = (gy + 0.5) / height;
        const lat = (v - 0.5) * PI;
        if (Math.abs(lat) > 1.22) continue;
        const cosLat = Math.cos(lat);
        const sinLat = Math.sin(lat);

        for (let gx = 0; gx < width; gx++) {
          const idx = (gy * width + gx) * 4;
          const rCenter = rgbaBytes[idx];
          if (rCenter < 137) continue;

          let allInland = true;
          for (const dy of [-2, -1, 0, 1, 2]) {
            for (const dx of [-2, -1, 0, 1, 2]) {
              if (dx === 0 && dy === 0) continue;
              const nx = (gx + dx + width) % width;
              const ny = gy + dy;
              if (rgbaBytes[(ny * width + nx) * 4] < 131) {
                allInland = false;
                break;
              }
            }
            if (!allInland) break;
          }
          if (!allInland) continue;
          if ((gx + gy * 3) % 2 !== 0) continue;

          const u = (gx + 0.5) / width;
          const lon = (u - 0.5) * 2.0 * PI;
          const sectorIdx = Math.min(SECTORS - 1, Math.floor(u * SECTORS));
          sectorBuckets[sectorIdx].push({
            x: cosLat * Math.sin(lon),
            y: sinLat,
            z: cosLat * Math.cos(lon),
            elev: rCenter / 255,
          });
        }
      }

      for (let s = 0; s < SECTORS; s++) {
        if (sectorBuckets[s].length >= 12) continue;
        const gxStart = Math.floor((s / SECTORS) * width);
        const gxEnd = Math.floor(((s + 1) / SECTORS) * width);
        for (let gy = 4; gy < height - 4; gy++) {
          const v = (gy + 0.5) / height;
          const lat = (v - 0.5) * PI;
          if (Math.abs(lat) > 1.22) continue;
          const cosLat = Math.cos(lat);
          const sinLat = Math.sin(lat);
          for (let gx = gxStart; gx < gxEnd; gx++) {
            const rCenter = rgbaBytes[(gy * width + gx) * 4];
            if (rCenter < 132) continue;
            const rL = rgbaBytes[(gy * width + ((gx - 1 + width) % width)) * 4];
            const rR = rgbaBytes[(gy * width + ((gx + 1) % width)) * 4];
            const rU = rgbaBytes[((gy + 1) * width + gx) * 4];
            const rD = rgbaBytes[((gy - 1) * width + gx) * 4];
            if (rL < 129 || rR < 129 || rU < 129 || rD < 129) continue;
            const u = (gx + 0.5) / width;
            const lon = (u - 0.5) * 2.0 * PI;
            sectorBuckets[s].push({
              x: cosLat * Math.sin(lon),
              y: sinLat,
              z: cosLat * Math.cos(lon),
              elev: rCenter / 255,
            });
          }
        }
      }

      const merged: LandSite[] = [];
      for (const b of sectorBuckets) {
        for (const item of b) merged.push(item);
      }
      if (merged.length >= 16) {
        landSites = merged;
      }
    },

    triggerSalvo(simTime: number, opts: LunarEarthriseOptions) {
      const waveCount = Math.max(2, Math.min(MAX_STRIKE_SLOTS, Math.round(opts.missileSalvo || 3)));
      let spawned = 0;
      for (let i = 0; i < waveCount; i++) {
        const mode =
          opts.missileOriginMix <= 0.04
            ? "land"
            : opts.missileOriginMix >= 0.96
              ? "limb"
              : i % 3 === 2
                ? "limb"
                : "land";
        if (spawnSingleStrike(simTime, { ...opts, missileSalvo: MAX_STRIKE_SLOTS }, mode)) {
          for (let s = 0; s < MAX_STRIKE_SLOTS; s++) {
            if (activeSlots[s].active && activeSlots[s].ageSec === 0 && spawned > 0) {
              activeSlots[s].flightDur *= 0.98 + rand() * 0.04;
              break;
            }
          }
          spawned++;
        }
      }
      spawnCooldown = 1.6;
    },

    step(
      dt: number,
      simTime: number,
      opts: LunarEarthriseOptions,
      paused: boolean,
      glitchQuery?: GlitchHitQuery | null,
    ) {
      system.simTime = simTime;
      const rate = opts.missileRate ?? DEFAULTS.missileRate;
      const arcScale = Math.max(0.35, opts.missileArc ?? DEFAULTS.missileArc);
      const rotSpeed = opts.rotationSpeed ?? DEFAULTS.rotationSpeed;
      const canIntercept =
        Boolean(glitchQuery) &&
        !paused &&
        (opts.cursorGlitch ?? 1.0) > 0.01 &&
        (opts.cursorClickPulse ?? 1.0) > 0.01;
      const qAspect = glitchQuery ? Math.max(0.25, glitchQuery.aspect) : 16 / 9;
      const qFitScale = clamp(qAspect / 1.45, 0.68, 1.0);
      const qEarthCenterY =
        0.755 + (0.856 - 0.755) * ((qFitScale - 0.68) / 0.32) + (opts.earthOffsetY ?? DEFAULTS.earthOffsetY);
      const qEarthR = 0.588 * (opts.earthScale ?? DEFAULTS.earthScale) * qFitScale;
      const qParU = (glitchQuery?.parallaxX ?? 0) * 0.008;
      const qParV = (glitchQuery?.parallaxY ?? 0) * 0.005;

      // Weather & cool the 16 analytical native-DPI craters smoothly (~0.06s cadence -> 0.002ms CPU!)
      if (!paused && hasLiveScars) {
        scarSyncAccum += dt;
        if (scarSyncAccum >= 0.06) {
          const stepSec = scarSyncAccum;
          scarSyncAccum = 0;
          const scorchMul = Math.exp(-stepSec / 85.0);
          const ashMul = Math.exp(-stepSec / 34.0);
          const emberMul = Math.exp(-stepSec / 9.5);
          for (let i = 0; i < SCAR_MAX_CRATERS; i++) {
            const c = craters[i];
            if (!c.active) continue;
            c.ageSec += stepSec;
            c.scorch *= scorchMul;
            c.ash *= ashMul;
            c.ember *= emberMul;
          }
          packCraterTexture();
        }
      }

      if (!paused && rate > 0.01) {
        spawnCooldown -= dt;
        if (spawnCooldown <= 0) {
          spawnSingleStrike(simTime, opts);
          const salvoTarget = Math.max(1, opts.missileSalvo || 3);
          const spinCadenceBoost = 1.0 + Math.max(0, rotSpeed - 0.5) * 0.35;
          const baseGap = (3.4 / (Math.max(0.2, rate) * spinCadenceBoost)) / Math.sqrt(salvoTarget * 0.55);
          spawnCooldown = clamp(baseGap * (0.68 + rand() * 0.64), 0.38, 7.0);
        }
      }

      const baseRot = simTime * 0.024;
      const cosNeg = Math.cos(-baseRot);
      const sinNeg = Math.sin(-baseRot);
      let anyActive = false;

      for (let u = 0; u < MAX_SHADER_LIGHT_SLOTS; u++) {
        const uSlot = uniformSlots[u];
        uSlot.bVec[0] = 2.0;
        uSlot.bVec[1] = 2.0;
        uSlot.bVec[2] = -2.0;
        uSlot.bVec[3] = -2.0;
        uSlot.pVec[0] = 0;
        uSlot.pVec[1] = 0;
        uSlot.pVec[2] = 0;
        uSlot.pVec[3] = 0;
      }
      let shaderIdx = 0;

      for (let i = 0; i < MAX_STRIKE_SLOTS; i++) {
        const slot = activeSlots[i];
        const tel = telemetrySlots[i];

        if (!slot.active) {
          tel.active = false;
          continue;
        }

        if (!paused) {
          slot.ageSec += dt;
          slot.totalAgeSec += dt;
          if (slot.phase === "flight") {
            if (slot.glitchInfected) {
              // Keep malfunctioning missile airborne until its delayed cyber-detonation fuse expires!
              slot.ageSec = Math.min(slot.ageSec, slot.flightDur * 0.96);
              slot.glitchInfectAge += dt;
            } else if (slot.ageSec >= slot.flightDur) {
              slot.phase = "impact";
              slot.interceptedInAir = false;
              slot.interceptCurveU = 1.0;
              slot.ageSec = 0;
            }
          } else if (slot.phase === "impact") {
            // Stamp crater AFTER the ~0.24s touchdown confirmation pause ONLY for true ground impacts!
            if (!slot.interceptedInAir && slot.leavesScar && !slot.scarStamped && slot.ageSec >= 0.24) {
              slot.scarStamped = true;
              stampLandScar(slot.ex, slot.ey, slot.ez, slot.yieldScale * (opts.missileImpact ?? 1.15));
            }
            if (slot.ageSec >= slot.impactDur) {
              slot.active = false;
              tel.active = false;
              continue;
            }
          }
        }

        anyActive = true;
        bodyToWorld(slot.sx, slot.sy, slot.sz, cosNeg, sinNeg, tmpS);
        bodyToWorld(slot.ex, slot.ey, slot.ez, cosNeg, sinNeg, tmpE);

        const orbitAlt = clamp(slot.orbitBase * arcScale, 0.015, 0.095);
        if (Math.abs(slot.cachedArcAlt - orbitAlt) > 1e-4) {
          slot.cachedArcAlt = orbitAlt;
          slot.uPierceUp = solveCloudCrossingU(orbitAlt, true);
          slot.uPierceDown = solveCloudCrossingU(orbitAlt, false);
          buildVisualArcLut(tmpS, tmpE, slot.omega, orbitAlt, slot.visibleLaunch, slot.arcLut);
        }

        let uCurve = slot.interceptedInAir ? slot.interceptCurveU : 1.0;
        if (slot.phase === "flight") {
          const tau = clamp(slot.ageSec / slot.flightDur, 0, 1);
          const sArc = evalSmoothFlightArcProgress(tau, slot.visibleLaunch);
          uCurve = invertArcLut(sArc, slot.arcLut);
          if (slot.visibleLaunch && slot.pierceUpStartSec < 0 && uCurve >= slot.uPierceUp) {
            slot.pierceUpStartSec = slot.totalAgeSec;
          }
          if (slot.pierceDownStartSec < 0 && uCurve >= slot.uPierceDown) {
            slot.pierceDownStartSec = slot.totalAgeSec;
          }
          slot.prevCurveU = uCurve;

          // 1. Check if an uninfected in-flight missile is caught inside a Left-Click Cyber-Glitch Burst:
          //    Instead of exploding immediately (which gets hidden behind the click burst!), infect it with
          //    a ~0.85s delayed cyber-malfunction fuse so it flies out while glitching beside its hull, then explodes!
          if (!slot.glitchInfected && canIntercept && glitchQuery && uCurve > 0.008 && uCurve < 0.985) {
            evalLayeredOrbitPoint(tmpS, tmpE, slot.omega, orbitAlt, slot.visibleLaunch, uCurve, tmpCand);
            if (tmpCand[2] > 0.0) {
              const uHeadUV = 0.505 + (tmpCand[0] * qEarthR) / qAspect - qParU;
              const vHeadUV = qEarthCenterY + tmpCand[1] * qEarthR - qParV;
              if (vHeadUV >= (opts.horizonHeight ?? DEFAULTS.horizonHeight) - 0.008) {
                const uTailSample = Math.max(0, uCurve - 0.022);
                evalLayeredOrbitPoint(
                  tmpS,
                  tmpE,
                  slot.omega,
                  orbitAlt,
                  slot.visibleLaunch,
                  uTailSample,
                  tmpPierce,
                );
                const uTailUV = 0.505 + (tmpPierce[0] * qEarthR) / qAspect - qParU;
                const vTailUV = qEarthCenterY + tmpPierce[1] * qEarthR - qParV;
                const radOpt = opts.cursorRadius ?? DEFAULTS.cursorRadius;
                const hHead = glitchQuery.sampleClickGlitchHit(uHeadUV, vHeadUV, radOpt);
                const hMid = glitchQuery.sampleClickGlitchHit(
                  0.5 * (uHeadUV + uTailUV),
                  0.5 * (vHeadUV + vTailUV),
                  radOpt,
                );
                const hTail = glitchQuery.sampleClickGlitchHit(uTailUV, vTailUV, radOpt) * 0.92;
                const hitPeak = Math.max(hHead, hMid, hTail) * Math.min(1.5, opts.cursorGlitch ?? 1.0);
                if (hitPeak >= 0.20) {
                  slot.glitchInfected = true;
                  slot.glitchInfectAge = 0;
                  slot.glitchDetonateDelay = 0.82 + rand() * 0.20;
                  slot.nextGlitchSpasmAge = 0.12;
                  slot.leavesScar = false;
                }
              }
            }
          }

          // 2. Advance infected missile malfunction spasms & trigger delayed mid-air detonation in clear sky!
          if (slot.glitchInfected && !paused) {
            evalLayeredOrbitPoint(tmpS, tmpE, slot.omega, orbitAlt, slot.visibleLaunch, uCurve, tmpCand);
            if (tmpCand[2] > 0.0 && slot.glitchInfectAge >= slot.nextGlitchSpasmAge) {
              const prog = clamp(slot.glitchInfectAge / slot.glitchDetonateDelay, 0, 1);
              const uHeadUV = 0.505 + (tmpCand[0] * qEarthR) / qAspect - qParU;
              const vHeadUV = qEarthCenterY + tmpCand[1] * qEarthR - qParV;
              const offU = (rand() - 0.5) * 0.018;
              const offV = (rand() - 0.5) * 0.012;
              glitchQuery?.stampMissileGlitch?.(
                uHeadUV + offU,
                vHeadUV + offV,
                0.85 + 0.15 * prog,
                0.38 + 0.14 * prog,
              );
              slot.nextGlitchSpasmAge += Math.max(0.085, 0.175 - 0.08 * prog);
            }

            if (slot.glitchInfectAge >= slot.glitchDetonateDelay) {
              slot.phase = "impact";
              slot.interceptedInAir = true;
              slot.interceptCurveU = uCurve;
              slot.leavesScar = false;
              slot.seed = rand();
              slot.yieldScale = 0.68 + rand() * 0.82;
              slot.ageSec = 0;
              slot.impactDur = 1.95 + rand() * 1.35;
            }
          }
        }

        tel.active = true;
        tel.id = slot.id;
        tel.seed = slot.seed;
        tel.phase = slot.phase;
        tel.glitchInfected = slot.phase === "flight" && slot.glitchInfected;
        tel.glitchProg =
          slot.phase === "flight" && slot.glitchInfected
            ? clamp(slot.glitchInfectAge / Math.max(0.1, slot.glitchDetonateDelay), 0, 1)
            : 0;
        tel.interceptedInAir = slot.interceptedInAir;
        tel.interceptU = slot.interceptCurveU;
        tel.visibleLaunch = slot.visibleLaunch;
        tel.ageSec = slot.ageSec;
        tel.totalAgeSec = slot.totalAgeSec;
        tel.flightDur = slot.flightDur;
        tel.impactDur = slot.impactDur;
        tel.uPhase =
          slot.phase === "flight" ? uCurve : clamp(slot.ageSec / slot.impactDur, 0, 1);
        tel.sWorld[0] = tmpS[0];
        tel.sWorld[1] = tmpS[1];
        tel.sWorld[2] = tmpS[2];
        tel.eWorld[0] = tmpE[0];
        tel.eWorld[1] = tmpE[1];
        tel.eWorld[2] = tmpE[2];
        tel.omega = slot.omega;
        tel.orbitAlt = orbitAlt;
        tel.yieldScale = slot.yieldScale;

        if (slot.visibleLaunch) {
          const maxSmokeU = slot.uPierceUp * 1.10;
          const smokeCurU =
            slot.phase === "flight" ? uCurve : slot.interceptedInAir ? slot.interceptCurveU : 1.0;
          tel.boostSmokeMaxU = Math.min(maxSmokeU, smokeCurU);
          const sinceCutoff =
            slot.pierceUpStartSec >= 0 ? Math.max(0, slot.totalAgeSec - slot.pierceUpStartSec) : 0;
          tel.boostSmokeAlpha = clamp(1.0 - sinceCutoff / 2.0, 0, 1);
          tel.boostSmokeDrift = clamp(slot.totalAgeSec / 2.8, 0, 1);
        } else {
          tel.boostSmokeAlpha = 0;
          tel.boostSmokeMaxU = 0;
          tel.boostSmokeDrift = 0;
        }

        tel.cloudPierceUpProg = -1;
        tel.cloudPierceDownProg = -1;
        if (slot.visibleLaunch && slot.pierceUpStartSec >= 0) {
          const tUpSec = slot.totalAgeSec - slot.pierceUpStartSec;
          if (tUpSec >= 0 && tUpSec < 0.55) {
            tel.cloudPierceUpProg = tUpSec / 0.55;
            evalLayeredOrbitPoint(tmpS, tmpE, slot.omega, orbitAlt, true, slot.uPierceUp, tmpPierce);
            tel.cloudPierceUpWorld[0] = tmpPierce[0];
            tel.cloudPierceUpWorld[1] = tmpPierce[1];
            tel.cloudPierceUpWorld[2] = tmpPierce[2];
          }
        }
        if (slot.pierceDownStartSec >= 0) {
          const tDownSec = slot.totalAgeSec - slot.pierceDownStartSec;
          if (tDownSec >= 0 && tDownSec < 0.48) {
            tel.cloudPierceDownProg = tDownSec / 0.48;
            evalLayeredOrbitPoint(
              tmpS,
              tmpE,
              slot.omega,
              orbitAlt,
              slot.visibleLaunch,
              slot.uPierceDown,
              tmpPierce,
            );
            tel.cloudPierceDownWorld[0] = tmpPierce[0];
            tel.cloudPierceDownWorld[1] = tmpPierce[1];
            tel.cloudPierceDownWorld[2] = tmpPierce[2];
          }
        }

        let airSubFlash = 0.0;
        if (slot.phase === "flight") {
          const u = tel.uPhase;
          evalLayeredOrbitPoint(tmpS, tmpE, slot.omega, orbitAlt, slot.visibleLaunch, u, tmpCand);
          tel.localCloudCover = sampleCloudCoverWorld(
            tmpCand[0],
            tmpCand[1],
            tmpCand[2],
            baseRot,
            opts.cloudDensity,
          );
          tel.reentryHeating = smoothstep(0.66, 0.94, u);
        } else if (slot.interceptedInAir) {
          const airKin = evalLayeredOrbitPoint(
            tmpS,
            tmpE,
            slot.omega,
            orbitAlt,
            slot.visibleLaunch,
            slot.interceptCurveU,
            tmpCand,
          );
          tel.localCloudCover = sampleCloudCoverWorld(
            tmpCand[0],
            tmpCand[1],
            tmpCand[2],
            baseRot,
            opts.cloudDensity,
          );
          tel.reentryHeating = 0;
          if (slot.ageSec < 0.65 && tmpCand[2] > 0.04) {
            const fNorm = slot.ageSec / 0.65;
            airSubFlash =
              Math.pow(1.0 - fNorm, 1.80) * Math.exp(-airKin.alt * 15.0) * 2.25 * slot.yieldScale;
          }
        } else {
          tel.localCloudCover = sampleCloudCoverWorld(
            tmpE[0],
            tmpE[1],
            tmpE[2],
            baseRot,
            opts.cloudDensity,
          );
          tel.reentryHeating = 0;
        }

        let boostFlash = 0.0;
        let impactProg = 0.0;
        if (slot.phase === "flight") {
          if (slot.visibleLaunch && slot.ageSec < 0.55) {
            const bNorm = slot.ageSec / 0.55;
            boostFlash = Math.sin(Math.min(1, bNorm * 3.5) * PI * 0.5) * Math.pow(1 - bNorm, 1.7) * 0.75;
          }
        } else if (slot.interceptedInAir) {
          boostFlash = airSubFlash;
          impactProg = 0.0;
        } else {
          impactProg = clamp(slot.ageSec / slot.impactDur, 0.0005, 1.0);
        }

        if ((boostFlash > 0.005 || impactProg > 0.0) && shaderIdx < MAX_SHADER_LIGHT_SLOTS) {
          const uSlot = uniformSlots[shaderIdx++];
          if (slot.interceptedInAir) {
            const cLen = Math.hypot(tmpCand[0], tmpCand[1], tmpCand[2]) || 1;
            const nx = tmpCand[0] / cLen;
            const ny = tmpCand[1] / cLen;
            const nz = tmpCand[2] / cLen;
            uSlot.sVec[0] = nx;
            uSlot.sVec[1] = ny;
            uSlot.sVec[2] = nz;
            uSlot.sVec[3] = orbitAlt;
            uSlot.bVec[0] = nx - 0.068;
            uSlot.bVec[1] = ny - 0.068;
            uSlot.bVec[2] = nx + 0.068;
            uSlot.bVec[3] = ny + 0.068;
          } else {
            uSlot.sVec[0] = tmpS[0];
            uSlot.sVec[1] = tmpS[1];
            uSlot.sVec[2] = tmpS[2];
            uSlot.sVec[3] = orbitAlt;
          }

          uSlot.eVec[0] = tmpE[0];
          uSlot.eVec[1] = tmpE[1];
          uSlot.eVec[2] = tmpE[2];
          uSlot.eVec[3] = slot.yieldScale;

          // pVec: [phaseAgeSec, strikeSeed, boostFlash, impactProg]
          uSlot.pVec[0] = slot.ageSec;
          uSlot.pVec[1] = slot.seed;
          uSlot.pVec[2] = boostFlash;
          uSlot.pVec[3] = impactProg;

          if (!slot.interceptedInAir) {
            if (boostFlash > 0.005) {
              uSlot.bVec[0] = tmpS[0] - 0.035;
              uSlot.bVec[1] = tmpS[1] - 0.035;
              uSlot.bVec[2] = tmpS[0] + 0.035;
              uSlot.bVec[3] = tmpS[1] + 0.035;
            } else {
              const pad = Math.max(0.045, 0.065 * (opts.missileImpact ?? 1.15));
              uSlot.bVec[0] = tmpE[0] - pad;
              uSlot.bVec[1] = tmpE[1] - pad;
              uSlot.bVec[2] = tmpE[0] + pad;
              uSlot.bVec[3] = tmpE[1] + pad;
            }
          }
        }
      }

      system.hasActiveStrikes = anyActive;
    },
  };

  return system;
}
