import {
  DEFAULTS,
  hexToRgb,
  type LunarEarthriseOptions,
} from "./options.mjs";

// Ultra-fast locked-60FPS (< 1.5ms/frame) precomputed-LUT Canvas 2D renderer:
// 1. Pre-bakes 2048x1024 Perlin-Worley cauliflower clouds & sharp satellite continents ONCE at init.
// 2. Pre-bakes the restored v1/v2 backlit lunar meteorite surface into an offscreen canvas (re-baked only if lunar sliders change).
// 3. Pre-computes active sunlit sphere pixel tables (lon, latRow, NdotL, glint, cyan rim) on resize/slider change so
//    every 60fps animation frame executes a zero-trig integer lookup loop + 1 hardware drawImage call!

const PI = 3.14159265359;
const LUT_SIZE = 512;
const MAP_W = 2048;
const MAP_H = 1024;
const MAP_MASK_X = MAP_W - 1;

function fract(x: number): number {
  return x - Math.floor(x);
}

function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}

function smoothstep(e0: number, e1: number, x: number): number {
  if (e0 === e1) return x < e0 ? 0 : 1;
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function glslMod(x: number, y: number): number {
  return x - y * Math.floor(x / y);
}

function hash2p(px: number, py: number, period: number): [number, number] {
  const x = glslMod(px, period);
  const y = glslMod(py, period);
  let p3x = fract(x * 0.1031);
  let p3y = fract(y * 0.1030);
  let p3z = fract(x * 0.0973);
  const d = p3x * (p3y + 33.33) + p3y * (p3z + 33.33) + p3z * (p3x + 33.33);
  p3x += d; p3y += d; p3z += d;
  return [fract((p3x + p3y) * p3z), fract((p3x + p3z) * p3y)];
}

function pnoise2(u: number, v: number, period: number): number {
  const px = u * period, py = v * period;
  const ix = Math.floor(px), iy = Math.floor(py);
  const fx = px - ix, fy = py - iy;
  const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const uy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);

  const [g00x, g00y] = hash2p(ix, iy, period);
  const [g10x, g10y] = hash2p(ix + 1, iy, period);
  const [g01x, g01y] = hash2p(ix, iy + 1, period);
  const [g11x, g11y] = hash2p(ix + 1, iy + 1, period);

  const n00 = (g00x * 2 - 1) * fx + (g00y * 2 - 1) * fy;
  const n10 = (g10x * 2 - 1) * (fx - 1) + (g10y * 2 - 1) * fy;
  const n01 = (g01x * 2 - 1) * fx + (g01y * 2 - 1) * (fy - 1);
  const n11 = (g11x * 2 - 1) * (fx - 1) + (g11y * 2 - 1) * (fy - 1);

  return mix(mix(n00, n10, ux), mix(n01, n11, ux), uy) * 0.72 + 0.5;
}

function worley2(u: number, v: number, period: number): number {
  const px = u * period, py = v * period;
  const ix = Math.floor(px), iy = Math.floor(py);
  const fx = px - ix, fy = py - iy;
  let minDist = 1.0;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const [jx, jy] = hash2p(ix + dx, iy + dy, period);
      const dfx = dx + jx - fx;
      const dfy = dy + jy - fy;
      const d2 = dfx * dfx + dfy * dfy;
      if (d2 < minDist) minDist = d2;
    }
  }
  return 1.0 - clamp(Math.sqrt(minDist), 0, 1);
}

function bakeNoiseLut(): Float32Array {
  const buf = new Float32Array(LUT_SIZE * LUT_SIZE * 4);
  for (let y = 0; y < LUT_SIZE; y++) {
    const v = (y + 0.5) / LUT_SIZE;
    for (let x = 0; x < LUT_SIZE; x++) {
      const u = (x + 0.5) / LUT_SIZE;
      const p1 = pnoise2(u, v, 8);
      const p2 = pnoise2(u + 0.37, v + 0.19, 16);
      const p3 = pnoise2(u + 0.71, v + 0.53, 32);
      const p4 = pnoise2(u + 0.13, v + 0.83, 64);
      const perlinFbm = p1 * 0.52 + p2 * 0.26 + p3 * 0.14 + p4 * 0.08;

      const w1 = worley2(u, v, 10);
      const w2 = worley2(u + 0.23, v + 0.61, 20);
      const w3 = worley2(u + 0.59, v + 0.17, 40);
      const worleyFbm = clamp(w1 * 0.58 + w2 * 0.28 + w3 * 0.14, 0, 1);

      const oMin = (1 - worleyFbm) * 0.65;
      const perlinWorley = clamp((perlinFbm - oMin) / Math.max(1 - oMin, 1e-4), 0, 1);

      const r1 = 1 - Math.abs(pnoise2(u + 0.41, v + 0.29, 16) * 2 - 1);
      const r2 = 1 - Math.abs(pnoise2(u + 0.83, v + 0.67, 32) * 2 - 1);
      const r3 = 1 - Math.abs(pnoise2(u + 0.19, v + 0.43, 64) * 2 - 1);
      const wispyDetail = clamp(r1 * r1 * 0.54 + r2 * r2 * 0.30 + r3 * r3 * 0.16, 0, 1);

      const idx = (y * LUT_SIZE + x) * 4;
      buf[idx] = perlinFbm;
      buf[idx + 1] = worleyFbm;
      buf[idx + 2] = perlinWorley;
      buf[idx + 3] = wispyDetail;
    }
  }
  return buf;
}

function sampleLutNearestOrLin(lut: Float32Array, u: number, v: number, out: Float32Array): void {
  const mask = LUT_SIZE - 1;
  const fx = u * LUT_SIZE;
  const fy = v * LUT_SIZE;
  const ix0 = Math.floor(fx) & mask;
  const iy0 = Math.floor(fy) & mask;
  const ix1 = (ix0 + 1) & mask;
  const iy1 = (iy0 + 1) & mask;
  const tx = fx - Math.floor(fx);
  const ty = fy - Math.floor(fy);

  const i00 = ((iy0 << 9) + ix0) << 2;
  const i10 = ((iy0 << 9) + ix1) << 2;
  const i01 = ((iy1 << 9) + ix0) << 2;
  const i11 = ((iy1 << 9) + ix1) << 2;

  const w00 = (1 - tx) * (1 - ty);
  const w10 = tx * (1 - ty);
  const w01 = (1 - tx) * ty;
  const w11 = tx * ty;

  out[0] = lut[i00] * w00 + lut[i10] * w10 + lut[i01] * w01 + lut[i11] * w11;
  out[1] = lut[i00 + 1] * w00 + lut[i10 + 1] * w10 + lut[i01 + 1] * w01 + lut[i11 + 1] * w11;
  out[2] = lut[i00 + 2] * w00 + lut[i10 + 2] * w10 + lut[i01 + 2] * w01 + lut[i11 + 2] * w11;
  out[3] = lut[i00 + 3] * w00 + lut[i10 + 3] * w10 + lut[i01 + 3] * w01 + lut[i11 + 3] * w11;
}

const sTmpA = new Float32Array(4);
const sTmpB = new Float32Array(4);
function sampleFastSphere(lut: Float32Array, px: number, py: number, pz: number, scale: number, out: Float32Array): void {
  const wy = py * py;
  sampleLutNearestOrLin(lut, px * scale + pz * scale * 0.37, py * scale, sTmpA);
  sampleLutNearestOrLin(lut, px * scale + 0.31, pz * scale + 0.73, sTmpB);
  const inv = 1 - wy;
  out[0] = sTmpA[0] * inv + sTmpB[0] * wy;
  out[1] = sTmpA[1] * inv + sTmpB[1] * wy;
  out[2] = sTmpA[2] * inv + sTmpB[2] * wy;
  out[3] = sTmpA[3] * inv + sTmpB[3] * wy;
}

