#version 300 es
precision highp float;

// Pre-bakes the restored v1/v2 backlit lunar meteorite & boulder horizon ONCE into a 2048x384 HDR texture
// (re-baked only when lunar parameters or aspect ratio change -> 0 raymarch cost during 60fps animation!).
// RGB: HDR lunar regolith & backlit boulder radiance; A: 1.0 on lunar terrain, 0.0 in black space above ridge.

in vec2 vUV;
out vec4 fragColor;

uniform float uAspect;
uniform float uSunElevation;
uniform float uHorizonHeight;
uniform float uRockDensity;
uniform float uRockSharpness;
uniform float uHorizonRimGlow;
uniform float uEarthshine;
uniform vec3 uAtmosphereColor;

vec2 hash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}

float gnoise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);

  vec2 g00 = hash22(i + vec2(0.0, 0.0)) * 2.0 - 1.0;
  vec2 g10 = hash22(i + vec2(1.0, 0.0)) * 2.0 - 1.0;
  vec2 g01 = hash22(i + vec2(0.0, 1.0)) * 2.0 - 1.0;
  vec2 g11 = hash22(i + vec2(1.0, 1.0)) * 2.0 - 1.0;

  float n00 = dot(g00, f - vec2(0.0, 0.0));
  float n10 = dot(g10, f - vec2(1.0, 0.0));
  float n01 = dot(g01, f - vec2(0.0, 1.0));
  float n11 = dot(g11, f - vec2(1.0, 1.0));

  return mix(mix(n00, n10, u.x), mix(n01, n11, u.x), u.y) * 0.75 + 0.5;
}

float fbm2(vec2 p, int octaves) {
  float s = 0.0;
  float a = 0.5;
  mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
  for (int i = 0; i < 6; i++) {
    if (i >= octaves) break;
    s += a * gnoise2(p);
    p = rot * p * 2.07 + vec2(17.1, 31.7);
    a *= 0.5;
  }
  return s;
}

float ridged2(vec2 p, int octaves) {
  float s = 0.0;
  float a = 0.5;
  mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
  for (int i = 0; i < 5; i++) {
    if (i >= octaves) break;
    float n = 1.0 - abs(gnoise2(p) * 2.0 - 1.0);
    s += a * n * n;
    p = rot * p * 2.12 + vec2(9.3, 23.4);
    a *= 0.5;
  }
  return s;
}

float polyhedralRockLayer(vec2 p, float density, float sharpness) {
  vec2 cell = floor(p);
  vec2 frac = fract(p);
  float bestH = 0.0;

  for (int dy = -1; dy <= 1; dy++) {
    for (int dx = -1; dx <= 1; dx++) {
      vec2 nb = vec2(float(dx), float(dy));
      vec2 cid = cell + nb;
      vec2 rnd = hash22(cid);

      float spawn = smoothstep(0.60 - 0.25 * clamp(density, 0.0, 2.0), 0.96, rnd.x);
      if (spawn <= 0.001) continue;

      vec2 jitter = 0.16 + 0.68 * hash22(cid + vec2(13.7, 29.3));
      vec2 rel = nb + jitter - frac;

      float ang = rnd.y * 6.2831853;
      float ca = cos(ang), sa = sin(ang);
      vec2 q = mat2(ca, -sa, sa, ca) * rel;
      q.x *= mix(0.64, 1.48, fract(rnd.x * 17.3));

      float radius = (0.18 + 0.30 * fract(rnd.y * 31.7)) * (0.74 + 0.26 * spawn);
      if (length(q) > radius * 1.44) continue;

      float slopeScale = mix(1.12, 1.82, clamp(sharpness * 0.55, 0.0, 1.0));
      float h1 = radius * 1.12 - ( q.x * 0.86 + q.y * 0.51) * slopeScale * (0.95 + 0.45 * fract(rnd.x * 7.1));
      float h2 = radius * 1.12 - (-q.x * 0.79 + q.y * 0.61) * slopeScale * (0.95 + 0.50 * fract(rnd.y * 11.3));
      float h3 = radius * 1.08 - ( q.x * 0.12 - q.y * 0.99) * slopeScale * (1.02 + 0.52 * fract(rnd.x * 23.9));
      float tiltX = (fract(rnd.x * 41.7) - 0.5) * 0.52;
      float tiltZ = 0.18 + 0.36 * fract(rnd.y * 19.1);
      float h4 = radius * (0.68 + 0.32 * fract(rnd.y * 5.7)) + (q.x * tiltX + q.y * tiltZ) * 0.62;

      float poly = min(min(h1, h2), min(h3, h4));
      if (poly > 0.0) {
        float crisp = mix(
          smoothstep(0.0, radius * 0.42, poly) * radius * 0.72,
          poly,
          clamp(sharpness * 0.78, 0.20, 0.98)
        );
        bestH = max(bestH, crisp * spawn);
      }
    }
  }
  return bestH;
}

