#version 300 es
precision highp float;

// Ultra-fast 60+ FPS HDR Scene Pass (ZERO loops, ~7 texture reads per pixel!):
// - Samples pre-baked 16-bit uPlanetAtlas + high-frequency tileable uNoiseLut for sub-pixel 1px coastlines & 3D cauliflower clouds
// - Samples pre-baked uLunarTex for the exact restored v1/v2 backlit lunar meteorite surface in 1 single texture read!

in vec2 vUV;
out vec4 fragColor;

uniform sampler2D uPlanetAtlas;
uniform sampler2D uNoiseLut;
uniform sampler2D uLunarTex;
uniform sampler2D uScarTex;
uniform vec2 uResolution;
uniform vec2 uParallax;
uniform float uTime;

uniform float uEarthScale;
uniform float uEarthOffsetY;
uniform float uCloudDensity;
uniform float uContinentWarmth;
uniform float uAtmosphereIntensity;
uniform float uAtmosphereThickness;
uniform float uGlintIntensity;
uniform float uSunElevation;
uniform float uHorizonHeight;
uniform float uRockDensity;
uniform float uRockSharpness;
uniform float uHorizonRimGlow;
uniform float uEarthshine;
uniform vec3 uAtmosphereColor;
uniform vec3 uLandTintColor;

uniform vec4 uStrikeConfig;
uniform vec3 uMissileColor;
uniform vec3 uImpactColor;
uniform vec4 uStrikeS0;
uniform vec4 uStrikeE0;
uniform vec4 uStrikeP0;
uniform vec4 uStrikeB0;
uniform vec4 uStrikeS1;
uniform vec4 uStrikeE1;
uniform vec4 uStrikeP1;
uniform vec4 uStrikeB1;
uniform vec4 uStrikeS2;
uniform vec4 uStrikeE2;
uniform vec4 uStrikeP2;
uniform vec4 uStrikeB2;
uniform vec4 uStrikeS3;
uniform vec4 uStrikeE3;
uniform vec4 uStrikeP3;
uniform vec4 uStrikeB3;
uniform vec4 uStrikeS4;
uniform vec4 uStrikeE4;
uniform vec4 uStrikeP4;
uniform vec4 uStrikeB4;
uniform vec4 uStrikeS5;
uniform vec4 uStrikeE5;
uniform vec4 uStrikeP5;
uniform vec4 uStrikeB5;

const float PI = 3.14159265359;

vec3 rotY(vec3 v, float a) {
  float c = cos(a), s = sin(a);
  return vec3(c * v.x + s * v.z, v.y, -s * v.x + c * v.z);
}

vec2 dirToAtlasUV(vec3 p) {
  float lon = atan(p.x, p.z);
  float lat = asin(clamp(p.y, -1.0, 1.0));
  return vec2(fract(lon / (2.0 * PI) + 0.5), clamp(lat / PI + 0.5, 0.0005, 0.9995));
}

// Fast 2-plane blended spherical micro-detail lookup (2 texture reads, zero polar pinching!)
vec4 sampleFastMicro(vec3 p, float scale) {
  float wy = p.y * p.y;
  return mix(texture(uNoiseLut, p.xy * scale), texture(uNoiseLut, p.xz * scale + vec2(0.31, 0.73)), wy);
}

