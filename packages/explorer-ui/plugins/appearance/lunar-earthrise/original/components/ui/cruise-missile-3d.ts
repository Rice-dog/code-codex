import * as THREE from "three";
import { hexToRgb, type LunarEarthriseOptions } from "./options.mjs";
import {
  CLOUD_LAYER_ALT,
  DEORBIT_START_U,
  evalLayeredOrbitPoint,
  MAX_STRIKE_SLOTS,
  ORBIT_INSERT_U,
  type PlanetaryStrikeSystem,
} from "./planetary-strike-system";

// ============================================================================
// Elongated Single-Body 3D Ballistic Missile Theater (Smooth Attitude & Descent)
// ============================================================================
// 1. Zero Sudden Pitch-Up / Pitch-Down:
//    - Symmetric central-difference tangent along the C²-continuous trajectory
//    - Orbital-plane lateral stabilization + exponential quaternion slerp damping
// 2. Realistic Orbital Perspective Scaling:
//    - Climbs from small launch speck (0.22x) up to orbital cruise scale (1.00x)
//    - During gradual descent (u: 0.50 -> 0.87), slowly shrinks (1.00x -> 0.66x) as altitude drops
//    - Near target contact (u: 0.87 -> 1.00), rapidly tapers down (0.66x -> 0.03x) into the ground!
// 3. No Cheap Shockwaves / Plastic Spheres:
//    - Subtle 4..6px cloud-parting vapor wisps ONLY where real clouds exist
//    - Pinpoint ground-contact spark (0.00 -> 0.22s) followed by progressive thermal core swell,
//      paired with native 4K turbulent multi-lobe fire & sunlit smoke in `shaders/scene.frag`!