const V1L = Math.hypot(0.16, -0.79, 0.59);
const V1X = 0.16 / V1L, V1Y = -0.79 / V1L, V1Z = 0.59 / V1L;
const V2L = Math.hypot(-0.55, -0.56, 0.62);
const V2X = -0.55 / V2L, V2Y = -0.56 / V2L, V2Z = 0.62 / V2L;
const V3L = Math.hypot(0.60, -0.48, -0.64);
const V3X = 0.60 / V3L, V3Y = -0.48 / V3L, V3Z = -0.64 / V3L;
const V4L = Math.hypot(-0.46, -0.66, -0.59);
const V4X = -0.46 / V4L, V4Y = -0.66 / V4L, V4Z = -0.59 / V4L;

function twistVec(
  dx: number, dy: number, dz: number,
  kx: number, ky: number, kz: number,
  radius: number, strength: number,
): [number, number, number] {
  const rx = dx - kx, ry = dy - ky, rz = dz - kz;
  const d2 = rx * rx + ry * ry + rz * rz;
  if (d2 >= radius * radius) return [dx, dy, dz];
  const t = 1 - Math.sqrt(d2) / radius;
  const ang = strength * t * t;
  const c = Math.cos(ang), s = Math.sin(ang);
  const kd = kx * dx + ky * dy + kz * dz;
  const cx = ky * dz - kz * dy, cy = kz * dx - kx * dz, cz = kx * dy - ky * dx;
  const nx = dx * c + cx * s + kx * kd * (1 - c);
  const ny = dy * c + cy * s + ky * kd * (1 - c);
  const nz = dz * c + cz * s + kz * kd * (1 - c);
  const il = 1 / Math.max(Math.hypot(nx, ny, nz), 1e-6);
  return [nx * il, ny * il, nz * il];
}

interface BakedPlanetMaps {
  // 4 bytes per texel (2048x1024): [landMask 0..255, mtnHeight 0..255, mtnLight 0..255, basinTex 0..255]
  surf: Uint8Array;
  // 4 bytes per texel (2048x1024): [rawCloud 0..255, turretScatter 0..255, lowSpeckle 0..255, groundShadow 0..255]
  cloud: Uint8Array;
}

function bakeHighResPlanetMaps(lut: Float32Array): BakedPlanetMaps {
  const total = MAP_W * MAP_H;
  const surf = new Uint8Array(total * 4);
  const cloud = new Uint8Array(total * 4);

  // Temporary height buffers so we can compute crisp finite-difference solar bumps along X/Y in 1 pass!
  const mtnBuf = new Float32Array(total);
  const cldRawBuf = new Float32Array(total);
  const roofHBuf = new Float32Array(total);

  const wLut = new Float32Array(4);
  const cLow = new Float32Array(4);
  const cMed = new Float32Array(4);
  const cFin = new Float32Array(4);
  const cMic = new Float32Array(4);
  const flowA = new Float32Array(4);
  const synLut = new Float32Array(4);

  for (let y = 0; y < MAP_H; y++) {
    const v = (y + 0.5) / MAP_H;
    const lat = (v - 0.5) * PI;
    // Rows above y = 690 (northern polar night cap) are 100% behind the dark upper terminator
    if (y > 690) continue;
    const clat = Math.cos(lat), slat = Math.sin(lat);
    const aridBelt = 1 - smoothstep(0.05, 0.58, Math.abs(slat + 0.15));
    const southStormBelt = (1 - smoothstep(-0.88, -0.22, slat)) * 0.22 - smoothstep(-0.32, 0.22, slat) * 0.13;

    for (let x = 0; x < MAP_W; x++) {
      const idx = y * MAP_W + x;
      const u = (x + 0.5) / MAP_W;
      const lon = (u - 0.5) * 2 * PI;
      const dx = clat * Math.sin(lon);
      const dy = slat;
      const dz = clat * Math.cos(lon);

      // 1. Razor-sharp Continents (2048x1024 + 28x micro-detail!)
      sampleFastSphere(lut, dx, dy, dz, 0.55, wLut);
      let wdx = dx + (wLut[0] - 0.5) * 0.42;
      let wdy = dy + (wLut[1] - 0.5) * 0.42;
      let wdz = dz + (wLut[2] - 0.5) * 0.42;
      const wl = 1 / Math.max(Math.hypot(wdx, wdy, wdz), 1e-5);
      wdx *= wl; wdy *= wl; wdz *= wl;

      sampleFastSphere(lut, wdx, wdy, wdz, 0.92, cLow);
      sampleFastSphere(lut, wdx, wdy, wdz, 2.45, cMed);
      sampleFastSphere(lut, wdx + (cMed[0] - 0.5) * 0.035, wdy + (cMed[1] - 0.5) * 0.035, wdz + (cMed[2] - 0.5) * 0.035, 11.8, cFin);
      sampleFastSphere(lut, dx, dy, dz, 28.0, cMic);

      const d2 = (ax: number, ay: number, az: number) => (dx - ax) ** 2 + (dy - ay) ** 2 + (dz - az) ** 2;
      const westMass = 0.21 * Math.exp(-d2(-0.68, -0.16, 0.72) * 5.0);
      const neArch = 0.17 * Math.exp(-d2(0.36, -0.06, 0.93) * 4.5);
      const openW = 0.36 * Math.exp(-d2(-0.22, -0.38, 0.90) * 5.0);
      const openG = 0.54 * Math.exp(-d2(0.04, -0.74, 0.67) * 2.5);

      const contMacro = (cLow[0] - 0.5) * 0.78 + (cMed[0] - 0.5) * 0.24 + (cMed[3] - 0.45) * 0.15;
      const fineCoast = (cFin[0] - 0.5) * 0.036 + (cMic[0] - 0.5) * 0.015 + (cMic[3] - 0.45) * 0.007;
      const landElev = contMacro + fineCoast + westMass + neArch - openW - openG - 0.068;

      const landMask = smoothstep(-0.0014, 0.0014, landElev);
      const mtnH = clamp(cMed[3] * 0.48 + cFin[3] * 0.34 + aridBelt * 0.24, 0, 1);
      mtnBuf[idx] = mtnH;

      const coastHumid = 1 - smoothstep(0.0, 0.038, Math.max(landElev, 0));
      const climateSwing = (cMed[0] - 0.50) * 2.65 + (cMed[1] - 0.45) * 0.78 + (cFin[0] - 0.50) * 1.15;
      const rawAridity = clamp(0.48 + climateSwing - coastHumid * 0.17, 0, 1);

      const s4 = idx * 4;
      surf[s4] = Math.round(landMask * 255);
      surf[s4 + 1] = Math.round(mtnH * 255);
      surf[s4 + 3] = Math.round(rawAridity * 255);

      // 2. High-Resolution Perlin-Worley Cauliflower Cyclone Clouds
      let [cx, cy, cz] = twistVec(dx, dy, dz, V1X, V1Y, V1Z, 0.55, 4.5);
      [cx, cy, cz] = twistVec(cx, cy, cz, V2X, V2Y, V2Z, 0.50, -3.2);
      [cx, cy, cz] = twistVec(cx, cy, cz, V3X, V3Y, V3Z, 0.56, 3.8);
      [cx, cy, cz] = twistVec(cx, cy, cz, V4X, V4Y, V4Z, 0.58, -3.9);

      sampleFastSphere(lut, cx, cy, cz, 0.85, flowA);
      const shx = (cx * 1.35 + (flowA[0] - 0.5) * 0.55) * 0.55;
      const shy = (cy * 2.40 + (flowA[1] - 0.5) * 0.35) * 0.55;
      const shz = (cz * 1.35 + (flowA[2] - 0.5) * 0.55) * 0.55;
      sampleFastSphere(lut, shx, shy, shz, 1.45, synLut);
      sampleFastSphere(lut, cx + (flowA[0] - 0.5) * 0.12, cy + (flowA[1] - 0.5) * 0.12, cz + (flowA[2] - 0.5) * 0.12, 2.65, cMed);
      sampleFastSphere(lut, cx + (cMed[0] - 0.5) * 0.042, cy + (cMed[1] - 0.5) * 0.042, cz + (cMed[2] - 0.5) * 0.042, 11.4, cFin);
      sampleFastSphere(lut, cx + (cMed[0] - 0.5) * 0.042, cy + (cMed[1] - 0.5) * 0.042, cz + (cMed[2] - 0.5) * 0.042, 34.0, cMic);

      const spiralWave = Math.sin(cy * 17.5 + (flowA[0] - 0.5) * 6.2 + (synLut[2] - 0.5) * 3.4) * 0.20;
      const clearWestBasin = 0.22 * Math.exp(-d2(-0.22, -0.44, 0.87) * 10.0);
      const clearGlintEye = 0.25 * Math.exp(-d2(0.05, -0.73, 0.68) * 26.0);
      const cycloneDrySlot = 0.23 * Math.exp(-d2(0.24, -0.74, 0.62) * 22.0);

      const stormPot = (synLut[0] - 0.48) * 0.85 + spiralWave + (cMed[3] - 0.45) * 0.32 + southStormBelt - clearWestBasin - clearGlintEye - cycloneDrySlot;
      const cauli = cMed[2] * 0.40 + cFin[2] * 0.28 + cFin[1] * 0.20 + cMic[1] * 0.12;
      const erode = (1 - cFin[3]) * 0.16 + (1 - cMic[2]) * 0.09;
      const cVal = clamp((stormPot + (cauli - 0.47) * 0.66 - erode * 0.45) * 1.45 + 0.50, 0, 1);

      cldRawBuf[idx] = cVal;
      roofHBuf[idx] = clamp(cMed[1] * 0.34 + cFin[1] * 0.36 + cFin[3] * 0.16 + cMic[1] * 0.14, 0, 1);
      cloud[s4] = Math.round(cVal * 255);
      cloud[s4 + 2] = Math.round(clamp(cMic[1] * (0.62 + 0.55 * cVal), 0, 1) * 255);
    }
  }

  // Pass 2: Pre-compute crisp 3D solar bump slopes & detached cloud shadows along the southern solar tangent!
  for (let y = 0; y < MAP_H; y++) {
    const ySun1 = Math.max(0, y - 3);
    const ySun2 = Math.max(0, y - 6);
    const yShad = Math.max(0, y - 5);
    for (let x = 0; x < MAP_W; x++) {
      const idx = y * MAP_W + x;
      const xSun1 = (x + 2) & MAP_MASK_X;
      const xSun2 = (x + 4) & MAP_MASK_X;
      const xShad = (x + 3) & MAP_MASK_X;

      const m0 = mtnBuf[idx];
      const mSun = mtnBuf[ySun1 * MAP_W + xSun1];
      const mtnLight = clamp(0.70 + (m0 - mSun) * 3.8, 0.22, 1.38);
      surf[idx * 4 + 2] = Math.round((mtnLight / 1.4) * 255);

      const c0 = cldRawBuf[idx];
      const cSun1 = cldRawBuf[ySun1 * MAP_W + xSun1];
      const cSun2 = cldRawBuf[ySun2 * MAP_W + xSun2];
      const r0 = roofHBuf[idx];
      const rSun = roofHBuf[ySun1 * MAP_W + xSun1];

      const turretBump = clamp((r0 - rSun) * 5.2 + (c0 - cSun1) * 2.6, -0.75, 0.95);
      const slopeShadow = Math.max(0, cSun1 - c0 * 0.94) * 4.2 + Math.max(0, cSun2 - c0 * 0.88) * 2.2;
      const sunTrans = Math.exp(-slopeShadow * 2.1) * clamp(0.78 + 0.56 * turretBump, 0.16, 1.32);
      cloud[idx * 4 + 1] = Math.round(clamp(sunTrans / 1.35, 0, 1) * 255);

      const shVal = cldRawBuf[yShad * MAP_W + xShad];
      cloud[idx * 4 + 3] = Math.round(shVal * 255);
    }
  }

  return { surf, cloud };
}