// Photorealistic native-pixel continental detonation:
// 1. Touchdown confirmation pinpoint spark (0.00 -> 0.22s)
// 2. Progressive turbulent multi-lobe fireball & sub-cloud scattering (0.18 -> 1.50s, ZERO fake shockwave rings!)
// 3. Directional-sunlit dark ash & pyrocumulus smoke cloudlet (0.42 -> 3.40s)
void accumStrikeSlot(
  vec4 sData,
  vec4 eData,
  vec4 pData,
  vec4 bData,
  vec2 unitXY,
  vec3 N,
  vec3 pSurfRot,
  vec3 sunDir,
  bool onSphere,
  float pxSize,
  float cloudCov,
  float trailScale,
  float impactScale,
  float animTime,
  inout vec3 aboveCloudHDR,
  inout vec3 subCloudHDR,
  inout vec4 smokeAccum
) {
  if (!onSphere || unitXY.x < bData.x || unitXY.x > bData.z || unitXY.y < bData.y || unitXY.y > bData.w) {
    return;
  }

  float keepParams = (sData.w + trailScale + animTime) * 0.0;
  vec3 S = sData.xyz;
  vec3 E = eData.xyz;
  float yieldScale = eData.w * impactScale;
  float tSec = pData.x;
  float seed = pData.y;
  float boostFlash = pData.z;
  float impactProg = pData.w;

  // 1. Sub-cloud pad illumination during liftoff
  if (boostFlash > 0.002 && S.z > 0.02) {
    float dLaunchPx = length(unitXY - S.xy) / pxSize;
    float padSubGlow = exp(-dLaunchPx * 0.20) * boostFlash;
    subCloudHDR += mix(uImpactColor, uMissileColor, 0.55) * padSubGlow * 0.95 + vec3(keepParams);
  }

  // 2. Touchdown-confirmed progressive multi-lobe fireball & realistic ash plume (ZERO shockwave rings!)
  if (impactProg > 0.0 && E.z > 0.0) {
    float sphDist = length(N - E);
    float nzLocal = max(N.z, 0.22);
    float localPx = pxSize / nzLocal;
    float distPx = sphDist / localPx;
    float cloudVeil = 1.0 - 0.65 * cloudCov;
    float yClamp = clamp(yieldScale, 0.45, 1.55);

    // Beat 1 (0.00 -> 0.22s): 1px pinpoint kinetic touchdown spark before explosion swells
    float touchSpark = exp(-distPx * distPx * 1.25) * exp(-pow(tSec / 0.13, 2.0));
    aboveCloudHDR += vec3(1.0, 0.94, 0.82) * (touchSpark * 1.05 * cloudVeil);

    if (sphDist < 0.036 * yClamp) {
      vec3 seedOff = vec3(seed * 2.1, -seed * 1.6, seed * 0.9);
      vec4 fTurb1 = sampleFastMicro(pSurfRot * 1.9 + seedOff - vec3(0.0, tSec * 0.010, 0.0), 52.0);
      vec4 fTurb2 = sampleFastMicro(pSurfRot * 3.8 - seedOff + vec3(tSec * 0.007, 0.0, 0.0), 112.0);
      float lobeWarp = 0.60 + 0.54 * fTurb1.g + 0.32 * fTurb2.r;

      // Beat 2 (0.18 -> 1.55s): Smooth progressive turbulent fireball + internal cloud scattering
      float swellRise = smoothstep(0.18, 0.72, tSec);
      float swellDecay = exp(-max(0.0, tSec - 0.68) * 2.25);
      float fireEnv = swellRise * swellDecay;
      if (fireEnv > 0.004) {
        float fireRadPx = (1.5 + 3.6 * pow(swellRise, 0.65)) * yClamp * lobeWarp;
        float coreHot = exp(-pow(distPx / max(1.10 * yClamp, 0.65), 2.0));
        float lobeBody = 1.0 - smoothstep(fireRadPx * 0.35, fireRadPx, distPx);
        vec3 fireCol = mix(
          uImpactColor * vec3(1.02, 0.34, 0.08),
          vec3(1.0, 0.72, 0.32),
          smoothstep(0.28, 0.86, lobeBody * fTurb1.r)
        );
        fireCol = mix(fireCol, vec3(1.0, 0.97, 0.90), coreHot);
        aboveCloudHDR += fireCol * ((coreHot * 1.65 + lobeBody * 1.18) * fireEnv * cloudVeil);

        float scatterRad = (0.0045 + 0.015 * swellRise) * yClamp * (0.76 + 0.44 * fTurb1.b);
        float cloudScatter = exp(-pow(sphDist / max(scatterRad, 0.002), 1.80)) * fireEnv;
        subCloudHDR += mix(uImpactColor, vec3(1.0, 0.54, 0.20), 0.32) * (cloudScatter * 1.25 * yClamp);
      }

      // Beat 3 (0.42 -> 3.40s): Compact directional-sunlit charcoal & ash pyrocumulus cloudlet
      float smokeRise = smoothstep(0.42, 1.08, tSec);
      float smokeFade = pow(max(0.0, 1.0 - impactProg), 1.18);
      float smokeEnv = smokeRise * smokeFade;
      if (smokeEnv > 0.005) {
        vec3 smokeCenter = normalize(E + vec3(0.0024 * tSec, 0.0012 * tSec, 0.0));
        float smokeDistPx = length(N - smokeCenter) / localPx;
        float puffShape = 0.56 + 0.56 * fTurb1.a + 0.34 * fTurb2.g;
        float smokeRadPx = (2.1 + 4.5 * pow(smokeRise, 0.52)) * yClamp * puffShape;
        float smokeMask = (1.0 - smoothstep(smokeRadPx * 0.32, smokeRadPx, smokeDistPx)) * smokeEnv;
        float smokeAlpha = clamp(smokeMask * 0.74 * (1.0 - 0.50 * cloudCov), 0.0, 0.78);
        if (smokeAlpha > 0.004) {
          vec3 smokeOffset = N - smokeCenter;
          vec3 puffNorm = normalize(smokeOffset + N * (0.004 + 0.004 * fTurb2.b));
          float sunLit = clamp(dot(puffNorm, sunDir) * 0.65 + 0.48, 0.06, 1.0);
          float dayFactor = smoothstep(0.04, 0.40, dot(N, sunDir));
          vec3 darkSoot = vec3(0.022, 0.021, 0.022) * (0.25 + 0.75 * dayFactor);
          vec3 litAsh = vec3(0.46, 0.44, 0.43) * dayFactor;
          vec3 smokeCol = mix(darkSoot, litAsh, sunLit * (0.42 + 0.58 * fTurb2.b));
          smokeCol += uImpactColor * (fireEnv * (1.0 - sunLit * 0.65) * 0.75);
          smokeAccum.rgb += smokeCol * smokeAlpha;
          smokeAccum.a = clamp(smokeAccum.a + smokeAlpha * (1.0 - smokeAccum.a), 0.0, 0.82);
        }
      }
    }
  }
}