const SMOKE_STATIONS = 22;
const ORBIT_TRACE_STATIONS = 34;
const EARTH_PLANE_Z = -28.0;
const EARTH_DEPTH_RADIUS = 5.0;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp((x - e0) / Math.max(1e-5, e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

function configureAdditiveGlow<T extends THREE.Material>(mat: T): T {
  mat.transparent = true;
  mat.blending = THREE.CustomBlending;
  mat.blendEquation = THREE.AddEquation;
  mat.blendSrc = THREE.SrcAlphaFactor;
  mat.blendDst = THREE.OneFactor;
  mat.blendEquationAlpha = THREE.AddEquation;
  mat.blendSrcAlpha = THREE.ZeroFactor;
  mat.blendDstAlpha = THREE.OneFactor;
  mat.depthWrite = false;
  return mat;
}

function createSlenderMissileMaterial(params: {
  albedoHex: number;
  specHex: number;
  shininess: number;
  emissiveHex?: number;
  emissiveStrength?: number;
}): THREE.ShaderMaterial {
  const albedo = new THREE.Color(params.albedoHex);
  const spec = new THREE.Color(params.specHex);
  const emis = new THREE.Color(params.emissiveHex ?? 0x000000).multiplyScalar(
    params.emissiveStrength ?? 0.0,
  );

  return new THREE.ShaderMaterial({
    uniforms: {
      uAlbedo: { value: albedo },
      uSpec: { value: spec },
      uShininess: { value: params.shininess },
      uEmissive: { value: emis },
      uAlpha: { value: 1.0 },
    },
    transparent: true,
    vertexShader: `
      varying vec3 vWorldNormal;
      varying vec3 vViewDir;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        vViewDir = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 uAlbedo;
      uniform vec3 uSpec;
      uniform float uShininess;
      uniform vec3 uEmissive;
      uniform float uAlpha;
      varying vec3 vWorldNormal;
      varying vec3 vViewDir;
      void main() {
        if (uAlpha <= 0.01) discard;
        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(vViewDir);
        vec3 Lsun = normalize(vec3(0.16, -0.62, 0.77));
        vec3 Lfill = normalize(vec3(-0.30, 0.68, 0.66));
        float diffSun = max(dot(N, Lsun), 0.0);
        float diffFill = max(dot(N, Lfill), 0.0);
        vec3 H = normalize(Lsun + V);
        float specTerm = pow(max(dot(N, H), 0.0), uShininess);
        float rim = pow(1.0 - max(dot(N, V), 0.0), 3.0);
        vec3 lit = uAlbedo * (0.18 + 0.72 * diffSun + vec3(0.16, 0.22, 0.28) * diffFill)
                 + uSpec * (specTerm * 0.48 + rim * 0.16)
                 + uEmissive;
        gl_FragColor = vec4(lit, uAlpha);
      }
    `,
  });
}

function createLinearPlasmaJetMaterial(): THREE.ShaderMaterial {
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uCoreColor: { value: new THREE.Color(0xfffaf0) },
      uJetColor: { value: new THREE.Color(0xffcf82) },
      uIntensity: { value: 1.0 },
      uTime: { value: 0.0 },
    },
    side: THREE.DoubleSide,
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 uCoreColor;
      uniform vec3 uJetColor;
      uniform float uIntensity;
      uniform float uTime;
      varying vec2 vUv;
      void main() {
        // vUv.y = 1.0 is flush at the bell nozzle exit (z = 0); vUv.y = 0.0 is downstream flame tip (z = -L)
        float axial = clamp(1.0 - vUv.y, 0.0, 1.0);
        float r = abs(vUv.x - 0.5) * 2.0;

        // Strictly narrower than nozzle mouth (0.86 -> 0.12), tapering cleanly to a sharp needle point with ZERO lateral overhang!
        float jetWidth = 0.86 * (1.0 - 0.84 * pow(axial, 0.72));
        float rn = r / max(jetWidth, 0.02);
        if (rn >= 1.0) discard;

        float nozzleLip = smoothstep(0.0, 0.022, axial);
        float radialCore = exp(-rn * rn * 5.8);
        float radialSheath = exp(-rn * rn * 2.8) * (1.0 - rn * rn);

        float whiteCore = radialCore * exp(-axial * 3.6) * nozzleLip;
        float warmTongue = radialSheath * pow(max(0.0, 1.0 - axial), 1.35) * nozzleLip;
        float subtlePulse = 0.96 + 0.04 * sin(uTime * 22.0 - axial * 12.0);

        // Keep HDR <= 1.02 so composite bloom never creates ghost side-lines around the thin nozzle flame!
        vec3 col = (uCoreColor * (whiteCore * 0.92) + uJetColor * (warmTongue * 0.78)) * subtlePulse;
        float alpha = clamp((whiteCore * 0.95 + warmTongue * 0.76) * uIntensity, 0.0, 1.0);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
  return configureAdditiveGlow(mat);
}

function fractHash(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function noise2D(x: number, y: number, salt: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3.0 - 2.0 * fx);
  const uy = fy * fy * (3.0 - 2.0 * fy);
  const base = salt * 57.3;
  const a = fractHash(ix + iy * 57.0 + base);
  const b = fractHash(ix + 1.0 + iy * 57.0 + base);
  const c = fractHash(ix + (iy + 1.0) * 57.0 + base);
  const d = fractHash(ix + 1.0 + (iy + 1.0) * 57.0 + base);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbm2D(x: number, y: number, salt: number): number {
  return (
    0.52 * noise2D(x, y, salt) +
    0.31 * noise2D(x * 2.13 + 3.7, y * 2.13 - 2.1, salt + 11.0) +
    0.17 * noise2D(x * 4.37 - 5.2, y * 4.37 + 4.9, salt + 23.0)
  );
}

// Generates 5 distinct, non-symmetric directional blowout & filamentary plasma corona textures (ZERO repeating star!)
function createBlastCoronaVariantTexture(variantIdx: number): THREE.CanvasTexture {
  const size = 128;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d")!;
  const img = ctx.createImageData(size, size);
  const seed = variantIdx * 41.7 + 7.3;
  const jetCount = 2 + (variantIdx % 4);
  const jets: Array<{ ang: number; width: number; reach: number }> = [];
  for (let j = 0; j < jetCount; j++) {
    jets.push({
      ang: fractHash(seed + j * 13.1) * Math.PI * 2.0 - Math.PI,
      width: 0.22 + 0.38 * fractHash(seed + j * 19.7),
      reach: 0.48 + 0.46 * fractHash(seed + j * 29.3),
    });
  }
  const offX = (fractHash(seed + 3.1) - 0.5) * 0.22;
  const offY = (fractHash(seed + 5.9) - 0.5) * 0.22;

  for (let y = 0; y < size; y++) {
    const ny = (y / (size - 1)) * 2 - 1;
    for (let x = 0; x < size; x++) {
      const nx = (x / (size - 1)) * 2 - 1;
      const dx = nx - offX;
      const dy = ny - offY;
      const r = Math.hypot(dx, dy);
      const rEdge = Math.hypot(nx, ny);
      const ang = Math.atan2(dy, dx);
      const turb = fbm2D(nx * 3.2 + 4.0, ny * 3.2 + 4.0, seed);

      let jetSum = 0.0;
      for (let j = 0; j < jets.length; j++) {
        let dAng = Math.abs(ang - jets[j].ang);
        if (dAng > Math.PI) dAng = Math.PI * 2.0 - dAng;
        const cone = Math.exp(-Math.pow(dAng / jets[j].width, 1.8));
        const radial = Math.exp(-Math.pow(r / (jets[j].reach * (0.65 + 0.7 * turb)), 1.9));
        jetSum = Math.max(jetSum, cone * radial);
      }

      const irregularCore = Math.exp(-Math.pow(r / (0.28 + 0.26 * turb), 2.0));
      const fadeEdge = 1.0 - smoothstep(0.74, 0.99, rEdge);
      const val = (irregularCore * 0.92 + jetSum * (0.55 + 0.65 * turb)) * fadeEdge;
      const a = Math.round(clamp(val, 0, 1) * 255);
      const o = (y * size + x) * 4;
      img.data[o] = 255;
      img.data[o + 1] = 244;
      img.data[o + 2] = 224;
      img.data[o + 3] = a;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createPinpointGlowTexture(): THREE.CanvasTexture {
  const size = 128;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d")!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0.0, "rgba(255, 255, 255, 1.0)");
  g.addColorStop(0.10, "rgba(255, 248, 232, 0.90)");
  g.addColorStop(0.30, "rgba(255, 175, 95, 0.25)");
  g.addColorStop(1.0, "rgba(0, 0, 0, 0.0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// Generates 5 completely distinct asymmetric clumpy nebula/smoke puff textures (ZERO hollow flower ring!)
function createOrganicMistVariantTexture(variantIdx: number): THREE.CanvasTexture {
  const size = 96;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d")!;
  const img = ctx.createImageData(size, size);
  const seed = variantIdx * 67.3 + 19.1;
  const blobCount = 5 + (variantIdx % 3);
  const blobs: Array<{ cx: number; cy: number; rx: number; ry: number; w: number }> = [];
  for (let b = 0; b < blobCount; b++) {
    const spread = b === 0 ? 0.14 : 0.42;
    blobs.push({
      cx: (fractHash(seed + b * 11.3) - 0.5) * 2.0 * spread,
      cy: (fractHash(seed + b * 17.9) - 0.5) * 2.0 * spread,
      rx: 0.22 + 0.28 * fractHash(seed + b * 23.7),
      ry: 0.20 + 0.28 * fractHash(seed + b * 31.1),
      w: 0.55 + 0.45 * fractHash(seed + b * 37.3),
    });
  }

  for (let y = 0; y < size; y++) {
    const ny = (y / (size - 1)) * 2 - 1;
    for (let x = 0; x < size; x++) {
      const nx = (x / (size - 1)) * 2 - 1;
      const rEdge = Math.hypot(nx, ny);
      const warpX = (fbm2D(nx * 2.6 + 2.0, ny * 2.6, seed) - 0.5) * 0.34;
      const warpY = (fbm2D(nx * 2.6, ny * 2.6 + 5.0, seed + 7.0) - 0.5) * 0.34;
      const detail = fbm2D(nx * 4.8 + 8.0, ny * 4.8 - 3.0, seed + 15.0);

      let density = 0.0;
      for (let b = 0; b < blobs.length; b++) {
        const bl = blobs[b];
        const qx = (nx + warpX - bl.cx) / bl.rx;
        const qy = (ny + warpY - bl.cy) / bl.ry;
        density += Math.exp(-(qx * qx + qy * qy) * 1.65) * bl.w;
      }
      density = clamp(density * 0.58 * (0.55 + 0.85 * detail), 0, 1);
      const fadeEdge = 1.0 - smoothstep(0.72, 0.98, rEdge);
      const a = Math.round(clamp(density * fadeEdge, 0, 1) * 255);
      const o = (y * size + x) * 4;
      img.data[o] = 244;
      img.data[o + 1] = 247;
      img.data[o + 2] = 252;
      img.data[o + 3] = a;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createDarkShadowBlobTexture(): THREE.CanvasTexture {
  const size = 64;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d")!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0.0, "rgba(4, 10, 18, 0.50)");
  g.addColorStop(0.5, "rgba(4, 10, 18, 0.16)");
  g.addColorStop(1.0, "rgba(0, 0, 0, 0.0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  return new THREE.CanvasTexture(c);
}

function createSmokeRibbonTexture(): THREE.CanvasTexture {
  const w = 64;
  const h = 64;
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d")!;
  const img = ctx.createImageData(w, h);
  for (let y = 0; y < h; y++) {
    const ny = (y / (h - 1)) * 2 - 1;
    const crossAlpha = Math.exp(-ny * ny * 4.2);
    for (let x = 0; x < w; x++) {
      const turb = 0.86 + 0.14 * Math.sin((x / w) * Math.PI * 8.0 + ny * 2.2);
      const a = Math.round(clamp(crossAlpha * turb, 0, 1) * 255);
      const o = (y * w + x) * 4;
      img.data[o] = 255;
      img.data[o + 1] = 255;
      img.data[o + 2] = 255;
      img.data[o + 3] = a;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

// Computes orbital perspective visual scale along u in [0..1]:
// - Launch climb (0 -> 0.14): grows smoothly from 0.22x on ground to 1.00x in orbit
// - Orbital cruise (0.14 -> 0.50): steady 1.00x
// - Gradual descent (0.50 -> 0.87): slowly shrinks from 1.00x to 0.66x as altitude drops toward land
// - Terminal ground entry (0.87 -> 1.00): rapidly shrinks from 0.66x down to 0.03x into ground contact!
function evalMissilePerspectiveScale(u: number, visibleLaunch: boolean): number {
  let s = 1.0;
  if (visibleLaunch && u < 0.14) {
    s = 0.22 + 0.78 * smoothstep(0.0, 0.14, u);
  }
  if (u > DEORBIT_START_U) {
    if (u < 0.87) {
      s *= 1.0 - 0.34 * smoothstep(DEORBIT_START_U, 0.87, u);
    } else {
      const rem = clamp((1.0 - u) / 0.13, 0.0, 1.0);
      s *= 0.03 + 0.63 * Math.pow(rem, 1.55);
    }
  }
  return s;
}

export interface CruiseMissile3DTheater {
  update: (params: {
    dt: number;
    nowSec: number;
    parallax: { readonly x: number; readonly y: number };
    aspect: number;
    camZ: number;
    halfFovTan: number;
    opts: LunarEarthriseOptions;
    strikeSystem: PlanetaryStrikeSystem | null;
  }) => { active: boolean; boundsUV: [number, number, number, number] };
}

export function createCruiseMissile3DTheater(params: {
  scene: THREE.Scene;
  trackGeo: <T extends THREE.BufferGeometry>(g: T) => T;
  trackMat: <T extends THREE.Material>(m: T) => T;
  trackTex: <T extends THREE.Texture>(t: T) => T;
}): CruiseMissile3DTheater {
  const { scene, trackGeo, trackMat, trackTex } = params;

  const rootGroup = new THREE.Group();
  scene.add(rootGroup);

  const occluderGeo = trackGeo(new THREE.CircleGeometry(1.0, 96));
  const occluderMat = trackMat(
    new THREE.MeshBasicMaterial({
      colorWrite: false,
      depthWrite: true,
      depthTest: true,
    }),
  );
  const earthOccluder = new THREE.Mesh(occluderGeo, occluderMat);
  earthOccluder.renderOrder = -5;
  rootGroup.add(earthOccluder);

  const glowSpriteTex = trackTex(createPinpointGlowTexture());
  const coronaTexBank = Array.from({ length: 5 }, (_, v) => trackTex(createBlastCoronaVariantTexture(v)));
  const mistTexBank = Array.from({ length: 5 }, (_, v) => trackTex(createOrganicMistVariantTexture(v)));
  const cloudMistTex = mistTexBank[0];
  const shadowBlobTex = trackTex(createDarkShadowBlobTexture());
  const smokeRibbonTex = trackTex(createSmokeRibbonTexture());

  // Sleek, Elongated Intact Single-Body Spacecraft/ICBM (~13:1 fineness ratio, ZERO wings, crisp solar contrast)
  const nosePts: THREE.Vector2[] = [];
  for (let i = 0; i <= 12; i++) {
    const t = i / 12;
    const r = 0.0192 * Math.cos(t * Math.PI * 0.485);
    nosePts.push(new THREE.Vector2(Math.max(0.0005, r), t * 0.145));
  }
  const slenderNoseGeo = trackGeo(new THREE.LatheGeometry(nosePts, 18));
  slenderNoseGeo.rotateX(Math.PI * 0.5);
  slenderNoseGeo.translate(0, 0, 0.03);

  const slenderBodyGeo = trackGeo(new THREE.CylinderGeometry(0.0192, 0.0195, 0.36, 18));
  slenderBodyGeo.rotateX(Math.PI * 0.5);
  slenderBodyGeo.translate(0, 0, -0.15);

  const collarRingGeo = trackGeo(new THREE.CylinderGeometry(0.0200, 0.0200, 0.016, 18));
  collarRingGeo.rotateX(Math.PI * 0.5);

  const warheadStripeGeo = trackGeo(new THREE.CylinderGeometry(0.0198, 0.0198, 0.014, 18));
  warheadStripeGeo.rotateX(Math.PI * 0.5);
  warheadStripeGeo.translate(0, 0, 0.018);

  // Flared de Laval rocket engine bell nozzle (narrow throat at -0.329 -> flared exit lip at -0.357)
  const tailNozzleGeo = trackGeo(new THREE.CylinderGeometry(0.0118, 0.0168, 0.028, 18));
  tailNozzleGeo.rotateX(Math.PI * 0.5);
  tailNozzleGeo.translate(0, 0, -0.343);

  const longitudinalSpineGeo = trackGeo(new THREE.BoxGeometry(0.0045, 0.0045, 0.30));
  longitudinalSpineGeo.translate(0, 0.0198, -0.15);

  const tailRibGeo = trackGeo(new THREE.BoxGeometry(0.0075, 0.0024, 0.042));

  // Strictly nozzle-width (0.033 <= 0.0336 nozzle mouth!) 3-plane exhaust flame — ZERO lateral side-flame overhang!
  const jetPlaneA = new THREE.PlaneGeometry(0.033, 0.22);
  jetPlaneA.rotateX(Math.PI * 0.5);
  jetPlaneA.translate(0, 0, -0.11);
  const jetPlaneB = jetPlaneA.clone();
  jetPlaneB.rotateZ(Math.PI / 3);
  const jetPlaneC = jetPlaneA.clone();
  jetPlaneC.rotateZ((Math.PI * 2) / 3);
  trackGeo(jetPlaneA);
  trackGeo(jetPlaneB);
  trackGeo(jetPlaneC);

  const cloudMistPlaneGeo = trackGeo(new THREE.PlaneGeometry(1.0, 1.0));
  cloudMistPlaneGeo.rotateX(-Math.PI * 0.5);

  function buildRibbonBuffers(stations: number) {
    const vertCount = stations * 2;
    const posArr = new Float32Array(vertCount * 3);
    const colArr = new Float32Array(vertCount * 4);
    const uvArr = new Float32Array(vertCount * 2);
    const indices: number[] = [];
    for (let i = 0; i < stations; i++) {
      const u = i / (stations - 1);
      uvArr[i * 4 + 0] = u * 4.0;
      uvArr[i * 4 + 1] = 0.0;
      uvArr[i * 4 + 2] = u * 4.0;
      uvArr[i * 4 + 3] = 1.0;
      if (i < stations - 1) {
        const a = i * 2;
        const b = a + 1;
        const c = a + 2;
        const d = a + 3;
        indices.push(a, b, c, b, d, c);
      }
    }
    const geo = trackGeo(new THREE.BufferGeometry());
    geo.setAttribute("position", new THREE.BufferAttribute(posArr, 3));
    geo.setAttribute("color", new THREE.BufferAttribute(colArr, 4));
    geo.setAttribute("uv", new THREE.BufferAttribute(uvArr, 2));
    geo.setIndex(indices);
    return { geo, posArr, colArr };
  }

  interface MissileSlotRig {
    lastStrikeId: number;
    smoothedQuat: THREE.Quaternion;

    vehicleGroup: THREE.Group;
    hullMat: THREE.ShaderMaterial;
    darkTrimMat: THREE.ShaderMaterial;
    stripeMat: THREE.ShaderMaterial;

    jetGroup: THREE.Group;
    jetMat: THREE.ShaderMaterial;
    nozzleGlare: THREE.Sprite;
    nozzleGlareMat: THREE.SpriteMaterial;
    nosePlasmaSprite: THREE.Sprite;
    nosePlasmaMat: THREE.SpriteMaterial;

    cloudShadowMesh: THREE.Mesh;
    cloudShadowMat: THREE.MeshBasicMaterial;

    pierceUpMesh: THREE.Mesh;
    pierceUpMat: THREE.MeshBasicMaterial;
    pierceDownMesh: THREE.Mesh;
    pierceDownMat: THREE.MeshBasicMaterial;

    boostSmokeMesh: THREE.Mesh;
    boostSmokeGeo: THREE.BufferGeometry;
    boostSmokePos: Float32Array;
    boostSmokeCol: Float32Array;

    orbitTraceMesh: THREE.Mesh;
    orbitTraceGeo: THREE.BufferGeometry;
    orbitTracePos: Float32Array;
    orbitTraceCol: Float32Array;

    // Pinpoint 3D ground-zero core glint (paired with 4K turbulent fire & smoke in scene.frag!)
    impactPinSprite: THREE.Sprite;
    impactPinMat: THREE.SpriteMaterial;

    // 3D Stochastic Multi-Archetype Airburst Rig (5 corona & 5 mist texture variants + multi-puff 3D drift!)
    lastAirburstId: number;
    airFlashCoreSprite: THREE.Sprite;
    airFlashCoreMat: THREE.SpriteMaterial;
    airShockSprite: THREE.Sprite;
    airShockMat: THREE.SpriteMaterial;
    empStreakSprite: THREE.Sprite;
    empStreakMat: THREE.SpriteMaterial;
    airMistPuffs: Array<{ sprite: THREE.Sprite; mat: THREE.SpriteMaterial }>;
    airGlowLobes: Array<{ sprite: THREE.Sprite; mat: THREE.SpriteMaterial }>;
    airFrags: Array<{ sprite: THREE.Sprite; mat: THREE.SpriteMaterial }>;
  }

  const slotRigs: MissileSlotRig[] = [];

  for (let s = 0; s < MAX_STRIKE_SLOTS; s++) {
    const hullMat = trackMat(
      createSlenderMissileMaterial({
        albedoHex: 0xf0f5fa,
        specHex: 0xffffff,
        shininess: 40.0,
        emissiveHex: 0x1a2838,
        emissiveStrength: 0.22,
      }),
    );
    const darkTrimMat = trackMat(
      createSlenderMissileMaterial({
        albedoHex: 0x242e3a,
        specHex: 0xc4dcf4,
        shininess: 48.0,
        emissiveHex: 0x0c141e,
        emissiveStrength: 0.18,
      }),
    );
    const stripeMat = trackMat(
      createSlenderMissileMaterial({
        albedoHex: 0xe84820,
        specHex: 0xffc8b0,
        shininess: 30.0,
        emissiveHex: 0xd93810,
        emissiveStrength: 0.65,
      }),
    );

    const vehicleGroup = new THREE.Group();
    vehicleGroup.visible = false;
    vehicleGroup.add(
      new THREE.Mesh(slenderNoseGeo, darkTrimMat),
      new THREE.Mesh(warheadStripeGeo, stripeMat),
      new THREE.Mesh(slenderBodyGeo, hullMat),
      new THREE.Mesh(longitudinalSpineGeo, darkTrimMat),
      new THREE.Mesh(tailNozzleGeo, darkTrimMat),
    );
    for (const cz of [-0.07, -0.21]) {
      const cRing = new THREE.Mesh(collarRingGeo, darkTrimMat);
      cRing.position.z = cz;
      vehicleGroup.add(cRing);
    }
    for (let f = 0; f < 4; f++) {
      const ribHolder = new THREE.Group();
      ribHolder.position.z = -0.305;
      ribHolder.rotation.z = (f * Math.PI) / 2 + Math.PI * 0.25;
      const rib = new THREE.Mesh(tailRibGeo, darkTrimMat);
      rib.position.x = 0.018;
      ribHolder.add(rib);
      vehicleGroup.add(ribHolder);
    }

    const jetGroup = new THREE.Group();
    jetGroup.position.set(0, 0, -0.353);
    const jetMat = trackMat(createLinearPlasmaJetMaterial());
    jetGroup.add(
      new THREE.Mesh(jetPlaneA, jetMat),
      new THREE.Mesh(jetPlaneB, jetMat),
      new THREE.Mesh(jetPlaneC, jetMat),
    );
    vehicleGroup.add(jetGroup);

    const nozzleGlareMat = trackMat(
      configureAdditiveGlow(
        new THREE.SpriteMaterial({
          map: glowSpriteTex,
          color: 0xfff3dc,
          opacity: 0,
        }),
      ),
    );
    const nozzleGlare = new THREE.Sprite(nozzleGlareMat);
    nozzleGlare.position.set(0, 0, -0.36);
    vehicleGroup.add(nozzleGlare);

    const nosePlasmaMat = trackMat(
      configureAdditiveGlow(
        new THREE.SpriteMaterial({
          map: glowSpriteTex,
          color: 0xffdca0,
          opacity: 0,
        }),
      ),
    );
    const nosePlasmaSprite = new THREE.Sprite(nosePlasmaMat);
    nosePlasmaSprite.position.set(0, 0, 0.145);
    vehicleGroup.add(nosePlasmaSprite);

    rootGroup.add(vehicleGroup);

    const cloudShadowMat = trackMat(
      new THREE.MeshBasicMaterial({
        map: shadowBlobTex,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      }),
    );
    const cloudShadowMesh = new THREE.Mesh(cloudMistPlaneGeo, cloudShadowMat);
    cloudShadowMesh.visible = false;
    rootGroup.add(cloudShadowMesh);

    // Subtle, non-glowing translucent cloud-parting mist (NEVER looks like a cheap shockwave ring!)
    const pierceUpMat = trackMat(
      new THREE.MeshBasicMaterial({
        map: cloudMistTex,
        color: 0xeef5fc,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    const pierceUpMesh = new THREE.Mesh(cloudMistPlaneGeo, pierceUpMat);
    pierceUpMesh.visible = false;
    rootGroup.add(pierceUpMesh);

    const pierceDownMat = trackMat(
      new THREE.MeshBasicMaterial({
        map: cloudMistTex,
        color: 0xf4f6fa,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    const pierceDownMesh = new THREE.Mesh(cloudMistPlaneGeo, pierceDownMat);
    pierceDownMesh.visible = false;
    rootGroup.add(pierceDownMesh);

    const smokeBuf = buildRibbonBuffers(SMOKE_STATIONS);
    const smokeMat = trackMat(
      new THREE.MeshBasicMaterial({
        map: smokeRibbonTex,
        vertexColors: true,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    const boostSmokeMesh = new THREE.Mesh(smokeBuf.geo, smokeMat);
    boostSmokeMesh.frustumCulled = false;
    boostSmokeMesh.visible = false;
    rootGroup.add(boostSmokeMesh);

    const orbitBuf = buildRibbonBuffers(ORBIT_TRACE_STATIONS);
    // Non-blooming translucent white trajectory wake (NEVER causes additive side-halos!)
    const orbitMat = trackMat(
      new THREE.MeshBasicMaterial({
        map: smokeRibbonTex,
        vertexColors: true,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    const orbitTraceMesh = new THREE.Mesh(orbitBuf.geo, orbitMat);
    orbitTraceMesh.frustumCulled = false;
    orbitTraceMesh.visible = false;
    rootGroup.add(orbitTraceMesh);

    const impactPinMat = trackMat(
      configureAdditiveGlow(
        new THREE.SpriteMaterial({
          map: glowSpriteTex,
          color: 0xfff7ea,
          opacity: 0,
        }),
      ),
    );
    const impactPinSprite = new THREE.Sprite(impactPinMat);
    impactPinSprite.visible = false;
    rootGroup.add(impactPinSprite);

    const airFlashCoreMat = trackMat(
      configureAdditiveGlow(
        new THREE.SpriteMaterial({
          map: glowSpriteTex,
          color: 0xffffff,
          opacity: 0,
        }),
      ),
    );
    const airFlashCoreSprite = new THREE.Sprite(airFlashCoreMat);
    airFlashCoreSprite.visible = false;
    rootGroup.add(airFlashCoreSprite);

    const airShockMat = trackMat(
      configureAdditiveGlow(
        new THREE.SpriteMaterial({
          map: coronaTexBank[s % coronaTexBank.length],
          color: 0xffc878,
          opacity: 0,
        }),
      ),
    );
    const airShockSprite = new THREE.Sprite(airShockMat);
    airShockSprite.visible = false;
    rootGroup.add(airShockSprite);

    const empStreakMat = trackMat(
      configureAdditiveGlow(
        new THREE.SpriteMaterial({
          map: glowSpriteTex,
          color: 0x00f0ff,
          opacity: 0,
        }),
      ),
    );
    const empStreakSprite = new THREE.Sprite(empStreakMat);
    empStreakSprite.visible = false;
    rootGroup.add(empStreakSprite);

    const airMistPuffs: Array<{ sprite: THREE.Sprite; mat: THREE.SpriteMaterial }> = [];
    for (let p = 0; p < 3; p++) {
      const mMat = trackMat(
        new THREE.SpriteMaterial({
          map: mistTexBank[(s + p * 2) % mistTexBank.length],
          color: 0xd0d8e2,
          transparent: true,
          opacity: 0,
          depthWrite: false,
        }),
      );
      const mSpr = new THREE.Sprite(mMat);
      mSpr.visible = false;
      rootGroup.add(mSpr);
      airMistPuffs.push({ sprite: mSpr, mat: mMat });
    }

    const airGlowLobes: Array<{ sprite: THREE.Sprite; mat: THREE.SpriteMaterial }> = [];
    for (let g = 0; g < 2; g++) {
      const gMat = trackMat(
        configureAdditiveGlow(
          new THREE.SpriteMaterial({
            map: mistTexBank[(s + g * 3 + 1) % mistTexBank.length],
            color: 0xffa858,
            opacity: 0,
          }),
        ),
      );
      const gSpr = new THREE.Sprite(gMat);
      gSpr.visible = false;
      rootGroup.add(gSpr);
      airGlowLobes.push({ sprite: gSpr, mat: gMat });
    }

    const airFrags: Array<{ sprite: THREE.Sprite; mat: THREE.SpriteMaterial }> = [];
    for (let f = 0; f < 18; f++) {
      const fMat = trackMat(
        configureAdditiveGlow(
          new THREE.SpriteMaterial({
            map: glowSpriteTex,
            color: 0xffdc96,
            opacity: 0,
          }),
        ),
      );
      const fSprite = new THREE.Sprite(fMat);
      fSprite.visible = false;
      rootGroup.add(fSprite);
      airFrags.push({ sprite: fSprite, mat: fMat });
    }

    slotRigs.push({
      lastStrikeId: -1,
      lastAirburstId: -1,
      smoothedQuat: new THREE.Quaternion(),
      vehicleGroup,
      hullMat,
      darkTrimMat,
      stripeMat,
      jetGroup,
      jetMat,
      nozzleGlare,
      nozzleGlareMat,
      nosePlasmaSprite,
      nosePlasmaMat,
      cloudShadowMesh,
      cloudShadowMat,
      pierceUpMesh,
      pierceUpMat,
      pierceDownMesh,
      pierceDownMat,
      boostSmokeMesh,
      boostSmokeGeo: smokeBuf.geo,
      boostSmokePos: smokeBuf.posArr,
      boostSmokeCol: smokeBuf.colArr,
      orbitTraceMesh,
      orbitTraceGeo: orbitBuf.geo,
      orbitTracePos: orbitBuf.posArr,
      orbitTraceCol: orbitBuf.colArr,
      impactPinSprite,
      impactPinMat,
      airFlashCoreSprite,
      airFlashCoreMat,
      airShockSprite,
      airShockMat,
      empStreakSprite,
      empStreakMat,
      airMistPuffs,
      airGlowLobes,
      airFrags,
    });
  }

  const tmpSphereNow: [number, number, number] = [0, 0, 1];
  const tmpSpherePrev: [number, number, number] = [0, 0, 1];
  const tmpSphereNext: [number, number, number] = [0, 0, 1];
  const tmpPosNow = new THREE.Vector3();
  const tmpPosPrev = new THREE.Vector3();
  const tmpPosNext = new THREE.Vector3();
  const tmpPosSurf = new THREE.Vector3();
  const tmpPosAbove = new THREE.Vector3();
  const tmpVelDir = new THREE.Vector3();
  const tmpUpDir = new THREE.Vector3();
  const tmpRightDir = new THREE.Vector3();
  const tmpOrthoUp = new THREE.Vector3();
  const tmpCamDir = new THREE.Vector3();
  const tmpRibbonSide = new THREE.Vector3();
  const tmpCurRibPos = new THREE.Vector3();
  const tmpNextRibPos = new THREE.Vector3();
  const tmpDriftDir = new THREE.Vector3();
  const tmpMat4 = new THREE.Matrix4();
  const tmpTargetQuat = new THREE.Quaternion();
  const UNIT_Y = new THREE.Vector3(0, 1, 0);

  return {
    update({ dt, nowSec, parallax, aspect, camZ, halfFovTan, opts, strikeSystem }) {
      if (!strikeSystem || !strikeSystem.hasActiveStrikes) {
        rootGroup.visible = false;
        return { active: false, boundsUV: [2, 2, -2, -2] };
      }
      rootGroup.visible = true;

      const fitScale = clamp(aspect / 1.45, 0.68, 1.0);
      const earthCenterY = 0.755 + (0.856 - 0.755) * ((fitScale - 0.68) / 0.32) + opts.earthOffsetY;
      const earthR = 0.588 * opts.earthScale * fitScale;
      const parShiftU = parallax.x * 0.008;
      const parShiftV = parallax.y * 0.005;

      const sphereToWorld = (
        px: number,
        py: number,
        pz: number,
        outVec: THREE.Vector3,
        outUV?: [number, number],
      ) => {
        const u = 0.505 + (px * earthR) / aspect - parShiftU;
        const v = earthCenterY + py * earthR - parShiftV;
        const zWorld = EARTH_PLANE_Z + pz * EARTH_DEPTH_RADIUS;
        const distZ = camZ - zWorld;
        const halfH = distZ * halfFovTan;
        const halfW = halfH * aspect;
        outVec.set((u - 0.5) * 2.0 * halfW, (v - 0.5) * 2.0 * halfH, zWorld);
        if (outUV) {
          outUV[0] = u;
          outUV[1] = v;
        }
      };

      const occZ = EARTH_PLANE_Z - 0.03;
      const occDist = camZ - occZ;
      const occHalfH = occDist * halfFovTan;
      const occHalfW = occHalfH * aspect;
      const centerU = 0.505 - parShiftU;
      const centerV = earthCenterY - parShiftV;
      earthOccluder.position.set(
        (centerU - 0.5) * 2.0 * occHalfW,
        (centerV - 0.5) * 2.0 * occHalfH,
        occZ,
      );
      const occWorldRadius = earthR * 2.0 * occHalfH * 0.998;
      earthOccluder.scale.set(occWorldRadius, occWorldRadius, 1.0);

      const mScale = clamp(opts.missileScale ?? 1.0, 0.45, 2.2) * Math.sqrt(opts.earthScale);
      const trailScale = clamp(opts.missileTrail ?? 1.0, 0.25, 2.2);
      const impactScale = clamp(opts.missileImpact ?? 1.15, 0.2, 2.5);
      const [mR, mG, mB] = hexToRgb(opts.missileColor);
      const [iR, iG, iB] = hexToRgb(opts.missileImpactColor);
      const [cAR, cAG, cAB] = hexToRgb(opts.cursorPrimaryColor);
      const [cBR, cBG, cBB] = hexToRgb(opts.cursorSecondaryColor);
      const quatDamp = 1.0 - Math.exp(-Math.max(0.004, dt) * 20.0);

      let minU = 2.0;
      let minV = 2.0;
      let maxU = -2.0;
      let maxV = -2.0;
      let anyVisible = false;
      const tmpUV: [number, number] = [0.5, 0.5];

      const expandBoundsUV = (u: number, v: number, padU: number, padV: number) => {
        if (u - padU < minU) minU = u - padU;
        if (v - padV < minV) minV = v - padV;
        if (u + padU > maxU) maxU = u + padU;
        if (v + padV > maxV) maxV = v + padV;
        anyVisible = true;
      };

      const computeWorldSurfaceNormal = (nx: number, ny: number, nz: number, outN: THREE.Vector3) => {
        sphereToWorld(nx, ny, nz, tmpPosSurf);
        sphereToWorld(nx * 1.04, ny * 1.04, nz * 1.04, tmpPosAbove);
        outN.subVectors(tmpPosAbove, tmpPosSurf).normalize();
      };

      const hideAirburstRig = (rig: MissileSlotRig) => {
        rig.airFlashCoreSprite.visible = false;
        rig.airShockSprite.visible = false;
        rig.empStreakSprite.visible = false;
        for (let p = 0; p < rig.airMistPuffs.length; p++) {
          rig.airMistPuffs[p].sprite.visible = false;
        }
        for (let g = 0; g < rig.airGlowLobes.length; g++) {
          rig.airGlowLobes[g].sprite.visible = false;
        }
        for (let f = 0; f < rig.airFrags.length; f++) {
          rig.airFrags[f].sprite.visible = false;
        }
      };

      for (let i = 0; i < MAX_STRIKE_SLOTS; i++) {
        const tel = strikeSystem.telemetry[i];
        const rig = slotRigs[i];

        if (!tel.active) {
          rig.vehicleGroup.visible = false;
          rig.cloudShadowMesh.visible = false;
          rig.pierceUpMesh.visible = false;
          rig.pierceDownMesh.visible = false;
          rig.boostSmokeMesh.visible = false;
          rig.orbitTraceMesh.visible = false;
          rig.impactPinSprite.visible = false;
          hideAirburstRig(rig);
          continue;
        }

        // --- 1. Lower-Troposphere Launch Pad Exhaust Plume (strictly behind tail nozzle, NEVER flanking hull!) ---
        const curFlightU = tel.phase === "flight" ? tel.uPhase : tel.interceptedInAir ? tel.interceptU : 1.0;
        const aftSafeSmokeU = Math.min(tel.boostSmokeMaxU, Math.max(0.0, curFlightU - 0.034));
        if (tel.visibleLaunch && tel.boostSmokeAlpha > 0.01 && aftSafeSmokeU > 0.006 && tel.sWorld[2] > 0.0) {
          rig.boostSmokeMesh.visible = true;
          tmpDriftDir.set(0.05, 0.018, 0).multiplyScalar(tel.boostSmokeDrift * mScale);

          for (let k = 0; k < SMOKE_STATIONS; k++) {
            const frac = k / (SMOKE_STATIONS - 1);
            const uSample = aftSafeSmokeU * frac;
            evalLayeredOrbitPoint(
              tel.sWorld,
              tel.eWorld,
              tel.omega,
              tel.orbitAlt,
              true,
              uSample,
              tmpSphereNow,
            );
            sphereToWorld(tmpSphereNow[0], tmpSphereNow[1], tmpSphereNow[2], tmpCurRibPos, tmpUV);
            tmpCurRibPos.addScaledVector(tmpDriftDir, Math.sin(frac * Math.PI) * (1.0 - tel.boostSmokeAlpha));

            if (k === 0 || k === SMOKE_STATIONS - 1) {
              expandBoundsUV(tmpUV[0], tmpUV[1], 0.025, 0.025);
            }

            const uNext = Math.min(ORBIT_INSERT_U, uSample + 0.008);
            evalLayeredOrbitPoint(
              tel.sWorld,
              tel.eWorld,
              tel.omega,
              tel.orbitAlt,
              true,
              uNext,
              tmpSphereNext,
            );
            sphereToWorld(tmpSphereNext[0], tmpSphereNext[1], tmpSphereNext[2], tmpNextRibPos);
            tmpVelDir.subVectors(tmpNextRibPos, tmpCurRibPos);
            if (tmpVelDir.lengthSq() < 1e-8) tmpVelDir.set(0, 1, 0);
            tmpVelDir.normalize();

            tmpCamDir.set(0, 0, camZ).sub(tmpCurRibPos).normalize();
            tmpRibbonSide.crossVectors(tmpVelDir, tmpCamDir).normalize();

            const disp = 1.0 + (1.0 - tel.boostSmokeAlpha) * 1.15;
            const halfW = (0.0045 + 0.0065 * (1.0 - frac * 0.65)) * disp * mScale;
            const vOff = k * 6;
            rig.boostSmokePos[vOff + 0] = tmpCurRibPos.x - tmpRibbonSide.x * halfW;
            rig.boostSmokePos[vOff + 1] = tmpCurRibPos.y - tmpRibbonSide.y * halfW;
            rig.boostSmokePos[vOff + 2] = tmpCurRibPos.z - tmpRibbonSide.z * halfW;
            rig.boostSmokePos[vOff + 3] = tmpCurRibPos.x + tmpRibbonSide.x * halfW;
            rig.boostSmokePos[vOff + 4] = tmpCurRibPos.y + tmpRibbonSide.y * halfW;
            rig.boostSmokePos[vOff + 5] = tmpCurRibPos.z + tmpRibbonSide.z * halfW;

            const alpha =
              (1.0 - smoothstep(0.55, 1.0, frac)) *
              smoothstep(0.0, 0.14, frac) *
              Math.pow(tel.boostSmokeAlpha, 1.35) *
              0.32 *
              (1.0 - 0.68 * tel.localCloudCover);

            const cOff = k * 8;
            rig.boostSmokeCol[cOff + 0] = 0.90;
            rig.boostSmokeCol[cOff + 1] = 0.92;
            rig.boostSmokeCol[cOff + 2] = 0.95;
            rig.boostSmokeCol[cOff + 3] = alpha;
            rig.boostSmokeCol[cOff + 4] = 0.90;
            rig.boostSmokeCol[cOff + 5] = 0.92;
            rig.boostSmokeCol[cOff + 6] = 0.95;
            rig.boostSmokeCol[cOff + 7] = alpha;
          }
          (rig.boostSmokeGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
          (rig.boostSmokeGeo.attributes.color as THREE.BufferAttribute).needsUpdate = true;
        } else {
          rig.boostSmokeMesh.visible = false;
        }

        // Vacuum spaceflight realism: ZERO shock/wind rings around the spacecraft!
        rig.pierceUpMesh.visible = false;
        rig.pierceDownMesh.visible = false;
        rig.orbitTraceMesh.visible = false;

        // --- 2. Vacuum-Authentic Spacecraft Flight + Cyber-Malfunction Flicker ---
        if (tel.phase === "flight") {
          const uHead = tel.uPhase;
          const kin = evalLayeredOrbitPoint(
            tel.sWorld,
            tel.eWorld,
            tel.omega,
            tel.orbitAlt,
            tel.visibleLaunch,
            uHead,
            tmpSphereNow,
          );
          sphereToWorld(tmpSphereNow[0], tmpSphereNow[1], tmpSphereNow[2], tmpPosNow, tmpUV);

          // Symmetric central difference -> zero one-sided switching jitter at u -> 1!
          const du = 0.012;
          const uPrev = Math.max(0.0, uHead - du);
          const uNext = Math.min(1.0, uHead + du);
          evalLayeredOrbitPoint(
            tel.sWorld,
            tel.eWorld,
            tel.omega,
            tel.orbitAlt,
            tel.visibleLaunch,
            uPrev,
            tmpSpherePrev,
          );
          evalLayeredOrbitPoint(
            tel.sWorld,
            tel.eWorld,
            tel.omega,
            tel.orbitAlt,
            tel.visibleLaunch,
            uNext,
            tmpSphereNext,
          );
          sphereToWorld(tmpSpherePrev[0], tmpSpherePrev[1], tmpSpherePrev[2], tmpPosPrev);
          sphereToWorld(tmpSphereNext[0], tmpSphereNext[1], tmpSphereNext[2], tmpPosNext);
          const worldStepDist = tmpPosNext.distanceTo(tmpPosPrev);
          const worldPerU = worldStepDist / Math.max(1e-5, uNext - uPrev);
          tmpVelDir.subVectors(tmpPosNext, tmpPosPrev);

          const pLen = Math.hypot(tmpSphereNow[0], tmpSphereNow[1], tmpSphereNow[2]) || 1;
          const nx = tmpSphereNow[0] / pLen;
          const ny = tmpSphereNow[1] / pLen;
          const nz = tmpSphereNow[2] / pLen;
          computeWorldSurfaceNormal(nx, ny, nz, tmpUpDir);

          if (tmpVelDir.lengthSq() < 1e-8) {
            tmpVelDir.copy(tmpUpDir);
          } else {
            tmpVelDir.normalize();
          }

          // When cyber-infected by a user click, add erratic avionics guidance wobble prior to detonation!
          if (tel.glitchInfected) {
            const gTwitch = (0.04 + 0.09 * tel.glitchProg) * Math.sin(nowSec * 52.0 + tel.id * 4.3);
            const gPitch = (0.03 + 0.07 * tel.glitchProg) * Math.cos(nowSec * 67.0 + tel.id * 2.7);
            tmpVelDir.addScaledVector(tmpUpDir, gPitch).normalize();
            tmpUpDir.addScaledVector(tmpVelDir, -gTwitch).normalize();
          }

          tmpRightDir.crossVectors(tmpUpDir, tmpVelDir);
          if (tmpRightDir.lengthSq() < 1e-5) {
            tmpRightDir.set(0, 0, 1).cross(tmpVelDir);
          }
          tmpRightDir.normalize();
          tmpOrthoUp.crossVectors(tmpVelDir, tmpRightDir).normalize();
          tmpMat4.makeBasis(tmpRightDir, tmpOrthoUp, tmpVelDir);
          tmpTargetQuat.setFromRotationMatrix(tmpMat4);

          if (rig.lastStrikeId !== tel.id) {
            rig.lastStrikeId = tel.id;
            rig.smoothedQuat.copy(tmpTargetQuat);
          } else {
            rig.smoothedQuat.slerp(tmpTargetQuat, tel.glitchInfected ? 0.65 : quatDamp);
          }

          // Cloud-Layer Occlusion below CLOUD_LAYER_ALT
          const aboveCloudBlend = smoothstep(CLOUD_LAYER_ALT * 0.60, CLOUD_LAYER_ALT * 1.15, kin.alt);
          const subCloudAlpha = 1.0 - 0.82 * tel.localCloudCover;
          const layerAlpha = subCloudAlpha + (1.0 - subCloudAlpha) * aboveCloudBlend;

          // Perspective altitude & ground-entry scale curve!
          const perspScale = evalMissilePerspectiveScale(uHead, tel.visibleLaunch);
          const vehicleScale = 0.84 * mScale * perspScale;

          rig.vehicleGroup.visible = vehicleScale > 0.015;
          rig.vehicleGroup.position.copy(tmpPosNow);
          rig.vehicleGroup.quaternion.copy(rig.smoothedQuat);
          rig.vehicleGroup.scale.setScalar(Math.max(0.01, vehicleScale));

          rig.hullMat.uniforms.uAlpha.value = layerAlpha;
          rig.darkTrimMat.uniforms.uAlpha.value = layerAlpha;
          rig.stripeMat.uniforms.uAlpha.value = layerAlpha;

          // Strictly Centered Nozzle Tail Flame (ZERO side overhang!) + Slightly-Longer White Trajectory Wake!
          const climbBoost = tel.visibleLaunch && uHead < ORBIT_INSERT_U ? 1.08 - 0.14 * (uHead / ORBIT_INSERT_U) : 0.94;
          const terminalThrottle = 1.0 - 0.38 * smoothstep(0.82, 0.99, uHead);
          const glitchSputter = tel.glitchInfected
            ? 0.65 + 0.35 * Math.sin(nowSec * 62.0 + tel.id * 3.7)
            : 1.0;
          const thrustLevel = climbBoost * terminalThrottle * glitchSputter;

          rig.jetGroup.visible = true;
          rig.jetGroup.position.set(0, 0, -0.352);
          const lenScale = (0.85 + 0.25 * thrustLevel) * (0.78 + 0.26 * trailScale);
          rig.jetGroup.scale.set(0.96, 0.96, lenScale);
          rig.jetMat.uniforms.uJetColor.value.setRGB(mR, mG, mB);
          rig.jetMat.uniforms.uIntensity.value = 0.62 * thrustLevel * layerAlpha;
          rig.jetMat.uniforms.uTime.value = nowSec;

          // Subtle pinpoint strictly inside nozzle mouth (low opacity so zero bloom ghosting!)
          rig.nozzleGlare.visible = true;
          rig.nozzleGlare.position.set(0, 0, -0.354);
          rig.nozzleGlareMat.color.setRGB(
            clamp(mR * 0.45 + 0.50, 0, 1),
            clamp(mG * 0.45 + 0.48, 0, 1),
            clamp(mB * 0.45 + 0.42, 0, 1),
          );
          rig.nozzleGlareMat.opacity = 0.38 * thrustLevel * layerAlpha;
          rig.nozzleGlare.scale.setScalar(0.022);

          // Pure-White Curved Trajectory Wake slightly longer than the tail flame (~2.4x flame length, strictly aft of nozzle!)
          const safeWorldPerU = Math.max(0.08, worldPerU);
          const uNozzle = uHead - (0.358 * vehicleScale) / safeWorldPerU;
          const flameWorldLen = 0.22 * lenScale * vehicleScale;
          const duFlame = flameWorldLen / safeWorldPerU;
          const uTrailHead = uNozzle - duFlame * 0.18;
          const minWakeU = tel.visibleLaunch ? 0.012 : 0.0;
          const uTrailTail = Math.max(minWakeU, uNozzle - duFlame * (2.55 * (0.75 + 0.30 * trailScale)));

          if (uTrailHead - uTrailTail > 0.004 && vehicleScale > 0.02) {
            rig.orbitTraceMesh.visible = true;
            const terminalWakeFade = 1.0 - 0.65 * smoothstep(0.92, 1.0, uHead);
            for (let k = 0; k < ORBIT_TRACE_STATIONS; k++) {
              const frac = k / (ORBIT_TRACE_STATIONS - 1);
              const uSample = uTrailTail + (uTrailHead - uTrailTail) * frac;
              const sampleKin = evalLayeredOrbitPoint(
                tel.sWorld,
                tel.eWorld,
                tel.omega,
                tel.orbitAlt,
                tel.visibleLaunch,
                uSample,
                tmpSphereNow,
              );
              sphereToWorld(tmpSphereNow[0], tmpSphereNow[1], tmpSphereNow[2], tmpCurRibPos, tmpUV);
              if (k === 0 || k === ORBIT_TRACE_STATIONS - 1) {
                expandBoundsUV(tmpUV[0], tmpUV[1], 0.02, 0.02);
              }

              tmpCamDir.set(0, 0, camZ).sub(tmpCurRibPos).normalize();
              tmpRibbonSide.crossVectors(tmpVelDir, tmpCamDir).normalize();
              const halfW = (0.0038 + 0.0082 * frac) * vehicleScale;
              const vOff = k * 6;
              rig.orbitTracePos[vOff + 0] = tmpCurRibPos.x - tmpRibbonSide.x * halfW;
              rig.orbitTracePos[vOff + 1] = tmpCurRibPos.y - tmpRibbonSide.y * halfW;
              rig.orbitTracePos[vOff + 2] = tmpCurRibPos.z - tmpRibbonSide.z * halfW;
              rig.orbitTracePos[vOff + 3] = tmpCurRibPos.x + tmpRibbonSide.x * halfW;
              rig.orbitTracePos[vOff + 4] = tmpCurRibPos.y + tmpRibbonSide.y * halfW;
              rig.orbitTracePos[vOff + 5] = tmpCurRibPos.z + tmpRibbonSide.z * halfW;

              const aboveCld = smoothstep(CLOUD_LAYER_ALT * 0.65, CLOUD_LAYER_ALT * 1.15, sampleKin.alt);
              const veil = (1.0 - 0.78 * tel.localCloudCover) + 0.78 * tel.localCloudCover * aboveCld;
              const tipBlend = 1.0 - 0.35 * smoothstep(0.84, 1.0, frac);
              const a =
                Math.pow(smoothstep(0.0, 0.92, frac), 1.45) *
                tipBlend *
                0.56 *
                veil *
                terminalWakeFade;
              const cOff = k * 8;
              rig.orbitTraceCol[cOff + 0] = 0.95;
              rig.orbitTraceCol[cOff + 1] = 0.97;
              rig.orbitTraceCol[cOff + 2] = 1.00;
              rig.orbitTraceCol[cOff + 3] = a;
              rig.orbitTraceCol[cOff + 4] = 0.95;
              rig.orbitTraceCol[cOff + 5] = 0.97;
              rig.orbitTraceCol[cOff + 6] = 1.00;
              rig.orbitTraceCol[cOff + 7] = a;
            }
            (rig.orbitTraceGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
            (rig.orbitTraceGeo.attributes.color as THREE.BufferAttribute).needsUpdate = true;
          } else {
            rig.orbitTraceMesh.visible = false;
          }

          // Zero nosecone wind/shock glow in vacuum space; subtle thermal glow ONLY on final dense-air plunge (u > 0.90)
          const denseReentry = uHead > 0.90 ? smoothstep(0.90, 0.97, uHead) : 0.0;
          if (denseReentry > 0.02) {
            rig.nosePlasmaSprite.visible = true;
            rig.nosePlasmaMat.opacity = denseReentry * 0.55 * layerAlpha;
            rig.nosePlasmaSprite.scale.setScalar(0.048 + 0.028 * denseReentry);
          } else {
            rig.nosePlasmaSprite.visible = false;
          }

          // Real Solar Shadow projected down onto cloud deck far below spacecraft
          if (kin.alt > CLOUD_LAYER_ALT * 1.08 && nz > 0.08) {
            const rCloud = 1.0 + CLOUD_LAYER_ALT;
            rig.cloudShadowMesh.visible = true;
            sphereToWorld(nx * rCloud, ny * rCloud, nz * rCloud, rig.cloudShadowMesh.position);
            rig.cloudShadowMesh.quaternion.setFromUnitVectors(UNIT_Y, tmpUpDir);
            const shSize = (0.11 + (kin.alt - CLOUD_LAYER_ALT) * 1.25) * mScale * perspScale;
            rig.cloudShadowMesh.scale.set(shSize, 1.0, shSize * 0.65);
            rig.cloudShadowMat.opacity = aboveCloudBlend * (0.18 + 0.30 * tel.localCloudCover);
          } else {
            rig.cloudShadowMesh.visible = false;
          }

          rig.impactPinSprite.visible = false;

          // If clicked & cyber-infected, strobe crisp neon cyan/magenta horizontal glitch slices right beside the flying hull!
          if (tel.glitchInfected) {
            rig.airFlashCoreSprite.visible = false;
            rig.airShockSprite.visible = false;
            for (let p = 0; p < rig.airMistPuffs.length; p++) {
              rig.airMistPuffs[p].sprite.visible = false;
            }
            for (let g = 0; g < rig.airGlowLobes.length; g++) {
              rig.airGlowLobes[g].sprite.visible = false;
            }
            const strobeRate = 24.0 + 28.0 * tel.glitchProg;
            const tick = Math.floor(nowSec * strobeRate + tel.id * 3.1);
            const gate = ((Math.sin(tick * 12.9898) * 43758.5453) % 1 + 1) % 1;
            const activeFlicker = gate < 0.58 + 0.34 * tel.glitchProg;

            if (activeFlicker) {
              const sideSign = ((tick & 1) === 0 ? 1 : -1) * (0.022 + 0.026 * gate) * mScale;
              const upOff = ((((tick * 7) & 3) - 1.5) * 0.010) * mScale;
              rig.empStreakSprite.visible = true;
              rig.empStreakSprite.position
                .copy(tmpPosNow)
                .addScaledVector(tmpRightDir, sideSign)
                .addScaledVector(tmpOrthoUp, upOff);
              const useColA = (tick & 2) === 0;
              rig.empStreakMat.color.setRGB(
                useColA ? cAR : cBR,
                useColA ? cAG : cBG,
                useColA ? cAB : cBB,
              );
              const sliceW = (0.075 + 0.065 * tel.glitchProg) * mScale * (0.5 + 0.5 * perspScale);
              rig.empStreakSprite.scale.set(sliceW, sliceW * 0.15, 1.0);
              rig.empStreakMat.opacity = (0.68 + 0.28 * tel.glitchProg) * layerAlpha;

              for (let f = 0; f < 3; f++) {
                const frag = rig.airFrags[f];
                const fHash = ((Math.sin((tick + f * 5.7) * 78.233) * 43758.5453) % 1 + 1) % 1;
                if (fHash > 0.32) {
                  frag.sprite.visible = true;
                  const lat = (fHash - 0.5) * 0.085 * mScale;
                  const ax = (((f - 1) * 0.09) + (fHash - 0.5) * 0.04) * vehicleScale;
                  frag.sprite.position
                    .copy(tmpPosNow)
                    .addScaledVector(tmpVelDir, ax)
                    .addScaledVector(tmpRightDir, lat);
                  const cPick = f === 0 ? [cAR, cAG, cAB] : f === 1 ? [cBR, cBG, cBB] : [1.0, 0.95, 0.2];
                  frag.mat.color.setRGB(cPick[0], cPick[1], cPick[2]);
                  const bw = (0.042 + 0.038 * fHash) * mScale;
                  frag.sprite.scale.set(bw, bw * 0.18, 1.0);
                  frag.mat.opacity = (0.62 + 0.32 * tel.glitchProg) * layerAlpha;
                } else {
                  frag.sprite.visible = false;
                }
              }
              for (let f = 3; f < rig.airFrags.length; f++) {
                rig.airFrags[f].sprite.visible = false;
              }
            } else {
              hideAirburstRig(rig);
            }
            expandBoundsUV(tmpUV[0], tmpUV[1], 0.065 * mScale, 0.055 * mScale);
          } else {
            hideAirburstRig(rig);
            expandBoundsUV(tmpUV[0], tmpUV[1], 0.04 * mScale, 0.04 * mScale);
          }
        } else if (tel.interceptedInAir) {
          // ===================================================================
          // 3A. Unobstructed Delayed Mid-Air Cyber/Warhead Detonation in Space!
          // ===================================================================
          rig.vehicleGroup.visible = false;
          rig.cloudShadowMesh.visible = false;
          rig.orbitTraceMesh.visible = false;

          const uInt = tel.interceptU;
          const airKin = evalLayeredOrbitPoint(
            tel.sWorld,
            tel.eWorld,
            tel.omega,
            tel.orbitAlt,
            tel.visibleLaunch,
            uInt,
            tmpSphereNow,
          );
          if (tmpSphereNow[2] <= 0.0) {
            rig.impactPinSprite.visible = false;
            hideAirburstRig(rig);
            continue;
          }

          sphereToWorld(tmpSphereNow[0], tmpSphereNow[1], tmpSphereNow[2], tmpPosNow, tmpUV);

          const du = 0.012;
          evalLayeredOrbitPoint(
            tel.sWorld,
            tel.eWorld,
            tel.omega,
            tel.orbitAlt,
            tel.visibleLaunch,
            Math.max(0.0, uInt - du),
            tmpSpherePrev,
          );
          evalLayeredOrbitPoint(
            tel.sWorld,
            tel.eWorld,
            tel.omega,
            tel.orbitAlt,
            tel.visibleLaunch,
            Math.min(1.0, uInt + du),
            tmpSphereNext,
          );
          sphereToWorld(tmpSpherePrev[0], tmpSpherePrev[1], tmpSpherePrev[2], tmpPosPrev);
          sphereToWorld(tmpSphereNext[0], tmpSphereNext[1], tmpSphereNext[2], tmpPosNext);
          tmpVelDir.subVectors(tmpPosNext, tmpPosPrev);

          const pLen = Math.hypot(tmpSphereNow[0], tmpSphereNow[1], tmpSphereNow[2]) || 1;
          computeWorldSurfaceNormal(
            tmpSphereNow[0] / pLen,
            tmpSphereNow[1] / pLen,
            tmpSphereNow[2] / pLen,
            tmpUpDir,
          );
          if (tmpVelDir.lengthSq() < 1e-8) tmpVelDir.copy(tmpUpDir);
          else tmpVelDir.normalize();
          tmpRightDir.crossVectors(tmpUpDir, tmpVelDir);
          if (tmpRightDir.lengthSq() < 1e-5) tmpRightDir.set(0, 0, 1).cross(tmpVelDir);
          tmpRightDir.normalize();
          tmpOrthoUp.crossVectors(tmpVelDir, tmpRightDir).normalize();

          const tSec = tel.ageSec;
          const aboveCloudBlend = smoothstep(CLOUD_LAYER_ALT * 0.60, CLOUD_LAYER_ALT * 1.15, airKin.alt);
          const airVeil = (1.0 - 0.72 * tel.localCloudCover) + 0.72 * tel.localCloudCover * aboveCloudBlend;
          const perspAtInt = evalMissilePerspectiveScale(uInt, tel.visibleLaunch);

          // Rich per-explosion stochastic seed bank -> every infected missile detonates with a unique morphology!
          const sBase = tel.seed * 97.31 + tel.id * 17.73;
          const r0 = fractHash(sBase + 1.1);
          const r1 = fractHash(sBase + 2.3);
          const r2 = fractHash(sBase + 3.7);
          const r3 = fractHash(sBase + 5.9);
          const r4 = fractHash(sBase + 8.3);
          const r5 = fractHash(sBase + 13.7);
          // 4 distinct archetypes: 0 = Cyber-EMP Plasma Overload, 1 = Lopsided Fuel Fireball,
          // 2 = Staggered 1-2 Secondary Detonation, 3 = Directional Shrapnel Blowout!
          const archetype = Math.min(3, Math.floor(r0 * 4.0));
          const isCyberDominant = archetype === 0;
          const isDoubleBlast = archetype === 2;
          const isDirectionalBlowout = archetype === 3;

          if (rig.lastAirburstId !== tel.id) {
            rig.lastAirburstId = tel.id;
            const cIdx = Math.floor(r1 * coronaTexBank.length) % coronaTexBank.length;
            rig.airShockMat.map = coronaTexBank[cIdx];
            rig.airShockMat.needsUpdate = true;
            for (let p = 0; p < rig.airMistPuffs.length; p++) {
              const mIdx = Math.floor(fractHash(sBase + 21.0 + p * 7.3) * mistTexBank.length) % mistTexBank.length;
              rig.airMistPuffs[p].mat.map = mistTexBank[mIdx];
              rig.airMistPuffs[p].mat.needsUpdate = true;
            }
            for (let g = 0; g < rig.airGlowLobes.length; g++) {
              const gIdx = Math.floor(fractHash(sBase + 43.0 + g * 11.1) * mistTexBank.length) % mistTexBank.length;
              rig.airGlowLobes[g].mat.map = g === 0 ? coronaTexBank[(cIdx + 2) % coronaTexBank.length] : mistTexBank[gIdx];
              rig.airGlowLobes[g].mat.needsUpdate = true;
            }
          }

          const airScale =
            (0.68 + 0.56 * perspAtInt) *
            mScale *
            Math.sqrt(clamp(impactScale, 0.4, 2.5)) *
            tel.yieldScale;

          expandBoundsUV(tmpUV[0], tmpUV[1], 0.16 * airScale + 0.045, 0.14 * airScale + 0.045);

          // Optional secondary detonation pulse for Archetype 2 (staggered 1-2 warhead/tank chain explosion!)
          const secDelay = 0.18 + 0.13 * r2;
          const tSec2 = isDoubleBlast ? Math.max(0.0, tSec - secDelay) : 0.0;
          const secTriggered = isDoubleBlast && tSec >= secDelay;
          const secOffFwd = (0.055 + 0.065 * r3) * airScale;
          const secOffLat = (r4 - 0.5) * 0.085 * airScale;

          // 1. Primary & Secondary High-Energy Detonation Flash
          const flash1 = tSec < 0.32 ? Math.exp(-tSec * (isCyberDominant ? 11.5 : 9.0)) : 0.0;
          const flash2 = secTriggered && tSec2 < 0.34 ? Math.exp(-tSec2 * 8.5) * 1.15 : 0.0;
          const activeFlash = Math.max(flash1, flash2);
          if (activeFlash > 0.015) {
            rig.airFlashCoreSprite.visible = true;
            rig.airFlashCoreSprite.position.copy(tmpPosNow);
            if (flash2 > flash1) {
              rig.airFlashCoreSprite.position
                .addScaledVector(tmpVelDir, secOffFwd)
                .addScaledVector(tmpRightDir, secOffLat);
            }
            const cybMix = isCyberDominant ? 0.85 : 0.25 + 0.35 * r5;
            rig.airFlashCoreMat.color.setRGB(
              1.30 * (1.0 - cybMix * 0.35) + cybMix * (cAR * 1.35 + 0.35),
              1.24 * (1.0 - cybMix * 0.30) + cybMix * (cAG * 1.35 + 0.30),
              1.12 * (1.0 - cybMix * 0.20) + cybMix * (cAB * 1.45 + 0.35),
            );
            const fStretchX = 0.82 + 0.52 * r1;
            const fStretchY = 0.78 + 0.48 * r2;
            const baseFlSize = (0.20 + 0.38 * (1.0 - Math.min(1.0, activeFlash * 0.85))) * airScale;
            rig.airFlashCoreSprite.scale.set(baseFlSize * fStretchX, baseFlSize * fStretchY, 1.0);
            rig.airFlashCoreMat.rotation = r3 * Math.PI * 2.0;
            rig.airFlashCoreMat.opacity = Math.min(1.0, activeFlash) * airVeil;
          } else {
            rig.airFlashCoreSprite.visible = false;
          }

          // 2. Asymmetric Multi-Stage Thermal / Plasma Core Fireball
          const fireLife = 0.95 + 0.55 * r4;
          if (tSec < fireLife) {
            const effT = secTriggered ? tSec2 * 0.85 : tSec;
            const empSpike = Math.exp(-effT * 8.0);
            const warheadBloom =
              smoothstep(0.0, 0.09, effT) * Math.exp(-Math.max(0.0, effT - 0.10) * (2.2 + 1.4 * r1));
            const coreEnergy = clamp(Math.max(empSpike, warheadBloom), 0, 1);
            rig.impactPinSprite.visible = coreEnergy > 0.01;
            rig.impactPinSprite.position
              .copy(tmpPosNow)
              .addScaledVector(tmpVelDir, secTriggered ? secOffFwd * 0.75 : (r2 - 0.5) * 0.03 * airScale)
              .addScaledVector(tmpRightDir, secTriggered ? secOffLat * 0.75 : (r3 - 0.5) * 0.03 * airScale);

            const coolShift = smoothstep(0.10, fireLife * 0.85, tSec);
            if (isCyberDominant) {
              const useSec = r5 > 0.55;
              const cr = useSec ? cBR : cAR;
              const cg = useSec ? cBG : cAG;
              const cb = useSec ? cBB : cAB;
              rig.impactPinMat.color.setRGB(
                clamp(0.55 * (1.0 - coolShift) + cr * 1.15, 0, 1.3),
                clamp(0.55 * (1.0 - coolShift) + cg * 1.15, 0, 1.3),
                clamp(0.65 * (1.0 - coolShift) + cb * 1.25, 0, 1.3),
              );
            } else {
              // Vary thermal hue per explosion from white-amber to deep crimson-orange!
              const tempBias = 0.75 + 0.50 * r5;
              rig.impactPinMat.color.setRGB(
                1.25 * (1.0 - 0.10 * coolShift),
                clamp((1.02 - 0.62 * coolShift) * tempBias + 0.22 * iG, 0, 1.25),
                clamp((0.78 - 0.70 * coolShift) * tempBias + 0.14 * iB, 0, 1.15),
              );
            }
            const fbScale = (0.14 + (0.26 + 0.18 * r2) * Math.pow(Math.min(1, effT / 0.36), 0.52)) * airScale;
            rig.impactPinSprite.scale.set(fbScale * (0.85 + 0.35 * r4), fbScale * (0.85 + 0.35 * r1), 1.0);
            rig.impactPinMat.opacity = coreEnergy * 0.96 * airVeil;
          } else {
            rig.impactPinSprite.visible = false;
          }

          // 3. Asymmetric Directional Blowout Corona (`coronaTexBank` variant + random mirror/stretch!)
          const coronaLife = 0.52 + 0.36 * r3;
          if (tSec < coronaLife) {
            const cProg = tSec / coronaLife;
            const cEnv = Math.pow(1.0 - cProg, 1.45);
            rig.airShockSprite.visible = cEnv > 0.015;
            rig.airShockSprite.position
              .copy(tmpPosNow)
              .addScaledVector(tmpRightDir, (r1 - 0.5) * 0.035 * airScale);
            rig.airShockMat.rotation = r2 * Math.PI * 2.0 + tSec * (r4 > 0.5 ? 0.45 : -0.45);
            if (isCyberDominant) {
              rig.airShockMat.color.setRGB(
                clamp(0.75 * cAR + 0.45 * cBR + 0.20, 0, 1.25),
                clamp(0.75 * cAG + 0.45 * cBG + 0.20, 0, 1.25),
                clamp(0.85 * cAB + 0.45 * cBB + 0.25, 0, 1.25),
              );
            } else {
              rig.airShockMat.color.setRGB(
                clamp(0.30 * cAR + 0.85 * iR + 0.28, 0, 1.25),
                clamp(0.30 * cAG + 0.65 * iG + 0.22 * r5, 0, 1.2),
                clamp(0.45 * cAB + 0.30 * iB + 0.12, 0, 1.15),
              );
            }
            const cRad = (0.10 + (0.48 + 0.30 * r0) * Math.pow(cProg, 0.58)) * airScale;
            const flipSign = r5 > 0.5 ? 1 : -1;
            const aspectX = (0.72 + 0.68 * r3) * flipSign;
            const aspectY = 0.68 + 0.64 * r4;
            rig.airShockSprite.scale.set(cRad * aspectX, cRad * aspectY, 1.0);
            rig.airShockMat.opacity = cEnv * 0.90 * airVeil;
          } else {
            rig.airShockSprite.visible = false;
          }

          // 4. Cyber-EMP Glitch Arc Slash (angled or horizontal depending on seed!)
          const empLife = isCyberDominant ? 0.58 : 0.36 * (0.7 + 0.6 * r1);
          if (tSec < empLife) {
            const empEnv = Math.exp((-tSec * 3.2) / Math.max(0.15, empLife));
            rig.empStreakSprite.visible = empEnv > 0.015;
            rig.empStreakSprite.position.copy(tmpPosNow);
            rig.empStreakMat.rotation = isCyberDominant ? (r2 - 0.5) * 0.85 : (r3 - 0.5) * 0.35;
            const strobeFlip = Math.sin(nowSec * 55.0 + tel.id * 2.1) > 0 ? 1 : 0;
            rig.empStreakMat.color.setRGB(
              (strobeFlip ? cAR : cBR) * 1.25,
              (strobeFlip ? cAG : cBG) * 1.25,
              (strobeFlip ? cAB : cBB) * 1.25,
            );
            const streakW = (0.18 + (0.28 + 0.32 * r4) * (1.0 - empEnv)) * airScale;
            rig.empStreakSprite.scale.set(streakW, streakW * (0.10 + 0.09 * r5), 1.0);
            rig.empStreakMat.opacity = empEnv * (isCyberDominant ? 0.98 : 0.82) * airVeil;
          } else {
            rig.empStreakSprite.visible = false;
          }

          // 5. Randomized Shrapnel Count (9..18), Directional Blowout Cone & Lifetimes!
          const activeFragCount = isDirectionalBlowout ? 18 : 9 + Math.floor(r1 * 10);
          const blowoutAngle = r2 * Math.PI * 2.0;
          const dirBiasCos = Math.cos(blowoutAngle);
          const dirBiasSin = Math.sin(blowoutAngle);
          for (let f = 0; f < rig.airFrags.length; f++) {
            const frag = rig.airFrags[f];
            if (f >= activeFragCount) {
              frag.sprite.visible = false;
              continue;
            }
            const seedF = sBase * 3.1 + f * 7.91;
            const fh0 = fractHash(seedF);
            const fh1 = fractHash(seedF + 4.7);
            const fh2 = fractHash(seedF + 9.3);
            const fragStart = secTriggered && f >= (activeFragCount >> 1) ? secDelay : 0.0;
            const localT = tSec - fragStart;
            const fragLife = 0.65 + 1.15 * fh0;
            if (localT < 0 || localT >= fragLife) {
              frag.sprite.visible = false;
              continue;
            }
            const fNorm = localT / fragLife;
            const dragRate = isDirectionalBlowout ? 1.85 : 2.4 + fh1 * 1.2;
            const dragDist = ((1.0 - Math.exp(-localT * dragRate)) / dragRate) * airScale;
            const baseAng = fh1 * Math.PI * 2.0;
            const dirStrength = isDirectionalBlowout ? 0.28 : 0.08 * r3;
            const vxLat = Math.cos(baseAng) * (0.14 + 0.36 * fh2) + dirBiasCos * dirStrength;
            const vyLat = Math.sin(baseAng) * (0.14 + 0.36 * fh2) + dirBiasSin * dirStrength;
            const fwdSpeed = (fh0 > 0.28 ? 0.12 + 0.42 * fh1 : -0.16 * fh2) * (isDirectionalBlowout ? 1.35 : 1.0);

            frag.sprite.visible = true;
            frag.sprite.position
              .copy(tmpPosNow)
              .addScaledVector(tmpVelDir, fwdSpeed * dragDist + (fragStart > 0 ? secOffFwd : 0))
              .addScaledVector(tmpRightDir, vxLat * dragDist + (fragStart > 0 ? secOffLat : 0))
              .addScaledVector(tmpOrthoUp, vyLat * dragDist);

            const isCyberSpark = isCyberDominant ? f < 10 : f < Math.floor(2 + r4 * 4) && localT < 0.62;
            const twinkle = 0.68 + 0.32 * Math.sin(nowSec * (32.0 + f * 4.7) + seedF);
            if (isCyberSpark) {
              const useA = (f & 1) === 0;
              frag.mat.color.setRGB(
                (useA ? cAR : cBR) * 1.22,
                (useA ? cAG : cBG) * 1.22,
                (useA ? cAB : cBB) * 1.22,
              );
            } else {
              const cool = smoothstep(0.12, 0.92, fNorm);
              frag.mat.color.setRGB(
                1.20 * (1.0 - 0.12 * cool),
                clamp((0.96 - 0.60 * cool) * (0.55 + 0.45 * mG), 0, 1.15),
                clamp((0.68 - 0.62 * cool) * (0.45 + 0.55 * mB), 0, 1.0),
              );
            }
            const spkSize = (0.022 + 0.042 * fh2 * (1.0 - fNorm * 0.75)) * airScale;
            frag.sprite.scale.set(spkSize, spkSize, 1.0);
            frag.mat.opacity = Math.pow(1.0 - fNorm, 1.18) * twinkle * 0.98 * airVeil;
          }

          // 6. Multi-Puff Asymmetric Drifting Nebula Mist & Internal Ember Glow Lobes!
          //    Each explosion spawns 2 or 3 distinct organic sub-clouds with randomized shapes, drifts, & colors!
          const puffCount = r5 > 0.32 ? 3 : 2;
          for (let p = 0; p < rig.airMistPuffs.length; p++) {
            const puff = rig.airMistPuffs[p];
            if (p >= puffCount) {
              puff.sprite.visible = false;
              continue;
            }
            const ps = sBase + p * 29.3;
            const pr0 = fractHash(ps + 1.7);
            const pr1 = fractHash(ps + 4.3);
            const pr2 = fractHash(ps + 8.9);
            const pr3 = fractHash(ps + 14.1);

            const pDelay = isDoubleBlast && p === 1 ? secDelay : p * 0.03 * pr0;
            const pT = tSec - pDelay;
            if (pT <= 0.0) {
              puff.sprite.visible = false;
              continue;
            }
            const pDur = Math.max(0.65, tel.impactDur * (0.68 + 0.44 * pr1) - pDelay);
            const pProg = clamp(pT / pDur, 0, 1);
            if (pProg >= 1.0) {
              puff.sprite.visible = false;
              continue;
            }

            const driftAmt = ((1.0 - Math.exp(-pT * (1.6 + pr0))) / 1.8) * airScale;
            const initFwd = (isDoubleBlast && p === 1 ? secOffFwd / airScale : (pr0 - 0.35) * 0.06) * airScale;
            const initLat = (isDoubleBlast && p === 1 ? secOffLat / airScale : (pr1 - 0.5) * 0.075) * airScale;
            const initUp = (pr2 - 0.5) * 0.065 * airScale;

            puff.sprite.visible = true;
            puff.sprite.position
              .copy(tmpPosNow)
              .addScaledVector(tmpVelDir, initFwd + (0.04 + 0.11 * pr0) * driftAmt)
              .addScaledVector(tmpRightDir, initLat + (pr1 - 0.5) * 0.14 * driftAmt)
              .addScaledVector(tmpOrthoUp, initUp + (pr2 - 0.5) * 0.12 * driftAmt);

            puff.mat.rotation = pr3 * Math.PI * 2.0 + pT * (pr1 > 0.5 ? 0.32 : -0.32);
            const basePuffR = (0.055 + (0.15 + 0.16 * pr2) * Math.pow(pProg, 0.46)) * airScale;
            const sx = (0.65 + 0.85 * pr0) * (pr3 > 0.5 ? 1 : -1);
            const sy = 0.65 + 0.80 * pr1;
            puff.sprite.scale.set(basePuffR * sx, basePuffR * sy, 1.0);

            if (isCyberDominant) {
              // Cool ionized cyan-slate / violet-ash vapor mist
              puff.mat.color.setRGB(
                0.42 + 0.35 * cAR + 0.15 * pr2,
                0.50 + 0.35 * cAG + 0.12 * pr2,
                0.62 + 0.32 * cAB,
              );
            } else {
              // Vary between dark charcoal soot, warm sunlit ash, and smoky slate-umber!
              const sootShade = 0.36 + 0.44 * pr3;
              const warmTint = 0.88 + 0.22 * r4;
              puff.mat.color.setRGB(
                clamp(sootShade * warmTint, 0.22, 0.92),
                clamp(sootShade * 0.98, 0.22, 0.90),
                clamp(sootShade * (1.06 - 0.14 * r4), 0.24, 0.94),
              );
            }
            puff.mat.opacity =
              smoothstep(0.0, 0.06, pT) *
              Math.pow(1.0 - pProg, 1.25 + 0.45 * pr0) *
              (0.42 + 0.28 * pr2) *
              airVeil;
          }

          for (let g = 0; g < rig.airGlowLobes.length; g++) {
            const lobe = rig.airGlowLobes[g];
            const gs = sBase + 53.7 + g * 19.3;
            const gr0 = fractHash(gs + 2.1);
            const gr1 = fractHash(gs + 6.7);
            const gDelay = isDoubleBlast && g === 1 ? secDelay : g * 0.04 * gr0;
            const gT = tSec - gDelay;
            const gLife = 0.78 + 0.72 * gr1;
            if (gT <= 0.0 || gT >= gLife) {
              lobe.sprite.visible = false;
              continue;
            }
            const gEnv = Math.exp((-gT * 2.6) / gLife);
            const refPuff = rig.airMistPuffs[Math.min(g, rig.airMistPuffs.length - 1)];
            lobe.sprite.visible = gEnv > 0.015;
            lobe.sprite.position
              .copy(refPuff.sprite.visible ? refPuff.sprite.position : tmpPosNow)
              .addScaledVector(tmpRightDir, (gr0 - 0.5) * 0.03 * airScale);
            lobe.mat.rotation = gr1 * Math.PI * 2.0 - gT * 0.45;
            const gSize = (0.065 + (0.14 + 0.14 * gr0) * Math.pow(gT / gLife, 0.45)) * airScale;
            lobe.sprite.scale.set(gSize * (0.72 + 0.62 * gr1), gSize * (0.72 + 0.58 * gr0), 1.0);

            if (isCyberDominant || (g === 1 && r3 > 0.58)) {
              const useB = (g & 1) === 1;
              lobe.mat.color.setRGB(
                clamp((useB ? cBR : cAR) * 0.95 + 0.25 * iR, 0, 1.2),
                clamp((useB ? cBG : cAG) * 0.95 + 0.20 * iG, 0, 1.2),
                clamp((useB ? cBB : cAB) * 1.05 + 0.15 * iB, 0, 1.25),
              );
            } else {
              lobe.mat.color.setRGB(
                clamp(0.95 * iR + 0.25, 0, 1.25),
                clamp((0.55 + 0.35 * gr0) * iG + 0.18 * gr1, 0, 1.15),
                clamp(0.35 * iB + 0.12 * cAB, 0, 1.0),
              );
            }
            lobe.mat.opacity = gEnv * (0.68 + 0.26 * gr1) * airVeil;
          }
        } else {
          rig.vehicleGroup.visible = false;
          rig.cloudShadowMesh.visible = false;
          rig.orbitTraceMesh.visible = false;
          hideAirburstRig(rig);
        }

        // --- 4B. Delayed Progressive Ground-Zero Pinpoint Glint (ONLY for non-intercepted ground impacts!) ---
        if (tel.phase === "impact" && !tel.interceptedInAir && tel.eWorld[2] > 0.02) {
          const tSec = tel.ageSec;
          const yScale = tel.yieldScale * impactScale * Math.sqrt(opts.earthScale);
          const subCloudTrans = 1.0 - 0.62 * tel.localCloudCover;

          if (tSec < 1.35) {
            sphereToWorld(tel.eWorld[0], tel.eWorld[1], tel.eWorld[2], rig.impactPinSprite.position, tmpUV);
            expandBoundsUV(tmpUV[0], tmpUV[1], 0.025 * yScale, 0.025 * yScale);

            // 0.00 -> 0.22s: tiny pinpoint touchdown spark confirming ground entry
            // 0.20 -> 0.72s: smooth progressive thermal swell (NO instant frame-0 explosion!)
            const contactSpark = Math.exp(-Math.pow(tSec / 0.11, 2.0)) * 0.38;
            const delayedSwell =
              smoothstep(0.20, 0.68, tSec) * Math.exp(-Math.max(0.0, tSec - 0.65) * 2.6);
            const combined = clamp(Math.max(contactSpark, delayedSwell), 0, 1);

            rig.impactPinSprite.visible = combined > 0.01;
            rig.impactPinMat.color.setRGB(
              clamp(0.55 + 0.45 * iR, 0, 1),
              clamp(0.45 + 0.48 * iG, 0, 1),
              clamp(0.32 + 0.42 * iB, 0, 1),
            );
            rig.impactPinSprite.scale.setScalar((0.024 + 0.056 * delayedSwell) * yScale);
            rig.impactPinMat.opacity = combined * 0.85 * subCloudTrans;
          } else {
            rig.impactPinSprite.visible = false;
          }
        } else if (!tel.interceptedInAir) {
          rig.impactPinSprite.visible = false;
        }
      }

      if (!anyVisible) {
        return { active: false, boundsUV: [2, 2, -2, -2] };
      }
      return {
        active: true,
        boundsUV: [
          clamp(minU, 0, 1),
          clamp(minV, 0, 1),
          clamp(maxU, 0, 1),
          clamp(maxV, 0, 1),
        ],
      };
    },
  };
}