float lunarTerrainHeight(vec2 xz) {
  float zDist = max(xz.y, 0.5);

  vec2 swellP = vec2(xz.x * 0.17, xz.y * 0.14);
  float mareUndulation = (fbm2(swellP, 4) - 0.48) * 0.38;
  float lowRidges = ridged2(vec2(xz.x * 0.25, xz.y * 0.31), 3) * 0.24;
  float midBasinDip = -0.20 * exp(-pow((zDist - 15.5) / 6.5, 2.0));

  float horizonWallMask = smoothstep(19.5, 36.0, zDist);
  float horizonMassif = 0.0;
  if (horizonWallMask > 0.0) {
    float horizonCrests = ridged2(vec2(xz.x * 0.24 + 3.4, xz.y * 0.05), 4);
    float horizonSubPeaks = ridged2(vec2(xz.x * 0.72 - 1.7, xz.y * 0.08), 3) * 0.24;
    horizonMassif = horizonWallMask * (0.52 + 0.52 * horizonCrests + horizonSubPeaks);
  }

  float nearFade = 1.0 - smoothstep(14.0, 29.0, zDist);
  float rocks = 0.0;
  if (nearFade > 0.004 && uRockDensity > 0.01) {
    float macroBoulders = polyhedralRockLayer(xz * vec2(0.70, 0.60) + vec2(2.8, 1.35), uRockDensity, uRockSharpness) * 0.94;
    float medBlocks = polyhedralRockLayer(xz * vec2(1.62, 1.40) + vec2(17.8, 8.6), uRockDensity * 1.08, uRockSharpness) * 0.45;
    float sharpShards = polyhedralRockLayer(xz * vec2(3.35, 2.90) + vec2(41.2, 19.6), uRockDensity * 1.10, uRockSharpness) * 0.16;
    rocks = (macroBoulders + medBlocks + sharpShards) * nearFade;
  }

  float grit = 0.0;
  if (nearFade > 0.0) {
    grit = (fbm2(xz * 6.4, 3) - 0.5) * 0.036 * nearFade;
  }
  return mareUndulation + lowRidges + midBasinDip + horizonMassif + rocks + grit;
}