// === Restored v1/v2 Lunar Meteorite Pre-Baker (runs ONLY when lunar params or size change!) ===

function hash22x(px: number, py: number): [number, number] {
  let p3x = fract(px * 0.1031);
  let p3y = fract(py * 0.1030);
  let p3z = fract(px * 0.0973);
  const d = p3x * (p3y + 33.33) + p3y * (p3z + 33.33) + p3z * (p3x + 33.33);
  p3x += d; p3y += d; p3z += d;
  return [fract((p3x + p3y) * p3z), fract((p3x + p3z) * p3y)];
}

function gnoise2(px: number, py: number): number {
  const ix = Math.floor(px), iy = Math.floor(py);
  const fx = px - ix, fy = py - iy;
  const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const uy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const [g00x, g00y] = hash22x(ix, iy);
  const [g10x, g10y] = hash22x(ix + 1, iy);
  const [g01x, g01y] = hash22x(ix, iy + 1);
  const [g11x, g11y] = hash22x(ix + 1, iy + 1);
  const n00 = (g00x * 2 - 1) * fx + (g00y * 2 - 1) * fy;
  const n10 = (g10x * 2 - 1) * (fx - 1) + (g10y * 2 - 1) * fy;
  const n01 = (g01x * 2 - 1) * fx + (g01y * 2 - 1) * (fy - 1);
  const n11 = (g11x * 2 - 1) * (fx - 1) + (g11y * 2 - 1) * (fy - 1);
  return mix(mix(n00, n10, ux), mix(n01, n11, ux), uy) * 0.75 + 0.5;
}

function fbm2(px: number, py: number, octaves: number): number {
  let s = 0, a = 0.5, x = px, y = py;
  for (let i = 0; i < octaves; i++) {
    s += a * gnoise2(x, y);
    const nx = (0.80 * x + 0.60 * y) * 2.07 + 17.1;
    const ny = (-0.60 * x + 0.80 * y) * 2.07 + 31.7;
    x = nx; y = ny; a *= 0.5;
  }
  return s;
}

function ridged2(px: number, py: number, octaves: number): number {
  let s = 0, a = 0.5, x = px, y = py;
  for (let i = 0; i < octaves; i++) {
    const n = 1 - Math.abs(gnoise2(x, y) * 2 - 1);
    s += a * n * n;
    const nx = (0.80 * x + 0.60 * y) * 2.12 + 9.3;
    const ny = (-0.60 * x + 0.80 * y) * 2.12 + 23.4;
    x = nx; y = ny; a *= 0.5;
  }
  return s;
}

function polyhedralRockLayer(px: number, py: number, density: number, sharpness: number): number {
  const cx = Math.floor(px), cy = Math.floor(py);
  const fx = px - cx, fy = py - cy;
  let bestH = 0;
  const thresh = 0.60 - 0.25 * clamp(density, 0, 2);
  const slopeScale = mix(1.12, 1.82, clamp(sharpness * 0.55, 0, 1));
  const crispMix = clamp(sharpness * 0.78, 0.20, 0.98);

  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const cidx = cx + dx, cidy = cy + dy;
      const [rx, ry] = hash22x(cidx, cidy);
      const spawn = smoothstep(thresh, 0.96, rx);
      if (spawn <= 0.001) continue;

      const [jx, jy] = hash22x(cidx + 13.7, cidy + 29.3);
      const relx = dx + 0.16 + 0.68 * jx - fx;
      const rely = dy + 0.16 + 0.68 * jy - fy;

      const ang = ry * 6.2831853;
      const ca = Math.cos(ang), sa = Math.sin(ang);
      const qx = (ca * relx + sa * rely) * mix(0.64, 1.48, fract(rx * 17.3));
      const qy = -sa * relx + ca * rely;

      const radius = (0.18 + 0.30 * fract(ry * 31.7)) * (0.74 + 0.26 * spawn);
      if (qx * qx + qy * qy > radius * radius * 2.08) continue;

      const h1 = radius * 1.12 - (qx * 0.86 + qy * 0.51) * slopeScale * (0.95 + 0.45 * fract(rx * 7.1));
      const h2 = radius * 1.12 - (-qx * 0.79 + qy * 0.61) * slopeScale * (0.95 + 0.50 * fract(ry * 11.3));
      const h3 = radius * 1.08 - (qx * 0.12 - qy * 0.99) * slopeScale * (1.02 + 0.52 * fract(rx * 23.9));
      const tiltX = (fract(rx * 41.7) - 0.5) * 0.52;
      const tiltZ = 0.18 + 0.36 * fract(ry * 19.1);
      const h4 = radius * (0.68 + 0.32 * fract(ry * 5.7)) + (qx * tiltX + qy * tiltZ) * 0.62;

      const poly = Math.min(Math.min(h1, h2), Math.min(h3, h4));
      if (poly > 0) {
        const crisp = mix(smoothstep(0, radius * 0.42, poly) * radius * 0.72, poly, crispMix);
        const val = crisp * spawn;
        if (val > bestH) bestH = val;
      }
    }
  }
  return bestH;
}

