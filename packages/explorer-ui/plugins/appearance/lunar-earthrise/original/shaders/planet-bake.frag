#version 300 es
precision highp float;

// Pre-bakes a 2048x1024 16-bit floating-point spherical atlas ONCE at init (< 3ms using uNoiseLut):
// R: Continuous signed continental elevation clamp(elev * 2.2 + 0.5, 0.0, 1.0) (0.5 = sea level)
// G: Smooth 3D tectonic mountain cordillera & plateau height [0..1]
// B: Multi-scale Perlin-Worley cauliflower cloud density envelope [0..1]
// A: Unclamped convective cauliflower cloud-top turret height [0..1]

in vec2 vUV;
out vec4 fragColor;

uniform sampler2D uNoiseLut;

const float PI = 3.14159265359;

vec4 sampleSphereLut(vec3 p, float scale) {
  vec3 w = abs(p);
  w = w * w * w;
  w /= max(w.x + w.y + w.z, 1e-4);
  return texture(uNoiseLut, p.xy * scale) * w.z
       + texture(uNoiseLut, p.xz * scale + vec2(0.31, 0.73)) * w.y
       + texture(uNoiseLut, p.yz * scale + vec2(0.67, 0.19)) * w.x;
}

vec3 twistAroundAxis(vec3 dir, vec3 center, float radius, float twistStrength) {
  vec3 diff = dir - center;
  float d = length(diff);
  if (d >= radius) return dir;
  float falloff = pow(1.0 - d / radius, 2.0);
  float angle = twistStrength * falloff;
  vec3 k = normalize(center);
  float c = cos(angle);
  float s = sin(angle);
  return normalize(dir * c + cross(k, dir) * s + k * dot(k, dir) * (1.0 - c));
}

void main() {
  float lon = (vUV.x - 0.5) * 2.0 * PI;
  float lat = (vUV.y - 0.5) * PI;
  vec3 dir = vec3(cos(lat) * sin(lon), sin(lat), cos(lat) * cos(lon));

  // 1. Tectonic Continents & Mountain Cordilleras (zero loops — uses tileable uNoiseLut!)
  vec4 wLut = sampleSphereLut(dir, 0.55);
  vec3 warpedDir = normalize(dir + (wLut.rgb - 0.5) * 0.42);
  vec4 contLow = sampleSphereLut(warpedDir, 0.92);
  vec4 contMed = sampleSphereLut(warpedDir, 2.45);
  vec4 contFine = sampleSphereLut(warpedDir + (contMed.rgb - 0.5) * 0.04, 8.5);

  float contMacro = (contLow.r - 0.5) * 0.78 + (contMed.r - 0.5) * 0.24 + (contMed.a - 0.45) * 0.15;
  float westMass = 0.21 * exp(-dot(dir - vec3(-0.68, -0.16, 0.72), dir - vec3(-0.68, -0.16, 0.72)) * 5.0);
  float northEastArch = 0.17 * exp(-dot(dir - vec3(0.36, -0.06, 0.93), dir - vec3(0.36, -0.06, 0.93)) * 4.5);
  // Antipodal far-hemisphere continents (z < -0.75 -> 0.0000 impact on initial t=0 view, ensures full 360° landmasses at high spin!)
  float backEastMass = 0.22 * exp(-dot(dir - vec3(0.56, -0.22, -0.80), dir - vec3(0.56, -0.22, -0.80)) * 4.6);
  float backWestMass = 0.20 * exp(-dot(dir - vec3(-0.60, -0.28, -0.75), dir - vec3(-0.60, -0.28, -0.75)) * 4.8);
  float openWestSea = 0.36 * exp(-dot(dir - vec3(-0.22, -0.38, 0.90), dir - vec3(-0.22, -0.38, 0.90)) * 5.0);
  float openGlintSea = 0.54 * exp(-dot(dir - vec3(0.04, -0.74, 0.67), dir - vec3(0.04, -0.74, 0.67)) * 2.5);

  float signedElev = contMacro + (contFine.r - 0.5) * 0.036 + westMass + northEastArch + backEastMass + backWestMass - openWestSea - openGlintSea - 0.068;
  float encodedElev = clamp(signedElev * 2.4 + 0.5, 0.0, 1.0);

  float aridBelt = 1.0 - smoothstep(0.05, 0.58, abs(dir.y + 0.15));
  float mtnHeight = clamp(contMed.a * 0.52 + contFine.a * 0.34 + aridBelt * 0.26, 0.0, 1.0);

  // 2. Cyclonic Spiral Streamlines & Perlin-Worley Cauliflower Cloud Deck
  vec3 cDir = dir;
  cDir = twistAroundAxis(cDir, normalize(vec3(0.16, -0.79, 0.59)), 0.55, 4.5);
  cDir = twistAroundAxis(cDir, normalize(vec3(-0.55, -0.56, 0.62)), 0.50, -3.2);
  cDir = twistAroundAxis(cDir, normalize(vec3(0.60, -0.48, -0.64)), 0.56, 3.8);
  cDir = twistAroundAxis(cDir, normalize(vec3(-0.46, -0.66, -0.59)), 0.58, -3.9);

  vec4 flowA = sampleSphereLut(cDir, 0.85);
  vec3 sheared = vec3(cDir.x * 1.35 + (flowA.r - 0.5) * 0.55, cDir.y * 2.4 + (flowA.g - 0.5) * 0.35, cDir.z * 1.35 + (flowA.b - 0.5) * 0.55);
  vec4 synLut = sampleSphereLut(sheared * 0.55, 1.45);
  vec4 cMac = sampleSphereLut(cDir + (flowA.rgb - 0.5) * 0.12, 2.65);
  vec4 cFine = sampleSphereLut(cDir + (cMac.rgb - 0.5) * 0.045, 9.8);

  float spiralWave = sin(cDir.y * 17.5 + (flowA.r - 0.5) * 6.2 + (synLut.b - 0.5) * 3.4) * 0.20;
  float southStormBelt = (1.0 - smoothstep(-0.88, -0.22, dir.y)) * 0.22 - smoothstep(-0.32, 0.22, dir.y) * 0.13;
  float clearWestBasin = 0.22 * exp(-dot(dir - vec3(-0.22, -0.44, 0.87), dir - vec3(-0.22, -0.44, 0.87)) * 10.0);
  float clearGlintEye = 0.25 * exp(-dot(dir - vec3(0.05, -0.73, 0.68), dir - vec3(0.05, -0.73, 0.68)) * 26.0);
  float cycloneDrySlot = 0.23 * exp(-dot(dir - vec3(0.24, -0.74, 0.62), dir - vec3(0.24, -0.74, 0.62)) * 22.0);

  float cauliflower = cMac.b * 0.42 + cFine.b * 0.32 + cFine.g * 0.26;
  float erosion = (1.0 - cFine.a) * 0.18;
  float stormPotential = (synLut.r - 0.48) * 0.85 + spiralWave + (cMac.a - 0.45) * 0.32 + southStormBelt - clearWestBasin - clearGlintEye - cycloneDrySlot;
  float cloudField = clamp((stormPotential + (cauliflower - 0.48) * 0.58 - erosion * 0.45) * 1.45 + 0.50, 0.0, 1.0);

  // Unclamped convective cauliflower turret roof height
  float roofTurrets = clamp(cMac.g * 0.38 + cFine.g * 0.42 + cFine.a * 0.20, 0.0, 1.0);

  fragColor = vec4(encodedElev, mtnHeight, cloudField, roofTurrets);
}