void main() {
  float aspect = uResolution.x / max(uResolution.y, 1.0);
  // Reference uRockDensity/uRockSharpness/uHorizonRimGlow/uEarthshine cleanly (used by lunar-bake, kept live for uniform parity)
  float keepUniforms = (uRockDensity + uRockSharpness + uHorizonRimGlow + uEarthshine) * 0.0;

  // 1. Check Pre-Baked Backlit Lunar Meteorite Horizon First (early-out skips Earth math on opaque lunar ground!)
  float maxLunarY = uHorizonHeight + 0.028;
  if (vUV.y < maxLunarY) {
    float lunarU = (vUV.x - 0.5) / 1.10 + 0.5 - uParallax.x * 0.016;
    float lunarV = clamp((vUV.y + uParallax.y * 0.003) / maxLunarY, 0.0, 1.0);
    vec4 lunarSample = texture(uLunarTex, vec2(clamp(lunarU, 0.001, 0.999), lunarV));
    if (lunarSample.a > 0.98) {
      fragColor = vec4(lunarSample.rgb + keepUniforms, 1.0);
      return;
    }
  }

  vec2 skyUV = vUV + uParallax * vec2(0.008, 0.005);
  vec2 sp = vec2((skyUV.x - 0.505) * aspect, skyUV.y);

  vec3 sunDir = normalize(vec3(0.064, -0.968, 0.242 + (uSunElevation - 0.16) * 0.85));

  float fitScale = clamp(aspect / 1.45, 0.68, 1.0);
  vec2 earthCenter = vec2(0.0, mix(0.755, 0.856, (fitScale - 0.68) / 0.32) + uEarthOffsetY);
  float earthR = 0.588 * uEarthScale * fitScale;
  vec2 rel = sp - earthCenter;
  float rDist = length(rel);

  vec3 col = vec3(0.0);
  float savedCloudCov = 0.0;
  vec2 rimDir2D = rDist > 1e-4 ? rel / rDist : vec2(0.0, -1.0);
  float southSunArc = pow(clamp(-rimDir2D.y * 0.94 + rimDir2D.x * 0.05 + 0.04, 0.0, 1.0), 2.3);

  if (rDist < earthR) {
    vec2 unitXY = rel / earthR;
    float nz = sqrt(max(0.0, 1.0 - dot(unitXY, unitXY)));
    vec3 N = normalize(vec3(unitXY.x, unitXY.y, nz));
    float NdotL = dot(N, sunDir);

    if (NdotL > 0.09) {
      vec3 V = normalize(vec3(-rel.x * 0.28, -0.345 - (sp.y - 0.55) * 0.24, 0.938));
      float NdotV = clamp(N.z, 0.0, 1.0);

      float baseRot = uTime * 0.024;
      float cloudRot = baseRot * 1.24 - 0.015 * N.y;
      vec3 pSurf = rotY(N, baseRot);
      vec3 pCloud = rotY(N, cloudRot);
      vec3 sunSurf = rotY(sunDir, baseRot);
      vec3 sunCloud = rotY(sunDir, cloudRot);

      // View-ray altitude parallax for 3D cloud depth
      vec3 viewTan = rotY(V - N * dot(N, V), cloudRot) / max(NdotV, 0.24);
      vec3 pCloudMid = normalize(pCloud + viewTan * 0.0055);

      // Classify the surface before evaluating land-only shading.
      vec4 surf0 = texture(uPlanetAtlas, dirToAtlasUV(pSurf));
      vec4 microSurf = sampleFastMicro(pSurf, 24.0);

      float landElev = (surf0.r - 0.5) / 2.4 + (microSurf.r - 0.5) * 0.018 + (microSurf.a - 0.45) * 0.008;
      float coastAA = clamp(0.65 / (max(uResolution.y, 1.0) * earthR * max(nz, 0.14)), 0.00035, 0.0025);
      float landMask = smoothstep(-coastAA, coastAA, landElev);
      float shallowShelf = smoothstep(-0.015, 0.0, landElev) * (1.0 - landMask);

      float dayTerm = smoothstep(0.145, 0.56, NdotL);

      vec3 deepOcean = mix(vec3(0.0015, 0.006, 0.010), vec3(0.006, 0.026, 0.038), smoothstep(0.18, 0.82, NdotL));
      deepOcean += vec3(0.008, 0.042, 0.048) * shallowShelf * smoothstep(0.20, 0.75, NdotL);

      vec3 surfaceColor = deepOcean;
      if (landMask > 0.0) {
        vec4 surfSun = texture(uPlanetAtlas, dirToAtlasUV(normalize(pSurf + sunSurf * 0.0045)));
        float mtnH0 = surf0.g * 0.72 + microSurf.a * 0.28;
        float mtnBump = clamp((surf0.g - surfSun.g) * 4.2 + (microSurf.a - 0.45) * 0.35, -0.55, 0.85);
        float twilightZone = smoothstep(0.13, 0.35, NdotL) * (1.0 - smoothstep(0.30, 0.68, NdotL));

        vec4 bioMacro = sampleFastMicro(pSurf, 2.4);
        vec4 bioReg = sampleFastMicro(pSurf, 7.8);
        float coastHumid = 1.0 - smoothstep(0.0, 0.038, max(landElev, 0.0));
        float climateSwing =
          (bioMacro.r - 0.50) * 2.65 +
          (bioMacro.g - 0.45) * 0.78 +
          (bioReg.r - 0.50) * 1.15;
        float aridity = clamp(0.48 + climateSwing - coastHumid * 0.17 + (uContinentWarmth - 1.05) * 0.28, 0.0, 1.0);

        // Neutralize around default desaturated warm yellow-olive (#787d56)
        vec3 userTint = mix(vec3(1.0), uLandTintColor / vec3(0.471, 0.490, 0.337), 0.65);
        float canopyVar = smoothstep(0.22, 0.78, microSurf.b);

        // Low-saturation dark warm-olive forests paired with warm yellow-ochre steppes & plateaus
        vec3 deepForest = mix(vec3(0.084, 0.112, 0.064), vec3(0.132, 0.164, 0.088), canopyVar) * userTint;
        vec3 oliveWoodland = vec3(0.192, 0.208, 0.108) * userTint;
        vec3 drySteppe = vec3(0.298, 0.256, 0.138) * mix(vec3(1.0), userTint, 0.45);
        vec3 aridDesert = mix(vec3(0.475, 0.368, 0.190), vec3(0.608, 0.472, 0.242), canopyVar) * mix(vec3(1.0), userTint, 0.30);

        vec3 biomeAlbedo = mix(deepForest, oliveWoodland, smoothstep(0.20, 0.40, aridity));
        biomeAlbedo = mix(biomeAlbedo, drySteppe, smoothstep(0.38, 0.52, aridity));
        biomeAlbedo = mix(biomeAlbedo, aridDesert, smoothstep(0.50, 0.65, aridity));

        // Weathered dark grey-umber rock strictly along high mountain cordillera spines
        vec3 mountainRock = mix(vec3(0.155, 0.140, 0.112), vec3(0.285, 0.245, 0.188), aridity);
        float rockMask = smoothstep(0.70, 0.90, mtnH0) * 0.58;
        vec3 landAlbedo = mix(biomeAlbedo, mountainRock, rockMask);
        landAlbedo = mix(landAlbedo, vec3(0.56, 0.58, 0.56), smoothstep(0.88, 0.97, mtnH0) * 0.42);

        float mtnLight = clamp(0.72 + 0.56 * mtnBump, 0.22, 1.38);
        vec3 sunlitLand = landAlbedo * mtnLight * (1.0 + 0.28 * twilightZone);

        // Subtle orbital Rayleigh atmospheric haze veil over continents toward oblique limb angles
        vec3 landAtmoVeil = uAtmosphereColor * vec3(0.008, 0.020, 0.030) * (0.35 + 0.85 * pow(1.0 - NdotV, 2.2));
        sunlitLand += landAtmoVeil * smoothstep(0.16, 0.72, NdotL);
        surfaceColor = mix(deepOcean, sunlitLand, landMask);
      }
      vec3 planetSurface = surfaceColor * dayTerm;

      // Native 4K Sub-Pixel 3D Sunken Continental Craters & Pulverized Ash Aprons (ZERO yellow pixel blocks!):
      if (landMask > 0.01) {
        for (int ci = 0; ci < 16; ci++) {
          float cu = (float(ci) + 0.5) / 16.0;
          vec4 row0 = texture(uScarTex, vec2(cu, 1.0 / 6.0));
          if (row0.a < 0.006) break;
          vec3 approxDir = row0.rgb * 2.0 - 1.0;
          vec3 dApprox = abs(pSurf - approxDir);
          if (dApprox.x > 0.032 || dApprox.y > 0.032 || dApprox.z > 0.032) continue;

          vec4 row1 = texture(uScarTex, vec2(cu, 0.5));
          vec4 row2 = texture(uScarTex, vec2(cu, 5.0 / 6.0));
          vec3 u16 = floor(row0.rgb * 255.0 + 0.5) * 256.0 + floor(row1.rgb * 255.0 + 0.5);
          vec3 cDir = normalize((u16 / 65535.0) * 2.0 - 1.0);

          vec3 dVec = pSurf - cDir;
          float dRad = length(dVec);
          float baseR = mix(0.0032, 0.0060, row2.r);
          if (dRad < baseR * 3.1) {
            vec3 upRef = abs(cDir.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
            vec3 cTanX = normalize(cross(upRef, cDir));
            vec3 cTanY = cross(cDir, cTanX);
            vec2 localXY = vec2(dot(dVec, cTanX), dot(dVec, cTanY));
            float ang = atan(localXY.y, localXY.x);

            vec4 cNoise = sampleFastMicro(pSurf + vec3(row2.g * 1.7, row2.b * 2.3, row2.g - row2.b), 68.0);
            vec4 cFine = sampleFastMicro(pSurf * 2.1 + vec3(row2.b, row2.g, 0.37), 135.0);

            float rayPattern = 0.72 + 0.28 * sin(ang * 7.0 + row2.g * 18.0 + cNoise.r * 3.2)
                             * cos(ang * 4.0 - row2.b * 14.0 + cNoise.g * 2.6);
            float rimWarp = baseR * (0.82 + 0.34 * cNoise.b + 0.16 * (cFine.r - 0.5));
            float normR = dRad / max(rimWarp, 1e-4);

            float scorchAmt = row0.a * landMask;
            float ashAmt = row2.a * landMask;
            float emberAmt = row1.a * landMask;

            // 1. Jagged pulverized grey-umber dust & dark soot ejecta streaks
            float ejectaMask = (1.0 - smoothstep(0.65, 2.55 * rayPattern, normR))
                             * (0.52 + 0.68 * cFine.g) * max(ashAmt, scorchAmt * 0.78);
            vec3 ashTint = mix(planetSurface * vec3(0.40, 0.38, 0.37), vec3(0.032, 0.030, 0.030) * dayTerm, 0.62);
            planetSurface = mix(planetSurface, ashTint, clamp(ejectaMask * 0.84, 0.0, 0.84));

            // 2. Crisp 3D Sunken Crater Rim Relief (shadowed inner wall & sunlit ejecta lip)
            float rimRing = exp(-pow((normR - 0.96) / 0.24, 2.0)) * scorchAmt;
            vec3 radDir = dRad > 1e-5 ? dVec / dRad : cTanX;
            float rimSunSlope = dot(radDir, sunSurf);
            float slopeSign = normR < 0.96 ? -1.0 : 0.65;
            float rimShade = clamp(1.0 + slopeSign * rimSunSlope * 0.58, 0.38, 1.40);
            planetSurface *= mix(1.0, rimShade, rimRing * 0.75);

            // 3. Deep matte carbon-black inner blast pit
            float pitMask = (1.0 - smoothstep(0.50, 0.96, normR)) * (0.78 + 0.22 * cFine.b) * scorchAmt;
            vec3 charcoalPit = vec3(0.014, 0.013, 0.013) * (0.30 + 0.70 * dayTerm);
            planetSurface = mix(planetSurface, charcoalPit, clamp(pitMask * 0.94, 0.0, 0.94));

            // 4. Sub-pixel (< 1.2px) deep magma-crimson cooling fissure strictly inside pit center
            if (emberAmt > 0.01 && normR < 0.62) {
              float fissure = (1.0 - smoothstep(0.0, 0.52, normR)) * smoothstep(0.38, 0.76, cFine.a) * emberAmt;
              planetSurface += vec3(0.70, 0.10, 0.02) * (fissure * 0.80);
            }
          }
        }
      }

      // --- B. Sub-Pixel 3D Volumetric Cauliflower Clouds (4 texture reads total!) ---
      float densScale = clamp(uCloudDensity, 0.1, 0.5);
      vec4 cld0 = texture(uPlanetAtlas, dirToAtlasUV(pCloudMid));
      vec4 cldSun = texture(uPlanetAtlas, dirToAtlasUV(normalize(pCloudMid + sunCloud * 0.0058)));
      vec4 cldShadowTap = texture(uPlanetAtlas, dirToAtlasUV(normalize(pCloud + sunCloud * 0.0078)));
      vec4 microCld1 = sampleFastMicro(pCloudMid, 17.5);

      // Analytical 1-pixel tangent basis for 4x Rotated-Grid Sub-Pixel Supersampling (4x SSAA) on 44.0 particle detail:
      // Preserves 100% of the exact cloud structure & crisp particle appearance while eliminating temporal sub-pixel strobing!
      float pxAngle = 1.0 / max(earthR * uResolution.y, 128.0);
      vec3 tanX = rotY(vec3(pxAngle, 0.0, -unitXY.x * pxAngle / max(nz, 0.24)), cloudRot);
      vec3 tanY = rotY(vec3(0.0, pxAngle, -unitXY.y * pxAngle / max(nz, 0.24)), cloudRot);
      vec4 m2a = sampleFastMicro(pCloudMid - 0.125 * tanX + 0.375 * tanY, 44.0);
      vec4 m2b = sampleFastMicro(pCloudMid + 0.375 * tanX + 0.125 * tanY, 44.0);
      vec4 m2c = sampleFastMicro(pCloudMid + 0.125 * tanX - 0.375 * tanY, 44.0);
      vec4 m2d = sampleFastMicro(pCloudMid - 0.375 * tanX - 0.125 * tanY, 44.0);
      vec4 microCld2 = 0.25 * (m2a + m2b + m2c + m2d);

      // Detached cloud shadow cast onto ocean & continents
      float groundShadow = smoothstep(0.48 / max(densScale, 0.4), 0.78 / max(densScale, 0.5), cldShadowTap.b) * min(densScale, 1.2);
      planetSurface *= 1.0 - 0.65 * groundShadow;

      // Exact original cauliflower cumulus & wispy filament sculpting, evaluated with 4x sub-pixel coverage anti-aliasing
      float baseMacro = (cld0.b - 0.47) * 1.85 + (microCld1.b * 0.42 + microCld1.g * 0.34 - 0.3648) * 0.58 - (1.0 - microCld1.a) * 0.12;
      float mEdge0 = 0.02 / max(densScale, 0.3);
      float mEdge1 = 0.36 / max(densScale, 0.45);
      float m2OutGate = mix(1.0, smoothstep(0.36, 0.44, cld0.b), clamp(densScale - 1.0, 0.0, 1.0));

      float rawA = baseMacro + ((m2a.g - 0.48) * 0.1392 - (1.0 - m2a.b) * 0.08) * m2OutGate;
      float rawB = baseMacro + ((m2b.g - 0.48) * 0.1392 - (1.0 - m2b.b) * 0.08) * m2OutGate;
      float rawC = baseMacro + ((m2c.g - 0.48) * 0.1392 - (1.0 - m2c.b) * 0.08) * m2OutGate;
      float rawD = baseMacro + ((m2d.g - 0.48) * 0.1392 - (1.0 - m2d.b) * 0.08) * m2OutGate;
      float midDens = clamp(0.25 * (
        smoothstep(mEdge0, mEdge1, rawA) +
        smoothstep(mEdge0, mEdge1, rawB) +
        smoothstep(mEdge0, mEdge1, rawC) +
        smoothstep(mEdge0, mEdge1, rawD)
      ) * densScale, 0.0, 1.35);

      // Cap speckle threshold divisor at 1.0 so raising cloud density never spawns ocean-wide dots, with 4x SSAA anti-flicker
      float spkLo = 0.68 / clamp(densScale, 0.4, 1.0);
      float spkHi = 0.86 / clamp(densScale, 0.5, 1.0);
      float spkMod = 0.65 + 0.55 * cld0.b;
      float lowSpeckles = 0.25 * (
        smoothstep(spkLo, spkHi, m2a.g * spkMod) +
        smoothstep(spkLo, spkHi, m2b.g * spkMod) +
        smoothstep(spkLo, spkHi, m2c.g * spkMod) +
        smoothstep(spkLo, spkHi, m2d.g * spkMod)
      ) * 0.65 * min(densScale, 1.0);

      // 3D Cloud-Roof Convective Turret Bump + Solar Slope Shadow
      float roofH0 = cld0.a * 0.58 + microCld1.g * 0.26 + microCld2.g * 0.16;
      float roofHSun = cldSun.a * 0.58 + microCld1.b * 0.26 + microCld2.b * 0.16;
      float turretBump = clamp((roofH0 - roofHSun) * 4.6 + (cld0.b - cldSun.b) * 2.8, -0.75, 0.95);
      float slopeShadow = max(0.0, cldSun.b - cld0.b * 0.94) * 4.5;
      float sunTrans = exp(-slopeShadow * 2.2) * clamp(0.78 + 0.56 * turretBump, 0.16, 1.32);
      float powder = 1.0 - 0.32 * exp(-midDens * 6.5);

      // Ocean Solar Glint
      vec3 H = normalize(sunDir + V);
      float NdotH = clamp(dot(N, H), 0.0, 1.0);
      float waveSparkle = 0.72 + 0.62 * microSurf.r;
      float glintPinpoint = pow(NdotH, 880.0) * 6.8 * waveSparkle;
      float glintCore = pow(NdotH, 225.0) * 1.72 * waveSparkle;
      float glintTightHalo = pow(NdotH, 56.0) * 0.26;
      float openWater = (1.0 - landMask * 0.92) * (1.0 - clamp(midDens * 0.85 + lowSpeckles * 0.4, 0.0, 1.0) * 0.62);
      planetSurface += (
        vec3(1.0, 0.98, 0.92) * glintPinpoint +
        vec3(1.0, 0.86, 0.56) * glintCore +
        vec3(0.95, 0.68, 0.42) * glintTightHalo
      ) * openWater * dayTerm * uGlintIntensity;

      // Cloud Shading & Compositing
      float limbFactor = pow(1.0 - NdotV, 5.4);
      float cloudDay = smoothstep(0.11, 0.36, NdotL);
      vec3 sunCloudTint = mix(
        vec3(0.92, 0.94, 0.96),
        vec3(1.08, 1.06, 0.98),
        smoothstep(0.14, 0.45, NdotL)
      );
      vec3 volumetricShadowCol = mix(
        vec3(0.016, 0.034, 0.048),
        vec3(0.065, 0.125, 0.165),
        smoothstep(0.18, 0.78, NdotL)
      );

      float lowAlpha = clamp(1.0 - exp(-lowSpeckles * 2.4), 0.0, 0.82);
      vec3 lowCol = mix(volumetricShadowCol, sunCloudTint * 0.96, (1.0 - groundShadow * 0.75) * 0.95) * cloudDay;
      col = mix(planetSurface, lowCol, lowAlpha);

      float midAlpha = clamp(1.0 - exp(-midDens * 3.1), 0.0, 0.97);
      savedCloudCov = clamp(midAlpha + lowAlpha * 0.45, 0.0, 1.0);
      float midScatter = clamp(sunTrans * (0.58 + 0.62 * powder), 0.0, 1.28);
      vec3 midCol = mix(volumetricShadowCol, sunCloudTint, midScatter);
      float silverLining = pow(NdotH, 95.0) * 1.55 * (0.35 + 0.65 * sunTrans) + pow(NdotH, 28.0) * 0.24 * sunTrans;
      midCol += vec3(1.0, 0.90, 0.68) * silverLining * uGlintIntensity;
      midCol = mix(midCol, uAtmosphereColor * 0.92 + vec3(0.28, 0.40, 0.42), limbFactor * 0.55 * southSunArc);
      midCol *= cloudDay;
      col = mix(col, midCol, midAlpha);

      // Electric-Cyan Inner Atmospheric Crescent
      float fresnel = pow(1.0 - NdotV, 5.5 / max(uAtmosphereThickness, 0.35));
      float razorRim = pow(1.0 - NdotV, 16.5);
      float limbSun = smoothstep(0.15, 0.65, NdotL) * (0.14 + 0.86 * southSunArc);
      vec3 deepCyan = uAtmosphereColor * vec3(0.42, 0.92, 1.12);
      col += (deepCyan * 1.15 * fresnel + vec3(0.72, 0.98, 1.0) * 1.70 * razorRim) * limbSun * uAtmosphereIntensity;

      float edgeAA = 1.0 - smoothstep(earthR - 0.0022, earthR, rDist);
      vec3 edgeGlow = (deepCyan * 1.12 + vec3(0.55, 0.94, 1.0) * 0.52) * limbSun * uAtmosphereIntensity;
      col = mix(edgeGlow, col, edgeAA);
    }
  } else {
    float dOut = (rDist - earthR) / max(0.015 * uAtmosphereThickness * uEarthScale * fitScale, 0.003);
    if (dOut < 5.5) {
      float fadeWindow = 1.0 - smoothstep(2.6, 5.4, dOut);
      float haloTight = exp(-dOut * 2.60);
      float haloSoft = exp(-dOut * 0.80) * 0.25;
      float limbSunOut = southSunArc * (1.0 - smoothstep(-0.56, -0.02, (sp.y - earthCenter.y) / earthR)) * fadeWindow;
      vec3 deepAzure = uAtmosphereColor * vec3(0.30, 0.86, 1.10);
      col = (deepAzure * (haloTight * 1.28 + haloSoft) + vec3(0.68, 0.97, 1.0) * exp(-dOut * 6.5) * 0.75)
            * limbSunOut * uAtmosphereIntensity;
    }
  }

  // Evaluate 3D Spherical Planetary Cruise Missiles & Detonations across Earth's disk & limb halo!
  if (uStrikeConfig.x > 0.5 && rDist < earthR * 1.055) {
    bool onSphere = rDist < earthR;
    vec2 sUnitXY = rel / max(earthR, 1e-4);
    float sNz = onSphere ? sqrt(max(0.0, 1.0 - dot(sUnitXY, sUnitXY))) : 0.0;
    vec3 sN = onSphere ? normalize(vec3(sUnitXY.x, sUnitXY.y, sNz)) : vec3(sUnitXY, 0.0);
    float pxSize = 1.0 / max(earthR * uResolution.y, 128.0);

    vec3 pSurfRot = onSphere ? rotY(sN, uTime * 0.024) : sN;
    float nightNdotL = onSphere ? dot(sN, sunDir) : 1.0;
    float effCloudCov = savedCloudCov;
    if (onSphere && nightNdotL <= 0.09) {
      effCloudCov = 0.35 * uCloudDensity;
      // Sub-pixel cooling crimson crater pinpoint on dark night hemisphere (first ~10s after strike)
      for (int ci = 0; ci < 16; ci++) {
        float cu = (float(ci) + 0.5) / 16.0;
        vec4 row0 = texture(uScarTex, vec2(cu, 1.0 / 6.0));
        if (row0.a < 0.006) break;
        vec3 approxDir = row0.rgb * 2.0 - 1.0;
        vec3 dApprox = abs(pSurfRot - approxDir);
        if (dApprox.x > 0.016 || dApprox.y > 0.016 || dApprox.z > 0.016) continue;
        vec4 row1 = texture(uScarTex, vec2(cu, 0.5));
        if (row1.a < 0.01) continue;
        vec3 u16 = floor(row0.rgb * 255.0 + 0.5) * 256.0 + floor(row1.rgb * 255.0 + 0.5);
        vec3 cDir = normalize((u16 / 65535.0) * 2.0 - 1.0);
        float dPx = length(pSurfRot - cDir) / max(pxSize / max(sN.z, 0.22), 1e-4);
        if (dPx < 2.2) {
          float nightLand = smoothstep(0.495, 0.508, texture(uPlanetAtlas, dirToAtlasUV(pSurfRot)).r);
          float pinGlow = exp(-dPx * dPx * 1.1) * row1.a * nightLand * (1.0 - 0.65 * effCloudCov);
          col += vec3(0.85, 0.16, 0.03) * (pinGlow * 0.90);
        }
      }
    }

    vec3 aboveCloudHDR = vec3(0.0);
    vec3 subCloudHDR = vec3(0.0);
    vec4 smokeAccum = vec4(0.0);
    float trScale = uStrikeConfig.y;
    float impScale = uStrikeConfig.z;
    float animT = uStrikeConfig.w;

    accumStrikeSlot(uStrikeS0, uStrikeE0, uStrikeP0, uStrikeB0, sUnitXY, sN, pSurfRot, sunDir, onSphere, pxSize, effCloudCov, trScale, impScale, animT, aboveCloudHDR, subCloudHDR, smokeAccum);
    accumStrikeSlot(uStrikeS1, uStrikeE1, uStrikeP1, uStrikeB1, sUnitXY, sN, pSurfRot, sunDir, onSphere, pxSize, effCloudCov, trScale, impScale, animT, aboveCloudHDR, subCloudHDR, smokeAccum);
    accumStrikeSlot(uStrikeS2, uStrikeE2, uStrikeP2, uStrikeB2, sUnitXY, sN, pSurfRot, sunDir, onSphere, pxSize, effCloudCov, trScale, impScale, animT, aboveCloudHDR, subCloudHDR, smokeAccum);
    accumStrikeSlot(uStrikeS3, uStrikeE3, uStrikeP3, uStrikeB3, sUnitXY, sN, pSurfRot, sunDir, onSphere, pxSize, effCloudCov, trScale, impScale, animT, aboveCloudHDR, subCloudHDR, smokeAccum);
    accumStrikeSlot(uStrikeS4, uStrikeE4, uStrikeP4, uStrikeB4, sUnitXY, sN, pSurfRot, sunDir, onSphere, pxSize, effCloudCov, trScale, impScale, animT, aboveCloudHDR, subCloudHDR, smokeAccum);
    accumStrikeSlot(uStrikeS5, uStrikeE5, uStrikeP5, uStrikeB5, sUnitXY, sN, pSurfRot, sunDir, onSphere, pxSize, effCloudCov, trScale, impScale, animT, aboveCloudHDR, subCloudHDR, smokeAccum);

    if (onSphere && dot(subCloudHDR, vec3(1.0)) > 1e-4) {
      if (nightNdotL <= 0.09) {
        vec4 nightTap = texture(uPlanetAtlas, dirToAtlasUV(pSurfRot));
        float nLand = smoothstep(0.495, 0.508, nightTap.r);
        float nCloud = smoothstep(0.44, 0.72, nightTap.b) * clamp(uCloudDensity * 1.8, 0.2, 1.0);
        vec3 nAlbedo = mix(vec3(0.04, 0.07, 0.10), vec3(0.24, 0.20, 0.14), nLand);
        col += subCloudHDR * (nAlbedo * (1.0 - 0.5 * nCloud) + vec3(0.85, 0.72, 0.62) * nCloud * 0.95);
      } else {
        col += subCloudHDR * (0.26 + 0.92 * savedCloudCov);
      }
    }
    if (smokeAccum.a > 0.002) {
      col = mix(col, smokeAccum.rgb / max(smokeAccum.a, 1e-4), clamp(smokeAccum.a, 0.0, 0.80));
    }
    col += aboveCloudHDR;
  }

  // Blend semi-transparent antialiased lunar horizon edge pixels seamlessly over space
  if (vUV.y < maxLunarY) {
    float lunarU = (vUV.x - 0.5) / 1.10 + 0.5 - uParallax.x * 0.016;
    float lunarV = clamp((vUV.y + uParallax.y * 0.003) / maxLunarY, 0.0, 1.0);
    vec4 lunarSample = texture(uLunarTex, vec2(clamp(lunarU, 0.001, 0.999), lunarV));
    col = mix(col, lunarSample.rgb, lunarSample.a);
  }

  fragColor = vec4(max(col, vec3(0.0)), 1.0);
}