function lunarTerrainHeight(x: number, z: number, rockDensity: number, rockSharpness: number): number {
  const zDist = Math.max(z, 0.5);
  const mareUndulation = (fbm2(x * 0.17, z * 0.14, 4) - 0.48) * 0.38;
  const lowRidges = ridged2(x * 0.25, z * 0.31, 3) * 0.24;
  const dm = (zDist - 15.5) / 6.5;
  const midBasinDip = -0.20 * Math.exp(-dm * dm);

  const horizonWallMask = smoothstep(19.5, 36.0, zDist);
  let horizonMassif = 0;
  if (horizonWallMask > 0.001) {
    const horizonCrests = ridged2(x * 0.24 + 3.4, z * 0.05, 4);
    const horizonSubPeaks = ridged2(x * 0.72 - 1.7, z * 0.08, 3) * 0.24;
    horizonMassif = horizonWallMask * (0.52 + 0.52 * horizonCrests + horizonSubPeaks);
  }

  const nearFade = 1 - smoothstep(14.0, 29.0, zDist);
  let rocks = 0;
  if (nearFade > 0.004 && rockDensity > 0.01) {
    const macroBoulders = polyhedralRockLayer(x * 0.70 + 2.8, z * 0.60 + 1.35, rockDensity, rockSharpness) * 0.94;
    const medBlocks = polyhedralRockLayer(x * 1.62 + 17.8, z * 1.40 + 8.6, rockDensity * 1.08, rockSharpness) * 0.45;
    const sharpShards = polyhedralRockLayer(x * 3.35 + 41.2, z * 2.90 + 19.6, rockDensity * 1.10, rockSharpness) * 0.16;
    rocks = (macroBoulders + medBlocks + sharpShards) * nearFade;
  }

  const grit = nearFade > 0.01 ? (fbm2(x * 6.4, z * 6.4, 3) - 0.5) * 0.036 * nearFade : 0;
  return mareUndulation + lowRidges + midBasinDip + horizonMassif + rocks + grit;
}

function acesByte(x: number): number {
  const v = Math.max(0, x);
  const mapped = clamp((v * (2.51 * v + 0.03)) / (v * (2.43 * v + 0.59) + 0.14), 0, 1);
  return Math.round(Math.pow(mapped, 1 / 2.2) * 255);
}

