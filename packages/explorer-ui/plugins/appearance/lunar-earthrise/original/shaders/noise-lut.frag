#version 300 es
precision highp float;

// Pre-bakes a seamless tileable 512x512 multi-channel volumetric cloud & terrain LUT (runs once in < 2ms):
// R: Seamless 4-octave periodic Gradient Perlin FBM
// G: Seamless multi-scale inverted Worley cellular cumulus domes (round cauliflower cloud puffs!)
// B: Schneider SIGGRAPH-style Perlin-Worley volumetric cumulus cloud shape
// A: High-frequency wispy cirrus & coastal erosion detail FBM

in vec2 vUV;
out vec4 fragColor;

vec2 hash2p(vec2 p, float period) {
  p = mod(p, period);
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}

float pnoise2(vec2 uv, float period) {
  vec2 p = uv * period;
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);

  vec2 g00 = hash2p(i + vec2(0.0, 0.0), period) * 2.0 - 1.0;
  vec2 g10 = hash2p(i + vec2(1.0, 0.0), period) * 2.0 - 1.0;
  vec2 g01 = hash2p(i + vec2(0.0, 1.0), period) * 2.0 - 1.0;
  vec2 g11 = hash2p(i + vec2(1.0, 1.0), period) * 2.0 - 1.0;

  float n00 = dot(g00, f - vec2(0.0, 0.0));
  float n10 = dot(g10, f - vec2(1.0, 0.0));
  float n01 = dot(g01, f - vec2(0.0, 1.0));
  float n11 = dot(g11, f - vec2(1.0, 1.0));

  return mix(mix(n00, n10, u.x), mix(n01, n11, u.x), u.y) * 0.72 + 0.5;
}

float worley2(vec2 uv, float period) {
  vec2 p = uv * period;
  vec2 i = floor(p);
  vec2 f = fract(p);
  float minDist = 1.0;
  for (int dy = -1; dy <= 1; dy++) {
    for (int dx = -1; dx <= 1; dx++) {
      vec2 nb = vec2(float(dx), float(dy));
      vec2 jitter = hash2p(i + nb, period);
      vec2 diff = nb + jitter - f;
      minDist = min(minDist, dot(diff, diff));
    }
  }
  return 1.0 - clamp(sqrt(minDist), 0.0, 1.0);
}

float remap(float val, float oMin, float oMax, float nMin, float nMax) {
  return clamp((val - oMin) / max(oMax - oMin, 1e-4), 0.0, 1.0) * (nMax - nMin) + nMin;
}

void main() {
  // 1. Seamless Periodic Perlin FBM
  float p1 = pnoise2(vUV, 8.0);
  float p2 = pnoise2(vUV + vec2(0.37, 0.19), 16.0);
  float p3 = pnoise2(vUV + vec2(0.71, 0.53), 32.0);
  float p4 = pnoise2(vUV + vec2(0.13, 0.83), 64.0);
  float perlinFbm = p1 * 0.52 + p2 * 0.26 + p3 * 0.14 + p4 * 0.08;

  // 2. Multi-scale Worley Cauliflower Cumulus Cells
  float w1 = worley2(vUV, 10.0);
  float w2 = worley2(vUV + vec2(0.23, 0.61), 20.0);
  float w3 = worley2(vUV + vec2(0.59, 0.17), 40.0);
  float worleyFbm = clamp(w1 * 0.58 + w2 * 0.28 + w3 * 0.14, 0.0, 1.0);

  // 3. Perlin-Worley Cumulus Base Shape (round billowy tops + crisp eroded edges)
  float perlinWorley = remap(perlinFbm, (1.0 - worleyFbm) * 0.65, 1.0, 0.0, 1.0);

  // 4. Crisp Ridged / Wispy Detail for Cirrus Fibers & Tectonic Ridges
  float r1 = 1.0 - abs(pnoise2(vUV + vec2(0.41, 0.29), 16.0) * 2.0 - 1.0);
  float r2 = 1.0 - abs(pnoise2(vUV + vec2(0.83, 0.67), 32.0) * 2.0 - 1.0);
  float r3 = 1.0 - abs(pnoise2(vUV + vec2(0.19, 0.43), 64.0) * 2.0 - 1.0);
  float wispyDetail = clamp(r1 * r1 * 0.54 + r2 * r2 * 0.30 + r3 * r3 * 0.16, 0.0, 1.0);

  fragColor = vec4(perlinFbm, worleyFbm, perlinWorley, wispyDetail);
}
