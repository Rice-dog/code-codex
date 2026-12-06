#version 300 es
precision highp float;

// Multi-mode optical post-processor:
// uPass == 0: Extract true HDR highlights (> 0.92) & horizontal Gaussian blur
// uPass == 1: Vertical Gaussian blur + subtle horizontal solar glint halation
// uPass == 2: Final ACES filmic composite + subtle 35mm cinema grain

in vec2 vUV;
out vec4 fragColor;

uniform sampler2D uInputTex;
uniform sampler2D uBloomTex;
uniform sampler2D uTrailTex;
uniform vec2 uTexelSize;
uniform int uPass;
uniform float uBloomStrength;
uniform float uSceneBrightness;
uniform float uFilmGrain;
uniform float uTime;
uniform vec4 uCursorParams;
uniform vec2 uCursorTiming;
uniform vec3 uCursorColorA;
uniform vec3 uCursorColorB;

vec3 extractHighlights(vec3 c) {
  float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float knee = smoothstep(0.92, 1.95, lum);
  return c * knee;
}

vec3 tapH(float stepIdx, float w) {
  vec2 off = vec2(stepIdx * 1.75 * uTexelSize.x, 0.0);
  return (extractHighlights(texture(uInputTex, vUV + off).rgb) +
          extractHighlights(texture(uInputTex, vUV - off).rgb)) * w;
}

vec3 tapV(float stepIdx, float w) {
  vec2 off = vec2(0.0, stepIdx * 1.75 * uTexelSize.y);
  return (texture(uInputTex, vUV + off).rgb +
          texture(uInputTex, vUV - off).rgb) * w;
}

vec3 acesFilm(vec3 x) {
  const float a = 2.51;
  const float b = 0.03;
  const float c = 2.43;
  const float d = 0.59;
  const float e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}