void main() {
  float maxLunarY = uHorizonHeight + 0.028;
  float screenY = vUV.y * maxLunarY;
  // Extra 10% horizontal overscan so mouse parallax shifts smoothly with zero border seam
  float overscanX = (vUV.x - 0.5) * 1.10;

  vec3 ro = vec3(0.0, 1.24, 0.0);
  float pitchY = screenY - (uHorizonHeight - 0.010);
  vec3 rd = normalize(vec3(overscanX * uAspect * 1.18, pitchY * 1.32 - 0.019, 1.0));

  if (rd.y >= 0.018) {
    fragColor = vec4(0.0);
    return;
  }

  float t = 1.50;
  float prevT = t;
  float prevDiff = 1.0;
  // Keep one terrain-height call site so the driver compiles the noise and
  // rock layers once for the ray, three normal taps, and shadow ray.
  const int TRACE_GROUND = 0;
  const int NORMAL_CENTER = 1;
  const int NORMAL_X = 2;
  const int NORMAL_Z = 3;
  const int TRACE_SHADOW = 4;
  const int GROUND_STEPS = 44;
  const int SHADOW_STEPS = 8;
  int phase = TRACE_GROUND;
  vec3 hitPos = vec3(0.0);
  vec3 n = vec3(0.0);
  float eps = 0.0;
  vec3 moonSunDir = normalize(vec3(0.04, 0.118 + max(0.0, uSunElevation * 0.18), 1.0));
  float shadow = 1.0;
  float st = 0.07;
  int shadowSteps = 0;
  for (int i = 0; i < GROUND_STEPS + 3 + SHADOW_STEPS; ++i) {
    vec3 pos;
    if (phase == TRACE_GROUND) pos = ro + rd * t;
    else if (phase == NORMAL_CENTER) pos = hitPos;
    else if (phase == NORMAL_X) pos = hitPos + vec3(eps, 0.0, 0.0);
    else if (phase == NORMAL_Z) pos = hitPos + vec3(0.0, 0.0, eps);
    else pos = hitPos + moonSunDir * st;
    float h = lunarTerrainHeight(pos.xz);
    if (phase == TRACE_GROUND) {
      float diff = pos.y - h;
      if (diff <= 0.0) {
        float fracT = clamp(prevDiff / max(prevDiff - diff, 1e-4), 0.0, 1.0);
        t = mix(prevT, t, fracT);
        hitPos = ro + rd * t;
        eps = clamp(0.0085 * t, 0.011, 0.18);
        phase = NORMAL_CENTER;
        continue;
      }
      prevT = t;
      prevDiff = diff;
      t += max(0.11, diff * 0.48 + t * 0.042);
      if (i + 1 >= GROUND_STEPS || t > 50.0) {
        fragColor = vec4(0.0);
        return;
      }
    } else if (phase == NORMAL_CENTER) {
      n = vec3(h, eps, h);
      phase = NORMAL_X;
    } else if (phase == NORMAL_X) {
      n.x -= h;
      phase = NORMAL_Z;
    } else if (phase == NORMAL_Z) {
      n.z -= h;
      n = normalize(n);
      phase = TRACE_SHADOW;
    } else {
      float gap = pos.y - h;
      if (gap < 0.0) {
        shadow = 0.0;
        break;
      }
      shadow = min(shadow, clamp(gap / (0.028 * st), 0.0, 1.0));
      st *= 1.68;
      if (++shadowSteps >= SHADOW_STEPS) break;
    }
  }

  float fineRegolith = fbm2(hitPos.xz * 3.8, 4);
  float marePatch = smoothstep(0.32, 0.72, fbm2(hitPos.xz * 0.45 + vec2(5.1, 2.3), 3));
  float albedo = mix(0.54, 0.95, fineRegolith) * mix(0.70, 1.0, marePatch);
  vec3 lunarTint = vec3(0.93, 0.96, 0.88) * albedo;

  float ndotl = max(0.0, dot(n, moonSunDir));
  float slopeAmount = clamp(1.0 - n.y, 0.0, 1.0);

  float flatGroundLight = pow(ndotl, 1.22) * 2.15;
  float rockFacetLight = (ndotl * 1.78 + pow(max(0.0, n.z), 1.5) * 0.88 + abs(n.x) * slopeAmount * 0.44);
  float directLit = mix(flatGroundLight, rockFacetLight, smoothstep(0.06, 0.35, slopeAmount)) * shadow;

  float crestRim = pow(1.0 - clamp(dot(n, -rd), 0.0, 1.0), 2.9) * smoothstep(-0.05, 0.28, n.z + n.y * 0.35) * shadow * 0.98;

  float midMareDarken = 1.0 - 0.50 * exp(-pow((t - 15.5) / 5.8, 2.0));
  directLit *= midMareDarken;

  float horizonBand = smoothstep(21.0, 35.0, t) * uHorizonRimGlow;
  float horizonBrilliance = horizonBand * (0.66 + 0.78 * smoothstep(0.0, 0.55, n.z + n.y * 0.45)) * (0.42 + 0.58 * shadow);

  float frontCliff = 1.0 - smoothstep(-0.55, -0.05, n.z);
  float skyVis = clamp(0.25 + 0.75 * n.y, 0.0, 1.0);
  vec3 shadowAmb = mix(
    vec3(0.008, 0.011, 0.011),
    uAtmosphereColor * vec3(0.045, 0.068, 0.074) + vec3(0.016, 0.020, 0.018),
    skyVis * (1.0 - frontCliff * 0.55)
  ) * uEarthshine;

  vec3 moonCol = lunarTint * (directLit + crestRim) + vec3(0.97, 0.99, 0.93) * horizonBrilliance + shadowAmb * (0.55 + 0.45 * albedo);
  moonCol *= smoothstep(0.0, 0.024, screenY) * 0.88 + 0.12;

  fragColor = vec4(max(moonCol, vec3(0.0)), 1.0);
}