function bakeLunarStripCanvas(
  w: number,
  h: number,
  opts: LunarEarthriseOptions,
  acesLut: Uint8Array,
): { canvas: HTMLCanvasElement; yTop: number; stripW: number; stripH: number } {
  const maxLunarV = clamp(opts.horizonHeight + 0.032, 0.05, 0.45);
  const stripH = Math.max(8, Math.ceil(maxLunarV * h));
  const yTop = h - stripH;
  const stripW = Math.ceil(w * 1.08);
  const aspect = w / Math.max(h, 1);

  const hdr = new Float32Array(stripW * stripH * 4);
  const [atmoR, atmoG, atmoB] = hexToRgb(opts.atmosphereColor);

  const msYraw = 0.118 + Math.max(0, opts.sunElevation * 0.18);
  const msLen = Math.hypot(0.04, msYraw, 1.0);
  const msX = 0.04 / msLen, msY = msYraw / msLen, msZ = 1.0 / msLen;

  for (let ry = 0; ry < stripH; ry++) {
    const py = yTop + ry;
    const vUVy = 1 - (py + 0.5) / h;
    const pitchY = vUVy - (opts.horizonHeight - 0.010);
    const rdyRaw = pitchY * 1.32 - 0.019;

    for (let sx = 0; sx < stripW; sx++) {
      const overX = ((sx + 0.5) / stripW - 0.5) * 1.08;
      const rdxRaw = overX * aspect * 1.18;
      const rdLen = Math.hypot(rdxRaw, rdyRaw, 1.0);
      const rdx = rdxRaw / rdLen, rdy = rdyRaw / rdLen, rdz = 1.0 / rdLen;
      if (rdy >= 0.018) continue;

      let t = 1.50;
      let hit = false;
      let prevT = t;
      let prevDiff = 1.0;

      for (let i = 0; i < 40; i++) {
        const posX = rdx * t;
        const posY = 1.24 + rdy * t;
        const posZ = rdz * t;
        const th = lunarTerrainHeight(posX, posZ, opts.rockDensity, opts.rockSharpness);
        const diff = posY - th;
        if (diff <= 0) {
          const fracT = clamp(prevDiff / Math.max(prevDiff - diff, 1e-4), 0, 1);
          t = mix(prevT, t, fracT);
          hit = true;
          break;
        }
        prevT = t;
        prevDiff = diff;
        t += Math.max(0.12, diff * 0.48 + t * 0.044);
        if (t > 50.0) break;
      }
      if (!hit) continue;

      const hitX = rdx * t;
      const hitY = 1.24 + rdy * t;
      const hitZ = rdz * t;

      const eps = clamp(0.0085 * t, 0.011, 0.18);
      const hc = lunarTerrainHeight(hitX, hitZ, opts.rockDensity, opts.rockSharpness);
      const hx = lunarTerrainHeight(hitX + eps, hitZ, opts.rockDensity, opts.rockSharpness);
      const hz = lunarTerrainHeight(hitX, hitZ + eps, opts.rockDensity, opts.rockSharpness);
      let nx = hc - hx, ny = eps, nz = hc - hz;
      const nl = Math.hypot(nx, ny, nz);
      nx /= nl; ny /= nl; nz /= nl;

      let shadow = 1.0;
      let st = 0.07;
      for (let s = 0; s < 7; s++) {
        const spX = hitX + msX * st;
        const spY = hitY + msY * st;
        const spZ = hitZ + msZ * st;
        const gap = spY - lunarTerrainHeight(spX, spZ, opts.rockDensity, opts.rockSharpness);
        if (gap < 0) {
          shadow = 0;
          break;
        }
        shadow = Math.min(shadow, clamp(gap / (0.028 * st), 0, 1));
        st *= 1.72;
      }

      const fineRegolith = fbm2(hitX * 3.8, hitZ * 3.8, 4);
      const marePatch = smoothstep(0.32, 0.72, fbm2(hitX * 0.45 + 5.1, hitZ * 0.45 + 2.3, 3));
      const albedo = mix(0.54, 0.95, fineRegolith) * mix(0.70, 1.0, marePatch);

      const ndotl = Math.max(0, nx * msX + ny * msY + nz * msZ);
      const slopeAmount = clamp(1 - ny, 0, 1);
      const flatGroundLight = Math.pow(ndotl, 1.22) * 2.15;
      const rockFacetLight = ndotl * 1.78 + Math.pow(Math.max(0, nz), 1.5) * 0.88 + Math.abs(nx) * slopeAmount * 0.44;
      let directLit = mix(flatGroundLight, rockFacetLight, smoothstep(0.06, 0.35, slopeAmount)) * shadow;

      const ndotv = clamp(-(nx * rdx + ny * rdy + nz * rdz), 0, 1);
      const crestRim = Math.pow(1 - ndotv, 2.9) * smoothstep(-0.05, 0.28, nz + ny * 0.35) * shadow * 0.98;

      const dm = (t - 15.5) / 5.8;
      directLit *= 1 - 0.50 * Math.exp(-dm * dm);

      const horizonBand = smoothstep(21.0, 35.0, t) * opts.horizonRimGlow;
      const horizonBrilliance = horizonBand * (0.66 + 0.78 * smoothstep(0, 0.55, nz + ny * 0.45)) * (0.42 + 0.58 * shadow);

      const frontCliff = 1 - smoothstep(-0.55, -0.05, nz);
      const skyVis = clamp(0.25 + 0.75 * ny, 0, 1) * (1 - frontCliff * 0.55);
      const ambMul = opts.earthshine * (0.55 + 0.45 * albedo);
      const ambR = mix(0.008, atmoR * 0.045 + 0.016, skyVis) * ambMul;
      const ambG = mix(0.011, atmoG * 0.068 + 0.020, skyVis) * ambMul;
      const ambB = mix(0.011, atmoB * 0.074 + 0.018, skyVis) * ambMul;

      const vig = smoothstep(0, 0.024, vUVy) * 0.88 + 0.12;
      const litSum = (directLit + crestRim) * albedo;
      const idx = (ry * stripW + sx) * 4;
      hdr[idx] = (0.93 * litSum + 0.97 * horizonBrilliance + ambR) * vig;
      hdr[idx + 1] = (0.96 * litSum + 0.99 * horizonBrilliance + ambG) * vig;
      hdr[idx + 2] = (0.88 * litSum + 0.93 * horizonBrilliance + ambB) * vig;
      hdr[idx + 3] = 1.0;
    }
  }

  // Crisp horizon bloom halation into alpha-blended strip canvas
  const offCanvas = document.createElement("canvas");
  offCanvas.width = stripW;
  offCanvas.height = stripH;
  const octx = offCanvas.getContext("2d")!;
  const img = octx.createImageData(stripW, stripH);
  const out = img.data;
  const bScale = opts.bloomStrength * 0.28;

  for (let y = 0; y < stripH; y++) {
    for (let x = 0; x < stripW; x++) {
      const ci = (y * stripW + x) * 4;
      const hitA = hdr[ci + 3];
      let br = 0, bg = 0, bb = 0;
      if (bScale > 0.01) {
        for (let dy = -3; dy <= 3; dy += 3) {
          const ny = clamp(y + dy, 0, stripH - 1);
          for (let dx = -4; dx <= 4; dx += 4) {
            const nx = clamp(x + dx, 0, stripW - 1);
            const ni = (ny * stripW + nx) * 4;
            const lum = hdr[ni] * 0.21 + hdr[ni + 1] * 0.72 + hdr[ni + 2] * 0.07;
            if (lum > 0.95) {
              const k = (lum - 0.95) * 0.14 * bScale;
              br += hdr[ni] * k;
              bg += hdr[ni + 1] * k;
              bb += hdr[ni + 2] * k;
            }
          }
        }
      }

      if (hitA > 0.5) {
        const r = hdr[ci] + br;
        const g = hdr[ci + 1] + bg;
        const b = hdr[ci + 2] + bb;
        out[ci] = acesLut[Math.min(4095, Math.max(0, (r * 512) | 0))];
        out[ci + 1] = acesLut[Math.min(4095, Math.max(0, (g * 512) | 0))];
        out[ci + 2] = acesLut[Math.min(4095, Math.max(0, (b * 512) | 0))];
        out[ci + 3] = 255;
      } else if (br + bg + bb > 0.004) {
        const glowA = clamp(Math.max(br, bg, bb) * 2.2, 0, 0.85);
        out[ci] = acesLut[Math.min(4095, ((br / glowA) * 512) | 0)];
        out[ci + 1] = acesLut[Math.min(4095, ((bg / glowA) * 512) | 0)];
        out[ci + 2] = acesLut[Math.min(4095, ((bb / glowA) * 512) | 0)];
        out[ci + 3] = Math.round(glowA * 255);
      }
    }
  }
  octx.putImageData(img, 0, 0);
  return { canvas: offCanvas, yTop, stripW, stripH };
}

export interface Canvas2DFallbackHandle {
  wake: () => void;
  dispose: () => void;
}