float hashGrain(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  if (uPass == 0) {
    vec3 sum = extractHighlights(texture(uInputTex, vUV).rgb) * 0.227027
             + tapH(1.0, 0.1945946)
             + tapH(2.0, 0.1216216)
             + tapH(3.0, 0.054054)
             + tapH(4.0, 0.016216);
    fragColor = vec4(sum, 1.0);
    return;
  }

  if (uPass == 1) {
    vec3 sum = texture(uInputTex, vUV).rgb * 0.227027
             + tapV(1.0, 0.1945946)
             + tapV(2.0, 0.1216216)
             + tapV(3.0, 0.054054)
             + tapV(4.0, 0.016216);
    vec3 streak = (
      texture(uInputTex, vUV + vec2(6.5 * uTexelSize.x, 0.0)).rgb +
      texture(uInputTex, vUV - vec2(6.5 * uTexelSize.x, 0.0)).rgb
    ) * 0.055;
    fragColor = vec4(sum + streak, 1.0);
    return;
  }

  vec2 sampleUV = vUV;
  float masterGlitch = uCursorParams.x;
  float radScale = max(uCursorParams.y, 0.25);
  float sliceScale = uCursorParams.z;
  float chromaScale = uCursorParams.w;
  float strobePhase = uCursorTiming.x;
  float trailActive = uCursorTiming.y;

  vec3 cyberOverlay = vec3(0.0);
  float cyberFlash = 0.0;
  float chromaShiftU = 0.0;

  // Screen-pinned glitch trail & left-click burst: 1 single texture read skips >96% empty screen!
  if (trailActive > 0.5 && masterGlitch > 0.005) {
    vec4 tr0 = texture(uTrailTex, vUV);
    if (tr0.g > 0.004) {
      float aspect = uTexelSize.y / max(uTexelSize.x, 1e-6);
      vec2 virtPx = vec2(vUV.x * 900.0 * aspect, vUV.y * 900.0);
      float invVirtW = 1.0 / max(900.0 * aspect, 1.0);

      float tickFast = floor(strobePhase);
      float tickMed = floor(strobePhase * 0.45);
      float bandFine = floor(virtPx.y / 5.0);
      float bandMid = floor(virtPx.y / 13.0);
      float hFine = hashGrain(vec2(bandFine, tickFast + 3.1));
      float hMid = hashGrain(vec2(bandMid, tickMed + 27.4));

      // Shift lookup horizontally per scan-row so every painted stroke & click shatters into ragged scanline strips!
      float jitterSpan = (hMid - 0.5) * 0.038 * radScale * (1.0 + 0.85 * tr0.b);
      vec4 trJ = texture(uTrailTex, vec2(clamp(vUV.x + jitterSpan, 0.001, 0.999), vUV.y));
      float localE = max(tr0.r * 0.88, trJ.r);
      float clickBoost = max(tr0.b, trJ.b);

      if (localE > 0.015) {
        float effEnergy = localE * masterGlitch * (1.0 + 1.15 * clickBoost);
        float pulseRnd = hashGrain(vec2(tickFast, bandMid * 0.37 + 19.7));
        float strobeGate = max(step(0.45, clickBoost), step(0.30 - 0.22 * min(localE + clickBoost, 1.0), pulseRnd));

        // 1. Pinned horizontal scan-slice pixel tear + dual-color RGB prism separation
        float sliceHit = step(0.45 - 0.30 * min(localE + clickBoost * 1.15, 1.05), hFine) * strobeGate;
        float tearPx = (hashGrain(vec2(bandFine, tickFast + 71.3)) - 0.5) * (36.0 + 26.0 * clickBoost) * sliceHit * sliceScale * min(effEnergy, 2.6);
        sampleUV.x = clamp(vUV.x + tearPx * invVirtW, 0.001, 0.999);
        chromaShiftU = (2.2 + 12.0 * sliceHit + (6.8 * localE + 5.5 * clickBoost) * strobeGate) * chromaScale * min(effEnergy, 2.6) * invVirtW;

        // 2. Pinned quantized digital corruption macroblocks & high-voltage scanline spikes
        vec2 cellId = floor(virtPx / vec2(18.0, 6.0));
        float cellRnd = hashGrain(cellId + vec2(tickFast * 1.37, tickMed * 2.41));
        float blockThresh = 0.85 - 0.15 * min(localE, 1.0) - 0.30 * clickBoost;
        float blockHit = step(blockThresh, cellRnd) * smoothstep(0.03, 0.24, localE + clickBoost * 0.60) * strobeGate;
        float scanComb = 0.55 + 0.45 * sin(virtPx.y * 3.14159265);

        float palRoll = hashGrain(cellId + vec2(9.2, tickFast * 0.73));
        vec3 cyberCol = palRoll < 0.54
          ? uCursorColorA
          : (palRoll < 0.88 ? uCursorColorB : mix(uCursorColorA, vec3(1.0, 0.95, 0.15), 0.75));

        float lineSpike = step(0.925 - 0.24 * clickBoost, hFine) * smoothstep(0.05, 0.32, localE + clickBoost * 0.65) * strobeGate;
        float clickScan = clickBoost * (0.18 + 0.24 * sliceHit) * scanComb * strobeGate;

        cyberOverlay = cyberCol * (blockHit * 0.92 * scanComb + lineSpike * (0.95 + 0.45 * clickBoost) + clickScan) * min(effEnergy, 2.20);
        cyberFlash = (sliceHit * 0.34 + blockHit * 0.52 + clickBoost * 0.26) * min(effEnergy, 1.85);
      }
    }
  }

  vec3 hdr = texture(uInputTex, sampleUV).rgb;
  bool hasBloom = uBloomStrength > 0.0;
  vec3 bloom = hasBloom ? texture(uBloomTex, sampleUV).rgb : vec3(0.0);
  if (chromaShiftU > 1e-6) {
    vec2 uvPlus = vec2(clamp(sampleUV.x + chromaShiftU, 0.001, 0.999), sampleUV.y);
    vec2 uvMinus = vec2(clamp(sampleUV.x - chromaShiftU, 0.001, 0.999), sampleUV.y);
    vec3 hdrPlus = texture(uInputTex, uvPlus).rgb - hdr;
    vec3 hdrMinus = texture(uInputTex, uvMinus).rgb - hdr;
    hdr = max(vec3(0.0), hdr + hdrPlus * uCursorColorA * 1.18 + hdrMinus * uCursorColorB * 1.18);
    if (hasBloom) {
      vec3 blmPlus = texture(uBloomTex, uvPlus).rgb - bloom;
      vec3 blmMinus = texture(uBloomTex, uvMinus).rgb - bloom;
      bloom = max(vec3(0.0), bloom + blmPlus * uCursorColorA * 1.18 + blmMinus * uCursorColorB * 1.18);
    }
  }
  vec3 combined = (hdr + bloom * uBloomStrength * 0.48) * (1.0 + cyberFlash);

  vec3 mapped = acesFilm(combined);
  mapped = pow(mapped, vec3(1.0 / 2.2));
  mapped = clamp(mapped + cyberOverlay, 0.0, 1.0);

  if (uFilmGrain > 0.001) {
    float grainFrame = floor(uTime * 24.0);
    vec2 seedShift = vec2(fract(grainFrame * 0.173) * 313.7, fract(grainFrame * 0.293) * 241.9);

    // Layer 1: Coarse 1.8px bilinear 35mm silver-halide emulsion clumps
    vec2 coarseP = gl_FragCoord.xy * 0.56 + seedShift;
    vec2 ci = floor(coarseP);
    vec2 cf = fract(coarseP);
    cf = cf * cf * (3.0 - 2.0 * cf);
    float c00 = hashGrain(ci);
    float c10 = hashGrain(ci + vec2(1.0, 0.0));
    float c01 = hashGrain(ci + vec2(0.0, 1.0));
    float c11 = hashGrain(ci + vec2(1.0, 1.0));
    float coarse = mix(mix(c00, c10, cf.x), mix(c01, c11, cf.x), cf.y) - 0.5;

    // Layer 2: Crisp fine micro-crystal grain
    float fine = hashGrain(gl_FragCoord.xy * 0.95 + seedShift * 1.37) - 0.5;
    float grain = coarse * 0.72 + fine * 0.46;

    // Analog 35mm film base toe lift + midtone/shadow emulsion curve so grain is visible on deep space & Earth
    float luma = dot(mapped, vec3(0.2126, 0.7152, 0.0722));
    float filmToe = 0.034 * uFilmGrain * (1.0 - smoothstep(0.0, 0.20, luma));
    float grainWeight = mix(0.82, 1.18, smoothstep(0.0, 0.28, luma)) * (1.0 - 0.38 * smoothstep(0.78, 1.0, luma));
    mapped += vec3(filmToe) + grain * (0.175 * uFilmGrain * grainWeight);
  }

  fragColor = vec4(min(clamp(mapped, 0.0, 1.0) * uSceneBrightness, 1.0), 1.0);
}