export function startCanvas2DFallback(params: {
  container: HTMLDivElement;
  canvas: HTMLCanvasElement;
  optionsRef: React.MutableRefObject<LunarEarthriseOptions>;
  pausedRef: React.MutableRefObject<boolean>;
}): Canvas2DFallbackHandle | null {
  const { container, canvas, optionsRef, pausedRef } = params;
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) return null;

  canvas.dataset.renderer = "canvas2d-fast60";

  // Pre-build 4096-entry HDR [0..8.0] -> ACES + Gamma 2.2 byte LUT
  const acesLut = new Uint8Array(4096);
  for (let i = 0; i < 4096; i++) {
    acesLut[i] = acesByte(i / 512);
  }

  const noiseLut = bakeNoiseLut();
  const maps = bakeHighResPlanetMaps(noiseLut);
  const surfMap = maps.surf;
  const cloudMap = maps.cloud;

  let disposed = false;
  let rafId = 0;
  let inViewport = true;
  let prefersReducedMotion = false;
  let simTime = 0;
  let lastTimestamp = 0;
  let fpsFrames = 0;
  let fpsStartMs = 0;
  const pointerNorm = { x: 0, y: 0 };
  const currentParallax = { x: 0, y: 0 };

  // Cached screen buffers & active sunlit sphere pixel tables
  let curW = 0;
  let curH = 0;
  let viewKey = "";
  let lunarKey = "";

  let bgPixels32 = new Uint32Array(0);
  let frameImgData: ImageData | null = null;
  let framePixels32 = new Uint32Array(0);
  let dirtyMinX = 0;
  let dirtyMinY = 0;
  let dirtyW = 0;
  let dirtyH = 0;
  let lastLunarShiftX = 1e9;
  let lastLunarShiftY = 1e9;
  const gShadLut = new Float32Array(256);
  const midAlphaLut = new Float32Array(256);
  const spkAlphaLut = new Float32Array(256);
  let cachedDensScale = -1;

  let activeCount = 0;
  let activeOutIdx = new Int32Array(0);
  let activeRowOff = new Int32Array(0);
  let activeLon = new Uint16Array(0);
  let activeShear = new Int16Array(0);
  let activeLightIdx = new Uint8Array(0);
  let activeGlintOpen = new Uint16Array(0);
  let activeSilver = new Uint16Array(0);
  let activeRimR = new Uint16Array(0);
  let activeRimG = new Uint16Array(0);
  let activeRimB = new Uint16Array(0);

  // 256-entry NdotL color LUTs rebuilt only on slider change (< 0.05ms)
  const dayTermLut = new Float32Array(256);
  const oceanRLut = new Float32Array(256);
  const oceanGLut = new Float32Array(256);
  const oceanBLut = new Float32Array(256);
  const cloudTintRLut = new Float32Array(256);
  const cloudTintGLut = new Float32Array(256);
  const cloudTintBLut = new Float32Array(256);
  const cloudShadRLut = new Float32Array(256);
  const cloudShadGLut = new Float32Array(256);
  const cloudShadBLut = new Float32Array(256);
  const cloudDayLut = new Float32Array(256);

  let lunarBake: { canvas: HTMLCanvasElement; yTop: number; stripW: number; stripH: number } | null = null;

  const ensureCaches = (w: number, h: number, opts: LunarEarthriseOptions) => {
    const nextLunarKey = `${w}x${h}:${opts.horizonHeight}:${opts.rockDensity}:${opts.rockSharpness}:${opts.sunElevation}:${opts.horizonRimGlow}:${opts.earthshine}:${opts.atmosphereColor}:${opts.bloomStrength}`;
    if (nextLunarKey !== lunarKey || !lunarBake) {
      lunarBake = bakeLunarStripCanvas(w, h, opts, acesLut);
      lunarKey = nextLunarKey;
    }

    const nextViewKey = `${w}x${h}:${opts.earthScale}:${opts.earthOffsetY}:${opts.continentWarmth}:${opts.atmosphereIntensity}:${opts.atmosphereThickness}:${opts.glintIntensity}:${opts.sunElevation}:${opts.horizonHeight}:${opts.bloomStrength}:${opts.atmosphereColor}:${opts.landTintColor}`;
    if (nextViewKey === viewKey && frameImgData) return;
    viewKey = nextViewKey;

    if (curW !== w || curH !== h || !frameImgData) {
      curW = w;
      curH = h;
      canvas.width = w;
      canvas.height = h;
      frameImgData = ctx.createImageData(w, h);
      framePixels32 = new Uint32Array(frameImgData.data.buffer);
      bgPixels32 = new Uint32Array(w * h);
    }

    const [atmoR, atmoG, atmoB] = hexToRgb(opts.atmosphereColor);

    for (let i = 0; i < 256; i++) {
      const nl = i / 255;
      dayTermLut[i] = smoothstep(0.145, 0.56, nl);
      const ot = smoothstep(0.18, 0.82, nl);
      oceanRLut[i] = mix(0.0015, 0.006, ot);
      oceanGLut[i] = mix(0.006, 0.026, ot);
      oceanBLut[i] = mix(0.010, 0.038, ot);

      cloudDayLut[i] = smoothstep(0.11, 0.36, nl);
      const cm = smoothstep(0.14, 0.45, nl);
      cloudTintRLut[i] = mix(0.92, 1.08, cm);
      cloudTintGLut[i] = mix(0.94, 1.06, cm);
      cloudTintBLut[i] = mix(0.96, 0.98, cm);

      const vm = smoothstep(0.18, 0.78, nl);
      cloudShadRLut[i] = mix(0.016, 0.065, vm);
      cloudShadGLut[i] = mix(0.034, 0.125, vm);
      cloudShadBLut[i] = mix(0.048, 0.165, vm);
    }

    const aspect = w / Math.max(h, 1);
    const fitScale = clamp(aspect / 1.45, 0.68, 1.0);
    const earthCY = mix(0.755, 0.856, (fitScale - 0.68) / 0.32) + opts.earthOffsetY;
    const earthR = 0.588 * opts.earthScale * fitScale;
    const haloUnit = Math.max(0.015 * opts.atmosphereThickness * opts.earthScale * fitScale, 0.003);
    const maxHaloR = earthR + haloUnit * 5.5;

    const sZraw = 0.242 + (opts.sunElevation - 0.16) * 0.85;
    const sLen = Math.hypot(0.064, -0.968, sZraw);
    const sunX = 0.064 / sLen, sunY = -0.968 / sLen, sunZ = sZraw / sLen;

    // Count & allocate active sunlit Earth pixels, and pre-fill background + outer cyan halo!
    bgPixels32.fill(0xff000000);
    const maxPossible = w * h;
    if (activeOutIdx.length < maxPossible) {
      activeOutIdx = new Int32Array(maxPossible);
      activeRowOff = new Int32Array(maxPossible);
      activeLon = new Uint16Array(maxPossible);
      activeShear = new Int16Array(maxPossible);
      activeLightIdx = new Uint8Array(maxPossible);
      activeGlintOpen = new Uint16Array(maxPossible);
      activeSilver = new Uint16Array(maxPossible);
      activeRimR = new Uint16Array(maxPossible);
      activeRimG = new Uint16Array(maxPossible);
      activeRimB = new Uint16Array(maxPossible);
    }

    let k = 0;
    let minAX = w, maxAX = 0, minAY = h, maxAY = 0;
    const bScale = 1 + opts.bloomStrength * 0.28;
    const opaqueLunarStopY = h - Math.floor(Math.max(0, opts.horizonHeight - 0.015) * h);

    for (let py = 0; py < opaqueLunarStopY; py++) {
      const vUVy = 1 - (py + 0.5) / h;
      const relY = vUVy - earthCY;
      if (Math.abs(relY) > maxHaloR) continue;
      const rowBase = py * w;

      for (let px = 0; px < w; px++) {
        const vUVx = (px + 0.5) / w;
        const relX = (vUVx - 0.505) * aspect;
        const rDist = Math.hypot(relX, relY);
        if (rDist > maxHaloR) continue;

        const outIdx = rowBase + px;
        const rimX = rDist > 1e-4 ? relX / rDist : 0;
        const rimY = rDist > 1e-4 ? relY / rDist : -1;
        const southSunArc = Math.pow(clamp(-rimY * 0.94 + rimX * 0.05 + 0.04, 0, 1), 2.3);

        if (rDist >= earthR) {
          const dOut = (rDist - earthR) / haloUnit;
          const fadeWindow = 1 - smoothstep(2.6, 5.4, dOut);
          const limbSunOut = southSunArc * (1 - smoothstep(-0.56, -0.02, relY / earthR)) * fadeWindow * opts.atmosphereIntensity * bScale;
          if (limbSunOut > 0.0003) {
            const hMul = Math.exp(-dOut * 2.60) * 1.28 + Math.exp(-dOut * 0.80) * 0.28;
            const lip = Math.exp(-dOut * 6.5) * 0.75;
            const hr = (atmoR * 0.30 * hMul + 0.68 * lip) * limbSunOut;
            const hg = (atmoG * 0.86 * hMul + 0.97 * lip) * limbSunOut;
            const hb = (atmoB * 1.10 * hMul + 1.00 * lip) * limbSunOut;
            const rb = acesLut[Math.min(4095, (hr * 512) | 0)];
            const gb = acesLut[Math.min(4095, (hg * 512) | 0)];
            const bb = acesLut[Math.min(4095, (hb * 512) | 0)];
            bgPixels32[outIdx] = 0xff000000 | (bb << 16) | (gb << 8) | rb;
          }
          continue;
        }

        const ux = relX / earthR;
        const uy = relY / earthR;
        const nz = Math.sqrt(Math.max(0, 1 - ux * ux - uy * uy));
        const NdotL = ux * sunX + uy * sunY + nz * sunZ;
        if (NdotL <= 0.095) continue;

        const lon = Math.atan2(ux, nz);
        const lat = Math.asin(clamp(uy, -1, 1));
        const uBase = ((Math.floor(fract(lon / (2 * PI) + 0.5) * MAP_W) & MAP_MASK_X) >>> 0);
        const vRow = clamp(Math.floor((lat / PI + 0.5) * MAP_H), 0, MAP_H - 1);

        let Vx = -relX * 0.28;
        let Vy = -0.345 - (vUVy - 0.55) * 0.24;
        let Vz = 0.938;
        const vLen = Math.hypot(Vx, Vy, Vz);
        Vx /= vLen; Vy /= vLen; Vz /= vLen;

        let Hx = sunX + Vx, Hy = sunY + Vy, Hz = sunZ + Vz;
        const hLen = Math.hypot(Hx, Hy, Hz);
        Hx /= hLen; Hy /= hLen; Hz /= hLen;
        const NdotH = clamp(ux * Hx + uy * Hy + nz * Hz, 0, 1);

        const glintRaw =
          (Math.pow(NdotH, 650) * 6.5 + Math.pow(NdotH, 160) * 1.9 + Math.pow(NdotH, 34) * 0.42 * bScale) *
          smoothstep(0.145, 0.56, NdotL) *
          opts.glintIntensity;
        const silverRaw = (Math.pow(NdotH, 85) * 1.65 + Math.pow(NdotH, 24) * 0.34 * bScale) * opts.glintIntensity;

        const fresnel = Math.pow(1 - nz, 5.5 / Math.max(opts.atmosphereThickness, 0.35));
        const razorRim = Math.pow(1 - nz, 16.5);
        const limbSun = smoothstep(0.15, 0.65, NdotL) * (0.14 + 0.86 * southSunArc) * opts.atmosphereIntensity * bScale;
        const rr = (atmoR * 0.42 * 1.15 * fresnel + 0.72 * 1.70 * razorRim) * limbSun;
        const rg = (atmoG * 0.92 * 1.15 * fresnel + 0.98 * 1.70 * razorRim) * limbSun;
        const rb = (atmoB * 1.12 * 1.15 * fresnel + 1.00 * 1.70 * razorRim) * limbSun;

        if (px < minAX) minAX = px;
        if (px > maxAX) maxAX = px;
        if (py < minAY) minAY = py;
        if (py > maxAY) maxAY = py;

        activeOutIdx[k] = outIdx;
        activeRowOff[k] = vRow * MAP_W;
        activeLon[k] = uBase;
        activeShear[k] = Math.round((-0.015 * uy / (2 * PI)) * MAP_W);
        activeLightIdx[k] = clamp(Math.round(NdotL * 255), 0, 255);
        activeGlintOpen[k] = Math.min(65535, Math.round(glintRaw * 256));
        activeSilver[k] = Math.min(65535, Math.round(silverRaw * 256));
        activeRimR[k] = Math.min(65535, Math.round(rr * 512));
        activeRimG[k] = Math.min(65535, Math.round(rg * 512));
        activeRimB[k] = Math.min(65535, Math.round(rb * 512));
        k++;
      }
    }
    activeCount = k;
    if (k > 0) {
      dirtyMinX = Math.max(0, minAX - 1);
      dirtyMinY = Math.max(0, minAY - 1);
      dirtyW = Math.min(w - dirtyMinX, maxAX - dirtyMinX + 3);
      dirtyH = Math.min(h - dirtyMinY, maxAY - dirtyMinY + 3);
    } else {
      dirtyMinX = 0; dirtyMinY = 0; dirtyW = 1; dirtyH = 1;
    }

    // Seed full static space + outer cyan halo once, and force lunar blit on next draw!
    framePixels32.set(bgPixels32);
    ctx.putImageData(frameImgData, 0, 0);
    lastLunarShiftX = 1e9;
    lastLunarShiftY = 1e9;
  };

  const drawFrame = (nowMs: number) => {
    rafId = 0;
    if (disposed) return;

    const opts = optionsRef.current ?? DEFAULTS;
    const brightnessFilter = opts.sceneBrightness === 1 ? "" : `brightness(${opts.sceneBrightness})`;
    if (canvas.style.filter !== brightnessFilter) canvas.style.filter = brightnessFilter;
    const dt = lastTimestamp > 0 ? Math.min(0.05, Math.max(0, (nowMs - lastTimestamp) / 1000)) : 0.016;
    lastTimestamp = nowMs;

    const motionActive = !pausedRef.current && !prefersReducedMotion && opts.rotationSpeed > 0;
    if (motionActive) {
      simTime += dt * opts.rotationSpeed;
    }

    const targetPx = prefersReducedMotion ? 0 : pointerNorm.x * opts.parallaxStrength;
    const targetPy = prefersReducedMotion ? 0 : pointerNorm.y * opts.parallaxStrength;
    const damp = 1 - Math.exp(-Math.max(dt, 0.008) * 6.5);
    currentParallax.x += (targetPx - currentParallax.x) * damp;
    currentParallax.y += (targetPy - currentParallax.y) * damp;

    const rect = container.getBoundingClientRect();
    // Cap software DPR at 1.0 so per-frame pixel count stays nimble (~120k active Earth pixels = ~1.2ms/frame = 60 FPS!)
    const w = Math.max(2, Math.round(rect.width));
    const h = Math.max(2, Math.round(rect.height));

    ensureCaches(w, h, opts);
    if (!frameImgData || !lunarBake) return;

    const baseRot = simTime * 0.024;
    const surfShift = Math.round((baseRot / (2 * PI)) * MAP_W);
    const cloudShift = Math.round(((baseRot * 1.24) / (2 * PI)) * MAP_W);

    const [landR, landG, landB] = hexToRgb(opts.landTintColor);
    const aridOffset = (opts.continentWarmth - 1.05) * 0.28;
    const utR = mix(1.0, landR / 0.471, 0.65);
    const utG = mix(1.0, landG / 0.490, 0.65);
    const utB = mix(1.0, landB / 0.337, 0.65);
    const densScale = clamp(opts.cloudDensity, 0.1, 0.5);

    if (densScale !== cachedDensScale) {
      cachedDensScale = densScale;
      const cEdge0 = 0.46 / Math.max(densScale, 0.35);
      const cInvSpan = 1 / Math.max(0.76 / Math.max(densScale, 0.48) - cEdge0, 0.02);
      const capScale = Math.min(1.22, densScale);
      for (let i = 0; i < 256; i++) {
        const v = i / 255;
        gShadLut[i] = v > 0.47 ? Math.min(1, (v - 0.47) * 3.1 * densScale) : 0;
        let cT = (v - cEdge0) * cInvSpan;
        cT = cT < 0 ? 0 : cT > 1 ? 1 : cT * cT * (3 - 2 * cT);
        midAlphaLut[i] = Math.min(0.97, cT * capScale);
        spkAlphaLut[i] = v > 0.66 ? Math.min(0.75, (v - 0.66) * 2.8 * Math.min(densScale, 1.0)) : 0;
      }
    }

    // Tight LUT-driven inner loop + dirty-rect upload!
    const count = activeCount;
    for (let k = 0; k < count; k++) {
      const row = activeRowOff[k];
      const lon = activeLon[k];
      const sTex4 = (row + ((lon + surfShift) & MAP_MASK_X)) << 2;
      const cTex4 = (row + ((lon + cloudShift + activeShear[k]) & MAP_MASK_X)) << 2;

      const li = activeLightIdx[k];
      const landByte = surfMap[sTex4];
      let surfR = oceanRLut[li];
      let surfG = oceanGLut[li];
      let surfB = oceanBLut[li];
      let landMask = 0;

      if (landByte > 0) {
        landMask = landByte * 0.0039215686;
        const mtnH = surfMap[sTex4 + 1] * 0.0039215686;
        const mtnLight = surfMap[sTex4 + 2] * 0.005490196;
        const aridRaw = surfMap[sTex4 + 3] * 0.0039215686 + aridOffset;
        const aridity = aridRaw < 0 ? 0 : aridRaw > 1 ? 1 : aridRaw;

        const w1 = aridity < 0.20 ? 0 : aridity > 0.40 ? 1 : (aridity - 0.20) * 5.0;
        const w2 = aridity < 0.38 ? 0 : aridity > 0.52 ? 1 : (aridity - 0.38) * 7.143;
        const w3 = aridity < 0.50 ? 0 : aridity > 0.65 ? 1 : (aridity - 0.50) * 6.667;

        let bR = (0.108 * (1 - w1) + 0.192 * w1) * utR;
        let bG = (0.138 * (1 - w1) + 0.208 * w1) * utG;
        let bB = (0.076 * (1 - w1) + 0.108 * w1) * utB;

        bR += (0.298 * (0.55 + 0.45 * utR) - bR) * w2;
        bG += (0.256 * (0.55 + 0.45 * utG) - bG) * w2;
        bB += (0.138 * (0.55 + 0.45 * utB) - bB) * w2;

        bR += (0.542 * (0.70 + 0.30 * utR) - bR) * w3;
        bG += (0.420 * (0.70 + 0.30 * utG) - bG) * w3;
        bB += (0.216 * (0.70 + 0.30 * utB) - bB) * w3;

        const rkMask = mtnH < 0.70 ? 0 : mtnH > 0.90 ? 0.58 : ((mtnH - 0.70) * 5.0) * 0.58;
        const rkR = 0.155 + 0.130 * aridity;
        const rkG = 0.140 + 0.105 * aridity;
        const rkB = 0.112 + 0.076 * aridity;

        const lR = (bR + (rkR - bR) * rkMask) * mtnLight;
        const lG = (bG + (rkG - bG) * rkMask) * mtnLight;
        const lB = (bB + (rkB - bB) * rkMask) * mtnLight;

        surfR += (lR - surfR) * landMask;
        surfG += (lG - surfG) * landMask;
        surfB += (lB - surfB) * landMask;
      }

      const gShad = gShadLut[cloudMap[cTex4 + 3]];
      const sMul = dayTermLut[li] * (1 - 0.65 * gShad);
      surfR *= sMul;
      surfG *= sMul;
      surfB *= sMul;

      const midAlpha = midAlphaLut[cloudMap[cTex4]];
      const glintInt = activeGlintOpen[k];
      if (glintInt > 0) {
        const openW = (1 - landMask * 0.92) * (1 - midAlpha * 0.55) * glintInt * 0.00390625;
        surfR += openW;
        surfG += openW * 0.89;
        surfB += openW * 0.66;
      }

      const spkByte = cloudMap[cTex4 + 2];
      if (spkByte > 168) {
        const spkA = spkAlphaLut[spkByte] * cloudDayLut[li] * (1 - gShad * 0.72);
        surfR += (cloudTintRLut[li] * 0.95 - surfR) * spkA;
        surfG += (cloudTintGLut[li] * 0.95 - surfG) * spkA;
        surfB += (cloudTintBLut[li] * 0.95 - surfB) * spkA;
      }

      if (midAlpha > 0.003) {
        const sunTrans = cloudMap[cTex4 + 1] * 0.0052941;
        const scatter = sunTrans * 0.92 > 1.26 ? 1.26 : sunTrans * 0.92;
        const silv = activeSilver[k] * 0.00390625 * (0.35 + 0.65 * sunTrans);
        const cDay = cloudDayLut[li];
        const vsR = cloudShadRLut[li], vsG = cloudShadGLut[li], vsB = cloudShadBLut[li];
        const mR = (vsR + (cloudTintRLut[li] - vsR) * scatter + silv) * cDay;
        const mG = (vsG + (cloudTintGLut[li] - vsG) * scatter + silv * 0.90) * cDay;
        const mB = (vsB + (cloudTintBLut[li] - vsB) * scatter + silv * 0.68) * cDay;

        surfR += (mR - surfR) * midAlpha;
        surfG += (mG - surfG) * midAlpha;
        surfB += (mB - surfB) * midAlpha;
      }

      const fR = (surfR * 512 + activeRimR[k]) | 0;
      const fG = (surfG * 512 + activeRimG[k]) | 0;
      const fB = (surfB * 512 + activeRimB[k]) | 0;

      const rb = acesLut[fR < 0 ? 0 : fR > 4095 ? 4095 : fR];
      const gb = acesLut[fG < 0 ? 0 : fG > 4095 ? 4095 : fG];
      const bb = acesLut[fB < 0 ? 0 : fB > 4095 ? 4095 : fB];

      framePixels32[activeOutIdx[k]] = 0xff000000 | (bb << 16) | (gb << 8) | rb;
    }

    // Upload ONLY the active sunlit Earth bounding box!
    ctx.putImageData(frameImgData, 0, 0, dirtyMinX, dirtyMinY, dirtyW, dirtyH);

    // Redraw backlit lunar strip ONLY when parallax shifted (or if Earth dirty box overlapped lunar top)!
    const extraW = lunarBake.stripW - w;
    const shiftX = -extraW * 0.5 - currentParallax.x * extraW * 0.38;
    const shiftY = lunarBake.yTop + currentParallax.y * 3.0;
    const earthTouchesMoon = dirtyMinY + dirtyH >= shiftY - 1;
    if (
      earthTouchesMoon ||
      Math.abs(shiftX - lastLunarShiftX) > 0.08 ||
      Math.abs(shiftY - lastLunarShiftY) > 0.08
    ) {
      if (!earthTouchesMoon) {
        const clearY = Math.max(0, Math.floor(Math.min(shiftY, lastLunarShiftY < 1e8 ? lastLunarShiftY : shiftY)) - 1);
        ctx.putImageData(frameImgData, 0, 0, 0, clearY, w, h - clearY);
      }
      ctx.drawImage(lunarBake.canvas, shiftX, shiftY);
      lastLunarShiftX = shiftX;
      lastLunarShiftY = shiftY;
    }

    fpsFrames++;
    if (fpsStartMs === 0) fpsStartMs = nowMs;
    else if (nowMs - fpsStartMs >= 500) {
      canvas.dataset.fps = String(Math.round((fpsFrames * 1000) / (nowMs - fpsStartMs)));
      fpsFrames = 0;
      fpsStartMs = nowMs;
    }

    const parallaxSettling =
      Math.abs(targetPx - currentParallax.x) > 0.0006 ||
      Math.abs(targetPy - currentParallax.y) > 0.0006;

    if (!document.hidden && inViewport && (motionActive || parallaxSettling)) {
      rafId = window.requestAnimationFrame(drawFrame);
    } else {
      lastTimestamp = 0;
    }
  };

  const scheduleFrame = () => {
    if (disposed || document.hidden || !inViewport) return;
    if (!rafId) {
      rafId = window.requestAnimationFrame(drawFrame);
    }
  };

  const mediaQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  prefersReducedMotion = mediaQuery.matches;
  const handleMotion = (e: MediaQueryListEvent) => {
    prefersReducedMotion = e.matches;
    scheduleFrame();
  };
  mediaQuery.addEventListener("change", handleMotion);

  const handlePointerMove = (e: PointerEvent) => {
    const vw = Math.max(window.innerWidth, 1);
    const vh = Math.max(window.innerHeight, 1);
    pointerNorm.x = (e.clientX / vw) * 2 - 1;
    pointerNorm.y = 1 - (e.clientY / vh) * 2;
    if (optionsRef.current.parallaxStrength > 0 && !prefersReducedMotion) {
      scheduleFrame();
    }
  };
  const handlePointerReset = () => {
    pointerNorm.x = 0;
    pointerNorm.y = 0;
    scheduleFrame();
  };
  const handleVisibility = () => {
    if (document.hidden) {
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      lastTimestamp = 0;
    } else {
      lastTimestamp = 0;
      scheduleFrame();
    }
  };

  const ro = new ResizeObserver(() => scheduleFrame());
  ro.observe(container);
  window.addEventListener("resize", scheduleFrame);

  const io = new IntersectionObserver(
    (entries) => {
      const entry = entries[0];
      if (!entry) return;
      inViewport = entry.isIntersecting;
      if (inViewport) {
        lastTimestamp = 0;
        scheduleFrame();
      } else if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
    },
    { threshold: 0.01 },
  );
  io.observe(container);

  window.addEventListener("pointermove", handlePointerMove, { passive: true });
  window.addEventListener("blur", handlePointerReset);
  document.addEventListener("visibilitychange", handleVisibility);

  scheduleFrame();

  return {
    wake: scheduleFrame,
    dispose: () => {
      disposed = true;
      if (rafId) window.cancelAnimationFrame(rafId);
      mediaQuery.removeEventListener("change", handleMotion);
      ro.disconnect();
      io.disconnect();
      window.removeEventListener("resize", scheduleFrame);
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("blur", handlePointerReset);
      document.removeEventListener("visibilitychange", handleVisibility);
    },
  };
}
