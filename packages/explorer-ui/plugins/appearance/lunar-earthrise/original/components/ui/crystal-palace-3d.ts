import * as THREE from "three";
import { buildSkyGarden } from "./crystal-palace-sky-garden";
import { buildCrystalPalaceSpaceport } from "./crystal-palace-spaceport";
import { DEFAULTS, type renderColors, type LunarEarthriseOptions } from "./options.mjs";
import lunarBakeFrag from "../../shaders/lunar-bake.frag?raw";
import { TRAIL_GRID_H, TRAIL_GRID_W, type CursorGlitchField } from "./cursor-glitch-field";
import { createCruiseMissile3DTheater } from "./cruise-missile-3d";
import type { PlanetaryStrikeSystem } from "./planetary-strike-system";

// Cinema-grade Three.js PBR recreation of CD Projekt Red's Cyberpunk 2077 "Crystal Palace"
// Precision-calibrated against Maciej Rebisz & Paweł Matuszak's official close-up plates:
// 1. 7 distinct feather-separated bright 24k champagne-gold filigree solar wings + live tip-locked tension guy-wires
// 2. High-luminance continuous cyberpunk OLED ring billboards with soft optical halation & glowing ice-blue inner atrium promenades
// 3. 21-point concentric multi-trench industrial ring armor decks + monumental flared A-frame radial bridge pylons
// 4. 504 physical 3D-extruded overlapping copper radiator louver scales + real 3D tubular geodesic sphere cages
// 5. Needle-nosed hypersonic orbital liners at articulated docking piers + tall laser-framed magenta holographic curtains

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Lightweight typed-array BufferGeometry merger (for physical 3D tubular geodesic cages)
function mergeSimpleGeometries(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let totalVerts = 0;
  let totalIndices = 0;
  for (const g of geos) {
    totalVerts += g.attributes.position.count;
    totalIndices += g.index ? g.index.count : g.attributes.position.count;
  }

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const indices = new Uint32Array(totalIndices);

  let vOffset = 0;
  let iOffset = 0;
  for (const g of geos) {
    const pos = g.attributes.position as THREE.BufferAttribute;
    const norm = g.attributes.normal as THREE.BufferAttribute;
    positions.set(pos.array as Float32Array, vOffset * 3);
    if (norm) {
      normals.set(norm.array as Float32Array, vOffset * 3);
    }
    if (g.index) {
      const idxArr = g.index.array;
      for (let i = 0; i < idxArr.length; i++) {
        indices[iOffset + i] = idxArr[i] + vOffset;
      }
      iOffset += idxArr.length;
    } else {
      for (let i = 0; i < pos.count; i++) {
        indices[iOffset + i] = vOffset + i;
      }
      iOffset += pos.count;
    }
    vOffset += pos.count;
    g.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  merged.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  merged.setIndex(new THREE.BufferAttribute(indices, 1));
  return merged;
}

// Builds a real 3D physical tubular geodesic cage (120 cylindrical struts + 42 spherical vertex joints)
function buildTubularGeodesicCageGeometry(
  radius: number,
  tubeRadius: number,
  jointRadius: number,
): THREE.BufferGeometry {
  const baseIco = new THREE.IcosahedronGeometry(radius, 1);
  const pos = baseIco.attributes.position;
  const vertMap = new Map<string, THREE.Vector3>();
  const vertKeys: string[] = [];

  const keyOf = (v: THREE.Vector3) =>
    `${Math.round(v.x * 10000)},${Math.round(v.y * 10000)},${Math.round(v.z * 10000)}`;

  for (let i = 0; i < pos.count; i++) {
    const v = new THREE.Vector3(pos.getX(i), pos.getY(i), pos.getZ(i));
    const k = keyOf(v);
    if (!vertMap.has(k)) {
      vertMap.set(k, v);
    }
    vertKeys.push(k);
  }

  const edgeSet = new Set<string>();
  const parts: THREE.BufferGeometry[] = [];
  const up = new THREE.Vector3(0, 1, 0);
  const dir = new THREE.Vector3();
  const mid = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const mat4 = new THREE.Matrix4();

  for (let i = 0; i < vertKeys.length; i += 3) {
    const tri = [vertKeys[i], vertKeys[i + 1], vertKeys[i + 2]];
    for (let e = 0; e < 3; e++) {
      const k1 = tri[e];
      const k2 = tri[(e + 1) % 3];
      if (k1 === k2) continue;
      const edgeKey = k1 < k2 ? `${k1}|${k2}` : `${k2}|${k1}`;
      if (edgeSet.has(edgeKey)) continue;
      edgeSet.add(edgeKey);

      const v1 = vertMap.get(k1)!;
      const v2 = vertMap.get(k2)!;
      dir.subVectors(v2, v1);
      const len = dir.length();
      mid.addVectors(v1, v2).multiplyScalar(0.5);
      dir.normalize();
      quat.setFromUnitVectors(up, dir);
      mat4.compose(mid, quat, new THREE.Vector3(1, 1, 1));

      const cyl = new THREE.CylinderGeometry(tubeRadius, tubeRadius, len, 6, 1, true);
      cyl.applyMatrix4(mat4);
      parts.push(cyl);
    }
  }

  for (const v of vertMap.values()) {
    const sph = new THREE.IcosahedronGeometry(jointRadius, 0);
    sph.translate(v.x, v.y, v.z);
    parts.push(sph);
  }

  baseIco.dispose();
  return mergeSimpleGeometries(parts);
}

// 4096x512 high-saturation continuous Cyberpunk OLED Holographic Billboard + Soft Halation Texture Pair
function createMegaRingBillboardSuite(
  seed: number,
  cyanDominant = true,
): {
  sharpTex: THREE.CanvasTexture;
  haloTex: THREE.CanvasTexture;
} {
  const w = 4096;
  const h = 512;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;

  ctx.fillStyle = "#03060c";
  ctx.fillRect(0, 0, w, h);

  const rand = mulberry32(seed);

  // Upper & lower recessed observation gallery portholes
  ctx.fillStyle = "#07101c";
  ctx.fillRect(0, 0, w, 42);
  ctx.fillRect(0, h - 42, w, 42);
  for (let x = 0; x < w; x += 6) {
    if (rand() > 0.42) {
      ctx.fillStyle = rand() > 0.30 ? "#9cf6ff" : "#ffe498";
      ctx.fillRect(x, 10, 3.2, 4.2);
      if (rand() > 0.38) ctx.fillRect(x, 23, 2.6, 3.6);
    }
    if (rand() > 0.42) {
      ctx.fillStyle = rand() > 0.30 ? "#9cf6ff" : "#ffe498";
      ctx.fillRect(x, h - 28, 3.2, 4.2);
      if (rand() > 0.38) ctx.fillRect(x, h - 15, 2.6, 3.6);
    }
  }

  const bands: ReadonlyArray<[number, number]> = [
    [44, 132],
    [190, 132],
    [336, 132],
  ];

  const cyanPalette = ["#00eaff", "#1cf4ff", "#00b8ff", "#54f8ff", "#00d2f8"];
  const magentaPalette = ["#ff0a8c", "#ff2cb8", "#d81cff", "#ff1e5a", "#ff4cd8"];
  const goldPalette = ["#ffc824", "#ff8e14", "#ffe464", "#ffaa1c"];

  for (const [by, bh] of bands) {
    let x = 0;
    while (x < w) {
      const segW = Math.min(w - x, Math.floor(44 + rand() * 118));
      // Minimal 4% narrow structural intervals so the outer ring reads as a rich continuous neon skyline!
      if (rand() < 0.04) {
        ctx.globalAlpha = 1.0;
        ctx.fillStyle = "#040810";
        ctx.fillRect(x, by, Math.min(segW, 18), bh);
        x += Math.min(segW, 18);
        continue;
      }

      const roll = rand();
      let baseCol: string;
      let hiCol: string;
      if (cyanDominant) {
        if (roll < 0.40) {
          baseCol = cyanPalette[Math.floor(rand() * cyanPalette.length)];
          hiCol = "#aefcff";
        } else if (roll < 0.76) {
          baseCol = magentaPalette[Math.floor(rand() * magentaPalette.length)];
          hiCol = "#ff9ef0";
        } else {
          baseCol = goldPalette[Math.floor(rand() * goldPalette.length)];
          hiCol = "#ffe888";
        }
      } else {
        if (roll < 0.46) {
          baseCol = magentaPalette[Math.floor(rand() * magentaPalette.length)];
          hiCol = "#ff9ef0";
        } else if (roll < 0.76) {
          baseCol = cyanPalette[Math.floor(rand() * cyanPalette.length)];
          hiCol = "#aefcff";
        } else {
          baseCol = goldPalette[Math.floor(rand() * goldPalette.length)];
          hiCol = "#ffe888";
        }
      }

      const grad = ctx.createLinearGradient(x, by, x + segW, by + bh);
      grad.addColorStop(0, baseCol);
      grad.addColorStop(0.5, hiCol);
      grad.addColorStop(1, baseCol);
      ctx.globalAlpha = 0.94 + rand() * 0.06;
      ctx.fillStyle = grad;
      ctx.fillRect(x + 2, by + 2, Math.max(4, segW - 4), bh - 4);

      // Crisp cybernetic UI blocks & bright neon sign bars (high luminosity, minimal dark occlusion)
      ctx.globalAlpha = 0.92;
      const subRows = 2 + Math.floor(rand() * 3);
      for (let r = 0; r < subRows; r++) {
        const ry = by + 10 + Math.floor(((bh - 22) * r) / subRows);
        const rw = Math.max(6, Math.floor((segW - 12) * (0.32 + rand() * 0.58)));
        ctx.fillStyle = r % 3 === 1 ? "rgba(8, 16, 28, 0.55)" : "#ffffff";
        ctx.fillRect(x + 6 + Math.floor(rand() * 5), ry, rw, 3 + Math.floor(rand() * 4));
      }

      // Subtle OLED scanlines
      ctx.globalAlpha = 0.12;
      ctx.fillStyle = "#02050a";
      for (let sy = by + 6; sy < by + bh - 6; sy += 7) {
        ctx.fillRect(x + 2, sy, Math.max(4, segW - 4), 1.2);
      }

      ctx.globalAlpha = 1.0;
      ctx.fillStyle = "#050a14";
      ctx.fillRect(x + segW - 2, by, 2, bh);
      x += segW;
    }
  }

  // Luminous neon trim strips between ad tiers
  ctx.globalAlpha = 1.0;
  for (const dy of [178, 322]) {
    ctx.fillStyle = "#050b14";
    ctx.fillRect(0, dy, w, 12);
    ctx.fillStyle = cyanDominant ? "#4ef2ff" : "#ff62d8";
    ctx.fillRect(0, dy + 4, w, 3);
  }

  // Soft low-res blurred halation texture so billboards cast authentic neon bloom onto adjacent silver C-clamps!
  const haloCanvas = document.createElement("canvas");
  haloCanvas.width = 512;
  haloCanvas.height = 64;
  const hctx = haloCanvas.getContext("2d")!;
  hctx.filter = "blur(6px)";
  hctx.drawImage(canvas, 0, 0, 512, 64);

  const sharpTex = new THREE.CanvasTexture(canvas);
  sharpTex.colorSpace = THREE.SRGBColorSpace;
  sharpTex.wrapS = THREE.RepeatWrapping;
  sharpTex.wrapT = THREE.ClampToEdgeWrapping;

  const haloTex = new THREE.CanvasTexture(haloCanvas);
  haloTex.colorSpace = THREE.SRGBColorSpace;
  haloTex.wrapS = THREE.RepeatWrapping;
  haloTex.wrapT = THREE.ClampToEdgeWrapping;

  return { sharpTex, haloTex };
}

// Iconic Ice-Blue Inner Atrium Promenade Texture (restoring the glowing electric-blue inner ring core of cp2077_3d_turntable.webp!)
function createIceBlueAtriumTexture(seed: number, warmAccent = false): THREE.CanvasTexture {
  const w = 2048;
  const h = 256;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  const rand = mulberry32(seed);

  // Deep glowing electric-blue atrium skylight backdrop
  const bg = ctx.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0.0, "#061626");
  bg.addColorStop(0.22, "#14689e");
  bg.addColorStop(0.50, warmAccent ? "#52d8ff" : "#68eeff");
  bg.addColorStop(0.78, "#14689e");
  bg.addColorStop(1.0, "#061626");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Multi-deck horizontal promenade balconies & bright suite windows
  const floorH = 20;
  for (let fy = 12; fy < h - 12; fy += floorH) {
    ctx.fillStyle = "#081828";
    ctx.fillRect(0, fy + floorH - 4, w, 4);

    for (let x = 0; x < w; x += 8) {
      const r = rand();
      if (r > 0.28) {
        ctx.fillStyle =
          warmAccent && r > 0.76 ? "#ffe29a" : r > 0.48 ? "#dcfeff" : "#56dcff";
        ctx.globalAlpha = 0.72 + rand() * 0.28;
        ctx.fillRect(x + 1, fy + 3, 5, floorH - 9);
      }
    }
  }
  ctx.globalAlpha = 1.0;

  // Structural vertical atrium mullions every 64px
  for (let x = 0; x < w; x += 64) {
    ctx.fillStyle = "#05101c";
    ctx.fillRect(x, 0, 4, h);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

// 2048x512 Multi-Channel Ring Armor PBR Suite (Albedo + Normal + Roughness + Metalness + Emissive)
function createRingArmorSuite(seed: number): {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  metalnessMap: THREE.CanvasTexture;
  emissiveMap: THREE.CanvasTexture;
} {
  const w = 2048;
  const h = 512;
  const rand = mulberry32(seed);

  const mk = () => {
    const cv = document.createElement("canvas");
    cv.width = w;
    cv.height = h;
    return cv;
  };
  const diffC = mk();
  const normC = mk();
  const roughC = mk();
  const metalC = mk();
  const emC = mk();
  const dctx = diffC.getContext("2d")!;
  const nctx = normC.getContext("2d")!;
  const rctx = roughC.getContext("2d")!;
  const mctx = metalC.getContext("2d")!;
  const ectx = emC.getContext("2d")!;

  dctx.fillStyle = "#545f6c";
  dctx.fillRect(0, 0, w, h);
  nctx.fillStyle = "rgb(128, 128, 255)";
  nctx.fillRect(0, 0, w, h);
  rctx.fillStyle = "rgb(124, 124, 124)";
  rctx.fillRect(0, 0, w, h);
  mctx.fillStyle = "rgb(44, 44, 44)";
  mctx.fillRect(0, 0, w, h);
  ectx.fillStyle = "#000000";
  ectx.fillRect(0, 0, w, h);

  const cols = 64;
  const rows = 24;
  const cw = w / cols;
  const rh = h / rows;
  const tileTones = ["#8692a0", "#768290", "#687482", "#929eac", "#707c8a"];

  for (let r = 0; r < rows; r++) {
    const py = r * rh;
    const isTrimRow = r % 6 === 0;
    const isGalleryRow = r % 6 === 3;
    for (let c = 0; c < cols; c++) {
      const px = c * cw + ((r % 2) * cw * 0.5);
      const v = rand();
      if (isTrimRow) {
        dctx.fillStyle = "#b4c0ce";
        rctx.fillStyle = "rgb(40, 40, 40)";
        mctx.fillStyle = "rgb(238, 238, 238)";
      } else if (isGalleryRow) {
        dctx.fillStyle = "#121922";
        rctx.fillStyle = "rgb(20, 20, 20)";
        mctx.fillStyle = "rgb(195, 195, 195)";
      } else {
        dctx.fillStyle = tileTones[Math.floor(v * tileTones.length)];
        const rv = Math.round(116 + rand() * 50);
        rctx.fillStyle = `rgb(${rv}, ${rv}, ${rv})`;
        const mv = Math.round(32 + rand() * 26);
        mctx.fillStyle = `rgb(${mv}, ${mv}, ${mv})`;
      }
      dctx.fillRect(px + 1.5, py + 1.5, cw - 3, rh - 3);
      rctx.fillRect(px + 1.5, py + 1.5, cw - 3, rh - 3);
      mctx.fillRect(px + 1.5, py + 1.5, cw - 3, rh - 3);

      nctx.fillStyle = "rgb(128, 180, 242)";
      nctx.fillRect(px + 1, py + 1, cw - 2, 2.2);
      nctx.fillStyle = "rgb(128, 76, 216)";
      nctx.fillRect(px + 1, py + rh - 3, cw - 2, 2.5);
      nctx.fillStyle = "rgb(174, 128, 242)";
      nctx.fillRect(px + 1, py + 1, 2.0, rh - 2);
      nctx.fillStyle = "rgb(82, 128, 216)";
      nctx.fillRect(px + cw - 3, py + 1, 2.2, rh - 2);

      if (!isTrimRow && !isGalleryRow && v > 0.80) {
        for (let lx = 5; lx < cw - 6; lx += 4) {
          dctx.fillStyle = "#2b333d";
          dctx.fillRect(px + lx, py + 4, 2, rh - 8);
          nctx.fillStyle = "rgb(90, 128, 220)";
          nctx.fillRect(px + lx, py + 4, 2, rh - 8);
          rctx.fillStyle = "rgb(38, 38, 38)";
          rctx.fillRect(px + lx, py + 4, 2, rh - 8);
          mctx.fillStyle = "rgb(215, 215, 215)";
          mctx.fillRect(px + lx, py + 4, 2, rh - 8);
        }
      }
    }

    dctx.fillStyle = "#242b34";
    dctx.fillRect(0, py + rh - 1.8, w, 1.8);
  }

  for (let x = 0; x < w; x += 128) {
    dctx.fillStyle = "#262d36";
    dctx.fillRect(x, 0, 4, h);
    nctx.fillStyle = "rgb(72, 128, 205)";
    nctx.fillRect(x, 0, 2, h);
    nctx.fillStyle = "rgb(184, 128, 240)";
    nctx.fillRect(x + 2, 0, 2, h);
    rctx.fillStyle = "rgb(36, 36, 36)";
    rctx.fillRect(x - 2, 0, 8, h);
    mctx.fillStyle = "rgb(228, 228, 228)";
    mctx.fillRect(x - 2, 0, 8, h);
  }

  // Crisp pinprick luxury suite portholes along the ring decks (like cp2077_rings_closeup.webp!)
  for (let r = 0; r < rows; r++) {
    const isGalleryRow = r % 6 === 3;
    const wy = r * rh + rh * 0.5 - 1.6;
    for (let x = 0; x < w; x += isGalleryRow ? 5 : 8) {
      const clusterGate = Math.sin((x / w) * Math.PI * 22 + r * 0.9);
      const litChance = isGalleryRow ? (clusterGate > -0.25 ? 0.34 : 0.85) : 0.90;
      if (rand() > litChance) {
        const cRoll = rand();
        ectx.fillStyle = cRoll < 0.56 ? "#9cf2ff" : cRoll < 0.88 ? "#ffe09c" : "#ff6ed4";
        ectx.fillRect(x, wy, isGalleryRow ? 2.8 : 2.1, isGalleryRow ? 3.2 : 2.5);
      }
    }
  }

  const finish = (cv: HTMLCanvasElement, srgb: boolean) => {
    const t = new THREE.CanvasTexture(cv);
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    return t;
  };

  return {
    map: finish(diffC, true),
    normalMap: finish(normC, false),
    roughnessMap: finish(roughC, false),
    metalnessMap: finish(metalC, false),
    emissiveMap: finish(emC, true),
  };
}

// 1024x1024 Aerospace Thermal Ceramic-White Suite (matte ceramic tiles + machined metallic seams)
function createAerospaceWhiteSuite(): {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  metalnessMap: THREE.CanvasTexture;
} {
  const size = 1024;
  const rand = mulberry32(6077);

  const mk = () => {
    const cv = document.createElement("canvas");
    cv.width = size;
    cv.height = size;
    return cv;
  };
  const dc = mk();
  const nc = mk();
  const rc = mk();
  const mc = mk();
  const dctx = dc.getContext("2d")!;
  const nctx = nc.getContext("2d")!;
  const rctx = rc.getContext("2d")!;
  const mctx = mc.getContext("2d")!;

  dctx.fillStyle = "#bcc7d4";
  dctx.fillRect(0, 0, size, size);
  nctx.fillStyle = "rgb(128, 128, 255)";
  nctx.fillRect(0, 0, size, size);
  rctx.fillStyle = "rgb(140, 140, 140)";
  rctx.fillRect(0, 0, size, size);
  mctx.fillStyle = "rgb(34, 34, 34)";
  mctx.fillRect(0, 0, size, size);

  const grid = 16;
  const cell = size / grid;
  for (let r = 0; r < grid; r++) {
    for (let c = 0; c < grid; c++) {
      const x = c * cell;
      const y = r * cell;
      const v = rand();

      if (v > 0.86) {
        dctx.fillStyle = "#84909e";
        rctx.fillStyle = "rgb(44, 44, 44)";
        mctx.fillStyle = "rgb(228, 228, 228)";
      } else {
        dctx.fillStyle = v < 0.32 ? "#cad4e0" : v < 0.68 ? "#b8c2ce" : "#a6b2c0";
        const rv = Math.round(126 + rand() * 36);
        rctx.fillStyle = `rgb(${rv}, ${rv}, ${rv})`;
        mctx.fillStyle = "rgb(32, 32, 32)";
      }
      dctx.fillRect(x + 2, y + 2, cell - 4, cell - 4);
      rctx.fillRect(x + 2, y + 2, cell - 4, cell - 4);
      mctx.fillRect(x + 2, y + 2, cell - 4, cell - 4);

      dctx.strokeStyle = "#56616e";
      dctx.lineWidth = 2;
      dctx.strokeRect(x + 1, y + 1, cell - 2, cell - 2);

      nctx.fillStyle = "rgb(128, 174, 244)";
      nctx.fillRect(x + 2, y + 2, cell - 4, 2);
      nctx.fillStyle = "rgb(128, 82, 218)";
      nctx.fillRect(x + 2, y + cell - 4, cell - 4, 2);
      nctx.fillStyle = "rgb(174, 128, 244)";
      nctx.fillRect(x + 2, y + 2, 2, cell - 4);
      nctx.fillStyle = "rgb(82, 128, 218)";
      nctx.fillRect(x + cell - 4, y + 2, 2, cell - 4);

      if (v > 0.76 && v <= 0.86) {
        dctx.fillStyle = "#cfa046";
        dctx.fillRect(x + 8, y + cell - 12, cell * 0.42, 4);
        mctx.fillStyle = "rgb(235, 235, 235)";
        mctx.fillRect(x + 8, y + cell - 12, cell * 0.42, 4);
        rctx.fillStyle = "rgb(42, 42, 42)";
        rctx.fillRect(x + 8, y + cell - 12, cell * 0.42, 4);
      }
    }
  }

  const finish = (cv: HTMLCanvasElement, srgb: boolean) => {
    const t = new THREE.CanvasTexture(cv);
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    return t;
  };

  return {
    map: finish(dc, true),
    normalMap: finish(nc, false),
    roughnessMap: finish(rc, false),
    metalnessMap: finish(mc, false),
  };
}

// 2048x256 Warren-truss lattice photovoltaic ribbon suite (champagne-anodized truss chords + dark PV film bays
// with open triangular cutouts), restored 1:1 from commit c34d1cf!
function createFiligreeSolarWingSuite(): {
  map: THREE.CanvasTexture;
  alphaMap: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const w = 2048;
  const h = 256;

  const mk = () => {
    const cv = document.createElement("canvas");
    cv.width = w;
    cv.height = h;
    return cv;
  };
  const c = mk();
  const a = mk();
  const n = mk();
  const r = mk();
  const ctx = c.getContext("2d")!;
  const actx = a.getContext("2d")!;
  const nctx = n.getContext("2d")!;
  const rctx = r.getContext("2d")!;

  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0.0, "#f6ead0");
  grad.addColorStop(0.5, "#e0c995");
  grad.addColorStop(1.0, "#f3e3bf");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);
  actx.fillStyle = "#ffffff";
  actx.fillRect(0, 0, w, h);
  nctx.fillStyle = "rgb(128, 128, 255)";
  nctx.fillRect(0, 0, w, h);
  rctx.fillStyle = "rgb(70, 70, 70)";
  rctx.fillRect(0, 0, w, h);

  const yT = 30;
  const yB = h - 30;
  const cellW = 40;

  type P = [number, number];
  const shrink = (tri: P[], k: number): P[] => {
    const cx = (tri[0][0] + tri[1][0] + tri[2][0]) / 3;
    const cy = (tri[0][1] + tri[1][1] + tri[2][1]) / 3;
    return tri.map(([x, y]) => [cx + (x - cx) * k, cy + (y - cy) * k] as P);
  };
  const fillTri = (g: CanvasRenderingContext2D, tri: P[], style: string) => {
    g.fillStyle = style;
    g.beginPath();
    g.moveTo(tri[0][0], tri[0][1]);
    g.lineTo(tri[1][0], tri[1][1]);
    g.lineTo(tri[2][0], tri[2][1]);
    g.closePath();
    g.fill();
  };
  const strokeTri = (g: CanvasRenderingContext2D, tri: P[], style: string, lw: number) => {
    g.strokeStyle = style;
    g.lineWidth = lw;
    g.beginPath();
    g.moveTo(tri[0][0], tri[0][1]);
    g.lineTo(tri[1][0], tri[1][1]);
    g.lineTo(tri[2][0], tri[2][1]);
    g.closePath();
    g.stroke();
  };

  for (let x = -cellW; x < w + cellW; x += cellW) {
    const down: P[] = [
      [x, yT],
      [x + cellW, yT],
      [x + cellW * 0.5, yB],
    ];
    const up: P[] = [
      [x + cellW * 0.5, yB],
      [x + cellW * 1.5, yB],
      [x + cellW, yT],
    ];
    for (const tri of [down, up]) {
      strokeTri(nctx, shrink(tri, 0.86), "rgb(156, 156, 248)", 2);
      fillTri(ctx, shrink(tri, 0.80), "#3a2f1e");
      fillTri(rctx, shrink(tri, 0.80), "rgb(26, 26, 26)");
      const bay = shrink(tri, 0.80);
      ctx.strokeStyle = "rgba(150, 120, 70, 0.45)";
      ctx.lineWidth = 1;
      const minY = Math.min(bay[0][1], bay[1][1], bay[2][1]);
      const maxY = Math.max(bay[0][1], bay[1][1], bay[2][1]);
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(bay[0][0], bay[0][1]);
      ctx.lineTo(bay[1][0], bay[1][1]);
      ctx.lineTo(bay[2][0], bay[2][1]);
      ctx.closePath();
      ctx.clip();
      for (let gy = minY; gy < maxY; gy += 7) {
        ctx.beginPath();
        ctx.moveTo(x - cellW, gy);
        ctx.lineTo(x + cellW * 2, gy);
        ctx.stroke();
      }
      ctx.restore();
      fillTri(actx, shrink(tri, 0.50), "#000000");
    }
  }

  // Solid edge chords (bright anodized, raised)
  ctx.fillStyle = "#fbf2dc";
  ctx.fillRect(0, 0, w, yT);
  ctx.fillRect(0, yB, w, h - yB);
  ctx.fillStyle = "#9a8456";
  ctx.fillRect(0, yT - 2, w, 2);
  ctx.fillRect(0, yB, w, 2);
  nctx.fillStyle = "rgb(128, 190, 245)";
  nctx.fillRect(0, 2, w, 6);
  nctx.fillRect(0, yB + 2, w, 6);
  nctx.fillStyle = "rgb(128, 70, 220)";
  nctx.fillRect(0, yT - 8, w, 6);
  nctx.fillRect(0, h - 8, w, 6);
  rctx.fillStyle = "rgb(46, 46, 46)";
  rctx.fillRect(0, 0, w, yT);
  rctx.fillRect(0, yB, w, h - yB);

  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  const alphaMap = new THREE.CanvasTexture(a);
  const normalMap = new THREE.CanvasTexture(n);
  const roughnessMap = new THREE.CanvasTexture(r);
  return { map, alphaMap, normalMap, roughnessMap };
}

// 1024x512 Shingled Copper-Gold Radiator Backing Suite
function createShingledCopperSuite(): {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const w = 1024;
  const h = 512;
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d")!;

  const n = document.createElement("canvas");
  n.width = w;
  n.height = h;
  const nctx = n.getContext("2d")!;

  const rC = document.createElement("canvas");
  rC.width = w;
  rC.height = h;
  const rctx = rC.getContext("2d")!;

  ctx.fillStyle = "#241205";
  ctx.fillRect(0, 0, w, h);
  nctx.fillStyle = "rgb(128, 128, 255)";
  nctx.fillRect(0, 0, w, h);
  rctx.fillStyle = "rgb(78, 78, 78)";
  rctx.fillRect(0, 0, w, h);

  const rand = mulberry32(7701);
  const rows = 20;
  const cols = 40;
  const rw = w / cols;
  const rh = h / rows;

  for (let r = 0; r < rows; r++) {
    for (let col = -2; col < cols + 2; col++) {
      const sx = col * rw + (r % 2) * (rw * 0.5);
      const sy = r * rh;
      const v = rand();
      const tone = v < 0.32 ? "#f4b860" : v < 0.68 ? "#c67e32" : v < 0.88 ? "#8a4e1a" : "#ffdc90";
      const roughVal = v < 0.32 ? 30 : v < 0.68 ? 54 : v < 0.88 ? 82 : 22;

      ctx.save();
      ctx.translate(sx, sy);
      ctx.transform(1, 0, -0.55, 1, 0, 0);
      ctx.fillStyle = tone;
      ctx.fillRect(1.2, 1.2, rw - 2.6, rh - 2.6);
      ctx.restore();

      rctx.save();
      rctx.translate(sx, sy);
      rctx.transform(1, 0, -0.55, 1, 0, 0);
      rctx.fillStyle = `rgb(${roughVal}, ${roughVal}, ${roughVal})`;
      rctx.fillRect(1.2, 1.2, rw - 2.6, rh - 2.6);
      rctx.restore();

      const nx = Math.round(104 + (v - 0.5) * 68);
      const ny = Math.round(156 + (rand() - 0.5) * 52);
      nctx.save();
      nctx.translate(sx, sy);
      nctx.transform(1, 0, -0.55, 1, 0, 0);
      nctx.fillStyle = `rgb(${nx}, ${ny}, 235)`;
      nctx.fillRect(1.2, 1.2, rw - 2.8, rh - 2.8);
      nctx.restore();
    }
  }

  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;

  const normalMap = new THREE.CanvasTexture(n);
  normalMap.wrapS = THREE.RepeatWrapping;
  normalMap.wrapT = THREE.RepeatWrapping;

  const roughnessMap = new THREE.CanvasTexture(rC);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;

  return { map, normalMap, roughnessMap };
}

// 512x512 Crinkled Kapton MLI Gold Foil Suite
function createCrinkledGoldFoilSuite(): {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const size = 512;
  const rand = mulberry32(8821);

  const mk = () => {
    const cv = document.createElement("canvas");
    cv.width = size;
    cv.height = size;
    return cv;
  };
  const dc = mk();
  const nc = mk();
  const rc = mk();
  const dctx = dc.getContext("2d")!;
  const nctx = nc.getContext("2d")!;
  const rctx = rc.getContext("2d")!;

  dctx.fillStyle = "#dca040";
  dctx.fillRect(0, 0, size, size);
  nctx.fillStyle = "rgb(128, 128, 255)";
  nctx.fillRect(0, 0, size, size);
  rctx.fillStyle = "rgb(46, 46, 46)";
  rctx.fillRect(0, 0, size, size);

  const step = 16;
  for (let y = 0; y < size; y += step) {
    for (let x = 0; x < size; x += step) {
      const jx = (rand() - 0.5) * 6;
      const jy = (rand() - 0.5) * 6;
      const v = rand();
      dctx.fillStyle = v < 0.36 ? "#f6c45e" : v < 0.74 ? "#d09234" : "#a0681a";
      dctx.beginPath();
      dctx.moveTo(x + step * 0.5 + jx, y);
      dctx.lineTo(x + step, y + step * 0.5 + jy);
      dctx.lineTo(x + step * 0.5 - jx, y + step);
      dctx.lineTo(x, y + step * 0.5 - jy);
      dctx.closePath();
      dctx.fill();

      const nx = Math.round(92 + rand() * 72);
      const ny = Math.round(92 + rand() * 72);
      nctx.fillStyle = `rgb(${nx}, ${ny}, 238)`;
      nctx.beginPath();
      nctx.moveTo(x, y);
      nctx.lineTo(x + step, y);
      nctx.lineTo(x + step * 0.5 + jx, y + step * 0.5 + jy);
      nctx.closePath();
      nctx.fill();

      const nx2 = Math.round(92 + rand() * 72);
      const ny2 = Math.round(92 + rand() * 72);
      nctx.fillStyle = `rgb(${nx2}, ${ny2}, 238)`;
      nctx.beginPath();
      nctx.moveTo(x + step, y);
      nctx.lineTo(x + step, y + step);
      nctx.lineTo(x + step * 0.5 + jx, y + step * 0.5 + jy);
      nctx.closePath();
      nctx.fill();

      const rv = Math.round(26 + rand() * 40);
      rctx.fillStyle = `rgb(${rv}, ${rv}, ${rv})`;
      rctx.fillRect(x, y, step, step);
    }
  }

  const finish = (cv: HTMLCanvasElement, srgb: boolean) => {
    const t = new THREE.CanvasTexture(cv);
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    return t;
  };

  return {
    map: finish(dc, true),
    normalMap: finish(nc, false),
    roughnessMap: finish(rc, false),
  };
}

// 512x512 Dual-Material Checkered LOX Propellant Pod Suite
function createCheckeredLoxSuite(): {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  metalnessMap: THREE.CanvasTexture;
} {
  const w = 512;
  const h = 512;
  const rand = mulberry32(9042);

  const mk = () => {
    const cv = document.createElement("canvas");
    cv.width = w;
    cv.height = h;
    return cv;
  };
  const dc = mk();
  const nc = mk();
  const rc = mk();
  const mc = mk();
  const dctx = dc.getContext("2d")!;
  const nctx = nc.getContext("2d")!;
  const rctx = rc.getContext("2d")!;
  const mctx = mc.getContext("2d")!;

  dctx.fillStyle = "#ccd6e0";
  dctx.fillRect(0, 0, w, h);
  nctx.fillStyle = "rgb(128, 128, 255)";
  nctx.fillRect(0, 0, w, h);
  rctx.fillStyle = "rgb(142, 142, 142)";
  rctx.fillRect(0, 0, w, h);
  mctx.fillStyle = "rgb(30, 30, 30)";
  mctx.fillRect(0, 0, w, h);

  const cols = 16;
  const rows = 16;
  const cw = w / cols;
  const ch = h / rows;

  for (let r = 0; r < rows; r++) {
    for (let col = 0; col < cols; col++) {
      const px = col * cw;
      const py = r * ch;
      const isCapBand = r < 4 || r >= rows - 4;
      const goldProb = isCapBand ? 0.72 : 0.25;
      if (rand() < goldProb) {
        dctx.fillStyle = rand() > 0.42 ? "#e2ac50" : "#ab7828";
        dctx.fillRect(px + 1, py + 1, cw - 2, ch - 2);
        rctx.fillStyle = "rgb(34, 34, 34)";
        rctx.fillRect(px + 1, py + 1, cw - 2, ch - 2);
        mctx.fillStyle = "rgb(242, 242, 242)";
        mctx.fillRect(px + 1, py + 1, cw - 2, ch - 2);
      } else if (rand() < 0.18) {
        dctx.fillStyle = "#9ca8b6";
        dctx.fillRect(px + 1, py + 1, cw - 2, ch - 2);
      }

      dctx.strokeStyle = "#2c3642";
      dctx.lineWidth = 1.5;
      dctx.strokeRect(px + 0.5, py + 0.5, cw - 1, ch - 1);

      nctx.fillStyle = "rgb(128, 172, 244)";
      nctx.fillRect(px + 1, py + 1, cw - 2, 1.8);
      nctx.fillStyle = "rgb(128, 84, 218)";
      nctx.fillRect(px + 1, py + ch - 2.5, cw - 2, 1.8);
      nctx.fillStyle = "rgb(172, 128, 244)";
      nctx.fillRect(px + 1, py + 1, 1.8, ch - 2);
    }
  }

  dctx.fillStyle = "#222a34";
  dctx.font = "bold 18px Consolas, monospace";
  for (let i = 0; i < 4; i++) {
    const lx = i * 128 + 18;
    dctx.fillText(`LOX-0${i + 1}`, lx, h * 0.68);
    dctx.fillRect(lx, h * 0.70, 58, 3);
  }

  const finish = (cv: HTMLCanvasElement, srgb: boolean) => {
    const t = new THREE.CanvasTexture(cv);
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.ClampToEdgeWrapping;
    return t;
  };

  return {
    map: finish(dc, true),
    normalMap: finish(nc, false),
    roughnessMap: finish(rc, false),
    metalnessMap: finish(mc, false),
  };
}

// Tall Semi-Transparent Hot-Magenta/Pink Docking Hologram Poster Curtain Texture (matching cp2077_docking_hub.webp!)
function createDockingHoloTexture(seed: number): THREE.CanvasTexture {
  const w = 2048;
  const h = 512;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  const rand = mulberry32(seed);

  ctx.clearRect(0, 0, w, h);

  // Subtle translucent pink holographic projection field
  const fieldGrad = ctx.createLinearGradient(0, 0, 0, h);
  fieldGrad.addColorStop(0.0, "rgba(255, 70, 210, 0.35)");
  fieldGrad.addColorStop(0.5, "rgba(255, 24, 168, 0.14)");
  fieldGrad.addColorStop(1.0, "rgba(255, 70, 210, 0.35)");
  ctx.fillStyle = fieldGrad;
  ctx.fillRect(0, 8, w, h - 16);

  let x = 0;
  while (x < w) {
    const sw = 38 + Math.floor(rand() * 88);
    if (rand() > 0.14) {
      const cRoll = rand();
      const col = cRoll < 0.58 ? "#ff1eb0" : cRoll < 0.80 ? "#ff52d8" : cRoll < 0.92 ? "#ffd858" : "#34f0ff";
      ctx.fillStyle = col;
      ctx.globalAlpha = 0.68 + rand() * 0.28;
      ctx.fillRect(x + 4, 24, sw - 8, h - 48);

      // Vertical poster frame & bright holographic UI typography blocks
      ctx.strokeStyle = "#ffc4f4";
      ctx.globalAlpha = 0.88;
      ctx.lineWidth = 2.5;
      ctx.strokeRect(x + 6, 28, Math.max(4, sw - 12), h - 56);

      ctx.fillStyle = "#ffffff";
      ctx.fillRect(x + 11, 56 + Math.floor(rand() * 90), Math.max(6, sw - 22), 14);
      ctx.fillRect(x + 11, 210 + Math.floor(rand() * 110), Math.max(5, (sw - 22) * 0.7), 10);
      ctx.fillRect(x + 11, 370 + Math.floor(rand() * 60), Math.max(5, (sw - 22) * 0.5), 8);
    }
    x += sw;
  }

  // Crisp glowing top & bottom laser emitter borders
  ctx.globalAlpha = 1.0;
  ctx.fillStyle = "#ff9ef6";
  ctx.fillRect(0, 4, w, 7);
  ctx.fillRect(0, h - 11, w, 7);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

function createGlowSpriteTexture(innerHex: string, midHex: string): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const half = size / 2;

  const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
  grad.addColorStop(0.0, "#ffffff");
  grad.addColorStop(0.12, innerHex);
  grad.addColorStop(0.38, midHex);
  grad.addColorStop(1.0, "rgba(0, 0, 0, 0)");

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// ============================================================================
// Segmented Arc-Sector Habitat Ring, Monumental Crystal Conservatory Domes
// & Recessed 3D Stepped Micro-Skyline Toolkit
// ============================================================================

type ProfilePt = [number, number];

class LatheSectorBuilder {
  private pos: number[] = [];
  private nor: number[] = [];
  private uvs: number[] = [];
  private idx: number[] = [];
  private vc = 0;

  get isEmpty(): boolean {
    return this.vc === 0;
  }

  addStrip(
    r0: number,
    y0: number,
    r1: number,
    y1: number,
    aStart: number,
    aEnd: number,
    segs: number,
    nr: number,
    ny: number,
    v0: number,
    v1: number,
  ): void {
    const nl = Math.hypot(nr, ny) || 1;
    const nR = nr / nl;
    const nY = ny / nl;
    const base = this.vc;
    for (let i = 0; i <= segs; i++) {
      const a = aStart + ((aEnd - aStart) * i) / segs;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const u = a / (Math.PI * 2);
      this.pos.push(r0 * ca, y0, r0 * sa, r1 * ca, y1, r1 * sa);
      this.nor.push(nR * ca, nY, nR * sa, nR * ca, nY, nR * sa);
      this.uvs.push(u, v0, u, v1);
    }
    this.vc += (segs + 1) * 2;

    const P = this.pos;
    const ia = base * 3;
    const ib = (base + 1) * 3;
    const ic = (base + 2) * 3;
    const e1x = P[ic] - P[ia];
    const e1y = P[ic + 1] - P[ia + 1];
    const e1z = P[ic + 2] - P[ia + 2];
    const e2x = P[ib] - P[ia];
    const e2y = P[ib + 1] - P[ia + 1];
    const e2z = P[ib + 2] - P[ia + 2];
    const cx = e1y * e2z - e1z * e2y;
    const cy = e1z * e2x - e1x * e2z;
    const cz = e1x * e2y - e1y * e2x;
    const am = aStart + (aEnd - aStart) * (0.5 / segs);
    const flip = cx * nR * Math.cos(am) + cy * nY + cz * nR * Math.sin(am) < 0;
    for (let i = 0; i < segs; i++) {
      const a = base + i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      if (flip) this.idx.push(a, b, c, b, d, c);
      else this.idx.push(a, c, b, b, c, d);
    }
  }

  addCap(pts: ReadonlyArray<ProfilePt>, a: number, dir: number): void {
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const tx = -sa * dir;
    const tz = ca * dir;
    const contour = pts.map(([r, y]) => new THREE.Vector2(r, y));
    const faces = THREE.ShapeUtils.triangulateShape(contour, []);
    let rMin = Infinity;
    let yMin = Infinity;
    let yMax = -Infinity;
    for (const [r, y] of pts) {
      if (r < rMin) rMin = r;
      if (y < yMin) yMin = y;
      if (y > yMax) yMax = y;
    }
    const ySpan = Math.max(1e-4, yMax - yMin);
    const u0 = a / (Math.PI * 2);
    const base = this.vc;
    for (const [r, y] of pts) {
      this.pos.push(r * ca, y, r * sa);
      this.nor.push(tx, 0, tz);
      this.uvs.push(u0 + (r - rMin) * 0.16, ((y - yMin) / ySpan) * 0.22);
    }
    this.vc += pts.length;
    for (const f of faces) {
      const i0 = f[0];
      const i1 = f[1];
      const i2 = f[2];
      const d1r = pts[i1][0] - pts[i0][0];
      const d1y = pts[i1][1] - pts[i0][1];
      const d2r = pts[i2][0] - pts[i0][0];
      const d2y = pts[i2][1] - pts[i0][1];
      const k = d1r * d2y - d1y * d2r;
      if (k * dir >= 0) this.idx.push(base + i0, base + i1, base + i2);
      else this.idx.push(base + i0, base + i2, base + i1);
    }
  }

  addClosedSector(ptsIn: ReadonlyArray<ProfilePt>, a0: number, a1: number, segs: number, caps: boolean): void {
    let area = 0;
    for (let i = 0; i < ptsIn.length; i++) {
      const p = ptsIn[i];
      const q = ptsIn[(i + 1) % ptsIn.length];
      area += p[0] * q[1] - q[0] * p[1];
    }
    const pts = area < 0 ? ptsIn.slice().reverse() : ptsIn.slice();
    let perim = 0;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const q = pts[(i + 1) % pts.length];
      perim += Math.hypot(q[0] - p[0], q[1] - p[1]);
    }
    perim = Math.max(perim, 1e-5);
    let cum = 0;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const q = pts[(i + 1) % pts.length];
      const dx = q[0] - p[0];
      const dy = q[1] - p[1];
      const len = Math.hypot(dx, dy);
      if (len < 1e-7) continue;
      this.addStrip(p[0], p[1], q[0], q[1], a0, a1, segs, dy, -dx, cum / perim, (cum + len) / perim);
      cum += len;
    }
    if (caps) {
      this.addCap(pts, a0, -1);
      this.addCap(pts, a1, 1);
    }
  }

  addOpenSector(pts: ReadonlyArray<ProfilePt>, a0: number, a1: number, segs: number, caps: boolean): void {
    let perim = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      perim += Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
    }
    perim = Math.max(perim, 1e-5);
    let cum = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const p = pts[i];
      const q = pts[i + 1];
      const dx = q[0] - p[0];
      const dy = q[1] - p[1];
      const len = Math.hypot(dx, dy);
      if (len < 1e-7) continue;
      this.addStrip(p[0], p[1], q[0], q[1], a0, a1, segs, dy, -dx, cum / perim, (cum + len) / perim);
      cum += len;
    }
    if (caps) {
      this.addCap(pts, a0, -1);
      this.addCap(pts, a1, 1);
    }
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(this.uvs, 2));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}

function chamferedRect(r0: number, r1: number, y0: number, y1: number, c: number): ProfilePt[] {
  const ch = Math.max(0, Math.min(c, (r1 - r0) * 0.45, (y1 - y0) * 0.45));
  return [
    [r0 + ch, y0],
    [r1 - ch, y0],
    [r1, y0 + ch],
    [r1, y1 - ch],
    [r1 - ch, y1],
    [r0 + ch, y1],
    [r0, y1 - ch],
    [r0, y0 + ch],
  ];
}

function ringCircleProfile(rc: number, yc: number, rad: number, n: number): ProfilePt[] {
  const pts: ProfilePt[] = [];
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 2;
    pts.push([rc + Math.cos(t) * rad, yc + Math.sin(t) * rad]);
  }
  return pts;
}

// 1. Heavy Armored Commercial/Promenade Sector Profile (full-height armored hull with recessed billboard pocket)
function buildArmoredSectorProfile(innerR: number, outerR: number, height: number): ProfilePt[] {
  const hh = height * 0.5;
  const span = outerR - innerR;
  const bev = Math.min(span * 0.16, hh * 0.24);
  const stepIn = span * 0.12;
  const innerPocket = Math.min(0.010, span * 0.08);
  const outerPocket = Math.min(0.020, span * 0.14);
  const t1A = innerR + span * 0.28;
  const t1B = innerR + span * 0.44;
  const t2A = innerR + span * 0.58;
  const t2B = innerR + span * 0.76;
  const td = hh * 0.34;

  return [
    [innerR + innerPocket, -hh * 0.58],
    [innerR + bev * 0.85, -hh * 0.86],
    [innerR + stepIn, -hh],
    [t1A, -hh],
    [t1A + 0.002, -hh + td],
    [t1B - 0.002, -hh + td],
    [t1B, -hh],
    [t2A, -hh],
    [t2A + 0.002, -hh + td],
    [t2B - 0.002, -hh + td],
    [t2B, -hh],
    [outerR - bev, -hh],
    [outerR, -hh * 0.78],
    [outerR - outerPocket, -hh * 0.70],
    [outerR - outerPocket, hh * 0.70],
    [outerR, hh * 0.78],
    [outerR - bev, hh],
    [t2B, hh],
    [t2B - 0.002, hh - td],
    [t2A + 0.002, hh - td],
    [t2A, hh],
    [t1B, hh],
    [t1B - 0.002, hh - td],
    [t1A + 0.002, hh - td],
    [t1A, hh],
    [innerR + stepIn, hh],
    [innerR + bev * 0.85, hh * 0.86],
    [innerR + innerPocket, hh * 0.58],
  ];
}

// 2. Sunken Basin Cradle Profile for "Crystal Conservatory & Skyline" Sectors!
//    Drops the outer & inner armor walls down into a low U-shaped recessed basin (`domeDir = +1` opens UP,
//    `domeDir = -1` opens DOWN toward lunar camera!) so the tall 3D Crystal Geodesic Vault & 3D Stepped
//    Skyscrapers inside are 100% UNOBSTRUCTED from the front, sides, and interior!
function buildConservatoryBasinProfile(
  innerR: number,
  outerR: number,
  height: number,
  domeDir: 1 | -1,
): {
  pts: ProfilePt[];
  rBasin0: number;
  rBasin1: number;
  floorY: number;
  lipY: number;
} {
  const hh = height * 0.5;
  const span = outerR - innerR;
  const bev = Math.min(span * 0.12, hh * 0.22);
  const rBasin0 = innerR + span * 0.11;
  const rBasin1 = outerR - span * 0.11;

  // Low parapet lip (`lipMag = 0.16 hh`) + deep excavated sunken city floor (`floorMag = -0.56 hh`)!
  // Total unobstructed depth below parapet = 0.72 hh, PLUS the tall crystal vault rises +1.55 hh above!
  if (domeDir > 0) {
    const baseBot = -hh;
    const lipY = hh * 0.12;
    const floorY = -hh * 0.56;
    const pts: ProfilePt[] = [
      [innerR + bev, baseBot],
      [outerR - bev, baseBot],
      [outerR, baseBot + bev],
      [outerR, lipY - bev * 0.5],
      [outerR - span * 0.04, lipY],
      [rBasin1 + span * 0.02, lipY],
      [rBasin1, floorY],
      [rBasin0, floorY],
      [rBasin0 - span * 0.02, lipY],
      [innerR + span * 0.04, lipY],
      [innerR, lipY - bev * 0.5],
      [innerR, baseBot + bev],
    ];
    return { pts, rBasin0, rBasin1, floorY, lipY };
  } else {
    const baseTop = hh;
    const lipY = -hh * 0.12;
    const floorY = hh * 0.56;
    const pts: ProfilePt[] = [
      [innerR, lipY + bev * 0.5],
      [innerR + span * 0.04, lipY],
      [rBasin0 - span * 0.02, lipY],
      [rBasin0, floorY],
      [rBasin1, floorY],
      [rBasin1 + span * 0.02, lipY],
      [outerR - span * 0.04, lipY],
      [outerR, lipY + bev * 0.5],
      [outerR, baseTop - bev],
      [outerR - bev, baseTop],
      [innerR + bev, baseTop],
      [innerR, baseTop - bev],
    ];
    return { pts, rBasin0, rBasin1, floorY, lipY };
  }
}

// High-contrast, mipmap-safe 128x256 skyscraper curtain-wall texture (crisp lit floor bands, vertical neon core & crown!)
function createSkylineWindowTexture(seed: number, warm: boolean): THREE.CanvasTexture {
  const w = 128;
  const h = 256;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  const rand = mulberry32(seed);

  ctx.fillStyle = "#060b14";
  ctx.fillRect(0, 0, w, h);

  // Bold architectural corner mullions
  ctx.fillStyle = "#162436";
  ctx.fillRect(0, 0, 5, h);
  ctx.fillRect(w - 5, 0, 5, h);
  ctx.fillRect(w * 0.5 - 2, 0, 4, h);

  // Crisp luminous horizontal floor bands so buildings read unmistakably as multi-story skyscrapers at any scale!
  for (let y = 16; y < h - 8; y += 9) {
    if (rand() < 0.86) {
      const bandBright = 0.65 + 0.35 * rand();
      const cRoll = rand();
      const col = warm
        ? cRoll < 0.68
          ? "#ffd88a"
          : cRoll < 0.90
            ? "#fff4d8"
            : "#7ef2ff"
        : cRoll < 0.68
          ? "#7cf2ff"
          : cRoll < 0.90
            ? "#e8ffff"
            : "#ffd88a";
      ctx.fillStyle = col;
      ctx.globalAlpha = bandBright;
      const segs = 2 + Math.floor(rand() * 3);
      const segW = (w - 14) / segs;
      for (let s = 0; s < segs; s++) {
        if (rand() < 0.82) {
          ctx.fillRect(7 + s * segW + 2, y, Math.max(4, segW - 5), 4.5);
        }
      }
    }
  }

  // Brilliant penthouse sky-lounge crown at top of every tower!
  ctx.globalAlpha = 1.0;
  ctx.fillStyle = warm ? "#ffdf96" : "#8cf6ff";
  ctx.fillRect(4, 2, w - 8, 9);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(8, 4, w - 16, 4);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  return tex;
}

// 512x64 sunken garden & golden boulevard plaza texture
function createCanyonStreetTexture(seed: number): THREE.CanvasTexture {
  const w = 512;
  const h = 64;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  const rand = mulberry32(seed);

  ctx.fillStyle = "#071814";
  ctx.fillRect(0, 0, w, h);
  for (let i = 0; i < 2400; i++) {
    ctx.fillStyle = rand() < 0.65 ? "#14422c" : "#1e5c3e";
    ctx.fillRect(rand() * w, rand() * h, 2.5, 2.5);
  }
  ctx.fillStyle = "#ffc468";
  ctx.fillRect(0, h * 0.5 - 2, w, 4);
  ctx.fillStyle = "#62eeff";
  ctx.fillRect(0, 4, w, 3);
  ctx.fillRect(0, h - 7, w, 3);
  for (let x = 0; x < w; x += 28) {
    ctx.fillStyle = "rgba(255, 210, 130, 0.78)";
    ctx.fillRect(x, 0, 2.2, h);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

// Fresnel-Clear Faceted Crystal Vault Glass Shader:
// - 92% crystal-transparent straight-on (`alpha ~ 0.08`) so the 3D lit skyscrapers inside shine with 100% clarity!
// - Bright ice-cyan / champagne Schlick-Fresnel rim refraction at grazing dome silhouette edges (`alpha ~ 0.68`)
//   + razor-sharp faceted solar & Earthshine specular glints!
function createCrystalVaultGlassMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uGlow: { value: 1.0 },
    },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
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
      uniform float uGlow;
      varying vec3 vWorldNormal;
      varying vec3 vViewDir;
      void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(vViewDir);
        float ndotv = abs(dot(N, V));
        float fresnel = pow(1.0 - ndotv, 2.75);

        vec3 Lsun = normalize(vec3(0.18, -0.68, -0.71));
        vec3 Lfront = normalize(vec3(-0.22, -0.35, 0.91));
        vec3 H1 = normalize(Lsun + V);
        vec3 H2 = normalize(Lfront + V);
        float specSun = pow(max(abs(dot(N, H1)), 0.0), 72.0);
        float specEarth = pow(max(abs(dot(N, H2)), 0.0), 42.0);

        vec3 glassTint = mix(vec3(0.28, 0.78, 0.98), vec3(0.86, 0.97, 1.0), fresnel);
        vec3 col = glassTint * (0.18 + 1.35 * fresnel) * (0.65 + 0.35 * uGlow)
                 + vec3(1.0, 0.95, 0.84) * (specSun * 1.65)
                 + vec3(0.48, 0.94, 1.0) * (specEarth * 0.95);
        float alpha = clamp(0.06 + 0.58 * fresnel + specSun * 0.55 + specEarth * 0.32, 0.0, 0.82);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}

// Monumental Flared Trapezoidal A-Frame Radial Bridge Pylon (matching heavy spoke pylons in cp2077_3d_turntable.webp!)
function buildFlaredSpokePylonGeometry(spokeLen: number, thicknessY: number): THREE.BufferGeometry {
  const hl = spokeLen * 0.5;
  const rootW = 0.036;
  const waistW = 0.015;
  const tipW = 0.044;

  const shape = new THREE.Shape();
  shape.moveTo(-hl, -rootW);
  shape.lineTo(-hl * 0.55, -waistW);
  shape.lineTo(hl * 0.52, -waistW);
  shape.lineTo(hl, -tipW);
  shape.lineTo(hl, tipW);
  shape.lineTo(hl * 0.52, waistW);
  shape.lineTo(-hl * 0.55, waistW);
  shape.lineTo(-hl, rootW);
  shape.closePath();

  // Architectural lightening cutouts along the flared pylon web
  for (const [cx, hw, wz] of [
    [-hl * 0.74, hl * 0.11, 0.013],
    [0.0, hl * 0.28, 0.0065],
    [hl * 0.74, hl * 0.12, 0.016],
  ] as const) {
    if (spokeLen > 0.22) {
      const hole = new THREE.Path();
      hole.moveTo(cx - hw, -wz);
      hole.lineTo(cx + hw, -wz);
      hole.lineTo(cx + hw, wz);
      hole.lineTo(cx - hw, wz);
      hole.closePath();
      shape.holes.push(hole);
    }
  }

  const geo = new THREE.ExtrudeGeometry(shape, { depth: thicknessY, bevelEnabled: false });
  geo.rotateX(Math.PI * 0.5);
  geo.translate(0, thicknessY * 0.5, 0);
  geo.computeVertexNormals();
  return geo;
}

function buildTaperedSolarBladeGeometry(
  length: number,
  chordRoot: number,
  chordTip: number,
  thickness: number,
): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  const hr = chordRoot * 0.5;
  const ht = chordTip * 0.5;
  shape.moveTo(0, -hr);
  shape.lineTo(length * 0.88, -ht * 1.35);
  shape.lineTo(length, 0);
  shape.lineTo(length * 0.92, ht);
  shape.lineTo(0, hr);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: false,
    steps: 1,
  });
  geo.rotateX(Math.PI * 0.5);
  geo.translate(0, thickness * 0.5, 0);

  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i);
    const pz = pos.getZ(i);
    uv.setXY(i, px / length, pz / chordRoot + 0.5);
  }
  geo.computeVertexNormals();
  return geo;
}

function createCoreTransferWindowTexture(seed: number): THREE.DataTexture {
  const W = 256;
  const H = 64;
  const data = new Uint8Array(W * H * 4);
  const rand = mulberry32(seed);

  for (let y = 0; y < H; y++) {
    const v = y / (H - 1);
    const deckBand = Math.floor(v * 4);
    const deckFrac = (v * 4) % 1;
    const inWindowRow = deckFrac > 0.24 && deckFrac < 0.76 && v > 0.10 && v < 0.90;

    for (let x = 0; x < W; x++) {
      const idx = (y * W + x) * 4;
      const bay = Math.floor((x / W) * 24);
      const bayFrac = ((x / W) * 24) % 1;
      const isShaftBay = bay % 4 === 0;
      const inPane = isShaftBay
        ? bayFrac > 0.22 && bayFrac < 0.78 && v > 0.12 && v < 0.88
        : inWindowRow && bayFrac > 0.16 && bayFrac < 0.84;

      if (inPane) {
        const cellHash = mulberry32(seed + bay * 37 + deckBand * 131)();
        if (cellHash > 0.16) {
          const isWarm = !isShaftBay && cellHash > 0.74;
          const edge = Math.sin(
            Math.min(1, Math.max(0, (bayFrac - 0.16) / 0.68)) * Math.PI,
          );
          const lum = (0.68 + 0.32 * rand()) * (0.75 + 0.25 * edge);
          if (isWarm) {
            data[idx] = Math.min(255, Math.round(255 * lum));
            data[idx + 1] = Math.min(255, Math.round(216 * lum));
            data[idx + 2] = Math.min(255, Math.round(148 * lum));
          } else {
            data[idx] = Math.min(255, Math.round(135 * lum));
            data[idx + 1] = Math.min(255, Math.round(238 * lum));
            data[idx + 2] = Math.min(255, Math.round(255 * lum));
          }
          data[idx + 3] = 255;
          continue;
        }
      }

      data[idx] = 8;
      data[idx + 1] = 12;
      data[idx + 2] = 18;
      data[idx + 3] = 255;
    }
  }

  const tex = new THREE.DataTexture(data, W, H, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

function createRadiatorPanelSuite(): {
  map: THREE.DataTexture;
  normalMap: THREE.DataTexture;
  roughnessMap: THREE.DataTexture;
  emissiveMap: THREE.DataTexture;
} {
  const W = 256;
  const H = 256;
  const albedo = new Uint8Array(W * H * 4);
  const normal = new Uint8Array(W * H * 4);
  const rough = new Uint8Array(W * H * 4);
  const emissive = new Uint8Array(W * H * 4);
  const heightField = new Float32Array(W * H);

  const pipeCount = 36;
  for (let y = 0; y < H; y++) {
    const v = y / (H - 1);
    const pipePhase = (v * pipeCount) % 1;
    const pipeCrown = Math.sin(pipePhase * Math.PI);
    const isHeaderRib = Math.abs(((v * 6) % 1) - 0.5) > 0.45;

    for (let x = 0; x < W; x++) {
      const u = x / (W - 1); // 0 = hot spine manifold root, 1 = cool outer radiator tip
      const baySeam =
        Math.abs(u - 0.28) < 0.008 || Math.abs(u - 0.58) < 0.008 || Math.abs(u - 0.85) < 0.008;
      const idx = y * W + x;
      const p4 = idx * 4;

      const hVal = baySeam ? 0.15 : isHeaderRib ? 0.88 : 0.25 + 0.58 * pipeCrown;
      heightField[idx] = hVal;

      // Pyrolytic carbon-graphite panel with titanium bay seams & micro heat-pipe crowns
      const baseC = baySeam ? 96 : isHeaderRib ? 58 : Math.round(22 + 18 * pipeCrown);
      albedo[p4] = baseC;
      albedo[p4 + 1] = Math.min(255, baseC + (baySeam ? 8 : 4));
      albedo[p4 + 2] = Math.min(255, baseC + (baySeam ? 16 : 9));
      albedo[p4 + 3] = 255;

      const rVal = baySeam ? 78 : Math.round(176 - 78 * pipeCrown);
      rough[p4] = rVal;
      rough[p4 + 1] = rVal;
      rough[p4 + 2] = rVal;
      rough[p4 + 3] = 255;

      // Ultra-restrained root waste-heat hint (dimmed so upper habitat rings remain the visual focal point)
      const rootHeat = Math.max(0, 1 - u / 0.30);
      const pipeFlow = 0.30 + 0.70 * Math.pow(pipeCrown, 1.6);
      const eAmt = baySeam ? rootHeat * 0.12 : Math.pow(rootHeat, 2.8) * pipeFlow;
      if (eAmt > 0.003) {
        emissive[p4] = Math.min(255, Math.round(168 * eAmt));
        emissive[p4 + 1] = Math.min(255, Math.round(48 * Math.pow(eAmt, 1.35)));
        emissive[p4 + 2] = Math.min(255, Math.round(14 * Math.pow(eAmt, 1.85)));
      }
      emissive[p4 + 3] = 255;
    }
  }

  for (let y = 0; y < H; y++) {
    const ym = Math.max(0, y - 1);
    const yp = Math.min(H - 1, y + 1);
    for (let x = 0; x < W; x++) {
      const xm = Math.max(0, x - 1);
      const xp = Math.min(W - 1, x + 1);
      const dx = (heightField[y * W + xp] - heightField[y * W + xm]) * 2.2;
      const dy = (heightField[yp * W + x] - heightField[ym * W + x]) * 2.6;
      const len = Math.hypot(-dx, -dy, 1) || 1;
      const p4 = (y * W + x) * 4;
      normal[p4] = Math.round(((-dx / len) * 0.5 + 0.5) * 255);
      normal[p4 + 1] = Math.round(((-dy / len) * 0.5 + 0.5) * 255);
      normal[p4 + 2] = Math.round(((1 / len) * 0.5 + 0.5) * 255);
      normal[p4 + 3] = 255;
    }
  }

  const finish = (arr: Uint8Array, srgb: boolean) => {
    const t = new THREE.DataTexture(arr, W, H, THREE.RGBAFormat);
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.wrapS = THREE.ClampToEdgeWrapping;
    t.wrapT = THREE.ClampToEdgeWrapping;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.needsUpdate = true;
    return t;
  };

  return {
    map: finish(albedo, true),
    normalMap: finish(normal, false),
    roughnessMap: finish(rough, false),
    emissiveMap: finish(emissive, true),
  };
}

function buildThermalRadiatorWingGeometry(): THREE.BufferGeometry {
  // Compact, slender swept-trapezoid pyrolytic graphite radiator fin (+X = radial outward, Y = spine axis)
  // Kept slim (max outward span 0.092 -> r = 0.194) so the lower tail stays sleek and needle-balanced!
  const shape = new THREE.Shape();
  shape.moveTo(0.0, 0.182);
  shape.lineTo(0.022, 0.182);
  shape.lineTo(0.092, 0.140);
  shape.lineTo(0.084, -0.068);
  shape.lineTo(0.034, -0.182);
  shape.lineTo(0.0, -0.182);
  shape.closePath();

  const depth = 0.0038;
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: 0.0008,
    bevelSize: 0.0008,
    bevelSegments: 1,
    steps: 1,
  });
  geo.translate(0, 0, -depth * 0.5);

  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    const px = THREE.MathUtils.clamp(pos.getX(i) / 0.093, 0, 1);
    const py = THREE.MathUtils.clamp((pos.getY(i) + 0.183) / 0.366, 0, 1);
    uv.setXY(i, px, py);
  }
  geo.computeVertexNormals();
  return geo;
}

function createHallIonPlumeMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uGlow: { value: 1.0 },
      uTime: { value: 0.0 },
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      void main() {
        vUv = uv;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vNormalView = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      uniform float uGlow;
      uniform float uTime;
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      void main() {
        // vUv.y = 1.0 inside Hall discharge channel -> 0.0 at downstream vacuum fadeout
        float axial = clamp(vUv.y, 0.0, 1.0);
        float exitFade = smoothstep(1.0, 0.90, axial);
        float tailFade = pow(axial, 1.85);
        float fresnel = pow(abs(dot(normalize(vNormalView), normalize(vViewDir))), 1.45);
        float pulse = 0.92 + 0.08 * sin(uTime * 9.5 + vUv.x * 6.2831853 + axial * 8.0);
        float intensity = exitFade * tailFade * fresnel * pulse * uGlow;

        vec3 throatCyan = vec3(0.42, 0.95, 1.00);
        vec3 downstreamIon = vec3(0.18, 0.52, 1.00);
        vec3 col = mix(downstreamIon, throatCyan, pow(axial, 0.85));
        float alpha = clamp(intensity * 0.34, 0.0, 0.65);
        gl_FragColor = vec4(col * (1.35 * intensity), alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
}

function createMaglevWindowTexture(seed: number): THREE.DataTexture {
  const W = 128;
  const H = 32;
  const data = new Uint8Array(W * H * 4);
  const rand = mulberry32(seed);
  const winLum = Array.from({ length: 8 }, () => 0.74 + 0.26 * rand());

  for (let y = 0; y < H; y++) {
    const v = y / (H - 1);
    const inBand = v >= 0.28 && v <= 0.72;
    const vFeather = inBand ? Math.sin(((v - 0.28) / 0.44) * Math.PI) : 0;

    for (let x = 0; x < W; x++) {
      const u = x / (W - 1);
      const p4 = (y * W + x) * 4;
      const inDoorGap = u > 0.465 && u < 0.535;
      const slot = Math.min(7, Math.floor(u * 8));
      const slotFrac = (u * 8) % 1;
      const inPane =
        inBand && !inDoorGap && u > 0.05 && u < 0.95 && slotFrac > 0.14 && slotFrac < 0.86;

      if (inPane) {
        const lum = winLum[slot] * (0.72 + 0.28 * vFeather);
        data[p4] = Math.min(255, Math.round(255 * lum));
        data[p4 + 1] = Math.min(255, Math.round(250 * lum));
        data[p4 + 2] = Math.min(255, Math.round(242 * lum));
        data[p4 + 3] = 255;
      } else if (Math.abs(v - 0.20) < 0.04) {
        // Subtle lower accent trim line along car waist
        data[p4] = 95;
        data[p4 + 1] = 110;
        data[p4 + 2] = 128;
        data[p4 + 3] = 255;
      } else {
        data[p4] = 10;
        data[p4 + 1] = 14;
        data[p4 + 2] = 22;
        data[p4 + 3] = 255;
      }
    }
  }

  const tex = new THREE.DataTexture(data, W, H, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

export interface CrystalPalaceExhibitCamera {
  eye: readonly [number, number, number];
  target: readonly [number, number, number];
  fov: number;
  bank: number;
}

export interface CrystalPalaceExhibitFrame {
  camera?: CrystalPalaceExhibitCamera;
  study?: { from?: CrystalPalaceExhibitPart; to?: CrystalPalaceExhibitPart; blend: number };
  pointer?: readonly [number, number];
  screenX: number;
  y: number;
  scale: number;
  pitch: number;
  yaw: number;
  roll: number;
  upper: number;
  rings: readonly [number, number, number, number, number];
  ringSectors: number;
  ringLayers: number;
  ringSystems: number;
  upperRingDetail: number;
  solarSpread: number;
  solarCollar: number;
  port: number;
  portDeckSlide: number;
  portProjectorLift: number;
  propulsion: number;
  nozzleSpread: number;
  baySlide: number;
  canopyLift: number;
  glassLift: number;
  deckLift: number;
  upperSignal: number;
  lowerSignal: number;
  portSignal: number;
}

export type CrystalPalaceExhibitPart =
  | "wing" | "actuator" | "solar-collar"
  | "glass" | "truss" | "garden" | "cradle"
  | "ring-armor" | "ring-rail" | "ring-joint" | "ring-bearing"
  | "projector" | "terminal" | "nozzle";

export type CrystalPalaceExhibitPoint = readonly [part: CrystalPalaceExhibitPart, x: number, y: number];

export interface CrystalPalaceHandle {
  wake: () => void;
  dispose: () => void;
}

export function startCrystalPalace3DLayer(params: {
  container: HTMLDivElement;
  canvas: HTMLCanvasElement;
  optionsRef: { readonly current: LunarEarthriseOptions };
  colorsRef: { readonly current: ReturnType<typeof renderColors> };
  pausedRef: { readonly current: boolean };
  bootActiveRef?: { readonly current: boolean };
  glitchFieldRef?: { readonly current: CursorGlitchField | null };
  strikeSystemRef?: { readonly current: PlanetaryStrikeSystem | null };
  pipelineReadyRef?: { readonly current: boolean };
  exhibitRef?: { readonly current: CrystalPalaceExhibitFrame | undefined };
  onExhibitPoints?: ((points: readonly CrystalPalaceExhibitPoint[]) => void) | undefined;
  studio?: boolean;
  onFirstFrame?: () => void;
  onError?: (error: unknown) => void;
}): CrystalPalaceHandle | null {
  const { canvas } = params;
  const attributes = { alpha: true, antialias: false, powerPreference: "high-performance", premultipliedAlpha: true } as const;
  const gl = canvas.getContext("webgl2", attributes) as WebGL2RenderingContext | null;
  if (!gl || gl.isContextLost()) return null;

  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, context: gl, ...attributes });
  } catch {
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return null;
  }
  const cleanup: Array<() => void> = [() => {
    try { renderer.dispose(); }
    finally { if (!canvas.isConnected) renderer.forceContextLoss(); }
  }];
  const release = () => {
    let firstError: unknown;
    for (const dispose of cleanup.splice(0).reverse()) {
      try { dispose(); }
      catch (error) { firstError ??= error; }
    }
    if (firstError) params.onError?.(firstError);
  };
  try {
    const wake = initializeCrystalPalace(params, renderer, cleanup);
    return { wake, dispose: release };
  } catch (error) {
    release();
    if (!params.studio) renderer.forceContextLoss();
    throw error;
  }
}

function initializeCrystalPalace(
  params: Parameters<typeof startCrystalPalace3DLayer>[0],
  renderer: THREE.WebGLRenderer,
  cleanup: Array<() => void>,
) {
  const { container, canvas, optionsRef, colorsRef, pausedRef, bootActiveRef, glitchFieldRef, strikeSystemRef, studio } = params;
  const own = <T extends { dispose: () => void }>(resource: T): T => {
    cleanup.push(() => resource.dispose());
    return resource;
  };

  const gl = renderer.getContext();
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.98;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(28, 16 / 9, studio ? 0.025 : 0.1, 100);
  camera.position.set(0, 0, 12.0);
  camera.lookAt(0, 0, 0);

  const maxAniso = Math.min(16, renderer.capabilities.getMaxAnisotropy() || 8);
  const disposableGeos: THREE.BufferGeometry[] = [];
  const disposableMats: THREE.Material[] = [];
  const disposableTexs: THREE.Texture[] = [];
  cleanup.push(() => { for (const item of [...disposableGeos, ...disposableMats, ...disposableTexs]) item.dispose(); });

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    disposableGeos.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    disposableMats.push(m);
    return m;
  };
  const trackTex = <T extends THREE.Texture>(t: T): T => {
    t.anisotropy = maxAniso;
    disposableTexs.push(t);
    return t;
  };

  // === True Pitch-Black Cislunar Vacuum Specular IBL (ZERO front-fill cards -> genuine dark vacuum shadow side!) ===
  const temporary: Array<{dispose: () => void}> = [];
  const temporaryResource = <T extends { dispose: () => void }>(resource: T): T => {
    temporary.push(resource);
    return resource;
  };
  const releaseTemporary = () => { for (const item of temporary.splice(0).reverse()) item.dispose(); };
  cleanup.push(releaseTemporary);
  const pmremGenerator = temporaryResource(new THREE.PMREMGenerator(renderer));
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x000000);

  const envSunGeo = temporaryResource(new THREE.SphereGeometry(1.1, 16, 12));
  const envSunMat = temporaryResource(new THREE.MeshBasicMaterial({ color: new THREE.Color(12.0, 10.6, 8.4) }));
  const envSunMesh = new THREE.Mesh(envSunGeo, envSunMat);
  if (studio) envSunMesh.position.set(-4.0, 6.4, 7.2);
  else envSunMesh.position.set(0.6, -6.4, -7.2);
  envScene.add(envSunMesh);

  const envRibbonGeo = temporaryResource(new THREE.BoxGeometry(12.0, 1.1, 0.5));
  const envCyanMat = temporaryResource(new THREE.MeshBasicMaterial({ color: new THREE.Color(0.18, 1.15, 1.75) }));
  const envCyanMesh = new THREE.Mesh(envRibbonGeo, envCyanMat);
  if (studio) envCyanMesh.position.set(1.6, 5.0, -9.0);
  else envCyanMesh.position.set(0.0, -4.2, -9.8);
  envScene.add(envCyanMesh);

  const envLunarMat = temporaryResource(new THREE.MeshBasicMaterial({ color: new THREE.Color(0.24, 0.26, 0.25) }));
  const envLunarMesh = new THREE.Mesh(envRibbonGeo, envLunarMat);
  envLunarMesh.position.set(0.0, -11.8, -3.2);
  envScene.add(envLunarMesh);

  const envRT = own(pmremGenerator.fromScene(envScene, 0.02));
  scene.environment = envRT.texture;
  releaseTemporary();

  // === Physically-Coupled Cislunar Vacuum Lighting (High-Contrast Terminator + Earthshine + Lunar Albedo Bounce) ===
  // 1. Grazing Back-Bottom Solar Key anchored to Earth's solar glint hotspot (casts crisp 2048x2048 shadows)
  const sunLight = new THREE.DirectionalLight(0xfff1dc, 5.8);
  own(sunLight.shadow);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(studio ? 2048 : 1024, studio ? 2048 : 1024);
  sunLight.shadow.camera.near = studio ? 0.25 : 2.0;
  sunLight.shadow.camera.far = 24.0;
  sunLight.shadow.camera.left = -1.65;
  sunLight.shadow.camera.right = 1.65;
  sunLight.shadow.camera.top = 1.65;
  sunLight.shadow.camera.bottom = -1.85;
  sunLight.shadow.bias = -0.0004;
  sunLight.shadow.normalBias = 0.008;
  scene.add(sunLight);
  scene.add(sunLight.target);

  // 2. Directional Electric-Cyan Earthshine Bounce strictly from Earth's illuminated atmospheric crescent
  const earthshineLight = new THREE.DirectionalLight(0x28d7ff, 0.85);
  scene.add(earthshineLight);
  scene.add(earthshineLight.target);

  // 3. Upward Sunlit Lunar Mare Albedo Bounce strictly from the white lunar surface beneath the station
  const lunarBounceLight = new THREE.DirectionalLight(0xdce4dc, 0.45);
  scene.add(lunarBounceLight);
  scene.add(lunarBounceLight.target);

  // Near-zero cosmic ambient in orbit; restrained gallery fill in studio so dark titanium & copper keep rich contrast
  const hemiFill = studio
    ? new THREE.HemisphereLight(0xc2d6ea, 0x161c24, 0.42)
    : new THREE.HemisphereLight(0x060c14, 0x020305, 0.012);
  scene.add(hemiFill);

  // === Multi-Channel PBR Textures & Aerospace Materials ===
  const billboardSuiteA = createMegaRingBillboardSuite(1077, true);
  const billboardSuiteB = createMegaRingBillboardSuite(2077, false);
  const billboardTexA = trackTex(billboardSuiteA.sharpTex);
  const billboardHaloTexA = trackTex(billboardSuiteA.haloTex);
  const billboardTexB = trackTex(billboardSuiteB.sharpTex);
  const billboardHaloTexB = trackTex(billboardSuiteB.haloTex);
  for (const t of [billboardTexA, billboardHaloTexA, billboardTexB, billboardHaloTexB]) {
    t.repeat.set(2, 1);
  }

  const atriumBlueTex = trackTex(createIceBlueAtriumTexture(3077, false));
  const atriumCasinoTex = trackTex(createIceBlueAtriumTexture(3577, true));
  atriumBlueTex.repeat.set(6, 1);
  atriumCasinoTex.repeat.set(6, 1);

  const deckSuite = createRingArmorSuite(4077);
  trackTex(deckSuite.map);
  trackTex(deckSuite.normalMap);
  trackTex(deckSuite.roughnessMap);
  trackTex(deckSuite.emissiveMap);
  trackTex(deckSuite.metalnessMap);
  for (const t of [
    deckSuite.map,
    deckSuite.normalMap,
    deckSuite.roughnessMap,
    deckSuite.metalnessMap,
    deckSuite.emissiveMap,
  ]) {
    t.repeat.set(10, 1);
  }

  const whiteSuite = createAerospaceWhiteSuite();
  trackTex(whiteSuite.map);
  trackTex(whiteSuite.normalMap);
  trackTex(whiteSuite.roughnessMap);
  trackTex(whiteSuite.metalnessMap);
  for (const t of [whiteSuite.map, whiteSuite.normalMap, whiteSuite.roughnessMap, whiteSuite.metalnessMap]) {
    t.repeat.set(3, 3);
  }

  const solarSuite = createFiligreeSolarWingSuite();
  trackTex(solarSuite.map);
  trackTex(solarSuite.alphaMap);
  trackTex(solarSuite.normalMap);
  trackTex(solarSuite.roughnessMap);

  const copperSuite = createShingledCopperSuite();
  trackTex(copperSuite.map);
  trackTex(copperSuite.normalMap);
  trackTex(copperSuite.roughnessMap);
  for (const t of [copperSuite.map, copperSuite.normalMap, copperSuite.roughnessMap]) {
    t.repeat.set(3, 2);
  }

  const goldFoilSuite = createCrinkledGoldFoilSuite();
  trackTex(goldFoilSuite.map);
  trackTex(goldFoilSuite.normalMap);
  trackTex(goldFoilSuite.roughnessMap);
  for (const t of [goldFoilSuite.map, goldFoilSuite.normalMap, goldFoilSuite.roughnessMap]) {
    t.repeat.set(2, 2);
  }

  const loxSuite = createCheckeredLoxSuite();
  trackTex(loxSuite.map);
  trackTex(loxSuite.normalMap);
  trackTex(loxSuite.roughnessMap);
  trackTex(loxSuite.metalnessMap);

  const holoCollarTex = trackTex(createDockingHoloTexture(5077));
  holoCollarTex.repeat.set(2, 1);

  const beaconGlowTex = trackTex(createGlowSpriteTexture("rgba(185, 248, 255, 0.96)", "rgba(38, 190, 255, 0.28)"));
  const blueStrobeTex = trackTex(createGlowSpriteTexture("rgba(95, 208, 255, 0.96)", "rgba(20, 110, 255, 0.26)"));
  const magentaGlowTex = trackTex(createGlowSpriteTexture("rgba(255, 130, 232, 0.92)", "rgba(220, 28, 160, 0.24)"));
  const ringAuraTex = trackTex(createGlowSpriteTexture("rgba(62, 224, 255, 0.30)", "rgba(195, 50, 225, 0.08)"));
  const navRedTex = trackTex(createGlowSpriteTexture("rgba(255, 92, 80, 0.96)", "rgba(220, 22, 22, 0.26)"));
  const navGreenTex = trackTex(createGlowSpriteTexture("rgba(110, 255, 150, 0.96)", "rgba(20, 200, 80, 0.26)"));
  const strobeWhiteTex = trackTex(createGlowSpriteTexture("rgba(255, 255, 255, 1.0)", "rgba(200, 230, 255, 0.30)"));

  // Helper so additive holograms, beacons & halos add pure HDR light without writing opaque alpha over empty space
  const makePureAdditive = <T extends THREE.Material>(m: T): T => {
    m.blending = THREE.CustomBlending;
    m.blendEquation = THREE.AddEquation;
    m.blendSrc = THREE.SrcAlphaFactor;
    m.blendDst = THREE.OneFactor;
    m.blendEquationAlpha = THREE.AddEquation;
    m.blendSrcAlpha = THREE.ZeroFactor;
    m.blendDstAlpha = THREE.OneFactor;
    return trackMat(m);
  };

  const ringHullMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: deckSuite.map,
      normalMap: deckSuite.normalMap,
      normalScale: new THREE.Vector2(1.22, 1.22),
      roughnessMap: deckSuite.roughnessMap,
      emissiveMap: deckSuite.emissiveMap,
      metalnessMap: deckSuite.metalnessMap,
      emissive: new THREE.Color(0xffffff),
      emissiveIntensity: 0.72,
      color: 0xc8d2de,
      metalness: 1.0,
      roughness: 1.0,
      envMapIntensity: 0.24,
    }),
  );

  const darkTitaniumMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: deckSuite.map,
      normalMap: deckSuite.normalMap,
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughnessMap: deckSuite.roughnessMap,
      color: 0x222a34,
      metalness: 0.88,
      roughness: 0.76,
      envMapIntensity: 0.22,
    }),
  );

  const silverStrutMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x8a9aae,
      metalness: 0.92,
      roughness: 0.20,
      envMapIntensity: 0.34,
    }),
  );

  const dishMirrorMat = trackMat(
    new THREE.MeshStandardMaterial({
      normalMap: deckSuite.normalMap,
      normalScale: new THREE.Vector2(0.45, 0.45),
      color: 0x728496,
      metalness: 0.95,
      roughness: 0.14,
      envMapIntensity: 0.38,
    }),
  );

  const aeroWhiteMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: whiteSuite.map,
      normalMap: whiteSuite.normalMap,
      normalScale: new THREE.Vector2(0.95, 0.95),
      roughnessMap: whiteSuite.roughnessMap,
      metalnessMap: whiteSuite.metalnessMap,
      color: 0xa4b0be,
      metalness: 1.0,
      roughness: 1.0,
      envMapIntensity: 0.20,
    }),
  );

  // Physical 3D tubular geodesic cage material
  const cageTubeMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xc8c2b6,
      metalness: 0.68,
      roughness: 0.28,
      envMapIntensity: 0.26,
    }),
  );

  // Restored c34d1cf backlit thin-film Kapton gold Warren-truss photovoltaic wings (low emissive so shadow side stays natural!)
  const solarGoldMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: solarSuite.map,
      alphaMap: solarSuite.alphaMap,
      normalMap: solarSuite.normalMap,
      normalScale: new THREE.Vector2(1.05, 1.05),
      roughnessMap: solarSuite.roughnessMap,
      emissiveMap: solarSuite.map,
      emissive: new THREE.Color(0xffdca0),
      emissiveIntensity: 0.08,
      transparent: false,
      alphaTest: 0.42,
      color: 0xf4e6c4,
      metalness: 0.62,
      roughness: 1.0,
      envMapIntensity: 0.42,
      side: THREE.DoubleSide,
    }),
  );

  // Zero artificial self-illumination on copper & gold foil so dark shadow side falls into true space shadow!
  const copperShieldMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: copperSuite.map,
      normalMap: copperSuite.normalMap,
      normalScale: new THREE.Vector2(1.50, 1.50),
      roughnessMap: copperSuite.roughnessMap,
      color: 0xe69a48,
      metalness: 0.84,
      roughness: 0.34,
      envMapIntensity: 0.36,
    }),
  );

  const copperScale3DMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      metalness: 0.84,
      roughness: 0.26,
      envMapIntensity: 0.40,
    }),
  );

  const goldFoilRibMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: goldFoilSuite.map,
      normalMap: goldFoilSuite.normalMap,
      normalScale: new THREE.Vector2(1.08, 1.08),
      roughnessMap: goldFoilSuite.roughnessMap,
      color: 0xebb04e,
      metalness: 0.94,
      roughness: 0.95,
      envMapIntensity: 0.35,
    }),
  );

  const loxCheckeredMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: loxSuite.map,
      normalMap: loxSuite.normalMap,
      normalScale: new THREE.Vector2(1.0, 1.0),
      roughnessMap: loxSuite.roughnessMap,
      metalnessMap: loxSuite.metalnessMap,
      color: 0xb0bcc8,
      metalness: 1.0,
      roughness: 1.0,
      envMapIntensity: 0.24,
    }),
  );

  // High-luminance recessed OLED holographic billboard bays + soft additive neon halation veils
  const billboardMatA = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x04070c,
      metalness: 0.88,
      roughness: 0.14,
      envMapIntensity: 0.22,
      emissive: new THREE.Color(0xffffff),
      emissiveMap: billboardTexA,
      emissiveIntensity: 1.15,
      side: THREE.DoubleSide,
    }),
  );
  const billboardMatB = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x04070c,
      metalness: 0.88,
      roughness: 0.14,
      envMapIntensity: 0.22,
      emissive: new THREE.Color(0xffffff),
      emissiveMap: billboardTexB,
      emissiveIntensity: 1.15,
      side: THREE.DoubleSide,
    }),
  );
  const billboardHaloMatA = makePureAdditive(
    new THREE.MeshBasicMaterial({
      map: billboardHaloTexA,
      transparent: true,
      opacity: 0.20,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  const billboardHaloMatB = makePureAdditive(
    new THREE.MeshBasicMaterial({
      map: billboardHaloTexB,
      transparent: true,
      opacity: 0.20,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );

  // Glowing Ice-Blue Inner Ring Atrium Promenade Materials
  const atriumBlueMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x060d16,
      metalness: 0.82,
      roughness: 0.18,
      envMapIntensity: 0.20,
      emissive: new THREE.Color(0x98f6ff),
      emissiveMap: atriumBlueTex,
      emissiveIntensity: 0.92,
      side: THREE.DoubleSide,
    }),
  );
  const atriumCasinoMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x060d16,
      metalness: 0.82,
      roughness: 0.18,
      envMapIntensity: 0.20,
      emissive: new THREE.Color(0xffffff),
      emissiveMap: atriumCasinoTex,
      emissiveIntensity: 0.86,
      side: THREE.DoubleSide,
    }),
  );

  const holoCollarMat = makePureAdditive(
    new THREE.MeshBasicMaterial({
      map: holoCollarTex,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );

  const holoPinkRimMat = makePureAdditive(
    new THREE.MeshBasicMaterial({
      color: 0xff66e8,
      transparent: true,
      opacity: 0.84,
      depthWrite: false,
    }),
  );

  // Monumental Crystal Conservatory Glass & Recessed 3D Stepped Skyscraper Materials
  const skylineWarmTex = trackTex(createSkylineWindowTexture(6177, true));
  const skylineCoolTex = trackTex(createSkylineWindowTexture(6277, false));
  const canyonStreetTex = trackTex(createCanyonStreetTexture(6377));
  canyonStreetTex.repeat.set(10, 1);

  const skylineWarmMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x101824,
      metalness: 0.65,
      roughness: 0.35,
      envMapIntensity: 0.28,
      emissive: new THREE.Color(0xffe09c),
      emissiveMap: skylineWarmTex,
      emissiveIntensity: 1.75,
    }),
  );
  const skylineCoolMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x0e1824,
      metalness: 0.68,
      roughness: 0.32,
      envMapIntensity: 0.28,
      emissive: new THREE.Color(0x88f4ff),
      emissiveMap: skylineCoolTex,
      emissiveIntensity: 1.80,
    }),
  );
  const canyonFloorMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x0c1e18,
      metalness: 0.20,
      roughness: 0.65,
      envMapIntensity: 0.18,
      emissive: new THREE.Color(0xffffff),
      emissiveMap: canyonStreetTex,
      emissiveIntensity: 1.05,
      side: THREE.DoubleSide,
    }),
  );
  const gardenPaving = trackMat(new THREE.MeshStandardMaterial({ color: 0x556769, roughness: 0.78 }));
  const gardenLeaves = trackMat(new THREE.MeshStandardMaterial({ color: 0x366e50, roughness: 0.92, vertexColors: true }));
  const gardenBark = trackMat(new THREE.MeshStandardMaterial({ color: 0x584437, roughness: 0.95 }));
  const gardenLamps = trackMat(new THREE.MeshStandardMaterial({
    color: 0xe7b17c, emissive: 0xffae67, emissiveIntensity: 0.95,
  }));
  const crystalGlassMat = trackMat(createCrystalVaultGlassMaterial());

  // Stationary Central Core Microgravity Transfer-Corridor Material + Tail Thermal Radiator & Hall Ion Materials
  const coreTransferTex = trackTex(createCoreTransferWindowTexture(6477));
  coreTransferTex.repeat.set(3, 1);
  const coreTransferMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x101722,
      metalness: 0.78,
      roughness: 0.34,
      envMapIntensity: 0.24,
      emissive: new THREE.Color(0xffffff),
      emissiveMap: coreTransferTex,
      emissiveIntensity: 1.35,
    }),
  );

  const radSuite = createRadiatorPanelSuite();
  trackTex(radSuite.map);
  trackTex(radSuite.normalMap);
  trackTex(radSuite.roughnessMap);
  trackTex(radSuite.emissiveMap);
  radSuite.map.anisotropy = maxAniso;
  radSuite.normalMap.anisotropy = maxAniso;
  const radiatorPanelMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: radSuite.map,
      normalMap: radSuite.normalMap,
      normalScale: new THREE.Vector2(1.15, 1.15),
      roughnessMap: radSuite.roughnessMap,
      emissiveMap: radSuite.emissiveMap,
      emissive: new THREE.Color(0xb83818),
      emissiveIntensity: 0.22,
      color: 0xd0d8e2,
      metalness: 0.68,
      roughness: 0.88,
      envMapIntensity: 0.26,
    }),
  );

  const hallPlasmaRingMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x0a1c28,
      metalness: 0.40,
      roughness: 0.25,
      emissive: new THREE.Color(0x5ef4ff),
      emissiveIntensity: 2.15,
      toneMapped: false,
    }),
  );
  const hallIonPlumeMat = makePureAdditive(createHallIonPlumeMaterial());

  // Articulated Outer-Guideway Maglev Express Cabin Window, Headlight & Tail-Light Materials
  const maglevWinTex = trackTex(createMaglevWindowTexture(7177));
  const maglevCyanWinMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x0e1622,
      metalness: 0.82,
      roughness: 0.22,
      envMapIntensity: 0.28,
      emissive: new THREE.Color(0x98f6ff),
      emissiveMap: maglevWinTex,
      emissiveIntensity: 1.85,
    }),
  );
  const maglevWarmWinMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x141620,
      metalness: 0.80,
      roughness: 0.24,
      envMapIntensity: 0.28,
      emissive: new THREE.Color(0xffe09a),
      emissiveMap: maglevWinTex,
      emissiveIntensity: 1.80,
    }),
  );
  const maglevHeadlightMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xdffbff,
      metalness: 0.3,
      roughness: 0.2,
      emissive: new THREE.Color(0xc8fbff),
      emissiveIntensity: 2.6,
      toneMapped: false,
    }),
  );
  const maglevTaillightMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x380808,
      metalness: 0.4,
      roughness: 0.25,
      emissive: new THREE.Color(0xff382e),
      emissiveIntensity: 1.9,
      toneMapped: false,
    }),
  );

  // === Root Station Hierarchy ===
  const stationRoot = new THREE.Group();
  scene.add(stationRoot);

  const ringAuraMat = makePureAdditive(
    new THREE.SpriteMaterial({
      map: ringAuraTex,
      color: 0x52dcff,
      transparent: true,
      opacity: 0.04,
      depthWrite: false,
    }),
  );
  const ringAuraSprite = new THREE.Sprite(ringAuraMat);
  ringAuraSprite.position.set(0, 0.13, -0.06);
  ringAuraSprite.scale.set(2.85, 1.40, 1);
  stationRoot.add(ringAuraSprite);

  const glowSprites: Array<{
    sprite: THREE.Sprite;
    baseOpacity: number;
    baseScale: number;
    phaseOffset: number;
  }> = [];

  const addBeaconSprite = (
    parent: THREE.Object3D,
    x: number,
    y: number,
    z: number,
    scale: number,
    tex: THREE.Texture,
    opacity = 0.95,
    phaseOffset = 0,
  ) => {
    const smat = makePureAdditive(
      new THREE.SpriteMaterial({
        map: tex,
        transparent: true,
        opacity,
        depthWrite: false,
      }),
    );
    const sp = new THREE.Sprite(smat);
    sp.position.set(x, y, z);
    sp.scale.setScalar(scale);
    parent.add(sp);
    glowSprites.push({ sprite: sp, baseOpacity: opacity, baseScale: scale, phaseOffset });
  };

  const strobeSprites: Array<{ sprite: THREE.Sprite; scale: number; offset: number }> = [];
  const addStrobe = (parent: THREE.Object3D, x: number, y: number, z: number, scale: number, offset: number) => {
    const smat = makePureAdditive(
      new THREE.SpriteMaterial({
        map: strobeWhiteTex,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      }),
    );
    const sp = new THREE.Sprite(smat);
    sp.position.set(x, y, z);
    sp.scale.setScalar(scale);
    parent.add(sp);
    strobeSprites.push({ sprite: sp, scale, offset });
  };

  const dummy = new THREE.Object3D();
  const tmpColor = new THREE.Color();
  const tmpTipVec = new THREE.Vector3();

  const chaserDotGeo = trackGeo(new THREE.SphereGeometry(0.0034, 8, 6));
  const chaserMat = makePureAdditive(
    new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
    }),
  );
  const chaserTravel = { value: 0 };
  const chaserGlow = { value: 0 };
  chaserMat.onBeforeCompile = (shader) => {
    shader.uniforms.uChaserTravel = chaserTravel;
    shader.uniforms.uChaserGlow = chaserGlow;
    shader.vertexShader = shader.vertexShader
      .replace("#include <color_pars_vertex>", `#include <color_pars_vertex>
        uniform float uChaserTravel;
        uniform float uChaserGlow;
      `)
      .replace("#include <color_vertex>", `
        #include <color_vertex>
        // Instance color stores the static light position, ring phase and enabled flag.
        float wave = fract(instanceColor.x - uChaserTravel + instanceColor.y);
        float pulse = max(0.0, 1.0 - wave * 7.0);
        float head = pulse * pulse;
        vColor.rgb = (vec3(0.03, 0.12, 0.18) + vec3(0.55, 2.1, 2.6) * head)
          * (uChaserGlow * instanceColor.z);
      `);
  };
  const maglevConsists: Array<{
    pivot: THREE.Group;
    basePhase: number;
    relSpeed: number;
    surgePhase: number;
  }> = [];

  // Shared low-poly hard-surface primitives for 5-car articulated outer-guideway Maglev Express trains
  const maglevRoofGeo = trackGeo(new THREE.BoxGeometry(0.0098, 0.0024, 0.0324));
  const maglevWindowCoreGeo = trackGeo(new THREE.BoxGeometry(0.0094, 0.0046, 0.031));
  const maglevBogieSaddleGeo = trackGeo(new THREE.BoxGeometry(0.0110, 0.0030, 0.030));
  const maglevNoseConeGeo = trackGeo(new THREE.ConeGeometry(0.0048, 0.018, 8));
  maglevNoseConeGeo.rotateX(Math.PI * 0.5); // Tip points toward +Z; flipped for -Z travel
  maglevNoseConeGeo.scale(0.92, 0.78, 1.0);
  const maglevBellowsGeo = trackGeo(new THREE.BoxGeometry(0.0072, 0.0064, 0.0065));
  const maglevLampBarGeo = trackGeo(new THREE.BoxGeometry(0.0068, 0.0018, 0.0022));
  const maglevCantileverGeo = trackGeo(new THREE.BoxGeometry(0.022, 0.0024, 0.0034));

  // =========================================================================
  // 1. CROSS-BRACED 4-RAIL LATTICE SPIRE MAST & 14 FILIGREE GOLDEN SOLAR WINGS
  //    (Restored 1:1 from commit c34d1cf!)
  // =========================================================================
  const exhibitEnabled = params.exhibitRef?.current !== undefined;
  const upperAssembly = new THREE.Group();
  stationRoot.add(upperAssembly);

  const spireRailGeo = trackGeo(new THREE.CylinderGeometry(0.0036, 0.0050, 0.74, 8));
  const spireRails = new THREE.InstancedMesh(spireRailGeo, silverStrutMat, 4);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI * 0.25;
    dummy.position.set(Math.cos(a) * 0.017, 0.85, Math.sin(a) * 0.017);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    spireRails.setMatrixAt(i, dummy.matrix);
  }
  upperAssembly.add(spireRails);

  const spireFrameGeo = trackGeo(new THREE.TorusGeometry(0.020, 0.0024, 6, 4));
  const spireFrames = new THREE.InstancedMesh(spireFrameGeo, aeroWhiteMat, 12);
  for (let i = 0; i < 12; i++) {
    dummy.position.set(0, 0.52 + i * 0.055, 0);
    dummy.rotation.set(Math.PI * 0.5, 0, Math.PI * 0.25);
    const sc = 1.0 - i * 0.028;
    dummy.scale.set(sc, sc, 1);
    dummy.updateMatrix();
    spireFrames.setMatrixAt(i, dummy.matrix);
  }
  upperAssembly.add(spireFrames);

  // 36 diagonal X-bracing struts inside the 4-chord spire lattice
  const spireDiagGeo = trackGeo(new THREE.BoxGeometry(0.024, 0.0020, 0.0020));
  const spireDiags = new THREE.InstancedMesh(spireDiagGeo, silverStrutMat, 36);
  let sdi = 0;
  for (let tier = 0; tier < 9; tier++) {
    const ty = 0.55 + tier * 0.058;
    for (let sideIdx = 0; sideIdx < 4; sideIdx++) {
      const a = (sideIdx / 4) * Math.PI * 2;
      dummy.position.set(Math.cos(a) * 0.012, ty, Math.sin(a) * 0.012);
      dummy.rotation.set(0, -a + Math.PI * 0.5, tier % 2 === 0 ? 0.68 : -0.68);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      spireDiags.setMatrixAt(sdi++, dummy.matrix);
    }
  }
  upperAssembly.add(spireDiags);

  const spirePod = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.013, 0.035, 0.095, 20)),
    aeroWhiteMat,
  );
  spirePod.position.y = 1.08;
  upperAssembly.add(spirePod);

  const spireNeedle = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.0018, 0.0075, 0.145, 8)),
    silverStrutMat,
  );
  spireNeedle.position.y = 1.185;
  upperAssembly.add(spireNeedle);

  addBeaconSprite(upperAssembly, 0, 1.19, 0, 0.12, beaconGlowTex, 0.95, 0.0);
  addBeaconSprite(upperAssembly, 0, 1.265, 0, 0.17, beaconGlowTex, 1.0, 1.4);
  addStrobe(upperAssembly, 0, 1.272, 0, 0.30, 0.0);

  // 7 pairs (14 blades) of Warren-truss filigree golden photovoltaic wings + root rotary actuator drums (c34d1cf!)
  const BLADE_LEN = 1.04;
  const solarBladeGeo = trackGeo(buildTaperedSolarBladeGeometry(BLADE_LEN, 0.068, 0.016, 0.005));
  const wingJointGeo = trackGeo(new THREE.CylinderGeometry(0.007, 0.007, 0.018, 12));
  wingJointGeo.rotateZ(Math.PI * 0.5);
  const wingJoints = new THREE.InstancedMesh(wingJointGeo, silverStrutMat, 14);

  const solarBladePivots: Array<{ mesh: THREE.Mesh; pivot: THREE.Group; side: number; idx: number }> = [];
  let wji = 0;
  for (let i = 0; i < 7; i++) {
    const wy = 0.675 + i * 0.052;
    const spanScale = 1.02 - Math.abs(i - 2.6) * 0.048;
    for (const side of [-1, 1]) {
      dummy.position.set(side * 0.022, wy, 0);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      wingJoints.setMatrixAt(wji++, dummy.matrix);

      const wingPivot = new THREE.Group();
      wingPivot.position.set(side * 0.029, wy, 0);
      wingPivot.rotation.order = "ZYX";
      if (side < 0) {
        wingPivot.rotation.y = Math.PI;
      }
      wingPivot.rotation.z = side * 0.04;
      upperAssembly.add(wingPivot);

      const blade = new THREE.Mesh(solarBladeGeo, solarGoldMat);
      blade.scale.set(spanScale, 1, 1);
      blade.rotation.x = side * 1.06;
      blade.castShadow = true;
      blade.receiveShadow = true;
      wingPivot.add(blade);
      solarBladePivots.push({ mesh: blade, pivot: wingPivot, side, idx: i });
    }
  }
  upperAssembly.add(wingJoints);

  // Restored c34d1cf tension guy-wires: mast head -> top blade tips, plus tip-to-tip edge stringers
  const cablePts = new Float32Array(14 * 2 * 3);
  const cableGeo = trackGeo(new THREE.BufferGeometry());
  const cablePosAttr = new THREE.BufferAttribute(cablePts, 3);
  cableGeo.setAttribute("position", cablePosAttr);
  const cableMat = trackMat(
    new THREE.LineBasicMaterial({ color: 0xb4c2d0, transparent: true, opacity: 0.6 }),
  );
  const wingCables = new THREE.LineSegments(cableGeo, cableMat);
  wingCables.frustumCulled = false;
  upperAssembly.add(wingCables);

  const leftTips = Array.from({ length: 7 }, () => new THREE.Vector3());
  const rightTips = Array.from({ length: 7 }, () => new THREE.Vector3());
  const updateWingCables = () => {
    upperAssembly.updateMatrixWorld(true);
    for (const bp of solarBladePivots) {
      tmpTipVec.set(BLADE_LEN, 0, 0);
      bp.mesh.localToWorld(tmpTipVec);
      upperAssembly.worldToLocal(tmpTipVec);
      if (bp.side < 0) leftTips[bp.idx].copy(tmpTipVec);
      else rightTips[bp.idx].copy(tmpTipVec);
    }
    let ptr = 0;
    for (const [side, tips] of [
      [-1, leftTips],
      [1, rightTips],
    ] as const) {
      cablePts[ptr++] = side * 0.008;
      cablePts[ptr++] = 1.13;
      cablePts[ptr++] = 0;
      cablePts[ptr++] = tips[6].x;
      cablePts[ptr++] = tips[6].y;
      cablePts[ptr++] = tips[6].z;
      for (let i = 0; i < 6; i++) {
        cablePts[ptr++] = tips[i].x;
        cablePts[ptr++] = tips[i].y;
        cablePts[ptr++] = tips[i].z;
        cablePts[ptr++] = tips[i + 1].x;
        cablePts[ptr++] = tips[i + 1].y;
        cablePts[ptr++] = tips[i + 1].z;
      }
    }
    cablePosAttr.needsUpdate = true;
  };
  updateWingCables();

  // =========================================================================
  // 2. SPECULAR PARABOLIC MIRROR DISH & FOCAL RECEIVER TRIPOD
  // =========================================================================
  const dishPts = [
    new THREE.Vector2(0.075, 0.372),
    new THREE.Vector2(0.15, 0.398),
    new THREE.Vector2(0.235, 0.448),
    new THREE.Vector2(0.31, 0.502),
    new THREE.Vector2(0.358, 0.546),
    new THREE.Vector2(0.346, 0.552),
    new THREE.Vector2(0.225, 0.460),
    new THREE.Vector2(0.135, 0.408),
    new THREE.Vector2(0.072, 0.378),
    new THREE.Vector2(0.075, 0.372),
  ];
  const solarCollar = exhibitEnabled ? new THREE.Group() : upperAssembly;
  if (exhibitEnabled) upperAssembly.add(solarCollar);
  const dishMesh = new THREE.Mesh(trackGeo(new THREE.LatheGeometry(dishPts, 64)), dishMirrorMat);
  solarCollar.add(dishMesh);

  for (const [lr, ly] of [
    [0.185, 0.432],
    [0.262, 0.482],
    [0.332, 0.534],
  ]) {
    const louver = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(lr, 0.0040, 8, 64)), aeroWhiteMat);
    louver.position.y = ly;
    louver.rotation.x = Math.PI * 0.5;
    solarCollar.add(louver);
  }
  for (const [er, ey] of [
    [0.165, 0.400],
    [0.250, 0.452],
    [0.325, 0.506],
  ]) {
    const extRib = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(er, 0.0052, 8, 64)), silverStrutMat);
    extRib.position.y = ey;
    extRib.rotation.x = Math.PI * 0.5;
    solarCollar.add(extRib);
  }

  const tripodLegGeo = trackGeo(new THREE.CylinderGeometry(0.0024, 0.0032, 0.17, 6));
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    const leg = new THREE.Mesh(tripodLegGeo, silverStrutMat);
    leg.position.set(Math.cos(a) * 0.085, 0.468, Math.sin(a) * 0.085);
    leg.rotation.y = -a;
    leg.rotation.z = 0.48;
    solarCollar.add(leg);
  }

  const upperHub = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.155, 0.172, 0.092, 48)),
    aeroWhiteMat,
  );
  upperHub.position.y = 0.326;
  upperAssembly.add(upperHub);

  const upperHoloBand = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.182, 0.182, 0.038, 48, 1, true)),
    holoCollarMat,
  );
  upperHoloBand.position.y = 0.328;
  upperAssembly.add(upperHoloBand);

  // =========================================================================
  // 3. FIVE CONCENTRIC SEGMENTED HABITAT RINGS:
  //    Alternating "Monumental Crystal Conservatory & 3D Skyline" Sectors with
  //    "Heavy Armored Promenade & Thruster Sponson" Sectors + Deep Neck Tunnels!
  //    - Crystal Conservatory Sectors drop the outer wall into a low U-basin and raise a tall,
  //      bold 3D tubular diamond-truss Crystal Dome (+0.078 units high!) with 100% unobstructed
  //      sightlines into chunky, stepped 3D illuminated skyscrapers inside!
  // =========================================================================
  const RING_SECTOR_PHASE = 0.26;
  let gardenExhibit: { bay: THREE.Group; canopy: THREE.Group; glazing: THREE.Group; deck: THREE.Group; angle: number } | undefined;
  const ringExhibits: Array<{
    ring: THREE.Group;
    sectors: Array<{
      angle: number;
      jointAngle: number;
      direction: number;
      featured: boolean;
      body: THREE.Group;
      frame: THREE.Group;
      panels: THREE.Group;
      deck: THREE.Group;
      roof: THREE.Group;
      glass: THREE.Group;
      joint: THREE.Group;
      guide: THREE.Group;
    }>;
    spokes: Array<{ angle: number; group: THREE.Group }>;
    bearings: THREE.Group[];
    trains: THREE.Group[];
  }> = [];
  const noShadowCasters: THREE.Object3D[] = [];
  const towerGeo = trackGeo(new THREE.BoxGeometry(1, 1, 1));
  towerGeo.translate(0, 0.5, 0);
  const spireTipGeo = trackGeo(new THREE.CylinderGeometry(0.08, 0.45, 1, 6));
  spireTipGeo.translate(0, 0.5, 0);
  const strutBoxGeo = trackGeo(new THREE.BoxGeometry(1, 1, 1));
  const mastGeo = trackGeo(new THREE.CylinderGeometry(0.45, 1.0, 1, 6));
  mastGeo.translate(0, 0.5, 0);
  const podCapsuleGeo = trackGeo(new THREE.CapsuleGeometry(0.0068, 0.014, 4, 10));
  const podPylonGeo = trackGeo(new THREE.BoxGeometry(0.0030, 1, 0.0030));
  podPylonGeo.translate(0, -0.5, 0);
  const rcsNozzleGeo = trackGeo(new THREE.ConeGeometry(0.0042, 0.010, 8));

  const tmpStrutA = new THREE.Vector3();
  const tmpStrutB = new THREE.Vector3();
  const tmpStrutMid = new THREE.Vector3();
  const tmpStrutDir = new THREE.Vector3();
  const tmpStrutQuat = new THREE.Quaternion();
  const tmpStrutScale = new THREE.Vector3();
  const tmpStrutMat = new THREE.Matrix4();
  const UP_AXIS = new THREE.Vector3(0, 1, 0);

  const push3DStrut = (
    x0: number,
    y0: number,
    z0: number,
    x1: number,
    y1: number,
    z1: number,
    thickness: number,
    out: THREE.Matrix4[],
  ) => {
    tmpStrutA.set(x0, y0, z0);
    tmpStrutB.set(x1, y1, z1);
    tmpStrutDir.subVectors(tmpStrutB, tmpStrutA);
    const len = tmpStrutDir.length();
    if (len < 1e-5) return;
    tmpStrutMid.addVectors(tmpStrutA, tmpStrutB).multiplyScalar(0.5);
    tmpStrutDir.divideScalar(len);
    tmpStrutQuat.setFromUnitVectors(UP_AXIS, tmpStrutDir);
    tmpStrutScale.set(thickness, len + thickness * 0.35, thickness);
    tmpStrutMat.compose(tmpStrutMid, tmpStrutQuat, tmpStrutScale);
    out.push(tmpStrutMat.clone());
  };

  const addInstancedBatch = (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    matrices: THREE.Matrix4[],
    parent: THREE.Object3D,
    castsShadow: boolean,
  ): THREE.InstancedMesh | null => {
    if (matrices.length === 0) return null;
    const im = new THREE.InstancedMesh(geo, mat, matrices.length);
    for (let i = 0; i < matrices.length; i++) im.setMatrixAt(i, matrices[i]);
    im.instanceMatrix.needsUpdate = true;
    im.frustumCulled = false;
    parent.add(im);
    if (!castsShadow) noShadowCasters.push(im);
    return im;
  };

  const buildRingGroup = (opts: {
    innerR: number;
    outerR: number;
    height: number;
    y: number;
    billboardMat: THREE.Material | null;
    haloMat?: THREE.Material | null;
    innerAtriumMat: THREE.Material | null;
    spokeCount: number;
    hubR: number;
    clampCount: number;
    saddleCount?: number;
    hasOuterGuideway?: boolean;
    gardenSector?: number;
    sectors: number;
    conservatoryDomeDir: 1 | -1 | 0;
    domeRise: number;
    mastScale: number;
    mastSides: ReadonlyArray<number>;
    hangingPods?: boolean;
  }): THREE.Group => {
    const grp = new THREE.Group();
    grp.position.y = opts.y;
    const innerR = opts.innerR;
    const outerR = opts.outerR;
    const height = opts.height;
    const span = outerR - innerR;
    const hh = height * 0.5;
    const outerPocket = Math.min(0.020, span * 0.14);
    const midR = (innerR + outerR) * 0.5;
    const isMega = innerR > 0.8;
    const N = Math.max(3, opts.sectors);
    const pitch = (Math.PI * 2) / N;
    // Deep, unmistakable inter-sector neck gaps!
    const gapA = Math.min(pitch * 0.24, (isMega ? 0.082 : 0.056) / midR);
    const frameA = (isMega ? 0.013 : 0.009) / midR;

    const armoredPts = buildArmoredSectorProfile(innerR, outerR, height);
    const domeDir = opts.conservatoryDomeDir;
    const basinProf =
      domeDir !== 0 ? buildConservatoryBasinProfile(innerR, outerR, height, domeDir) : null;

    const rand = mulberry32(Math.round(innerR * 10007 + opts.y * 7919 + 977));
    const segsFor = (a0: number, a1: number) => Math.max(4, Math.ceil(((a1 - a0) / (Math.PI * 2)) * 168));

    const createBatch = () => ({
      hullB: new LatheSectorBuilder(),
      whiteB: new LatheSectorBuilder(),
      darkB: new LatheSectorBuilder(),
      silverB: new LatheSectorBuilder(),
      glassB: new LatheSectorBuilder(),
      gardenFloorB: new LatheSectorBuilder(),
      floorB: new LatheSectorBuilder(),
      billB: new LatheSectorBuilder(),
      haloB: new LatheSectorBuilder(),
      atriumB: new LatheSectorBuilder(),
      jointB: new LatheSectorBuilder(),
      jointCollarB: new LatheSectorBuilder(),
      warmTowers: [] as THREE.Matrix4[],
      coolTowers: [] as THREE.Matrix4[],
      crownSpires: [] as THREE.Matrix4[],
      domeTrussMatrices: [] as THREE.Matrix4[],
      goldArchMatrices: [] as THREE.Matrix4[],
      mastMatrices: [] as THREE.Matrix4[],
      podMatrices: [] as THREE.Matrix4[],
      pylonMatrices: [] as THREE.Matrix4[],
      rcsMatrices: [] as THREE.Matrix4[],
    });
    type Sector = (typeof ringExhibits)[number]["sectors"][number];
    const exhibitRing: (typeof ringExhibits)[number] | undefined = exhibitEnabled
      ? { ring: grp, sectors: [], spokes: [], bearings: [], trains: [] }
      : undefined;
    const shared = createBatch();

    const addBuilt = (builder: LatheSectorBuilder, mat: THREE.Material, castsShadow: boolean, target: THREE.Group) => {
      if (builder.isEmpty) return null;
      const mesh = new THREE.Mesh(trackGeo(builder.build()), mat);
      target.add(mesh);
      if (!castsShadow) noShadowCasters.push(mesh);
      return mesh;
    };
    const flushBatch = (batch: ReturnType<typeof createBatch>, sector?: Sector) => {
      const body = sector?.body ?? grp;
      const frame = sector?.frame ?? grp;
      const panels = sector?.panels ?? grp;
      const roof = sector?.roof ?? grp;
      const deck = sector?.deck ?? grp;
      const joint = sector?.joint ?? grp;
      addBuilt(batch.hullB, ringHullMat, true, body);
      addBuilt(batch.whiteB, aeroWhiteMat, true, frame);
      addBuilt(batch.darkB, darkTitaniumMat, true, panels);
      addBuilt(batch.silverB, silverStrutMat, true, panels);
      addBuilt(batch.jointB, darkTitaniumMat, true, joint);
      addBuilt(batch.jointCollarB, aeroWhiteMat, true, joint);
      if (opts.billboardMat) addBuilt(batch.billB, opts.billboardMat, true, panels);
      if (opts.haloMat) addBuilt(batch.haloB, opts.haloMat, false, panels);
      if (opts.innerAtriumMat) addBuilt(batch.atriumB, opts.innerAtriumMat, false, frame);
      addBuilt(batch.floorB, canyonFloorMat, false, deck);
      addBuilt(batch.gardenFloorB, gardenPaving, false, deck);
      addInstancedBatch(towerGeo, skylineWarmMat, batch.warmTowers, deck, false);
      addInstancedBatch(towerGeo, skylineCoolMat, batch.coolTowers, deck, false);
      addInstancedBatch(spireTipGeo, silverStrutMat, batch.crownSpires, deck, false);
      addInstancedBatch(strutBoxGeo, silverStrutMat, batch.domeTrussMatrices, roof, false);
      addInstancedBatch(strutBoxGeo, goldFoilRibMat, batch.goldArchMatrices, roof, false);
      const glass = addBuilt(batch.glassB, crystalGlassMat, false, sector?.glass ?? grp);
      if (glass) glass.renderOrder = 3;
      addInstancedBatch(mastGeo, silverStrutMat, batch.mastMatrices, joint, true);
      addInstancedBatch(podPylonGeo, darkTitaniumMat, batch.pylonMatrices, frame, true);
      addInstancedBatch(podCapsuleGeo, aeroWhiteMat, batch.podMatrices, deck, true);
      addInstancedBatch(rcsNozzleGeo, silverStrutMat, batch.rcsMatrices, panels, true);
    };

    const armorFramePts = chamferedRect(
      innerR - 0.007,
      outerR + (isMega ? 0.020 : 0.013),
      -hh * 1.18,
      hh * 1.18,
      0.005,
    );
    const neckCh = Math.min(0.005, hh * 0.18);
    const neckPts = chamferedRect(
      innerR + span * 0.32,
      outerR - span * 0.30,
      -hh * 0.38,
      hh * 0.38,
      neckCh,
    );
    const collarPts = chamferedRect(
      innerR + span * 0.24,
      outerR - span * 0.22,
      -hh * 0.54,
      hh * 0.54,
      neckCh * 0.9,
    );
    const lipProfiles = [
      ringCircleProfile(outerR + 0.0025, -height * 0.43, 0.0034, 6),
      ringCircleProfile(outerR + 0.0025, height * 0.43, 0.0034, 6),
    ];

    // Heavy quadrant thruster/Whipple armor sponsons on armored sectors (dramatic outer silhouette steps!)
    const sponsonOverhang = isMega ? 0.042 : 0.026;
    const sponsonUpperPts = chamferedRect(
      outerR - 0.010,
      outerR + sponsonOverhang,
      hh * 0.34,
      hh * 1.14,
      0.004,
    );
    const sponsonLowerPts = chamferedRect(
      outerR - 0.010,
      outerR + sponsonOverhang,
      -hh * 1.14,
      -hh * 0.34,
      0.004,
    );
    const adR = outerR - outerPocket * 0.42;
    for (let k = 0; k < N; k++) {
      const ac = RING_SECTOR_PHASE + k * pitch;
      const a0 = ac - pitch * 0.5 + gapA * 0.5;
      const a1 = ac + pitch * 0.5 - gapA * 0.5;
      const ia0 = a0 + frameA;
      const ia1 = a1 - frameA;
      const sectorSpan = ia1 - ia0;
      const segs = segsFor(a0, a1);

      // Even sectors (`k % 2 === 0`) on dome-enabled rings are MONUMENTAL CRYSTAL CONSERVATORY SECTORS!
      const isConservatory = domeDir !== 0 && basinProf !== null && k % 2 === 0;
      const isGarden = isConservatory && k === opts.gardenSector && domeDir === 1;
      const sector: Sector | undefined = exhibitRing ? {
        angle: ac, jointAngle: ac + pitch * 0.5,
        direction: isConservatory ? domeDir : 0,
        featured: isGarden,
        body: new THREE.Group(), frame: new THREE.Group(), panels: new THREE.Group(),
        deck: new THREE.Group(), roof: new THREE.Group(), glass: new THREE.Group(),
        joint: new THREE.Group(), guide: new THREE.Group(),
      } : undefined;
      if (exhibitRing && sector) {
        exhibitRing.sectors.push(sector);
        grp.add(sector.body, sector.joint);
        sector.body.add(sector.frame, sector.panels, sector.roof, sector.deck);
        sector.roof.add(sector.glass);
        if (isGarden) {
          gardenExhibit = { bay: sector.body, canopy: sector.roof, glazing: sector.glass, deck: sector.deck, angle: ac };
        }
      }
      const batch = sector ? createBatch() : shared;
      const {
        hullB, whiteB, darkB, silverB, glassB, gardenFloorB, floorB, billB, haloB, atriumB,
        warmTowers, coolTowers, crownSpires, domeTrussMatrices, goldArchMatrices,
        mastMatrices, podMatrices, pylonMatrices, rcsMatrices,
      } = batch;

      // Inter-sector narrow dark neck tunnel + twin white expansion collars
      (sector ? batch.jointB : darkB).addClosedSector(neckPts, a1 - frameA * 0.5, a1 + gapA + frameA * 0.5, 3, false);
      for (const f of [0.30, 0.70]) {
        const am = a1 + gapA * f;
        (sector ? batch.jointCollarB : whiteB).addClosedSector(collarPts, am - gapA * 0.07, am + gapA * 0.07, 1, true);
      }

      // Neck comms antenna masts + red aviation beacons
      const an = a1 + gapA * 0.5;
      const mastFrac = [0.36, 0.52, 0.68];
      const mastH = [0.038, 0.072, 0.028];
      for (const side of opts.mastSides) {
        for (let m = 0; m < 3; m++) {
          const rr = innerR + span * mastFrac[m];
          const hgt = mastH[m] * opts.mastScale * (0.82 + 0.36 * rand());
          const baseY = side * hh * 0.38;
          const rad = 0.0024 * Math.max(0.6, opts.mastScale);
          dummy.position.set(Math.cos(an) * rr, baseY, Math.sin(an) * rr);
          dummy.rotation.set(0, -an, side < 0 ? Math.PI : 0);
          dummy.scale.set(rad, hgt, rad);
          dummy.updateMatrix();
          mastMatrices.push(dummy.matrix.clone());
          if (isMega && m === 1 && k % 2 === 0) {
            addBeaconSprite(
              sector?.joint ?? grp,
              Math.cos(an) * rr,
              baseY + side * hgt,
              Math.sin(an) * rr,
              0.030,
              navRedTex,
              0.85,
              k * 0.7 + (side > 0 ? 0.0 : 0.4),
            );
          }
        }
      }

      if (isConservatory && basinProf) {
        // =====================================================================
        // ARCHETYPE A: MONUMENTAL CRYSTAL CONSERVATORY & SUNKEN 3D SKYLINE SECTOR
        // =====================================================================
        const dSign = domeDir as 1 | -1;
        // 1. Low U-shaped sunken armored basin cradle (NO billboard wall blocking the front!)
        const roofRibs = domeTrussMatrices;
        const roofArches = goldArchMatrices;
        hullB.addClosedSector(basinProf.pts, a0, a1, segs, true);

        // Stepped white architectural end-portals framing the start & end of the crystal conservatory
        const portalBaseY0 = dSign > 0 ? -hh * 1.08 : basinProf.lipY - 0.004;
        const portalBaseY1 = dSign > 0 ? basinProf.lipY + 0.004 : hh * 1.08;
        const portalPts = chamferedRect(
          innerR - 0.005,
          outerR + (isMega ? 0.015 : 0.010),
          portalBaseY0,
          portalBaseY1,
          0.004,
        );
        whiteB.addClosedSector(portalPts, a0, a0 + frameA, 1, true);
        whiteB.addClosedSector(portalPts, a1 - frameA, a1, 1, true);

        // 2. Sunken Emerald Park & Golden Boulevard Floor deep inside the excavated basin
        const rB0 = basinProf.rBasin0 + 0.001;
        const rB1 = basinProf.rBasin1 - 0.001;
        const floorY = basinProf.floorY + dSign * 0.0008;
        if (isGarden) {
          const garden = buildSkyGarden({ inner: rB0, outer: rB1, start: ia0, end: ia1, floor: floorY }, {
            paving: gardenPaving, frame: silverStrutMat, foliage: gardenLeaves,
            bark: gardenBark, lamps: gardenLamps, windows: skylineCoolMat,
          }, trackGeo);
          (sector?.deck ?? grp).add(garden);
          for (const piece of garden.children) {
            if (piece instanceof THREE.Mesh && (piece.material === gardenLamps || piece.material === skylineCoolMat)) {
              noShadowCasters.push(piece);
            }
          }
        }
        (isGarden ? gardenFloorB : floorB).addStrip(rB0, floorY, rB1, floorY, ia0, ia1, segs, 0, dSign, 0, 1);

        // 3. Tall, Faceted Barrel-Vault Geodesic Crystal Dome towering proudly above/below the basin lip!
        //    Spans almost the ENTIRE radial width (`innerR + 0.04*span` to `outerR - 0.04*span`) so you look
        //    straight through the crystal glass from the FRONT, SIDES, and INSIDE of the ring!
        const rDomeIn = innerR + span * 0.045;
        const rDomeOut = outerR - span * 0.045;
        const lipY = basinProf.lipY;
        const rise = opts.domeRise;
        const archFacets = 6;
        // 5 wide architectural bays per sector -> crisp, unmistakable diamond crystal panes!
        const bayCount = isMega ? 5 : 4;

        const domeArch: ProfilePt[] = [];
        for (let j = 0; j <= archFacets; j++) {
          const t = j / archFacets;
          const rVal = rDomeIn + (rDomeOut - rDomeIn) * t;
          // Steep cathedral/barrel-vault profile (`pow(sin, 0.72)`) for generous headroom & bold silhouette!
          const archCurve = Math.pow(Math.sin(Math.PI * t), 0.72);
          const yVal = lipY + dSign * rise * archCurve;
          domeArch.push([rVal, yVal]);
        }
        // Orient open polyline so outward normal points outside the dome, WITH glazed gable end-caps!
        glassB.addOpenSector(dSign > 0 ? domeArch.slice().reverse() : domeArch, ia0, ia1, bayCount * 2, true);

        // 4. REAL 3D Solid Metallic Spaceframe Geodesic Truss (Arch Ribs + Ridge Purlins + Diamond X-Braces!)
        const ribThick = isMega ? 0.0036 : 0.0026;
        const diagThick = isMega ? 0.0022 : 0.0017;
        const ptOnDome = (bayFrac: number, j: number): [number, number, number] => {
          const a = ia0 + sectorSpan * bayFrac;
          const rr = domeArch[j][0];
          const yy = domeArch[j][1] + dSign * 0.0008;
          return [rr * Math.cos(a), yy, rr * Math.sin(a)];
        };

        // Transverse 3D geodesic arch ribs at every bay boundary (end arches in champagne gold, inner in silver!)
        for (let b = 0; b <= bayCount; b++) {
          const bf = b / bayCount;
          const isEndArch = b === 0 || b === bayCount;
          const targetArr = isEndArch ? roofArches : roofRibs;
          const th = isEndArch ? ribThick * 1.35 : ribThick;
          for (let j = 0; j < archFacets; j++) {
            const p0 = ptOnDome(bf, j);
            const p1 = ptOnDome(bf, j + 1);
            push3DStrut(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], th, targetArr);
          }
        }
        // Longitudinal ridge & purlin beams + crisp diamond geodesic X-diagonals across every bay!
        for (let b = 0; b < bayCount; b++) {
          const bf0 = b / bayCount;
          const bf1 = (b + 1) / bayCount;
          const subSteps = 2;
          for (let j = 0; j <= archFacets; j++) {
            for (let s = 0; s < subSteps; s++) {
              const fA = bf0 + ((bf1 - bf0) * s) / subSteps;
              const fB = bf0 + ((bf1 - bf0) * (s + 1)) / subSteps;
              const p0 = ptOnDome(fA, j);
              const p1 = ptOnDome(fB, j);
              const isCrownSpine = j === archFacets / 2;
              push3DStrut(
                p0[0],
                p0[1],
                p0[2],
                p1[0],
                p1[1],
                p1[2],
                isCrownSpine ? ribThick * 1.15 : diagThick,
                isCrownSpine ? roofArches : roofRibs,
              );
            }
          }
          // Bold architectural diamond X-bracing on the main visible facets
          for (let j = 0; j < archFacets; j++) {
            const c00 = ptOnDome(bf0, j);
            const c11 = ptOnDome(bf1, j + 1);
            const c10 = ptOnDome(bf1, j);
            const c01 = ptOnDome(bf0, j + 1);
            // Alternate single braces on the garden frontage to open the view through the glazing.
            const gardenWindow = isGarden && j >= archFacets / 2 && b > 0 && b < bayCount - 1;
            if (!gardenWindow || (b + j) % 2 === 0)
              push3DStrut(c00[0], c00[1], c00[2], c11[0], c11[1], c11[2], diagThick * 0.88, roofRibs);
            if (!gardenWindow || (b + j) % 2 !== 0)
              push3DStrut(c10[0], c10[1], c10[2], c01[0], c01[1], c01[2], diagThick * 0.88, roofRibs);
          }
        }

        // 5. Chunky, Stepped 3D Illuminated Skyscrapers & Arcology Towers Rising Out of the Sunken Basin!
        //    Sized boldly (`width 0.012..0.024`, `height up to lip + 0.82*rise` = `~10..15px` tall!)
        //    in 3 staggered radial lanes so front & back skyscrapers create dramatic 3D rotation parallax!
        const basinSpan = rB1 - rB0;
        const maxVaultClearance = Math.abs(lipY - floorY) + rise * 0.84;
        const radialLanes = isMega ? [0.22, 0.50, 0.78] : [0.30, 0.70];

        for (const lf of radialLanes) {
          const rLane = rB0 + basinSpan * lf;
          const domeT = clamp((rLane - rDomeIn) / Math.max(1e-4, rDomeOut - rDomeIn), 0.08, 0.92);
          const localArchH =
            Math.abs(lipY - floorY) + rise * Math.pow(Math.sin(Math.PI * domeT), 0.72) * 0.82 - 0.003;
          const isCenterRow = Math.abs(lf - 0.5) < 0.12;

          const numPlots = isMega ? (isCenterRow ? 7 : 6) : 4;
          const usableArc = sectorSpan * 0.88;
          const aStartPlot = ia0 + sectorSpan * 0.06;

          for (let p = 0; p < numPlots; p++) {
            // Leave deliberate park avenues so individual skyscraper silhouettes stand out crisply!
            if (rand() < 0.16 && !(isCenterRow && p === Math.floor(numPlots / 2))) continue;

            const aMid = aStartPlot + ((p + 0.5) / numPlots) * usableArc + (rand() - 0.5) * (usableArc / numPlots) * 0.22;
            const isHeroCenter = isCenterRow && Math.abs(p - (numPlots - 1) * 0.5) < 1.1;
            const heightFrac = isHeroCenter
              ? 0.82 + 0.15 * rand()
              : isCenterRow
                ? 0.54 + 0.34 * rand()
                : 0.36 + 0.38 * rand();
            const totalH = Math.max(0.016, Math.min(maxVaultClearance, localArchH * heightFrac));

            const wRad = Math.min(basinSpan * 0.26, (isMega ? 0.014 : 0.010) * (0.85 + 0.40 * rand()));
            const wCirc = Math.min((usableArc / numPlots) * rLane * 0.72, (isMega ? 0.018 : 0.012) * (0.80 + 0.45 * rand()));
            const warm = rand() < 0.52;
            if (isGarden) continue; // Consume the same seeded draws for subsequent sectors.
            const targetTowerArr = warm ? warmTowers : coolTowers;
            const ca = Math.cos(aMid);
            const sa = Math.sin(aMid);

            // Tier 1: Wide Podium Base + Main Tower Shaft
            const mainH = isHeroCenter ? totalH * 0.68 : totalH;
            dummy.position.set(ca * rLane, floorY, sa * rLane);
            dummy.rotation.set(0, -aMid, dSign < 0 ? Math.PI : 0);
            dummy.scale.set(wRad, mainH, wCirc);
            dummy.updateMatrix();
            targetTowerArr.push(dummy.matrix.clone());

            // Tier 2: Stepped Setback Upper Skyscraper + Illuminated Spire on taller landmark towers!
            if (isHeroCenter || totalH > localArchH * 0.58) {
              const upperH = totalH * 0.42;
              const baseTopY = floorY + dSign * (mainH * 0.72);
              dummy.position.set(ca * rLane, baseTopY, sa * rLane);
              dummy.rotation.set(0, -aMid, dSign < 0 ? Math.PI : 0);
              dummy.scale.set(wRad * 0.62, upperH, wCirc * 0.62);
              dummy.updateMatrix();
              (warm ? coolTowers : warmTowers).push(dummy.matrix.clone());

              if (isHeroCenter) {
                const spireBaseY = baseTopY + dSign * upperH;
                const spireH = Math.min(0.018, Math.max(0.006, localArchH - (mainH * 0.72 + upperH)));
                dummy.position.set(ca * rLane, spireBaseY, sa * rLane);
                dummy.rotation.set(0, -aMid, dSign < 0 ? Math.PI : 0);
                dummy.scale.set(0.0032, spireH, 0.0032);
                dummy.updateMatrix();
                crownSpires.push(dummy.matrix.clone());
              }
            }
          }
        }
      } else {
        // =====================================================================
        // ARCHETYPE B: HEAVY ARMORED PROMENADE, BILLBOARD & SPONSON SECTOR
        // =====================================================================
        hullB.addClosedSector(armoredPts, a0, a1, segs, true);
        whiteB.addClosedSector(armorFramePts, a0, a0 + frameA, 1, true);
        whiteB.addClosedSector(armorFramePts, a1 - frameA, a1, 1, true);

        // Stepped Whipple thruster sponsons protruding past outerR to break the armored sector silhouette
        if (sectorSpan > 0.08) {
          const sa0 = ia0 + sectorSpan * 0.30;
          const sa1 = ia0 + sectorSpan * 0.70;
          darkB.addClosedSector(sponsonUpperPts, sa0, sa1, 3, true);
          darkB.addClosedSector(sponsonLowerPts, sa0, sa1, 3, true);
          const capPts = chamferedRect(
            outerR + sponsonOverhang - 0.005,
            outerR + sponsonOverhang + 0.004,
            -hh * 0.96,
            -hh * 0.46,
            0.002,
          );
          whiteB.addClosedSector(capPts, sa0 + 0.005, sa1 - 0.005, 2, true);
          for (const aCorner of [sa0 + 0.008, sa1 - 0.008]) {
            for (const ySign of [-1, 1]) {
              const rr = outerR + sponsonOverhang + 0.004;
              dummy.position.set(Math.cos(aCorner) * rr, ySign * hh * 0.74, Math.sin(aCorner) * rr);
              dummy.rotation.set(0, -aCorner, ySign > 0 ? -0.35 : Math.PI + 0.35);
              dummy.scale.set(1, 1, 1);
              dummy.updateMatrix();
              rcsMatrices.push(dummy.matrix.clone());
            }
          }
        }

        if (opts.billboardMat) {
          billB.addStrip(adR, -height * 0.31, adR, height * 0.31, ia0, ia1, segs, 1, 0, 0, 1);
          if (opts.haloMat) {
            haloB.addStrip(outerR + 0.006, -height * 0.39, outerR + 0.006, height * 0.39, ia0, ia1, segs, 1, 0, 0, 1);
          }
          for (const lp of lipProfiles) silverB.addClosedSector(lp, ia0, ia1, segs, true);
        }
        if (opts.innerAtriumMat) {
          atriumB.addStrip(innerR, -height * 0.24, innerR, height * 0.24, a0, a1, segs, -1, 0, 0, 1);
        }

        if (opts.hangingPods) {
          for (const f of [0.24, 0.76]) {
            const am = a0 + (a1 - a0) * f;
            const rr = innerR + span * 0.885;
            const ca = Math.cos(am);
            const sa = Math.sin(am);
            dummy.position.set(ca * rr, -hh, sa * rr);
            dummy.rotation.set(0, -am, 0);
            dummy.scale.set(1, 0.010, 1);
            dummy.updateMatrix();
            pylonMatrices.push(dummy.matrix.clone());
            dummy.position.set(ca * rr, -hh - 0.010 - 0.013, sa * rr);
            dummy.scale.set(1, 1, 1);
            dummy.updateMatrix();
            podMatrices.push(dummy.matrix.clone());
          }
        }
      }
      if (sector) flushBatch(batch, sector);
    }
    if (!exhibitRing) flushBatch(shared);

    if (opts.hasOuterGuideway) {
      const guideR = outerR + 0.024;
      const TAU = Math.PI * 2;
      const guideSegments = exhibitRing?.sectors ?? [{ angle: 0, guide: grp }];
      const guideArc = TAU / guideSegments.length;
      const sides = Math.ceil(160 / guideSegments.length);
      const segmentIndex = (angle: number) =>
        (Math.round((angle - guideSegments[0].angle) / guideArc) + guideSegments.length) % guideSegments.length;
      const brackets = guideSegments.map(() => [] as THREE.Matrix4[]);
      for (let b = 0; b < 36; b++) {
        const angle = b / 36 * TAU + 0.08;
        dummy.position.set(Math.cos(angle) * (outerR + 0.011), 0, Math.sin(angle) * (outerR + 0.011));
        dummy.rotation.set(0, -angle, 0);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        brackets[segmentIndex(angle)].push(dummy.matrix.clone());
      }
      const chaserSlots = guideSegments.map(() => [] as number[]);
      for (let i = 0; i < 96; i++) chaserSlots[segmentIndex(i / 96 * TAU)].push(i);
      guideSegments.forEach(({ guide, angle }, index) => {
        if (exhibitRing) grp.add(guide);
        const start = exhibitRing ? angle - guideArc * 0.5 : 0;
        const rail = new THREE.Mesh(
          trackGeo(new THREE.TorusGeometry(guideR, 0.0026, 8, sides, guideArc)),
          silverStrutMat,
        );
        rail.rotation.set(Math.PI * 0.5, 0, start);
        guide.add(rail);
        const statorGeo = trackGeo(new THREE.TorusGeometry(guideR - 0.0018, 0.0012, 6, sides, guideArc));
        statorGeo.rotateZ(start).rotateX(Math.PI * 0.5);
        for (const y of [-0.0024, 0.0024]) {
          const stator = new THREE.Mesh(statorGeo, darkTitaniumMat);
          stator.position.y = y;
          guide.add(stator);
        }
        addInstancedBatch(maglevCantileverGeo, darkTitaniumMat, brackets[index], guide, true);
        const chasers = new THREE.InstancedMesh(chaserDotGeo, chaserMat, chaserSlots[index].length);
        chaserSlots[index].forEach((i, slot) => {
          const a = i / 96 * TAU;
          dummy.position.set(Math.cos(a) * guideR, 0.0062, Math.sin(a) * guideR);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.setScalar(i === 0 ? 0 : 1);
          dummy.updateMatrix();
          chasers.setMatrixAt(slot, dummy.matrix);
          chasers.setColorAt(slot, tmpColor.setRGB(i / 96 * 4, opts.y * 3.1, i === 0 ? 0 : 1));
        });
        guide.add(chasers);
      });

      // 3 Curved 5-Car Articulated Illuminated Maglev Express Consists gliding smoothly along guideRail!
      const isUpperExpress = opts.y > 0.12;
      const travelSign = isUpperExpress ? 1 : -1;
      const relSpeed = travelSign * (isUpperExpress ? 0.235 : 0.215);
      const winMat = isUpperExpress ? maglevCyanWinMat : maglevWarmWinMat;
      const carCount = 5;
      const carArcStep = 0.0365 / guideR;
      const carR = guideR + 0.0022;
      const phaseOffsets = isUpperExpress ? [0.12, 2.24, 4.36] : [0.92, 3.04, 5.14];

      for (let tIdx = 0; tIdx < phaseOffsets.length; tIdx++) {
        const trainPivot = new THREE.Group();
        trainPivot.rotation.y = phaseOffsets[tIdx];
        grp.add(trainPivot);
        exhibitRing?.trains.push(trainPivot);

        for (let c = 0; c < carCount; c++) {
          // c = 0..4 centered around 0; when travelSign = +1, d(rotation.y)>0 moves toward alpha < 0 (-Z)
          const signedSlot = c - (carCount - 1) * 0.5;
          const alpha = signedSlot * carArcStep;
          const ca = Math.cos(alpha);
          const sa = Math.sin(alpha);

          const carGrp = new THREE.Group();
          carGrp.position.set(ca * carR, 0, sa * carR);
          carGrp.rotation.y = -alpha;
          trainPivot.add(carGrp);

          const isLead = travelSign > 0 ? c === 0 : c === carCount - 1;
          const isTail = travelSign > 0 ? c === carCount - 1 : c === 0;
          const endDirZ = c === 0 ? -1 : 1; // Outward end direction in local car frame

          const roof = new THREE.Mesh(maglevRoofGeo, aeroWhiteMat);
          roof.position.y = 0.0033;
          carGrp.add(roof);

          const bogie = new THREE.Mesh(maglevBogieSaddleGeo, darkTitaniumMat);
          bogie.position.set(-0.0012, -0.0030, 0);
          carGrp.add(bogie);

          const winCore = new THREE.Mesh(maglevWindowCoreGeo, winMat);
          winCore.position.y = 0.0004;
          carGrp.add(winCore);
          noShadowCasters.push(winCore);

          if (isLead || isTail) {
            // Aerodynamic tapered Shinkansen bullet nose / tail cone
            const nose = new THREE.Mesh(maglevNoseConeGeo, aeroWhiteMat);
            nose.position.set(0, -0.0002, endDirZ * 0.0235);
            if (endDirZ < 0) nose.rotation.y = Math.PI;
            carGrp.add(nose);

            const lamp = new THREE.Mesh(
              maglevLampBarGeo,
              isLead ? maglevHeadlightMat : maglevTaillightMat,
            );
            lamp.position.set(0.0012, 0.0006, endDirZ * 0.0255);
            carGrp.add(lamp);
            noShadowCasters.push(lamp);

            addBeaconSprite(
              carGrp,
              0.002,
              0.0006,
              endDirZ * 0.031,
              isLead ? 0.026 : 0.018,
              isLead ? beaconGlowTex : navRedTex,
              isLead ? 0.86 : 0.72,
              opts.y * 4.0 + tIdx * 1.7,
            );
          }

          if (c < carCount - 1) {
            // Articulated dark-titanium accordion bellows coupler between adjacent coaches
            const midAlpha = (signedSlot + 0.5) * carArcStep;
            const coupler = new THREE.Mesh(maglevBellowsGeo, darkTitaniumMat);
            coupler.position.set(Math.cos(midAlpha) * carR, 0.0002, Math.sin(midAlpha) * carR);
            coupler.rotation.y = -midAlpha;
            trainPivot.add(coupler);
          }
        }

        maglevConsists.push({
          pivot: trainPivot,
          basePhase: phaseOffsets[tIdx],
          relSpeed,
          surgePhase: tIdx * 2.1 + (isUpperExpress ? 0.0 : 1.1),
        });
      }

    }

    // Monumental Flared Industrial Bridge Pylons (aligned to armored sector centers so conservatory views stay 100% clear!)
    const spokeStart = opts.hubR + 0.008;
    const spokeEnd = innerR - 0.003;
    const spokeLen = Math.max(0.04, spokeEnd - spokeStart);
    const pylonGeo = trackGeo(buildFlaredSpokePylonGeometry(spokeLen, 0.0048));
    const tubeGeo = trackGeo(new THREE.CylinderGeometry(0.0075, 0.0075, spokeLen, 12));
    tubeGeo.rotateZ(Math.PI * 0.5);
    const spokePodGeo = trackGeo(new THREE.BoxGeometry(0.044, height * 0.32, 0.038));

    const pylons = new THREE.InstancedMesh(pylonGeo, aeroWhiteMat, opts.spokeCount * 2);
    const tubes = new THREE.InstancedMesh(tubeGeo, darkTitaniumMat, opts.spokeCount);
    const spokePods = new THREE.InstancedMesh(spokePodGeo, silverStrutMat, opts.spokeCount);

    // Land spokes on ODD sectors (`k = 1, 3, 5, 7, 9, 11` when N=12) so Crystal Conservatory sectors (`k = 0, 2, 4...`) are unobstructed!
    const spokeAngleOffset = RING_SECTOR_PHASE + pitch;
    let pi = 0;
    for (let s = 0; s < opts.spokeCount; s++) {
      const a = (s / opts.spokeCount) * Math.PI * 2 + spokeAngleOffset;
      const midSpokeR = spokeStart + spokeLen * 0.5;
      const ca = Math.cos(a);
      const sa = Math.sin(a);

      for (const vy of [-height * 0.13, height * 0.13]) {
        dummy.position.set(ca * midSpokeR, vy, sa * midSpokeR);
        dummy.rotation.set(0, -a, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        pylons.setMatrixAt(pi++, dummy.matrix);
      }

      dummy.position.set(ca * midSpokeR, 0, sa * midSpokeR);
      dummy.rotation.set(0, -a, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      tubes.setMatrixAt(s, dummy.matrix);

      const podR = innerR > 0.8 ? 0.765 : spokeStart + spokeLen * 0.54;
      dummy.position.set(ca * podR, 0, sa * podR);
      dummy.rotation.set(0, -a, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      spokePods.setMatrixAt(s, dummy.matrix);
      if (exhibitRing) {
        const group = new THREE.Group();
        exhibitRing.spokes.push({ angle: a, group });
        grp.add(group);
        const read = (mesh: THREE.InstancedMesh, index: number) => {
          const matrix = new THREE.Matrix4();
          mesh.getMatrixAt(index, matrix);
          return matrix;
        };
        addInstancedBatch(pylonGeo, aeroWhiteMat, [read(pylons, pi - 2), read(pylons, pi - 1)], group, true);
        addInstancedBatch(tubeGeo, darkTitaniumMat, [read(tubes, s)], group, true);
        addInstancedBatch(spokePodGeo, silverStrutMat, [read(spokePods, s)], group, true);
      }
    }
    if (!exhibitRing) grp.add(pylons, tubes, spokePods);

    // Multi-Layer Despun Magnetic Bearing Raceway, Inductive Slip-Ring & Spoke-Root Gussets
    const collarH = height * 0.46;
    const rotorDrum = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(opts.hubR + 0.005, opts.hubR + 0.005, collarH, 48)),
      darkTitaniumMat,
    );
    const bearingLayer = () => {
      if (!exhibitRing) return grp;
      const group = new THREE.Group();
      grp.add(group);
      exhibitRing.bearings.push(group);
      return group;
    };
    const lowerFlange = bearingLayer();
    const rotor = bearingLayer();
    const upperFlange = bearingLayer();
    rotor.add(rotorDrum);

    const flangeGeo = trackGeo(
      new THREE.CylinderGeometry(opts.hubR + 0.013, opts.hubR + 0.013, collarH * 0.22, 48),
    );
    for (const fy of [-collarH * 0.39, collarH * 0.39]) {
      const flange = new THREE.Mesh(flangeGeo, aeroWhiteMat);
      flange.position.y = fy;
      (fy < 0 ? lowerFlange : upperFlange).add(flange);
    }

    const slipRing = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(opts.hubR + 0.0072, Math.max(0.0016, collarH * 0.055), 8, 48)),
      copperShieldMat,
    );
    slipRing.rotation.x = Math.PI * 0.5;
    bearingLayer().add(slipRing);

    const bogieCount = 18;
    const bogieGeo = trackGeo(new THREE.BoxGeometry(0.0052, collarH * 0.54, 0.0095));
    const bogieShoes = new THREE.InstancedMesh(bogieGeo, silverStrutMat, bogieCount);
    const bogieR = opts.hubR + 0.0142;
    for (let b = 0; b < bogieCount; b++) {
      const ba = (b / bogieCount) * Math.PI * 2;
      dummy.position.set(Math.cos(ba) * bogieR, 0, Math.sin(ba) * bogieR);
      dummy.rotation.set(0, -ba, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      bogieShoes.setMatrixAt(b, dummy.matrix);
    }
    rotor.add(bogieShoes);

    const gussetGeo = trackGeo(new THREE.BoxGeometry(0.025, collarH * 0.74, 0.022));
    const spokeGussets = new THREE.InstancedMesh(gussetGeo, aeroWhiteMat, opts.spokeCount);
    const spokeTieMats: THREE.Matrix4[] = [];
    const gussetR = opts.hubR + 0.020;
    const tieHubR = opts.hubR + 0.012;
    const tieOutR = Math.min(innerR - 0.012, opts.hubR + 0.068);
    for (let s = 0; s < opts.spokeCount; s++) {
      const a = (s / opts.spokeCount) * Math.PI * 2 + spokeAngleOffset;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const tx = -sa;
      const tz = ca;
      dummy.position.set(ca * gussetR, 0, sa * gussetR);
      dummy.rotation.set(0, -a, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      spokeGussets.setMatrixAt(s, dummy.matrix);

      const tiesStart = spokeTieMats.length;
      for (const sy of [-1, 1]) {
        for (const st of [-1, 1]) {
          push3DStrut(
            ca * tieHubR + tx * (st * 0.011),
            sy * collarH * 0.38,
            sa * tieHubR + tz * (st * 0.011),
            ca * tieOutR + tx * (st * 0.004),
            sy * height * 0.13,
            sa * tieOutR + tz * (st * 0.004),
            0.0022,
            spokeTieMats,
          );
        }
      }
      if (exhibitRing) {
        const { group } = exhibitRing.spokes[s];
        addInstancedBatch(gussetGeo, aeroWhiteMat, [dummy.matrix], group, true);
        addInstancedBatch(strutBoxGeo, silverStrutMat, spokeTieMats.splice(tiesStart), group, true);
      }
    }
    if (!exhibitRing) grp.add(spokeGussets);
    if (spokeTieMats.length > 0) {
      const spokeTies = new THREE.InstancedMesh(strutBoxGeo, silverStrutMat, spokeTieMats.length);
      for (let i = 0; i < spokeTieMats.length; i++) {
        spokeTies.setMatrixAt(i, spokeTieMats[i]);
      }
      grp.add(spokeTies);
    }

    if (exhibitRing) ringExhibits.push(exhibitRing);
    stationRoot.add(grp);
    return grp;
  };

  // Upper Mega-Ring: 6 Towering Upward-Crowned Crystal Conservatory & Skyline Sectors (`domeRise = 0.088`!)
  // alternating with 6 Heavy Armored Billboard & Thruster Sponson Sectors!
  const megaRingUpper = buildRingGroup({
    innerR: 0.872,
    outerR: 1.02,
    height: 0.090,
    y: 0.232,
    billboardMat: billboardMatA,
    haloMat: billboardHaloMatA,
    innerAtriumMat: atriumBlueMat,
    spokeCount: 6,
    hubR: 0.148,
    clampCount: 28,
    saddleCount: 30,
    gardenSector: 2,
    hasOuterGuideway: true,
    sectors: 12,
    conservatoryDomeDir: 1,
    domeRise: 0.088,
    mastScale: 1.0,
    mastSides: [1],
  });

  // Upper Inner Ring: 3 Upward Crystal Conservatory Sectors + 3 Armored Sectors
  const innerRingUpper = buildRingGroup({
    innerR: 0.555,
    outerR: 0.675,
    height: 0.058,
    y: 0.144,
    billboardMat: atriumBlueMat,
    innerAtriumMat: atriumBlueMat,
    spokeCount: 6,
    hubR: 0.148,
    clampCount: 20,
    saddleCount: 24,
    sectors: 6,
    conservatoryDomeDir: 1,
    domeRise: 0.052,
    mastScale: 0.52,
    mastSides: [1, -1],
  });

  // Lower Mega-Ring: 6 Inverted/Underslung Crystal Conservatory & Skyline Sectors (`domeDir = -1, domeRise = 0.076`!)
  // facing directly into our slightly upward-looking (-14°) lunar orbital camera!
  const megaRingLower = buildRingGroup({
    innerR: 0.872,
    outerR: 1.02,
    height: 0.090,
    y: 0.046,
    billboardMat: billboardMatB,
    haloMat: billboardHaloMatB,
    innerAtriumMat: atriumCasinoMat,
    spokeCount: 6,
    hubR: 0.148,
    clampCount: 28,
    saddleCount: 30,
    hasOuterGuideway: true,
    sectors: 12,
    conservatoryDomeDir: -1,
    domeRise: 0.076,
    mastScale: 1.0,
    mastSides: [-1],
    hangingPods: true,
  });

  // Mid Inner Ring: 3 Underslung Crystal Conservatory Sectors + 3 Armored Sectors
  const innerRingMid = buildRingGroup({
    innerR: 0.485,
    outerR: 0.605,
    height: 0.062,
    y: -0.052,
    billboardMat: atriumBlueMat,
    innerAtriumMat: atriumBlueMat,
    spokeCount: 6,
    hubR: 0.148,
    clampCount: 20,
    saddleCount: 24,
    sectors: 6,
    conservatoryDomeDir: -1,
    domeRise: 0.048,
    mastScale: 0.52,
    mastSides: [1, -1],
  });

  const innerRingLow = buildRingGroup({
    innerR: 0.355,
    outerR: 0.455,
    height: 0.052,
    y: -0.140,
    billboardMat: null,
    innerAtriumMat: atriumCasinoMat,
    spokeCount: 6,
    hubR: 0.148,
    clampCount: 0,
    saddleCount: 18,
    sectors: 6,
    conservatoryDomeDir: 0,
    domeRise: 0,
    mastScale: 0.45,
    mastSides: [1, -1],
  });

  // =========================================================================
  // 3B. NON-ROTATING CENTRAL CORE SPINE: HVDC BUSBARS, CRYOGENIC MANIFOLDS,
  //     MAGNETIC STATOR BULKHEADS & MICROGRAVITY TRANSFER CORRIDORS
  // =========================================================================
  const centralCoreGroup = new THREE.Group();
  stationRoot.add(centralCoreGroup);

  const centralCoreAxle = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.138, 0.138, 0.484, 48)),
    darkTitaniumMat,
  );
  centralCoreAxle.position.y = 0.052;
  centralCoreGroup.add(centralCoreAxle);

  // 6 continuous cryogenic coolant manifolds + 6 superconducting HVDC copper busbars
  // recessed inside r = 0.1424 (< 0.148 ring inner clearance) along the stationary spine!
  const corePipeGeo = trackGeo(new THREE.CylinderGeometry(0.0033, 0.0033, 0.476, 8));
  const corePipes = new THREE.InstancedMesh(corePipeGeo, silverStrutMat, 6);
  const coreBusGeo = trackGeo(new THREE.BoxGeometry(0.0044, 0.476, 0.0072));
  const coreBusbars = new THREE.InstancedMesh(coreBusGeo, copperShieldMat, 6);
  for (let i = 0; i < 6; i++) {
    const aPipe = (i / 6) * Math.PI * 2 + 0.14;
    dummy.position.set(Math.cos(aPipe) * 0.1424, 0.052, Math.sin(aPipe) * 0.1424);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    corePipes.setMatrixAt(i, dummy.matrix);

    const aBus = aPipe + Math.PI / 6;
    dummy.position.set(Math.cos(aBus) * 0.1420, 0.052, Math.sin(aBus) * 0.1420);
    dummy.rotation.set(0, -aBus, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    coreBusbars.setMatrixAt(i, dummy.matrix);
  }
  centralCoreGroup.add(corePipes);
  centralCoreGroup.add(coreBusbars);

  // 10 precision stationary magnetic stator collars flanking all 5 counter-rotating hub bearings
  const statorElevations = [
    0.2565, 0.2075, // megaRingUpper (y = 0.232, collar ±0.0207)
    0.1610, 0.1270, // innerRingUpper (y = 0.144, collar ±0.0133)
    0.0705, 0.0215, // megaRingLower (y = 0.046, collar ±0.0207)
    -0.0340, -0.0700, // innerRingMid (y = -0.052, collar ±0.0143)
    -0.1245, -0.1555, // innerRingLow (y = -0.140, collar ±0.0120)
  ];
  const statorCollarGeo = trackGeo(new THREE.CylinderGeometry(0.165, 0.165, 0.0052, 48));
  const statorSealGeo = trackGeo(new THREE.TorusGeometry(0.159, 0.0019, 6, 48));
  const statorCollars = new THREE.InstancedMesh(statorCollarGeo, aeroWhiteMat, statorElevations.length);
  const statorSeals = new THREE.InstancedMesh(statorSealGeo, darkTitaniumMat, statorElevations.length);
  for (let i = 0; i < statorElevations.length; i++) {
    const sy = statorElevations[i];
    dummy.position.set(0, sy, 0);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    statorCollars.setMatrixAt(i, dummy.matrix);

    const sealOffset = i % 2 === 0 ? -0.0028 : 0.0028;
    dummy.position.set(0, sy + sealOffset, 0);
    dummy.rotation.set(Math.PI * 0.5, 0, 0);
    dummy.updateMatrix();
    statorSeals.setMatrixAt(i, dummy.matrix);
  }
  centralCoreGroup.add(statorCollars);
  centralCoreGroup.add(statorSeals);

  // 4 Inter-Ring Microgravity Transfer-Corridor Window Drums + V-Braced Hydraulic Damper Struts
  const interRingBays: ReadonlyArray< readonly [number, number] > = [
    [0.1610, 0.2075],
    [0.0705, 0.1270],
    [-0.0340, 0.0215],
    [-0.1245, -0.0700],
  ];
  const coreDamperMats: THREE.Matrix4[] = [];
  const mullionMats: THREE.Matrix4[] = [];
  const umbilicalMats: THREE.Matrix4[] = [];
  const mullionGeo = trackGeo(new THREE.BoxGeometry(0.0036, 1, 0.0052));
  const umbilicalGeo = trackGeo(new THREE.BoxGeometry(0.011, 1, 0.015));

  for (let bIdx = 0; bIdx < interRingBays.length; bIdx++) {
    const [yBot, yTop] = interRingBays[bIdx];
    const yMid = (yBot + yTop) * 0.5;
    const clearH = yTop - yBot - 0.006;

    const transferDrum = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.1485, 0.1485, clearH * 0.78, 48, 1, true)),
      coreTransferMat,
    );
    transferDrum.position.y = yMid;
    centralCoreGroup.add(transferDrum);
    noShadowCasters.push(transferDrum);

    for (let m = 0; m < 12; m++) {
      const ma = (m / 12) * Math.PI * 2 + bIdx * 0.13;
      dummy.position.set(Math.cos(ma) * 0.1505, yMid, Math.sin(ma) * 0.1505);
      dummy.rotation.set(0, -ma, 0);
      dummy.scale.set(1, clearH * 0.88, 1);
      dummy.updateMatrix();
      mullionMats.push(dummy.matrix.clone());
    }

    for (let u = 0; u < 6; u++) {
      const ua = (u / 6) * Math.PI * 2 + 0.38 + bIdx * 0.26;
      dummy.position.set(Math.cos(ua) * 0.1565, yMid, Math.sin(ua) * 0.1565);
      dummy.rotation.set(0, -ua, 0);
      dummy.scale.set(1, clearH * 0.50, 1);
      dummy.updateMatrix();
      umbilicalMats.push(dummy.matrix.clone());

      // V-pair of axial hydraulic damper struts bridging lower & upper magnetic stators
      const aL = ua - 0.18;
      const aR = ua + 0.18;
      push3DStrut(
        Math.cos(ua) * 0.161,
        yBot + 0.002,
        Math.sin(ua) * 0.161,
        Math.cos(aL) * 0.161,
        yTop - 0.002,
        Math.sin(aL) * 0.161,
        0.0024,
        coreDamperMats,
      );
      push3DStrut(
        Math.cos(ua) * 0.161,
        yBot + 0.002,
        Math.sin(ua) * 0.161,
        Math.cos(aR) * 0.161,
        yTop - 0.002,
        Math.sin(aR) * 0.161,
        0.0024,
        coreDamperMats,
      );
    }
  }

  // Top & bottom axial structural transition dampers into upperHub (y = 0.280) and copperDrum (y = -0.186)
  for (let u = 0; u < 6; u++) {
    const ua = (u / 6) * Math.PI * 2 + 0.15;
    for (const side of [-0.16, 0.16]) {
      push3DStrut(
        Math.cos(ua) * 0.162,
        0.258,
        Math.sin(ua) * 0.162,
        Math.cos(ua + side) * 0.168,
        0.281,
        Math.sin(ua + side) * 0.168,
        0.0026,
        coreDamperMats,
      );
      push3DStrut(
        Math.cos(ua) * 0.162,
        -0.157,
        Math.sin(ua) * 0.162,
        Math.cos(ua + side) * 0.148,
        -0.186,
        Math.sin(ua + side) * 0.148,
        0.0026,
        coreDamperMats,
      );
    }
  }

  const coreMullions = new THREE.InstancedMesh(mullionGeo, silverStrutMat, mullionMats.length);
  for (let i = 0; i < mullionMats.length; i++) coreMullions.setMatrixAt(i, mullionMats[i]);
  centralCoreGroup.add(coreMullions);

  const coreUmbilicals = new THREE.InstancedMesh(umbilicalGeo, aeroWhiteMat, umbilicalMats.length);
  for (let i = 0; i < umbilicalMats.length; i++) coreUmbilicals.setMatrixAt(i, umbilicalMats[i]);
  centralCoreGroup.add(coreUmbilicals);

  const coreDampers = new THREE.InstancedMesh(strutBoxGeo, silverStrutMat, coreDamperMats.length);
  for (let i = 0; i < coreDamperMats.length; i++) coreDampers.setMatrixAt(i, coreDamperMats[i]);
  centralCoreGroup.add(coreDampers);

  // =========================================================================
  // 4. 3D-EXTRUDED COPPER SHINGLE DRUM + PHYSICAL TUBULAR GEODESIC CAGES
  // =========================================================================
  const lowerSpineGroup = new THREE.Group();
  stationRoot.add(lowerSpineGroup);

  const continuousSpineCore = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.052, 0.052, 0.892, 32)),
    aeroWhiteMat,
  );
  continuousSpineCore.position.y = -0.631;
  lowerSpineGroup.add(continuousSpineCore);

  const copperDrum = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.148, 0.141, 0.164, 56)),
    copperShieldMat,
  );
  copperDrum.position.y = -0.268;
  lowerSpineGroup.add(copperDrum);

  // 504 physical 3D-extruded overlapping angled copper-gold radiator scales (14 tiers x 36 cols)!
  // Produces real serrated 3D scale silhouettes & multi-angle metallic glints matching cp2077_docking_hub.webp!
  const shingleRows = 14;
  const shingleCols = 36;
  const shingleGeo = trackGeo(new THREE.BoxGeometry(0.027, 0.0145, 0.0040));
  const copperScales3D = new THREE.InstancedMesh(shingleGeo, copperScale3DMat, shingleRows * shingleCols);
  const scaleRand = mulberry32(7788);
  const copperTints = [0xffcf72, 0xf09e42, 0xd47824, 0xffe296, 0xe28a32];
  let sci = 0;
  for (let r = 0; r < shingleRows; r++) {
    const frac = r / (shingleRows - 1);
    const sy = -0.194 - frac * 0.148;
    const rad = 0.1515 - frac * 0.0068;
    const rowShift = (r % 2) * (Math.PI / shingleCols);
    for (let c = 0; c < shingleCols; c++) {
      const a = (c / shingleCols) * Math.PI * 2 + rowShift;
      // Place tangent to cylinder (+X = circumferential, +Z = outward radial normal)
      dummy.position.set(Math.sin(a) * rad, sy, Math.cos(a) * rad);
      dummy.rotation.order = "YXZ";
      dummy.rotation.set(-0.34, a, -0.44);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      dummy.rotation.order = "XYZ";
      copperScales3D.setMatrixAt(sci, dummy.matrix);
      tmpColor.setHex(copperTints[Math.floor(scaleRand() * copperTints.length)]);
      copperScales3D.setColorAt(sci, tmpColor);
      sci++;
    }
  }
  lowerSpineGroup.add(copperScales3D);

  const whiteShieldLip = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.172, 0.160, 0.014, 56)),
    aeroWhiteMat,
  );
  whiteShieldLip.position.y = -0.358;
  lowerSpineGroup.add(whiteShieldLip);

  // 6 crinkled-gold propellant spheres encased inside REAL 3D TUBULAR geodesic cages!
  const tankSphereGeo = trackGeo(new THREE.SphereGeometry(0.035, 24, 18));
  const tubularCageGeo = trackGeo(buildTubularGeodesicCageGeometry(0.0392, 0.00145, 0.0023));
  const tubularCages = new THREE.InstancedMesh(tubularCageGeo, cageTubeMat, 6);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const tx = Math.cos(a) * 0.108;
    const tz = Math.sin(a) * 0.108;
    const tank = new THREE.Mesh(tankSphereGeo, goldFoilRibMat);
    tank.position.set(tx, -0.412, tz);
    lowerSpineGroup.add(tank);

    dummy.position.set(tx, -0.412, tz);
    dummy.rotation.set(0, -a, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    tubularCages.setMatrixAt(i, dummy.matrix);
  }
  lowerSpineGroup.add(tubularCages);

  // 6 interleaved white cylindrical core modules inside the translucent magenta holo bay
  const innerModGeo = trackGeo(new THREE.CylinderGeometry(0.012, 0.012, 0.068, 14));
  const innerMods = new THREE.InstancedMesh(innerModGeo, aeroWhiteMat, 6);
  for (let i = 0; i < 6; i++) {
    const a = ((i + 0.5) / 6) * Math.PI * 2;
    dummy.position.set(Math.cos(a) * 0.068, -0.415, Math.sin(a) * 0.068);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    innerMods.setMatrixAt(i, dummy.matrix);
  }
  lowerSpineGroup.add(innerMods);

  // =========================================================================
  // 5. SAUCER HUB, NEEDLE HYPERSONIC LINERS & TALL LASER-FRAMED HOLO CURTAINS
  // =========================================================================
  const portGlass = trackMat(new THREE.MeshStandardMaterial({
    color: 0x243945, metalness: 0.54, roughness: 0.22,
  }));
  const cabinLight = trackMat(new THREE.MeshStandardMaterial({
    color: 0x645747, emissive: 0xffd9a3, roughness: 0.34, metalness: 0.24,
  }));
  const gateLight = trackMat(new THREE.MeshStandardMaterial({
    color: 0x405758, emissive: 0x8edee1, roughness: 0.38, metalness: 0.24,
  }));
  const { terminal, flyingA: activeShuttleA, flyingB: activeShuttleB } = buildCrystalPalaceSpaceport({
    hull: aeroWhiteMat, silver: silverStrutMat, structure: darkTitaniumMat,
    trim: goldFoilRibMat, glass: portGlass, cabin: cabinLight, cool: gateLight, portLight: maglevTaillightMat,
  }, trackGeo);
  const portAssembly = exhibitEnabled ? new THREE.Group() : lowerSpineGroup;
  if (exhibitEnabled) lowerSpineGroup.add(portAssembly);
  portAssembly.add(terminal);
  const terminalRest = terminal.position.clone();
  const portProjector = exhibitEnabled ? new THREE.Group() : portAssembly;
  if (exhibitEnabled) portAssembly.add(portProjector);
  activeShuttleA.scale.setScalar(1.05);
  activeShuttleB.scale.setScalar(0.98);
  stationRoot.add(activeShuttleA, activeShuttleB);
  for (const assembly of [terminal, activeShuttleA, activeShuttleB]) {
    assembly.traverse((part) => {
      if (part instanceof THREE.Mesh &&
          (part.material === cabinLight || part.material === gateLight || part.material === maglevTaillightMat)) {
        noShadowCasters.push(part);
      }
    });
  }

  // Tall, airy multi-tier hot-magenta holographic curtain + 8 vertical projector masts + glowing pink laser rims!
  const holoTopR = 0.204;
  const dockHoloTop = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(holoTopR, holoTopR, 0.072, 72, 1, true)),
    holoCollarMat,
  );
  dockHoloTop.position.y = -0.415;
  portProjector.add(dockHoloTop);

  const holoLaserRingGeo = trackGeo(new THREE.TorusGeometry(holoTopR, 0.0016, 6, 72));
  for (const ly of [-0.379, -0.451]) {
    const lRing = new THREE.Mesh(holoLaserRingGeo, holoPinkRimMat);
    lRing.position.y = ly;
    lRing.rotation.x = Math.PI * 0.5;
    portProjector.add(lRing);
  }

  // 8 slender projector masts rising from saucer deck to support the tall holo curtain
  const projMastGeo = trackGeo(new THREE.CylinderGeometry(0.0014, 0.0018, 0.088, 6));
  const projMasts = new THREE.InstancedMesh(projMastGeo, silverStrutMat, 8);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + 0.15;
    dummy.position.set(Math.cos(a) * holoTopR, -0.420, Math.sin(a) * holoTopR);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    projMasts.setMatrixAt(i, dummy.matrix);
  }
  portProjector.add(projMasts);

  // Sleek outer saucer-lip hologram ticker + lower docking holo curtain
  const saucerRimHolo = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.268, 0.268, 0.010, 72, 1, true)),
    holoCollarMat,
  );
  saucerRimHolo.position.y = -0.489;
  portAssembly.add(saucerRimHolo);

  const dockHoloLower = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.192, 0.192, 0.038, 72, 1, true)),
    holoCollarMat,
  );
  dockHoloLower.position.y = -0.528;
  portAssembly.add(dockHoloLower);

  // =========================================================================
  // 6. DUAL-MATERIAL LOX PODS + 18 RADIAL AUX TANKS + CARGO-LINED EXO-SPINE
  // =========================================================================
  const podCapGeo = trackGeo(new THREE.CapsuleGeometry(0.035, 0.066, 12, 24));
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.52;
    const pod = new THREE.Mesh(podCapGeo, loxCheckeredMat);
    pod.position.set(Math.cos(a) * 0.118, -0.586, Math.sin(a) * 0.118);
    pod.rotation.y = -a;
    lowerSpineGroup.add(pod);
  }

  const auxTankGeo = trackGeo(new THREE.CylinderGeometry(0.013, 0.013, 0.046, 14));
  auxTankGeo.rotateZ(Math.PI * 0.5);
  const auxTanks = new THREE.InstancedMesh(auxTankGeo, aeroWhiteMat, 18);
  let ati = 0;
  for (let i = 0; i < 6; i++) {
    const b = ((i + 0.5) / 6) * Math.PI * 2 + 0.52;
    for (const ty of [-0.550, -0.586, -0.622]) {
      dummy.position.set(Math.cos(b) * 0.112, ty, Math.sin(b) * 0.112);
      dummy.rotation.set(0, -b, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      auxTanks.setMatrixAt(ati++, dummy.matrix);
    }
  }
  lowerSpineGroup.add(auxTanks);

  const spineTopCollar = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.094, 0.082, 0.014, 40)),
    aeroWhiteMat,
  );
  spineTopCollar.position.y = -0.665;
  lowerSpineGroup.add(spineTopCollar);

  const spineRailGeo = trackGeo(new THREE.CylinderGeometry(0.0040, 0.0040, 0.400, 8));
  const spineRails = new THREE.InstancedMesh(spineRailGeo, silverStrutMat, 12);
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    dummy.position.set(Math.cos(a) * 0.078, -0.874, Math.sin(a) * 0.078);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    spineRails.setMatrixAt(i, dummy.matrix);
  }
  lowerSpineGroup.add(spineRails);

  const spineRingGeo = trackGeo(new THREE.TorusGeometry(0.079, 0.0028, 6, 32));
  const spineRings = new THREE.InstancedMesh(spineRingGeo, aeroWhiteMat, 7);
  for (let i = 0; i < 7; i++) {
    dummy.position.set(0, -0.700 - i * 0.056, 0);
    dummy.rotation.set(Math.PI * 0.5, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    spineRings.setMatrixAt(i, dummy.matrix);
  }
  lowerSpineGroup.add(spineRings);

  const cargoPodGeo = trackGeo(new THREE.BoxGeometry(0.016, 0.036, 0.022));
  const cargoPods = new THREE.InstancedMesh(cargoPodGeo, aeroWhiteMat, 16);
  let cpi = 0;
  for (const cy of [-0.728, -0.838, -0.896, -1.012]) {
    for (let col = 0; col < 4; col++) {
      const a = (col / 4) * Math.PI * 2 + 0.39;
      dummy.position.set(Math.cos(a) * 0.089, cy, Math.sin(a) * 0.089);
      dummy.rotation.set(0, -a, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      cargoPods.setMatrixAt(cpi++, dummy.matrix);
    }
  }
  lowerSpineGroup.add(cargoPods);

  for (const ny of [-0.784, -0.952]) {
    const nodeRing = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(0.084, 0.011, 12, 32)),
      goldFoilRibMat,
    );
    nodeRing.position.y = ny;
    nodeRing.rotation.x = Math.PI * 0.5;
    lowerSpineGroup.add(nodeRing);
  }

  for (let s = 0; s < 3; s++) {
    addBeaconSprite(lowerSpineGroup, 0.094, -0.73 - s * 0.13, 0.02, 0.048, blueStrobeTex, 0.82, s * 1.2);
  }

  const lowerTransCollar = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.096, 0.108, 0.012, 40)),
    aeroWhiteMat,
  );
  lowerTransCollar.position.y = -1.080;
  lowerSpineGroup.add(lowerTransCollar);

  const goldCyl = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.106, 0.088, 0.392, 48)),
    goldFoilRibMat,
  );
  goldCyl.position.y = -1.282;
  lowerSpineGroup.add(goldCyl);

  const ribTorusGeo = trackGeo(new THREE.TorusGeometry(0.100, 0.0050, 8, 40));
  const goldRibs = new THREE.InstancedMesh(ribTorusGeo, copperShieldMat, 22);
  for (let i = 0; i < 22; i++) {
    const frac = i / 21;
    const rScale = 1.07 - frac * 0.17;
    dummy.position.set(0, -1.102 - frac * 0.360, 0);
    dummy.rotation.set(Math.PI * 0.5, 0, 0);
    dummy.scale.set(rScale, rScale, 1);
    dummy.updateMatrix();
    goldRibs.setMatrixAt(i, dummy.matrix);
  }
  lowerSpineGroup.add(goldRibs);

  const conduitGeo = trackGeo(new THREE.CylinderGeometry(0.0032, 0.0028, 0.382, 6));
  const conduits = new THREE.InstancedMesh(conduitGeo, silverStrutMat, 8);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    dummy.position.set(Math.cos(a) * 0.104, -1.282, Math.sin(a) * 0.104);
    dummy.rotation.set(0, -a, 0.044);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    conduits.setMatrixAt(i, dummy.matrix);
  }
  lowerSpineGroup.add(conduits);

  // =========================================================================
  // 7. CRUCIFORM PYROLYTIC GRAPHITE THERMAL RADIATOR ARRAY &
  //    6-NOZZLE HALL-EFFECT MAGNETIC ION THRUSTER PROPULSION CLUSTER
  // =========================================================================
  const radWingGeo = trackGeo(buildThermalRadiatorWingGeometry());
  const radRootHeaderGeo = trackGeo(new THREE.BoxGeometry(0.016, 0.370, 0.020));
  const radClampGeo = trackGeo(new THREE.BoxGeometry(0.022, 0.015, 0.026));
  const radFrameMats: THREE.Matrix4[] = [];
  const radClampMats: THREE.Matrix4[] = [];

  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + 0.78;
    const ca = Math.cos(a);
    const sa = Math.sin(a);

    const wingPivot = new THREE.Group();
    wingPivot.position.set(ca * 0.102, -1.284, sa * 0.102);
    wingPivot.rotation.y = -a;
    lowerSpineGroup.add(wingPivot);

    const wingMesh = new THREE.Mesh(radWingGeo, radiatorPanelMat);
    wingPivot.add(wingMesh);

    const rootHeader = new THREE.Mesh(radRootHeaderGeo, aeroWhiteMat);
    rootHeader.position.set(0.003, 0, 0);
    wingPivot.add(rootHeader);

    for (const cy of [-0.152, -0.050, 0.050, 0.152]) {
      dummy.position.set(ca * 0.107, -1.284 + cy, sa * 0.107);
      dummy.rotation.set(0, -a, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      radClampMats.push(dummy.matrix.clone());
    }

    // Helper to push 3D tubular silver frame struts in world-aligned lowerSpineGroup space
    const pushWingStrut = (x0: number, y0: number, x1: number, y1: number, thick: number) => {
      push3DStrut(
        ca * (0.102 + x0),
        -1.284 + y0,
        sa * (0.102 + x0),
        ca * (0.102 + x1),
        -1.284 + y1,
        sa * (0.102 + x1),
        thick,
        radFrameMats,
      );
    };

    // Slimmer swept perimeter structural boom + internal Warren tension diagonals + 4 horizontal header pipes
    pushWingStrut(0.003, 0.183, 0.022, 0.183, 0.0038);
    pushWingStrut(0.022, 0.183, 0.093, 0.140, 0.0038);
    pushWingStrut(0.093, 0.140, 0.085, -0.068, 0.0040);
    pushWingStrut(0.085, -0.068, 0.034, -0.183, 0.0038);
    pushWingStrut(0.034, -0.183, 0.003, -0.183, 0.0038);
    // Internal vertical bay divider & diagonal tension struts
    pushWingStrut(0.048, 0.166, 0.048, -0.150, 0.0026);
    pushWingStrut(0.008, 0.174, 0.048, 0.035, 0.0022);
    pushWingStrut(0.048, 0.035, 0.085, -0.065, 0.0022);
    for (const hy of [0.105, 0.035, -0.035, -0.105]) {
      const xSpan =
        hy < -0.068
          ? 0.084 - ((-0.068 - hy) / 0.114) * 0.050
          : 0.092 - ((0.140 - hy) / 0.208) * 0.008;
      pushWingStrut(0.006, hy, xSpan, hy, 0.0048);
    }
  }

  const radFrames = new THREE.InstancedMesh(strutBoxGeo, silverStrutMat, radFrameMats.length);
  for (let i = 0; i < radFrameMats.length; i++) radFrames.setMatrixAt(i, radFrameMats[i]);
  lowerSpineGroup.add(radFrames);

  const radClamps = new THREE.InstancedMesh(radClampGeo, copperShieldMat, radClampMats.length);
  for (let i = 0; i < radClampMats.length; i++) radClamps.setMatrixAt(i, radClampMats[i]);
  lowerSpineGroup.add(radClamps);

  // 4 Tight-Profile Inter-Cardinal Auxiliary Heat-Exchanger Strakes (+45° diagonals around goldCyl)
  const auxStrakeSpineGeo = trackGeo(new THREE.BoxGeometry(0.022, 0.296, 0.008));
  const auxLouverGeo = trackGeo(new THREE.BoxGeometry(0.026, 0.0038, 0.013));
  const auxLouvers = new THREE.InstancedMesh(auxLouverGeo, copperShieldMat, 4 * 9);
  let ali = 0;
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + 0.78 + Math.PI * 0.25;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const strake = new THREE.Mesh(auxStrakeSpineGeo, darkTitaniumMat);
    strake.position.set(ca * 0.107, -1.284, sa * 0.107);
    strake.rotation.y = -a;
    lowerSpineGroup.add(strake);

    for (let k = 0; k < 9; k++) {
      const ly = -1.154 - (k / 8) * 0.260;
      dummy.position.set(ca * 0.110, ly, sa * 0.110);
      dummy.rotation.set(0, -a, 0.18);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      auxLouvers.setMatrixAt(ali++, dummy.matrix);
    }
  }
  lowerSpineGroup.add(auxLouvers);

  // Sculpted 64-Segment Stepped Aerospace Propulsion Shroud & Recessed Engine Bay
  // Ordered bottom-center -> recessed skirt -> outer wall UP -> top flange IN for 100% outward normals
  const tailShroudPts = [
    new THREE.Vector2(0.0, -1.602),
    new THREE.Vector2(0.028, -1.602),
    new THREE.Vector2(0.036, -1.578),
    new THREE.Vector2(0.122, -1.578),
    new THREE.Vector2(0.126, -1.594),
    new THREE.Vector2(0.140, -1.594),
    new THREE.Vector2(0.156, -1.562),
    new THREE.Vector2(0.146, -1.552),
    new THREE.Vector2(0.146, -1.538),
    new THREE.Vector2(0.164, -1.522),
    new THREE.Vector2(0.168, -1.482),
    new THREE.Vector2(0.088, -1.476),
  ];
  const tailCap = new THREE.Mesh(
    trackGeo(new THREE.LatheGeometry(tailShroudPts, 64)),
    aeroWhiteMat,
  );
  lowerSpineGroup.add(tailCap);

  const engineBulkhead = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.126, 0.122, 0.010, 48)),
    darkTitaniumMat,
  );
  engineBulkhead.position.y = -1.582;
  lowerSpineGroup.add(engineBulkhead);

  const tailGimbalRing = new THREE.Mesh(
    trackGeo(new THREE.TorusGeometry(0.149, 0.0032, 8, 56)),
    silverStrutMat,
  );
  tailGimbalRing.position.y = -1.545;
  tailGimbalRing.rotation.x = Math.PI * 0.5;
  lowerSpineGroup.add(tailGimbalRing);

  const tailOutriggerGeo = trackGeo(new THREE.BoxGeometry(0.092, 0.007, 0.014));
  const rcsQuadBlockGeo = trackGeo(new THREE.BoxGeometry(0.014, 0.012, 0.015));
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + 0.78;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const arm = new THREE.Mesh(tailOutriggerGeo, aeroWhiteMat);
    arm.position.set(ca * 0.190, -1.532, sa * 0.190);
    arm.rotation.y = -a;
    lowerSpineGroup.add(arm);

    // Compact 4-Way Attitude-Control RCS Vernier Thruster Pod at each outrigger tip
    const rcsPod = new THREE.Group();
    rcsPod.position.set(ca * 0.232, -1.532, sa * 0.232);
    rcsPod.rotation.y = -a;
    lowerSpineGroup.add(rcsPod);

    const rcsBody = new THREE.Mesh(rcsQuadBlockGeo, silverStrutMat);
    rcsPod.add(rcsBody);
    for (const [nx, ny, nz, rx, rz] of [
      [0, 0.0095, 0, Math.PI, 0],
      [0, -0.0095, 0, 0, 0],
      [0, 0, 0.011, -Math.PI * 0.5, 0],
      [0, 0, -0.011, Math.PI * 0.5, 0],
    ] as const) {
      const noz = new THREE.Mesh(rcsNozzleGeo, darkTitaniumMat);
      noz.position.set(nx, ny, nz);
      noz.rotation.set(rx, 0, rz);
      rcsPod.add(noz);
    }

    addBeaconSprite(
      lowerSpineGroup,
      ca * 0.244,
      -1.532,
      sa * 0.244,
      0.052,
      blueStrobeTex,
      0.85,
      i * 0.9 + 0.4,
    );
  }

  // 6 Clustered Peripheral Hall-Effect Magnetic Ion Thrusters recessed under engineBulkhead
  // Ordered inner throat -> inner bore DOWN -> lip -> outer bell UP -> top cap IN for 100% outward normals
  const hallBellPts = [
    new THREE.Vector2(0.0, -0.014),
    new THREE.Vector2(0.0205, -0.016),
    new THREE.Vector2(0.0282, -0.048),
    new THREE.Vector2(0.031, -0.048),
    new THREE.Vector2(0.025, -0.022),
    new THREE.Vector2(0.021, 0.0),
    new THREE.Vector2(0.019, 0.004),
    new THREE.Vector2(0.0, 0.004),
  ];
  const hallBellGeo = trackGeo(new THREE.LatheGeometry(hallBellPts, 32));
  const hallCoilGeo = trackGeo(new THREE.TorusGeometry(0.0252, 0.0024, 8, 28));
  hallCoilGeo.rotateX(Math.PI * 0.5);
  const hallRingGeo = trackGeo(new THREE.TorusGeometry(0.0158, 0.0028, 8, 28));
  hallRingGeo.rotateX(Math.PI * 0.5);
  const hallCathodeGeo = trackGeo(new THREE.SphereGeometry(0.0038, 10, 8));
  const hallFeedPipeGeo = trackGeo(new THREE.CylinderGeometry(0.0022, 0.0022, 0.038, 6));
  const hallPlumeOuterGeo = trackGeo(new THREE.CylinderGeometry(0.020, 0.033, 0.136, 24, 1, true));
  hallPlumeOuterGeo.translate(0, -0.092, 0);
  const hallPlumeInnerGeo = trackGeo(new THREE.CylinderGeometry(0.009, 0.016, 0.110, 16, 1, true));
  hallPlumeInnerGeo.translate(0, -0.078, 0);

  const exhibitThrusters: Array<{ group: THREE.Group; angle: number }> = [];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.26;
    const ca = Math.cos(a);
    const sa = Math.sin(a);

    const thrusterGrp = new THREE.Group();
    thrusterGrp.position.set(ca * 0.086, -1.584, sa * 0.086);
    thrusterGrp.rotation.order = "YXZ";
    thrusterGrp.rotation.set(0, -a, -0.075);
    lowerSpineGroup.add(thrusterGrp);
    if (exhibitEnabled) exhibitThrusters.push({ group: thrusterGrp, angle: a });

    const bell = new THREE.Mesh(hallBellGeo, darkTitaniumMat);
    thrusterGrp.add(bell);

    const coilUpper = new THREE.Mesh(hallCoilGeo, copperShieldMat);
    coilUpper.position.y = -0.013;
    coilUpper.scale.setScalar(0.94);
    thrusterGrp.add(coilUpper);

    const coilLower = new THREE.Mesh(hallCoilGeo, goldFoilRibMat);
    coilLower.position.y = -0.026;
    thrusterGrp.add(coilLower);

    const feedPipe = new THREE.Mesh(hallFeedPipeGeo, silverStrutMat);
    feedPipe.position.set(0.023, 0.002, 0);
    feedPipe.rotation.z = 0.28;
    thrusterGrp.add(feedPipe);

    const plasmaRing = new THREE.Mesh(hallRingGeo, hallPlasmaRingMat);
    plasmaRing.position.y = -0.020;
    thrusterGrp.add(plasmaRing);
    noShadowCasters.push(plasmaRing);

    const cathode = new THREE.Mesh(hallCathodeGeo, hallPlasmaRingMat);
    cathode.position.y = -0.017;
    thrusterGrp.add(cathode);
    noShadowCasters.push(cathode);

    const plumeOuter = new THREE.Mesh(hallPlumeOuterGeo, hallIonPlumeMat);
    thrusterGrp.add(plumeOuter);
    const plumeInner = new THREE.Mesh(hallPlumeInnerGeo, hallIonPlumeMat);
    thrusterGrp.add(plumeInner);
  }

  const tailHoloUpper = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.180, 0.172, 0.038, 48, 1, true)),
    holoCollarMat,
  );
  tailHoloUpper.position.y = -1.512;
  lowerSpineGroup.add(tailHoloUpper);

  const tailHoloLower = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.150, 0.142, 0.026, 48, 1, true)),
    holoCollarMat,
  );
  tailHoloLower.position.y = -1.576;
  lowerSpineGroup.add(tailHoloLower);

  const tailSpire = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.020, 0.004, 0.092, 16)),
    silverStrutMat,
  );
  tailSpire.position.y = -1.646;
  lowerSpineGroup.add(tailSpire);

  addBeaconSprite(lowerSpineGroup, 0, -1.702, 0, 0.18, beaconGlowTex, 1.0, 2.1);
  addStrobe(lowerSpineGroup, 0, -1.707, 0, 0.30, 0.85);

  const noShadowSet = new Set<THREE.Object3D>(noShadowCasters);
  stationRoot.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      const mat = obj.material as THREE.Material;
      if (
        mat.blending !== THREE.AdditiveBlending &&
        mat.blending !== THREE.CustomBlending &&
        !(mat as THREE.MeshStandardMaterial).wireframe
      ) {
        obj.castShadow = !noShadowSet.has(obj);
        obj.receiveShadow = !noShadowSet.has(obj) && obj !== copperDrum && obj !== copperScales3D;
      }
    }
  });

  // === Unified GPU Optical Post-Composite Pass (4x MSAA HDR RT + Earth/Lunar Light-Wrap + Shared ACES + 24fps 35mm Grain) ===
  const orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quadGeo = trackGeo(new THREE.PlaneGeometry(2, 2));
  const QUAD_VERT_GL3 = `in vec3 position;
out vec2 vUV;
void main() {
  vUV = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

  const isGL2 = renderer.capabilities.isWebGL2;
  const canFloatRT =
    isGL2 &&
    (renderer.extensions.has("EXT_color_buffer_float") ||
      renderer.extensions.has("EXT_color_buffer_half_float"));

  const stationRT = own(new THREE.WebGLRenderTarget(16, 16, {
    type: canFloatRT ? THREE.HalfFloatType : THREE.UnsignedByteType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    wrapS: THREE.ClampToEdgeWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
    depthBuffer: true,
    stencilBuffer: false,
    resolveDepthBuffer: false, // The compositor samples only the resolved color texture.
    samples: isGL2 ? 2 : 0,
  }));

  const trailDataBytes = new Uint8Array(TRAIL_GRID_W * TRAIL_GRID_H * 4);
  const trailDataTex = new THREE.DataTexture(
    trailDataBytes,
    TRAIL_GRID_W,
    TRAIL_GRID_H,
    THREE.RGBAFormat,
    THREE.UnsignedByteType,
  );
  trailDataTex.minFilter = THREE.LinearFilter;
  trailDataTex.magFilter = THREE.LinearFilter;
  trailDataTex.wrapS = THREE.ClampToEdgeWrapping;
  trailDataTex.wrapT = THREE.ClampToEdgeWrapping;
  trailDataTex.flipY = false;
  trailDataTex.generateMipmaps = false;
  trailDataTex.needsUpdate = true;
  disposableTexs.push(trailDataTex);
  let uploadedTrailVersion = -1;

  const lunarMaskRT = own(new THREE.WebGLRenderTarget(2048, 384, {
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    wrapS: THREE.ClampToEdgeWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
    depthBuffer: false,
    stencilBuffer: false,
  }));
  let cachedLunarMaskKey = "";

  const lunarBakeScene = new THREE.Scene();
  const lunarBakeMat = trackMat(
    new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: QUAD_VERT_GL3,
      fragmentShader: lunarBakeFrag.replace(/^#version 300 es\s*\r?\n/, ""),
      uniforms: {
        uAspect: { value: 16 / 9 },
        uSunElevation: { value: DEFAULTS.sunElevation },
        uHorizonHeight: { value: DEFAULTS.horizonHeight },
        uRockDensity: { value: DEFAULTS.rockDensity },
        uRockSharpness: { value: DEFAULTS.rockSharpness },
        uHorizonRimGlow: { value: DEFAULTS.horizonRimGlow },
        uEarthshine: { value: DEFAULTS.earthshine },
        uAtmosphereColor: { value: new THREE.Vector3(0.11, 0.84, 1.0) },
      },
      depthTest: false,
      depthWrite: false,
    }),
  );
  lunarBakeScene.add(new THREE.Mesh(quadGeo, lunarBakeMat));

  // Single-pass optical compositor: unifies Crystal Palace with Earth & Moon via shared ACES curve,
  // 24fps 35mm silver-halide grain, optical bloom halo, Earth-limb / solar-glint / lunar-rim light-wrap,
  // and pixel-accurate lunar mountain silhouette + glare occlusion!
  const compositeScene = new THREE.Scene();
  const compositeMat = trackMat(
    new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: QUAD_VERT_GL3,
      fragmentShader: `${studio ? "#define STUDIO_VIEW\n" : ""}precision highp float;
in vec2 vUV;
out vec4 fragColor;

uniform sampler2D uStationTex;
uniform sampler2D uLunarTex;
uniform sampler2D uTrailTex;
uniform vec2 uTexelSize;
uniform vec2 uParallax;
uniform float uAspect;
uniform float uTime;
uniform float uHorizonHeight;
uniform float uGlareStrength;
uniform float uBloomStrength;
uniform float uSceneBrightness;
uniform float uFilmGrain;
uniform float uEarthScale;
uniform float uEarthOffsetY;
uniform float uAtmosphereIntensity;
uniform float uAtmosphereThickness;
uniform float uGlintIntensity;
uniform vec3 uAtmosphereColor;
uniform float uVisibility;
uniform float uStrikeVis;
uniform float uHorizonHaze;
uniform vec4 uStationBounds;
uniform vec4 uStrikeBounds;
uniform vec4 uCursorParams;
uniform vec2 uCursorTiming;
uniform vec3 uCursorColorA;
uniform vec3 uCursorColorB;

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

vec3 extractHi(vec3 c) {
  float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
  return c * smoothstep(1.08, 2.25, lum);
}

void main() {
  bool inStation = (
    vUV.x >= uStationBounds.x &&
    vUV.x <= uStationBounds.z &&
    vUV.y >= uStationBounds.y &&
    vUV.y <= uStationBounds.w
  );
  bool inStrikes = (
    vUV.x >= uStrikeBounds.x &&
    vUV.x <= uStrikeBounds.z &&
    vUV.y >= uStrikeBounds.y &&
    vUV.y <= uStrikeBounds.w
  );
  if (!inStation && !inStrikes) {
    discard;
  }
#ifdef STUDIO_VIEW
  vec4 st = texture(uStationTex, vUV);
  float cov = clamp(st.a, 0.0, 1.0);
  vec2 r1 = uTexelSize * 2.1;
  vec2 r2 = uTexelSize * 4.8;
  vec3 bNear =
    extractHi(texture(uStationTex, vUV + vec2( r1.x, 0.0)).rgb) +
    extractHi(texture(uStationTex, vUV + vec2(-r1.x, 0.0)).rgb) +
    extractHi(texture(uStationTex, vUV + vec2(0.0,  r1.y)).rgb) +
    extractHi(texture(uStationTex, vUV + vec2(0.0, -r1.y)).rgb);
  vec3 bWide =
    extractHi(texture(uStationTex, vUV + vec2( r2.x,  r2.y * 0.65)).rgb) +
    extractHi(texture(uStationTex, vUV + vec2(-r2.x,  r2.y * 0.65)).rgb) +
    extractHi(texture(uStationTex, vUV + vec2( r2.x, -r2.y * 0.65)).rgb) +
    extractHi(texture(uStationTex, vUV + vec2(-r2.x, -r2.y * 0.65)).rgb);
  vec3 bloomHDR = (bNear * 0.14 + bWide * 0.08) * max(0.55, uBloomStrength * 0.42);
  if (cov <= 0.0005 && dot(st.rgb + bloomHDR, vec3(1.0)) <= 0.0006) discard;

  vec3 totalHDR = st.rgb * 0.96 + bloomHDR;
  vec3 solidMapped = pow(acesFilm(max(vec3(0.0), totalHDR) / max(cov, 0.04)), vec3(1.0 / 2.2)) * cov;
  vec3 addMapped = pow(acesFilm(max(vec3(0.0), totalHDR)), vec3(1.0 / 2.2));
  float peakHDR = max(totalHDR.r, max(totalHDR.g, totalHDR.b));
  float glowExcess = smoothstep(cov * 0.68 + 0.024, cov * 1.65 + 0.16, peakHDR);
  vec3 outRGB = mix(solidMapped, addMapped, (1.0 - cov) * glowExcess);
  float outAlpha = clamp(max(cov, glowExcess * (1.0 - cov) * 0.92), 0.0, 1.0);
  if (cov > 0.002) {
    float fine = hashGrain(gl_FragCoord.xy * 0.92) - 0.5;
    outRGB += fine * 0.018 * cov;
  }
  fragColor = vec4(min(clamp(outRGB, 0.0, 1.0) * uSceneBrightness, 1.0), outAlpha);
#else
  float layerVis = inStation ? max(uVisibility, inStrikes ? uStrikeVis : 0.0) : uStrikeVis;
  if (layerVis <= 0.001) {
    discard;
  }

  // 1. Lunar mountain silhouette + foreground backlit lunar rim-bloom occlusion
  float maxLunarY = uHorizonHeight + 0.028;
  float maxGlareY = maxLunarY + 0.052;
  float lunarOcc = 0.0;
  float lunarRimWrap = 0.0;
  if (vUV.y < maxGlareY) {
    float lunarU = clamp((vUV.x - 0.5) / 1.10 + 0.5 - uParallax.x * 0.016, 0.001, 0.999);
    float baseY = vUV.y + uParallax.y * 0.003;
    if (baseY < maxLunarY) {
      lunarOcc = texture(uLunarTex, vec2(lunarU, clamp(baseY / maxLunarY, 0.0, 1.0))).a;
    }
    if (lunarOcc < 0.999 && uGlareStrength > 0.001) {
      float glare = 0.0;
      const float offsets[5] = float[5](0.004, 0.010, 0.018, 0.028, 0.040);
      const float weights[5] = float[5](0.38, 0.26, 0.18, 0.11, 0.07);
      for (int i = 0; i < 5; i++) {
        float sy = baseY - offsets[i];
        if (sy > 0.0 && sy < maxLunarY) {
          vec4 ls = texture(uLunarTex, vec2(lunarU, sy / maxLunarY));
          float lum = dot(ls.rgb, vec3(0.3333));
          glare += ls.a * smoothstep(0.50, 1.60, lum) * weights[i];
        }
      }
      lunarRimWrap = clamp(glare * uGlareStrength, 0.0, 1.0);
      lunarOcc = max(lunarOcc, lunarRimWrap * 0.96);
    }
  }

  if (lunarOcc >= 0.998) {
    discard;
  }

  // Synchronized screen-pinned cyber glitch trail & left-click burst over Crystal Palace (pixel-locked to bloom.frag!)
  vec2 stSampleUV = vUV;
  float masterGlitch = uCursorParams.x;
  float radScale = max(uCursorParams.y, 0.25);
  float sliceScale = uCursorParams.z;
  float chromaScale = uCursorParams.w;
  float strobePhase = uCursorTiming.x;
  float trailActive = uCursorTiming.y;

  vec3 cyberOverlay = vec3(0.0);
  float cyberFlash = 0.0;
  float chromaShiftU = 0.0;

  if (trailActive > 0.5 && masterGlitch > 0.005) {
    vec4 tr0 = texture(uTrailTex, vUV);
    if (tr0.g > 0.004) {
      vec2 virtPx = vec2(vUV.x * 900.0 * uAspect, vUV.y * 900.0);
      float invVirtW = 1.0 / max(900.0 * uAspect, 1.0);

      float tickFast = floor(strobePhase);
      float tickMed = floor(strobePhase * 0.45);
      float bandFine = floor(virtPx.y / 5.0);
      float bandMid = floor(virtPx.y / 13.0);
      float hFine = hashGrain(vec2(bandFine, tickFast + 3.1));
      float hMid = hashGrain(vec2(bandMid, tickMed + 27.4));

      float jitterSpan = (hMid - 0.5) * 0.038 * radScale * (1.0 + 0.85 * tr0.b);
      vec4 trJ = texture(uTrailTex, vec2(clamp(vUV.x + jitterSpan, 0.001, 0.999), vUV.y));
      float localE = max(tr0.r * 0.88, trJ.r);
      float clickBoost = max(tr0.b, trJ.b);

      if (localE > 0.015) {
        float effEnergy = localE * masterGlitch * (1.0 + 1.15 * clickBoost);
        float pulseRnd = hashGrain(vec2(tickFast, bandMid * 0.37 + 19.7));
        float strobeGate = max(step(0.45, clickBoost), step(0.30 - 0.22 * min(localE + clickBoost, 1.0), pulseRnd));

        float sliceHit = step(0.45 - 0.30 * min(localE + clickBoost * 1.15, 1.05), hFine) * strobeGate;
        float tearPx = (hashGrain(vec2(bandFine, tickFast + 71.3)) - 0.5) * (36.0 + 26.0 * clickBoost) * sliceHit * sliceScale * min(effEnergy, 2.6);
        stSampleUV.x = clamp(vUV.x + tearPx * invVirtW, 0.001, 0.999);
        chromaShiftU = (2.2 + 12.0 * sliceHit + (6.8 * localE + 5.5 * clickBoost) * strobeGate) * chromaScale * min(effEnergy, 2.6) * invVirtW;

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

  vec4 st = texture(uStationTex, stSampleUV);
  if (chromaShiftU > 1e-6) {
    vec4 stP = texture(uStationTex, vec2(clamp(stSampleUV.x + chromaShiftU, 0.001, 0.999), stSampleUV.y));
    vec4 stN = texture(uStationTex, vec2(clamp(stSampleUV.x - chromaShiftU, 0.001, 0.999), stSampleUV.y));
    vec3 dP = stP.rgb - st.rgb;
    vec3 dN = stN.rgb - st.rgb;
    st.rgb = max(vec3(0.0), st.rgb + dP * uCursorColorA * 1.15 + dN * uCursorColorB * 1.15);
    st.a = max(st.a, 0.5 * (stP.a + stN.a));
  }
  float cov = clamp(st.a, 0.0, 1.0);

  // Contiguous bilinear optical bloom (tight radius outside station so thin 1.5px rocket flames NEVER split into side-ghost lines!)
  vec2 r1 = uTexelSize * (inStation ? 2.2 : 0.95);
  vec2 r2 = uTexelSize * (inStation ? 5.2 : 1.85);
  vec4 n0 = texture(uStationTex, vUV + vec2( r1.x,  0.0));
  vec4 n1 = texture(uStationTex, vUV + vec2(-r1.x,  0.0));
  vec4 n2 = texture(uStationTex, vUV + vec2( 0.0,  r1.y));
  vec4 n3 = texture(uStationTex, vUV + vec2( 0.0, -r1.y));
  vec3 b4 = extractHi(texture(uStationTex, vUV + vec2( r2.x,  r2.y * 0.6)).rgb);
  vec3 b5 = extractHi(texture(uStationTex, vUV + vec2(-r2.x,  r2.y * 0.6)).rgb);
  vec3 b6 = extractHi(texture(uStationTex, vUV + vec2( r2.x, -r2.y * 0.6)).rgb);
  vec3 b7 = extractHi(texture(uStationTex, vUV + vec2(-r2.x, -r2.y * 0.6)).rgb);
  vec3 stStreak = inStation
    ? (
        extractHi(texture(uStationTex, vUV + vec2(r2.x * 2.1, 0.0)).rgb) +
        extractHi(texture(uStationTex, vUV - vec2(r2.x * 2.1, 0.0)).rgb)
      ) * 0.08
    : vec3(0.0);

  vec3 bloomHDR = (
    (extractHi(n0.rgb) + extractHi(n1.rgb) + extractHi(n2.rgb) + extractHi(n3.rgb)) * 0.16 +
    (b4 + b5 + b6 + b7) * 0.09 +
    stStreak
  ) * uBloomStrength * 0.52;

  if (cov <= 0.0005 && dot(st.rgb + bloomHDR, vec3(1.0)) <= 0.0006) {
    discard;
  }

  // 2. Real environmental optical light-wrap from Earth's cyan limb, ocean solar glint & lunar rim!
  vec3 envWrapHDR = vec3(0.0);
  if (cov > 0.001) {
    float neighborAlpha = 0.25 * (n0.a + n1.a + n2.a + n3.a);
    float silhouetteEdge = clamp(1.0 - neighborAlpha, 0.0, 1.0);

    vec2 skyUV = vUV + uParallax * vec2(0.008, 0.005);
    vec2 sp = vec2((skyUV.x - 0.505) * uAspect, skyUV.y);
    float fitScale = clamp(uAspect / 1.45, 0.68, 1.0);
    vec2 earthCenter = vec2(0.0, mix(0.755, 0.856, (fitScale - 0.68) / 0.32) + uEarthOffsetY);
    float earthR = 0.588 * uEarthScale * fitScale;
    vec2 rel = sp - earthCenter;
    float rDist = length(rel);
    vec2 rimDir = rDist > 1e-4 ? rel / rDist : vec2(0.0, -1.0);
    float southArc = pow(clamp(-rimDir.y * 0.94 + rimDir.x * 0.05 + 0.04, 0.0, 1.0), 2.1);

    // Bright cyan atmospheric crescent proximity
    float limbBand = exp(-abs(rDist - earthR) / max(0.036 * uAtmosphereThickness, 0.008)) * southArc;
    vec3 earthLimbLight = uAtmosphereColor * vec3(0.45, 0.95, 1.15) * limbBand * uAtmosphereIntensity * 0.62;

    // Bright ocean solar glint hotspot proximity (around southern sunlit ocean)
    vec2 glintCenter = vec2(earthCenter.x + 0.015, earthCenter.y - earthR * 0.68);
    float glintProx = exp(-dot(sp - glintCenter, sp - glintCenter) / max(0.022 * earthR, 0.004));
    vec3 solarGlintVeil = vec3(1.0, 0.88, 0.66) * glintProx * uGlintIntensity * 0.42;

    // Backlit lunar horizon haze wrap (ties emerging/descending station into the white lunar rim!)
    float lowSkyMask = exp(-max(0.0, vUV.y - uHorizonHeight) * 16.0);
    vec3 lunarLightWrap = vec3(0.92, 0.96, 0.94) * (lunarRimWrap * 0.55 + lowSkyMask * 0.14 * uGlareStrength + uHorizonHaze * 0.22);

    vec3 bgField = earthLimbLight + solarGlintVeil + lunarLightWrap;
    // Strongest along silhouette edges (optical lens halation) + subtle forward-scatter atmospheric veil across dark shadows
    envWrapHDR = bgField * (0.10 + 0.68 * silhouetteEdge);
  }

  vec3 totalHDR = (st.rgb + bloomHDR + envWrapHDR * cov) * (1.0 + cyberFlash);

  // Premultiplied-safe shared ACES Filmic + 1/2.2 gamma (smooth monotonic edge falloff -> ZERO detached halo lines!)
  vec3 solidMapped = pow(acesFilm(totalHDR / max(cov, 0.04)), vec3(1.0 / 2.2)) * cov;
  vec3 addMapped = pow(acesFilm(totalHDR), vec3(1.0 / 2.2));
  float peakHDR = max(totalHDR.r, max(totalHDR.g, totalHDR.b));
  float glowExcess = smoothstep(cov * 0.72 + 0.028, cov * 1.75 + 0.18, peakHDR);
  vec3 outRGB = mix(solidMapped, addMapped, (1.0 - cov) * glowExcess) + cyberOverlay * cov;

  // Shared 35mm analog film toe shadow floor + 24fps 2-layer silver-halide grain on solid hull pixels!
  if (cov > 0.002 && uFilmGrain > 0.001) {
    vec3 unitCol = solidMapped / max(cov, 0.04);
    float luma = dot(unitCol, vec3(0.2126, 0.7152, 0.0722));
    float filmToe = 0.034 * uFilmGrain * (1.0 - smoothstep(0.0, 0.20, luma));

    float grainFrame = floor(uTime * 24.0);
    vec2 seedShift = vec2(fract(grainFrame * 0.173) * 313.7, fract(grainFrame * 0.293) * 241.9);
    vec2 coarseP = gl_FragCoord.xy * 0.56 + seedShift;
    vec2 ci = floor(coarseP);
    vec2 cf = fract(coarseP);
    cf = cf * cf * (3.0 - 2.0 * cf);
    float c00 = hashGrain(ci);
    float c10 = hashGrain(ci + vec2(1.0, 0.0));
    float c01 = hashGrain(ci + vec2(0.0, 1.0));
    float c11 = hashGrain(ci + vec2(1.0, 1.0));
    float coarse = mix(mix(c00, c10, cf.x), mix(c01, c11, cf.x), cf.y) - 0.5;
    float fine = hashGrain(gl_FragCoord.xy * 0.95 + seedShift * 1.37) - 0.5;
    float grain = coarse * 0.72 + fine * 0.46;
    float grainWeight = mix(0.82, 1.18, smoothstep(0.0, 0.28, luma)) * (1.0 - 0.38 * smoothstep(0.78, 1.0, luma));

    outRGB += (vec3(filmToe) + grain * (0.175 * uFilmGrain * grainWeight)) * cov;
  }

  float vis = (1.0 - lunarOcc) * layerVis;
  fragColor = vec4(min(clamp(outRGB * vis, 0.0, 1.0) * uSceneBrightness, 1.0), clamp(cov * vis, 0.0, 1.0));
#endif
}`,
      uniforms: {
        uStationTex: { value: stationRT.texture },
        uLunarTex: { value: lunarMaskRT.texture },
        uTrailTex: { value: trailDataTex },
        uTexelSize: { value: new THREE.Vector2(1 / 1920, 1 / 1080) },
        uParallax: { value: new THREE.Vector2(0, 0) },
        uAspect: { value: 16 / 9 },
        uTime: { value: 0 },
        uHorizonHeight: { value: DEFAULTS.horizonHeight },
        uGlareStrength: { value: 1.25 },
        uBloomStrength: { value: DEFAULTS.bloomStrength },
        uSceneBrightness: { value: DEFAULTS.sceneBrightness },
        uFilmGrain: { value: DEFAULTS.filmGrain },
        uEarthScale: { value: DEFAULTS.earthScale },
        uEarthOffsetY: { value: DEFAULTS.earthOffsetY },
        uAtmosphereIntensity: { value: DEFAULTS.atmosphereIntensity },
        uAtmosphereThickness: { value: DEFAULTS.atmosphereThickness },
        uGlintIntensity: { value: DEFAULTS.glintIntensity },
        uAtmosphereColor: { value: new THREE.Vector3(0.16, 0.84, 1.0) },
        uVisibility: { value: 1.0 },
        uStrikeVis: { value: 0.0 },
        uHorizonHaze: { value: 0.0 },
        uStationBounds: { value: new THREE.Vector4(0.0, 0.0, 1.0, 1.0) },
        uStrikeBounds: { value: new THREE.Vector4(2.0, 2.0, -2.0, -2.0) },
        uCursorParams: { value: new THREE.Vector4(1, 1, 1, 1) },
        uCursorTiming: { value: new THREE.Vector2(0, 0) },
        uCursorColorA: { value: new THREE.Vector3(0, 0.94, 1) },
        uCursorColorB: { value: new THREE.Vector3(1, 0.12, 0.35) },
      },
      transparent: true,
      premultipliedAlpha: true,
      depthTest: false,
      depthWrite: false,
    }),
  );
  compositeScene.add(new THREE.Mesh(quadGeo, compositeMat));

  const missileTheater = studio ? undefined : createCruiseMissile3DTheater({
    scene,
    trackGeo,
    trackMat,
    trackTex,
  });
  const idleStrike = { active: false, boundsUV: [2, 2, -2, -2] } as const;
  let firstFrame = true;
  let prevStrikeActive = false;

  // === Supersampled 60+ FPS Animation Loop ===
  let disposed = false;
  let rafId = 0;
  let inViewport = true;
  let prefersReducedMotion = false;
  let simTime = 0;
  let grainClock = 0;
  let strobePhase = 0;
  let orbitAccum = 0;
  let lastTimestamp = 0;
  let curW = 0;
  let curH = 0;
  let curDpr = 0;
  let cachedRectW = Math.max(2, container.clientWidth || 2);
  let cachedRectH = Math.max(2, container.clientHeight || 2);
  let cachedStationKey = "";
  let lastExhibitFrame: CrystalPalaceExhibitFrame | undefined;
  const exhibitRings = [megaRingUpper, innerRingUpper, megaRingLower, innerRingMid, innerRingLow];
  const ringRestY = exhibitRings.map(ring => ring.position.y);
  const ringFanX = [-0.86, 0.82, -0.76, 1.06, 0.46];
  const ringContext = exhibitEnabled ? new THREE.Group() : undefined;
  if (ringContext) {
    ringContext.add(...stationRoot.children.filter(part => part !== megaRingUpper));
    stationRoot.add(ringContext);
  }
  const exhibitProjection = exhibitEnabled ? new THREE.Vector3() : undefined;
  const exhibitAnchors = (() => {
    if (!exhibitEnabled || !gardenExhibit) return;
    const { bay, canopy, glazing, deck, angle } = gardenExhibit;
    const x = Math.cos(angle) * 0.965;
    const z = Math.sin(angle) * 0.965;
    const ring = ringExhibits[0];
    // Select front-lit (+Z / +X) sectors so every macro study gleams in studio key + rim light!
    const armor = ring.sectors[1]; // angle = +45° (front-right armored billboard & Whipple sponson sector)
    const rail = ring.sectors[0]; // angle = +15° (mid-right curved maglev monorail + cantilever brackets)
    const joint = ring.sectors[2]; // jointAngle = +90° (dead-front extracted airlock neck & white collars)
    type XYZ = CrystalPalaceExhibitCamera["eye"];
    type Anchor = [object: THREE.Object3D, point: XYZ, cameraOffset: XYZ, lensFov?: number];
    return {
      // Solar Array Studies
      wing: [solarBladePivots[7].mesh, [0.46, 0, 0], [0.16, 0.13, 0.44], 33],
      actuator: [upperAssembly, [0.018, 0.84, 0], [0.17, 0.09, 0.34], 32],
      "solar-collar": [solarCollar, [0.05, 0.46, 0.08], [0.32, 0.20, 0.48], 34],
      // Habitat Ring Studies
      "ring-armor": [
        armor.panels,
        [Math.cos(armor.angle) * 1.025, 0.0, Math.sin(armor.angle) * 1.025],
        [0.24, 0.085, 0.28],
        33,
      ],
      "ring-joint": [
        joint.joint,
        [Math.cos(joint.jointAngle) * 0.946, 0.005, Math.sin(joint.jointAngle) * 0.946],
        [0.15, 0.075, 0.22],
        31,
      ],
      "ring-rail": [
        rail.guide,
        [Math.cos(rail.angle) * 1.044, 0, Math.sin(rail.angle) * 1.044],
        [0.24, 0.072, 0.20],
        31,
      ],
      "ring-bearing": [ring.ring, [0.05, 0.04, 0.12], [0.27, 0.17, 0.42], 34],
      // Sky Garden 4-Layer Cutaway Studies
      glass: [glazing, [x, 0.055, z], [0.26, 0.13, 0.36], 33],
      truss: [canopy, [x, 0.048, z], [0.28, 0.065, 0.34], 32],
      garden: [deck, [x * 0.99, 0.022, z * 0.99], [0.19, 0.15, 0.29], 32],
      cradle: [bay, [x, -0.025, z], [0.30, 0.12, 0.36], 34],
      // Spaceport & Hall-Ion Propulsion Studies
      projector: [portProjector, [0.05, -0.415, 0.15], [0.26, 0.12, 0.38], 33],
      terminal: [terminal, [0.29, -0.476, 0.10], [0.32, 0.20, 0.52], 35],
      nozzle: [exhibitThrusters[1].group, [0, -0.026, 0], [0.12, -0.068, 0.21], 30],
    } satisfies Record<CrystalPalaceExhibitPart, Anchor>;
  })();
  const studyTarget = new THREE.Vector3();
  const nextStudyTarget = new THREE.Vector3();
  const nextStudyEye = new THREE.Vector3();
  const studyOffset = new THREE.Vector3();
  const camRightVec = new THREE.Vector3();
  const camUpVec = new THREE.Vector3();
  const camFwdVec = new THREE.Vector3();
  const setExhibitCamera = (shot: CrystalPalaceExhibitCamera, frame: CrystalPalaceExhibitFrame) => {
    const { from, to, blend } = frame.study ?? { blend: 0 };
    const framePart = (
      part: CrystalPalaceExhibitPart | undefined,
      eye: THREE.Vector3,
      target: THREE.Vector3,
    ): number => {
      const anchor = part && exhibitAnchors?.[part];
      if (!anchor) {
        eye.set(...shot.eye);
        target.set(...shot.target);
        return shot.fov;
      }
      const [object, point, offset, customFov] = anchor;
      object.localToWorld(target.set(...point));
      eye.copy(target).add(studyOffset.set(...offset));
      return customFov ?? 34;
    };

    const fovA = framePart(from, camera.position, studyTarget);
    let activeFov = fovA;
    if (blend > 0 && from !== to) {
      const fovB = framePart(to, nextStudyEye, nextStudyTarget);
      activeFov = THREE.MathUtils.lerp(fovA, fovB, blend);
      studyTarget.lerp(nextStudyTarget, blend);

      // Cylindrical-arc camera interpolation around the Y spine prevents cutting straight through hull geometry!
      const rA = Math.hypot(camera.position.x, camera.position.z);
      const rB = Math.hypot(nextStudyEye.x, nextStudyEye.z);
      if (rA > 0.08 && rB > 0.08) {
        const angA = Math.atan2(camera.position.z, camera.position.x);
        let dAng = Math.atan2(nextStudyEye.z, nextStudyEye.x) - angA;
        if (dAng > Math.PI) dAng -= Math.PI * 2;
        if (dAng < -Math.PI) dAng += Math.PI * 2;
        const arcAng = angA + dAng * blend;
        const arcPull = (from && to ? 0.22 : 0.14) * Math.sin(Math.PI * blend);
        const rMix = THREE.MathUtils.lerp(rA, rB, blend) + arcPull;
        const yMix = THREE.MathUtils.lerp(camera.position.y, nextStudyEye.y, blend);
        camera.position.set(Math.cos(arcAng) * rMix, yMix, Math.sin(arcAng) * rMix);
      } else {
        camera.position.lerp(nextStudyEye, blend);
      }
    }

    const close = (from ? 1 - blend : 0) + (to ? blend : 0);

    // Subtle igloo.inc tactile pointer parallax in studio space (scales gently with camera distance)
    const ptrX = frame.pointer?.[0] ?? 0;
    const ptrY = frame.pointer?.[1] ?? 0;
    const camDist = camera.position.distanceTo(studyTarget);
    camFwdVec.copy(studyTarget).sub(camera.position).normalize();
    camRightVec.crossVectors(camFwdVec, UP_AXIS).normalize();
    if (camRightVec.lengthSq() < 0.01) camRightVec.set(1, 0, 0);
    camUpVec.crossVectors(camRightVec, camFwdVec).normalize();

    // Frame close-up subjects slightly right-of-center on wide desktop screens, and center wide shots on portrait mobile!
    const desktopLeadBias = THREE.MathUtils.smoothstep(camera.aspect, 0.95, 1.55);
    const portraitCenterMix = 1 - THREE.MathUtils.smoothstep(camera.aspect, 0.62, 1.08);
    if (portraitCenterMix > 0 && close < 0.5) {
      studyTarget.x = THREE.MathUtils.lerp(studyTarget.x, 0, portraitCenterMix * (1 - close * 2));
      studyTarget.y -= 0.16 * portraitCenterMix * (1 - close * 2);
    }
    const frameShift = -0.095 * camDist * close * desktopLeadBias;
    studyTarget.addScaledVector(camRightVec, frameShift);

    if (Math.abs(ptrX) > 1e-4 || Math.abs(ptrY) > 1e-4) {
      const swayScale = camDist * (0.026 - 0.010 * close);
      camera.position.addScaledVector(camRightVec, ptrX * swayScale);
      camera.position.addScaledVector(camUpVec, ptrY * swayScale * 0.72);
    }

    const portraitWidth = THREE.MathUtils.lerp(0.96 + 0.18 * frame.upperRingDetail, 0.84, close);
    const widthFit = Math.max(1, portraitWidth / camera.aspect) ** 0.88;
    const halfAngle = Math.atan(Math.tan(THREE.MathUtils.degToRad(activeFov / 2)) * widthFit);
    camera.fov = Math.min(90, THREE.MathUtils.radToDeg(2 * halfAngle));
    camera.updateProjectionMatrix();
    camera.lookAt(studyTarget);
    camera.rotateZ(shot.bank * (1 - 0.82 * close));
  };
  let shadowTick = 0;
  const fallbackPointerNorm = { x: 0, y: 0 };
  const currentParallax = { x: 0, y: 0 };

  const HALF_FOV_TAN = Math.tan(THREE.MathUtils.degToRad(28 * 0.5));
  const CAM_Z = 12.0;

  const drawFrame = (nowMs: number) => {
    rafId = 0;
    if (disposed || gl.isContextLost() || params.pipelineReadyRef?.current === false) {
      lastTimestamp = 0;
      return;
    }

    const opts = optionsRef.current ?? DEFAULTS;
    const exhibit = exhibitEnabled ? params.exhibitRef?.current : undefined;
    const shot = studio ? exhibit?.camera : undefined;
    const exhibitMoved = exhibit !== lastExhibitFrame;
    lastExhibitFrame = exhibit;
    const strikesEnabled =
      opts.missileRate > 0.01 || Boolean(strikeSystemRef?.current?.hasActiveStrikes);
    if (opts.stationScale <= 0.01 && !strikesEnabled) {
      if (canvas.style.display !== "none") {
        canvas.style.display = "none";
      }
      lastTimestamp = 0;
      return;
    }
    if (canvas.style.display === "none") {
      canvas.style.display = "block";
    }

    const dt = lastTimestamp > 0 ? Math.min(0.05, Math.max(0, (nowMs - lastTimestamp) / 1000)) : 0.016;
    lastTimestamp = nowMs;

    // Keep the station's first composite behind the opening instead of fading it in after the reveal.
    const bootActive = bootActiveRef?.current === true;
    const sceneMoves = !bootActive && !pausedRef.current && !prefersReducedMotion;
    const spinActive = sceneMoves && opts.rotationSpeed > 0;
    const orbitActive = sceneMoves && opts.stationOrbitSpeed > 0;

    if (!pausedRef.current && !prefersReducedMotion) {
      grainClock += dt;
      strobePhase += dt * opts.cursorStrobe;
    }

    const field = glitchFieldRef?.current ?? null;
    field?.step(nowMs);
    if (field && field.version !== uploadedTrailVersion) {
      uploadedTrailVersion = field.version;
      trailDataBytes.set(field.data);
      trailDataTex.needsUpdate = true;
    }

    const cursorGlitchActive =
      Boolean(field?.active) &&
      !prefersReducedMotion &&
      !bootActive &&
      opts.cursorGlitch > 0.01;
    const strikesLoopActive =
      sceneMoves && strikesEnabled;
    const motionActive =
      spinActive || orbitActive || cursorGlitchActive || strikesLoopActive;
    if (spinActive) {
      simTime += dt * (0.42 + opts.rotationSpeed * 1.55);
    } else if (orbitActive) {
      simTime += dt * 0.55;
    }

    if (orbitActive) {
      orbitAccum += dt * opts.stationOrbitSpeed * 0.046;
    }

    const pNorm = field?.pointerNorm ?? fallbackPointerNorm;
    const targetPx = prefersReducedMotion ? 0 : pNorm.x * opts.parallaxStrength;
    const targetPy = prefersReducedMotion ? 0 : pNorm.y * opts.parallaxStrength;
    const damp = 1 - Math.exp(-Math.max(dt, 0.008) * 6.5);
    currentParallax.x += (targetPx - currentParallax.x) * damp;
    currentParallax.y += (targetPy - currentParallax.y) * damp;
    const parallaxSettling =
      Math.abs(targetPx - currentParallax.x) > 0.00008 ||
      Math.abs(targetPy - currentParallax.y) > 0.00008;

    // 2x hardware MSAA in stationRT + zero layout thrashing keeps Crystal Palace silky smooth at 60+ FPS!
    const baseDpr = Math.max(1.25, window.devicePixelRatio || 1);
    const dpr = Math.min(opts.dpr, 1.90, baseDpr * Math.max(0.92, opts.dpr / 1.60));
    const w = cachedRectW;
    const h = cachedRectH;

    let resized = false;
    if (w !== curW || h !== curH || dpr !== curDpr) {
      resized = true;
      curW = w;
      curH = h;
      curDpr = dpr;
      renderer.setDrawingBufferSize(w, h, dpr);
      const rtW = Math.max(2, Math.round(w * dpr));
      const rtH = Math.max(2, Math.round(h * dpr));
      stationRT.setSize(rtW, rtH);
      compositeMat.uniforms.uTexelSize.value.set(1 / rtW, 1 / rtH);
      camera.aspect = w / Math.max(h, 1);
      camera.updateProjectionMatrix();
    }

    const aspectKey = Math.round(camera.aspect * 1000) / 1000;
    const nextMaskKey = `${aspectKey}:${opts.horizonHeight}:${opts.rockDensity}:${opts.rockSharpness}`;
    if (!studio && nextMaskKey !== cachedLunarMaskKey) {
      cachedLunarMaskKey = nextMaskKey;
      lunarBakeMat.uniforms.uAspect.value = camera.aspect;
      lunarBakeMat.uniforms.uSunElevation.value = opts.sunElevation;
      lunarBakeMat.uniforms.uHorizonHeight.value = opts.horizonHeight;
      lunarBakeMat.uniforms.uRockDensity.value = opts.rockDensity;
      lunarBakeMat.uniforms.uRockSharpness.value = opts.rockSharpness;
      renderer.toneMapping = THREE.NoToneMapping;
      renderer.setRenderTarget(lunarMaskRT);
      renderer.clear(true, false, false);
      renderer.render(lunarBakeScene, orthoCam);
      renderer.setRenderTarget(null);
    }

    const manualPhaseShift = (opts.stationOffsetX - DEFAULTS.stationOffsetX) * 0.92;
    const rawU = 0.242 + orbitAccum + manualPhaseShift;
    const u = rawU - Math.floor(rawU);

    let orbitalVisibility = 0.0;
    let horizonHaze = 0.0;

    if (opts.stationScale <= 0.01 || (!exhibit && u > 0.985)) {
      stationRoot.visible = false;
      compositeMat.uniforms.uStationBounds.value.set(2.0, 2.0, -2.0, -2.0);
    } else {
      stationRoot.visible = true;
      const halfH = CAM_Z * HALF_FOV_TAN;
      const halfW = halfH * camera.aspect;
      const s = (u / 0.985) * 2.0 - 1.0;

      // Scale-aware deep lunar horizon sink so 100% of the spire & wings rise from and sink completely behind
      // the jagged lunar mountain horizon with ZERO mid-air pop!
      const arcX = s * 0.64 - currentParallax.x * 0.006;
      const apexY = opts.stationOffsetY + 0.12;
      const horizonSink = Math.max(0.50, apexY - opts.horizonHeight + 0.24 + 0.16 * opts.stationScale);
      const arcDrop = horizonSink * Math.pow(Math.abs(s), 2.30);
      const arcY = apexY - arcDrop - 0.5 + currentParallax.y * 0.004;

      const depthZ = Math.cos(s * 1.48) * 1.35 - 0.65;
      stationRoot.position.set(arcX * 2 * halfW, arcY * 2 * halfH, depthZ);

      const fitScale = Math.min(1.0, Math.max(0.72, camera.aspect / 1.45));
      const orbitalDepthScale = 0.80 + 0.26 * Math.cos(s * 1.38);
      stationRoot.scale.setScalar(0.57 * opts.stationScale * fitScale * orbitalDepthScale);

      // Smooth aerial fade & horizon glare near extreme orbital rise/set ends (|s| > 0.84)
      const edgeT = THREE.MathUtils.clamp((0.995 - Math.abs(s)) / 0.155, 0.0, 1.0);
      const smoothEdge = edgeT * edgeT * (3.0 - 2.0 * edgeT);
      orbitalVisibility = smoothEdge;
      horizonHaze = (1.0 - smoothEdge) * 0.85;

      if (exhibit) {
        const horizontalRoom = THREE.MathUtils.smoothstep(camera.aspect, 0.85, 1.65);
        const aspectFit = Math.min(1, camera.aspect / 1.10);
        if (shot) {
          stationRoot.position.set(0, 0, 0);
          stationRoot.scale.setScalar(1);
        } else {
          stationRoot.position.set(halfW * exhibit.screenX * horizontalRoom, exhibit.y * aspectFit, 0);
          stationRoot.scale.setScalar(exhibit.scale * aspectFit);
        }
        orbitalVisibility = 1.0;
        horizonHaze = 0;
        if (ringContext) {
          const focus = exhibit.upperRingDetail;
          ringContext.position.set(-6.4 * focus, -0.42 * focus, -1.8 * focus);
          ringContext.scale.setScalar(1 - 0.30 * focus);
        }
        upperAssembly.position.y = exhibit.upper;
        const fan = exhibit.ringSystems * (0.64 + 0.36 * horizontalRoom);
        for (let index = 0; index < exhibitRings.length; index++) {
          exhibitRings[index].position.set(ringFanX[index] * fan, ringRestY[index] + exhibit.rings[index], 0);
        }
        for (const entry of ringExhibits) {
          const focus = entry.ring === megaRingUpper ? exhibit.upperRingDetail : 0;
          const radial = Math.max(0.44 * exhibit.ringSectors, 0.64 * focus);
          const layers = Math.max(0.68 * exhibit.ringLayers, focus);
          const systems = Math.max(0.67 * exhibit.ringSystems, focus);
          for (let index = 0; index < entry.sectors.length; index++) {
            const { angle, jointAngle, direction, featured, body, frame, panels, deck, roof, glass, joint, guide } = entry.sectors[index];
            const ca = Math.cos(angle);
            const sa = Math.sin(angle);
            const parity = index % 2 === 0 ? 1 : -1;
            const r = featured ? Math.max(radial, exhibit.baySlide) : radial;
            const tier = parity * (0.036 + 0.10 * focus) * exhibit.ringSectors;
            const roofLift = direction * layers * 0.30;
            const glazingLift = direction * layers * 0.18;
            const deckLift = direction * layers * 0.115;
            body.position.set(ca * r, tier, sa * r);
            frame.position.set(-ca * 0.06 * layers, -parity * 0.18 * layers, -sa * 0.06 * layers);
            panels.position.set(ca * 0.27 * layers, 0.075 * layers, sa * 0.27 * layers);
            roof.position.y = featured ? Math.max(roofLift, exhibit.canopyLift) : roofLift;
            glass.position.y = featured ? Math.max(glazingLift, exhibit.glassLift) : glazingLift;
            deck.position.y = featured ? Math.max(deckLift, exhibit.deckLift) : deckLift - (direction === 0 ? 0.19 * layers : 0);
            const jointInset = radial * 0.32 - 0.09 * systems;
            joint.position.set(Math.cos(jointAngle) * jointInset, -parity * 0.28 * systems, Math.sin(jointAngle) * jointInset);
            guide.position.set(ca * (radial * 0.85 + 0.35 * systems), -0.21 * systems, sa * (radial * 0.85 + 0.35 * systems));
          }
          for (let index = 0; index < entry.spokes.length; index++) {
            const { group, angle } = entry.spokes[index];
            group.position.set(Math.cos(angle) * 0.16 * systems, (index % 2 ? 0.23 : -0.21) * systems, Math.sin(angle) * 0.16 * systems);
          }
          entry.bearings.forEach((bearing, index) => {
            bearing.position.y = [-0.32, 0, 0.22, 0.39][index] * systems;
          });
          entry.trains.forEach((train, index) => {
            train.position.y = (0.19 + index * 0.045) * systems;
          });
        }
        lowerSpineGroup.position.y = exhibit.propulsion;
        portAssembly.position.y = exhibit.port - exhibit.propulsion;
        portProjector.position.y = exhibit.portProjectorLift;
        terminal.position.copy(terminalRest);
        terminal.position.x += exhibit.portDeckSlide * 0.84;
        terminal.position.z += exhibit.portDeckSlide * 0.52;
        solarCollar.position.y = -exhibit.solarCollar;
        for (const { group, angle } of exhibitThrusters) {
          const radius = 0.086 + exhibit.nozzleSpread;
          group.position.set(Math.cos(angle) * radius, -1.584 - exhibit.nozzleSpread * 0.43, Math.sin(angle) * radius);
        }
      }

      const stPos = stationRoot.position;
      const camDz = Math.max(2.0, CAM_Z - stPos.z);
      const camAzimuth = -Math.atan2(stPos.x, camDz);
      const camElevation = Math.atan2(stPos.y, Math.hypot(stPos.x, camDz));

      const baseTiltRad = THREE.MathUtils.degToRad(opts.stationTilt);
      const userPitchRad = THREE.MathUtils.degToRad(opts.stationPitch ?? 0);
      const tangentBank = (s + 0.486) * 0.44;
      const baseAutoPitch = THREE.MathUtils.clamp(
        camElevation * 0.55 - 0.24 + Math.sin(simTime * 0.25) * 0.012,
        -0.33,
        -0.16,
      );
      const pitchEvol = baseAutoPitch + userPitchRad;
      const yawEvol = camAzimuth * 0.90 + Math.sin(s * 1.35) * 0.08 + Math.cos(simTime * 0.19) * 0.025;

      // ZXY order pitches the station cleanly forward/backward along its own tilted spine plane!
      stationRoot.rotation.order = "ZXY";
      if (shot) stationRoot.rotation.set(0, 0, 0);
      else if (exhibit) stationRoot.rotation.set(exhibit.pitch, exhibit.yaw, exhibit.roll);
      else stationRoot.rotation.set(pitchEvol, yawEvol, baseTiltRad + tangentBank);

      // Exact c34d1cf Warren-truss solar wing articulation + live tip-synchronized guy-wires!
      const sunTrackPitch = 1.06 + 0.12 * Math.sin(s * 1.85 + simTime * 0.28);
      for (let i = 0; i < solarBladePivots.length; i++) {
        const bp = solarBladePivots[i];
        const wave = Math.sin(simTime * 0.65 + bp.idx * 0.35) * 0.032;
        bp.mesh.rotation.x = bp.side * (sunTrackPitch + wave);
        if (exhibit) {
          const row = bp.idx - 3;
          const spread = exhibit.solarSpread;
          bp.pivot.position.set(bp.side * (0.029 + spread * (0.26 + Math.abs(row) * 0.04)), 0.675 + bp.idx * 0.052 + row * spread * 0.10, 0);
          bp.pivot.rotation.z = bp.side * (0.04 + row * spread * 0.11);
        }
      }
      upperAssembly.rotation.y = exhibit ? 0.12 : (camAzimuth - yawEvol) + Math.sin(simTime * 0.14 + s * 0.7) * 0.08;
      if (exhibit) {
        cableMat.opacity = 0.60 * (1 - THREE.MathUtils.smoothstep(exhibit.solarSpread, 0.0, 0.28));
        wingCables.visible = cableMat.opacity > 0;
      }
      if (wingCables.visible) updateWingCables();

      // Monumental 1/4x centrifugal ring rotation speed for realistic megastructure scale
      megaRingUpper.rotation.y = exhibit ? 0 : simTime * 0.08;
      megaRingLower.rotation.y = -simTime * 0.0675;
      innerRingUpper.rotation.y = -simTime * 0.105;
      innerRingMid.rotation.y = simTime * 0.095;
      innerRingLow.rotation.y = -simTime * 0.06;

      // Express outer-guideway Maglev consists gliding smoothly past the slow-rotating ring sectors
      for (let i = 0; i < maglevConsists.length; i++) {
        const mc = maglevConsists[i];
        const cruiseWave = 0.028 * Math.sin(simTime * 0.42 + mc.surgePhase);
        mc.pivot.rotation.y = mc.basePhase + simTime * mc.relSpeed + cruiseWave;
      }

      dockHoloTop.rotation.y = simTime * 0.065;
      saucerRimHolo.rotation.y = -simTime * 0.085;
      dockHoloLower.rotation.y = -simTime * 0.05;
      tailHoloUpper.rotation.y = simTime * 0.055;
      tailHoloLower.rotation.y = -simTime * 0.07;

      const offA = (simTime * 0.018) % 1;
      const offB = (1 - ((simTime * 0.015) % 1)) % 1;
      billboardTexA.offset.x = offA;
      billboardHaloTexA.offset.x = offA;
      billboardTexB.offset.x = offB;
      billboardHaloTexB.offset.x = offB;
      holoCollarTex.offset.x = (simTime * 0.032) % 1;

      const shAngleA = simTime * 0.72;
      const shRadiusA = 0.72 + 0.025 * Math.sin(simTime * 0.5);
      activeShuttleA.position.set(
        Math.cos(shAngleA) * shRadiusA,
        -0.44 + (exhibit?.port ?? 0) + 0.025 * Math.sin(shAngleA * 2.0),
        Math.sin(shAngleA) * shRadiusA,
      );
      activeShuttleA.rotation.set(0.08 * Math.cos(shAngleA * 2.0), -shAngleA, -0.38);

      const shAngleB = -simTime * 0.58 + 2.4;
      const shRadiusB = 0.68 + 0.022 * Math.cos(simTime * 0.42);
      activeShuttleB.position.set(
        Math.cos(shAngleB) * shRadiusB,
        -0.52 + (exhibit?.port ?? 0) + 0.026 * Math.cos(shAngleB * 1.5),
        Math.sin(shAngleB) * shRadiusB,
      );
      activeShuttleB.rotation.set(-0.06 * Math.sin(shAngleB * 1.5), -shAngleB + Math.PI, 0.34);

      // =====================================================================
      // PHYSICALLY-COUPLED CISLUNAR CHIAROSCURO LIGHTING:
      // 1. Grazing Back-Bottom Solar Rim Key anchored to Earth's ocean solar glint hotspot (z < 0, y < 0):
      //    Lights ONLY the sun-facing crescent rim & downward facets while casting deep cosmic shadow across
      //    the opposite flank — matching Earth's dark night hemisphere & backlit lunar boulders!
      // 2. Directional Electric-Cyan Earthshine strictly from Earth's illuminated crescent!
      // 3. Upward Sunlit Lunar Mare Albedo Bounce strictly when skimming near the bright white Moon!
      // =====================================================================
      if (studio) {
        // Ensure all exploded part transforms are flushed to matrixWorld BEFORE macro camera & light targeting!
        stationRoot.updateMatrixWorld(true);
        if (shot && exhibit) setExhibitCamera(shot, exhibit);
        const hasStudy = Boolean(exhibit?.study?.from || exhibit?.study?.to);
        const lightFocus = hasStudy ? studyTarget : stPos;
        sunLight.color.setHex(0xf8f3eb);
        sunLight.intensity = 4.45;
        sunLight.target.position.copy(lightFocus);
        sunLight.position.set(lightFocus.x - 3.6, lightFocus.y + 5.8, lightFocus.z + 5.6);
        sunLight.target.updateMatrixWorld();
        earthshineLight.color.setHex(0x78d8ff);
        earthshineLight.intensity = 2.65;
        earthshineLight.target.position.copy(lightFocus);
        earthshineLight.position.set(lightFocus.x + 5.2, lightFocus.y + 2.4, lightFocus.z - 4.6);
        earthshineLight.target.updateMatrixWorld();
        lunarBounceLight.color.setHex(0xffddb8);
        lunarBounceLight.intensity = 1.35;
        lunarBounceLight.target.position.copy(lightFocus);
        lunarBounceLight.position.set(lightFocus.x + 1.4, lightFocus.y - 4.8, lightFocus.z + 4.4);
        lunarBounceLight.target.updateMatrixWorld();
      } else {
        const glintDx = 0.02 - arcX;
        const glintDy = -0.20 - arcY;
        const glintDistSq = glintDx * glintDx + glintDy * glintDy;
        const earthProximity = Math.exp(-glintDistSq * 2.2);
        // Blend the light directions as the station crosses the glint center.
        const lightSide = 2.0 * THREE.MathUtils.smoothstep(glintDx, -0.06, 0.06) - 1.0;
        const earthshineOffsetX = Math.max(0.24, Math.abs(glintDx)) * lightSide * 11.0;

        // Grazing 3/4 back-bottom solar key (negative Z -> dramatic rim/crescent terminator, NEVER flat front flash!)
        const sunRakeX = glintDx * 9.2 + lightSide * 1.65;
        const sunRakeY = -5.6 + glintDy * 2.8 - Math.max(0, 0.25 - opts.sunElevation) * 2.6;
        const sunRakeZ = -2.35 + (opts.sunElevation - 0.16) * 4.8;
        sunLight.intensity = (4.6 + 1.85 * earthProximity) * (0.65 + 0.35 * opts.glintIntensity);
        sunLight.target.position.copy(stPos);
        sunLight.position.set(stPos.x + sunRakeX, stPos.y + sunRakeY, stPos.z + sunRakeZ);
        sunLight.target.updateMatrixWorld();

        const [ar, ag, ab] = colorsRef.current.atmosphere;
        earthshineLight.color.setRGB(ar * 0.78 + 0.22, ag * 0.85 + 0.15, ab * 0.92 + 0.08);
        earthshineLight.intensity =
          (0.14 + 0.82 * earthProximity) *
          opts.atmosphereIntensity *
          (0.45 + 0.55 * opts.earthshine);
        earthshineLight.target.position.copy(stPos);
        earthshineLight.position.set(stPos.x + earthshineOffsetX, stPos.y + glintDy * 5.0 - 0.8, stPos.z - 1.4);
        earthshineLight.target.updateMatrixWorld();

        // Upward white-silver bounce from the sunlit lunar mare directly below the station
        const lunarAlt = Math.max(0, (arcY + 0.5) - opts.horizonHeight);
        const lunarProximity = Math.exp(-lunarAlt * 6.5);
        lunarBounceLight.intensity = (0.08 + 1.12 * lunarProximity) * (0.55 + 0.45 * opts.horizonRimGlow);
        lunarBounceLight.target.position.copy(stPos);
        lunarBounceLight.position.set(stPos.x, stPos.y - 9.5, stPos.z + 0.5);
        lunarBounceLight.target.updateMatrixWorld();
      }

      const glow = Math.max(0, opts.stationGlow);
      const bBright = Math.min(1.65, glow * (0.86 + 0.05 * Math.sin(simTime * 2.2)));
      billboardMatA.emissiveIntensity = bBright * (1 + 0.48 * (exhibit?.upperSignal ?? 0));
      billboardMatB.emissiveIntensity = bBright * (1 + 0.48 * (exhibit?.lowerSignal ?? 0));
      billboardHaloMatA.opacity = Math.min(0.28, 0.14 * glow);
      billboardHaloMatB.opacity = Math.min(0.28, 0.14 * glow);
      atriumBlueMat.emissiveIntensity = 0.72 * glow;
      atriumCasinoMat.emissiveIntensity = 0.68 * glow;
      ringHullMat.emissiveIntensity = 0.64 * glow;
      holoCollarMat.opacity = Math.min(0.80, 0.62 * glow + 0.20 * (exhibit?.portSignal ?? 0));
      holoPinkRimMat.opacity = Math.min(0.88, 0.72 * glow);
      gardenLamps.emissiveIntensity = 0.95 * glow;
      skylineWarmMat.emissiveIntensity = 1.75 * glow;
      skylineCoolMat.emissiveIntensity = 1.80 * glow;
      canyonFloorMat.emissiveIntensity = 1.05 * glow;
      maglevCyanWinMat.emissiveIntensity = 1.85 * glow;
      maglevWarmWinMat.emissiveIntensity = 1.80 * glow;
      maglevHeadlightMat.emissiveIntensity = 2.6 * glow;
      maglevTaillightMat.emissiveIntensity = 1.9 * glow;
      cabinLight.emissiveIntensity = 0.92 * glow;
      gateLight.emissiveIntensity = 1.12 * glow;
      coreTransferMat.emissiveIntensity = 1.35 * glow;
      radiatorPanelMat.emissiveIntensity = (0.06 + 0.16 * glow) * (0.96 + 0.04 * Math.sin(simTime * 1.2));
      hallPlasmaRingMat.emissiveIntensity = glow * (2.15 + 0.18 * Math.sin(simTime * 7.5));
      hallIonPlumeMat.uniforms.uGlow.value = glow;
      hallIonPlumeMat.uniforms.uTime.value = simTime;
      crystalGlassMat.uniforms.uGlow.value = glow;
      ringAuraMat.opacity = Math.min(0.08, 0.030 * glow * (0.75 + 0.25 * opts.bloomStrength));

      for (let i = 0; i < glowSprites.length; i++) {
        const g = glowSprites[i];
        const wave = 0.76 + 0.24 * Math.sin(simTime * 3.8 - g.phaseOffset);
        (g.sprite.material as THREE.SpriteMaterial).opacity = Math.min(0.92, g.baseOpacity * 0.72 * glow * wave);
        g.sprite.scale.setScalar(g.baseScale * (0.74 + 0.14 * glow * wave));
      }

      chaserTravel.value = (simTime * 0.32) % 1;
      chaserGlow.value = glow;

      const tSec = nowMs * 0.001;
      for (const st of strobeSprites) {
        const t = (tSec + st.offset) % 1.7;
        const flash = t < 0.05 || (t > 0.17 && t < 0.22) ? 1 : 0;
        (st.sprite.material as THREE.SpriteMaterial).opacity = flash * Math.min(1, 0.95 * glow);
        st.sprite.scale.setScalar(st.scale * (flash ? 1 : 0.3));
      }

      // Scale shadow frustum dynamically so both close-up macro studies and full exploded view stay crisp!
      const isCloseStudy = Boolean(exhibit?.study?.from || exhibit?.study?.to);
      const shHalf = studio
        ? isCloseStudy
          ? 0.95
          : 3.35
        : Math.max(1.65, exhibit ? 2.5 * stationRoot.scale.x : 1.15 * opts.stationScale);
      if (Math.abs(sunLight.shadow.camera.right - shHalf) > 0.05) {
        sunLight.shadow.camera.left = -shHalf;
        sunLight.shadow.camera.right = shHalf;
        sunLight.shadow.camera.top = shHalf;
        sunLight.shadow.camera.bottom = -shHalf * 1.12;
        sunLight.shadow.camera.near = 0.5;
        sunLight.shadow.camera.far = 26.0 + shHalf * 2.2;
        sunLight.shadow.camera.updateProjectionMatrix();
      }

      // Compute perspective-safe screen-UV bounding rectangle around stationRoot (supports up to 6.0x & ±90° pitch!)
      const projZ = Math.max(2.0, CAM_Z - stPos.z);
      const halfVisH = projZ * HALF_FOV_TAN;
      const halfVisW = halfVisH * camera.aspect;
      const centerU = 0.5 + stPos.x / (2.0 * halfVisW);
      const centerV = 0.5 + stPos.y / (2.0 * halfVisH);
      const worldRad = (exhibit ? 2.95 : 2.15) * stationRoot.scale.x;
      const frontProjZ = Math.max(1.8, CAM_Z - (stPos.z + worldRad * 0.85));
      const frontHalfH = frontProjZ * HALF_FOV_TAN;
      const frontHalfW = frontHalfH * camera.aspect;
      const radU = worldRad / (2.0 * frontHalfW) + 0.055 + (cursorGlitchActive ? 0.035 : 0.0);
      const radV = worldRad / (2.0 * frontHalfH) + 0.045;
      compositeMat.uniforms.uStationBounds.value.set(
        shot ? 0 : Math.max(0.0, centerU - radU),
        shot ? 0 : Math.max(0.0, centerV - radV),
        shot ? 1 : Math.min(1.0, centerU + radU),
        shot ? 1 : Math.min(1.0, centerV + radV),
      );
    }

    const strikeRender = missileTheater?.update({
      dt,
      nowSec: nowMs * 0.001,
      parallax: currentParallax,
      aspect: camera.aspect,
      camZ: CAM_Z,
      halfFovTan: HALF_FOV_TAN,
      opts,
      strikeSystem: strikeSystemRef?.current ?? null,
    }) ?? idleStrike;
    const strikeGlitchPad = strikeRender.active && cursorGlitchActive ? 0.04 : 0.0;
    compositeMat.uniforms.uStrikeBounds.value.set(
      strikeRender.active ? Math.max(0.0, strikeRender.boundsUV[0] - strikeGlitchPad) : strikeRender.boundsUV[0],
      strikeRender.boundsUV[1],
      strikeRender.active ? Math.min(1.0, strikeRender.boundsUV[2] + strikeGlitchPad) : strikeRender.boundsUV[2],
      strikeRender.boundsUV[3],
    );
    compositeMat.uniforms.uStrikeVis.value = strikeRender.active ? 1.0 : 0.0;

    const nextStationKey = `${opts.stationScale}:${opts.stationOffsetX}:${opts.stationOffsetY}:${opts.stationTilt}:${opts.stationPitch}:${opts.stationGlow}:${opts.sunElevation}:${opts.glintIntensity}:${opts.atmosphereColor}:${opts.atmosphereIntensity}:${opts.earthshine}:${opts.horizonHeight}:${opts.horizonRimGlow}:${opts.earthScale}:${opts.earthOffsetY}`;
    const stationOptsChanged = nextStationKey !== cachedStationKey;
    cachedStationKey = nextStationKey;
    const need3DRender =
      resized ||
      stationOptsChanged ||
      exhibitMoved ||
      spinActive ||
      orbitActive ||
      parallaxSettling ||
      strikeRender.active ||
      prevStrikeActive;
    prevStrikeActive = strikeRender.active;

    // Pass 1: Render linear HDR 3D station & 3D cruise missiles into 2x MSAA stationRT
    renderer.toneMapping = THREE.NoToneMapping;
    const stationVisible = stationRoot.visible && orbitalVisibility > 0.001;
    if (stationVisible || strikeRender.active) {
      if (need3DRender) {
        if (!studio && shot && exhibit) {
          stationRoot.updateMatrixWorld(true);
          setExhibitCamera(shot, exhibit);
        }
        if ((shadowTick++ & 1) === 0 || stationOptsChanged || resized || (exhibitMoved && !spinActive)) {
          renderer.shadowMap.needsUpdate = true;
        }
        renderer.setRenderTarget(stationRT);
        renderer.clear(true, true, false);
        renderer.render(scene, camera);
        renderer.setRenderTarget(null);
        if (exhibit && !exhibit.study && exhibitAnchors && exhibitProjection && params.onExhibitPoints) {
          const points: CrystalPalaceExhibitPoint[] = [];
          const project = (...ids: CrystalPalaceExhibitPart[]) => {
            for (const id of ids) {
              const [part, point] = exhibitAnchors[id];
              part.localToWorld(exhibitProjection.set(...point)).project(camera);
              if (Math.abs(exhibitProjection.z) > 1) continue;
              points.push([id, (exhibitProjection.x + 1) / 2, (1 - exhibitProjection.y) / 2]);
            }
          };
          if (exhibit.solarSpread > 0.55) {
            project("wing", "actuator", "solar-collar");
          }
          if (exhibit.upperRingDetail > 0.83) {
            project("ring-armor", "ring-rail", "ring-joint", "ring-bearing");
          }
          if (exhibit.glassLift > 0.20 && exhibit.deckLift > 0.16) {
            project("glass", "truss", "garden", "cradle");
          }
          if (exhibit.portDeckSlide > 0.22 && exhibit.nozzleSpread > 0.15) {
            project("projector", "terminal", "nozzle");
          }
          params.onExhibitPoints(points);
        }
      }

      // Pass 2: Optical post-composite onto transparent canvas (shared ACES + 35mm grain + Earth/Lunar light-wrap + occlusion)
      const colors = colorsRef.current;
      compositeMat.uniforms.uParallax.value.set(currentParallax.x, currentParallax.y);
      compositeMat.uniforms.uAspect.value = camera.aspect;
      compositeMat.uniforms.uTime.value = grainClock;
      compositeMat.uniforms.uHorizonHeight.value = opts.horizonHeight;
      compositeMat.uniforms.uGlareStrength.value =
        Math.min(2.2, opts.horizonRimGlow * (0.65 + 0.55 * opts.bloomStrength));
      compositeMat.uniforms.uBloomStrength.value = opts.bloomStrength;
      compositeMat.uniforms.uSceneBrightness.value = opts.sceneBrightness;
      compositeMat.uniforms.uFilmGrain.value = opts.filmGrain;
      compositeMat.uniforms.uEarthScale.value = opts.earthScale;
      compositeMat.uniforms.uEarthOffsetY.value = opts.earthOffsetY;
      compositeMat.uniforms.uAtmosphereIntensity.value = opts.atmosphereIntensity;
      compositeMat.uniforms.uAtmosphereThickness.value = opts.atmosphereThickness;
      compositeMat.uniforms.uGlintIntensity.value = opts.glintIntensity;
      compositeMat.uniforms.uAtmosphereColor.value.set(...colors.atmosphere);
      compositeMat.uniforms.uVisibility.value = orbitalVisibility;
      compositeMat.uniforms.uHorizonHaze.value = horizonHaze;
      compositeMat.uniforms.uCursorParams.value.set(
        opts.cursorGlitch,
        opts.cursorRadius,
        opts.cursorSlice,
        opts.cursorChromatic,
      );
      compositeMat.uniforms.uCursorTiming.value.set(strobePhase, cursorGlitchActive ? 1.0 : 0.0);
      compositeMat.uniforms.uCursorColorA.value.set(...colors.cursorPrimary);
      compositeMat.uniforms.uCursorColorB.value.set(...colors.cursorSecondary);

      renderer.clear(true, false, false);
      // The compositor already discards every fragment outside these exact bounds.
      const stationBounds = compositeMat.uniforms.uStationBounds.value;
      const strikeBounds = compositeMat.uniforms.uStrikeBounds.value;
      const left = Math.max(0, Math.floor(Math.min(stationBounds.x, strikeBounds.x) * canvas.width));
      const bottom = Math.max(0, Math.floor(Math.min(stationBounds.y, strikeBounds.y) * canvas.height));
      const right = Math.min(canvas.width, Math.ceil(Math.max(stationBounds.z, strikeBounds.z) * canvas.width));
      const top = Math.min(canvas.height, Math.ceil(Math.max(stationBounds.w, strikeBounds.w) * canvas.height));
      const clipped = right > left && top > bottom &&
        (left > 0 || bottom > 0 || right < canvas.width || top < canvas.height);
      if (clipped) {
        renderer.setScissor(left / dpr, bottom / dpr, (right - left) / dpr, (top - bottom) / dpr);
        renderer.setScissorTest(true);
      }
      renderer.render(compositeScene, orthoCam);
      if (clipped) renderer.setScissorTest(false);
      if (firstFrame && !gl.isContextLost() && gl.drawingBufferWidth > 0 && gl.drawingBufferHeight > 0) {
        firstFrame = false;
        params.onFirstFrame?.();
      }
    } else {
      renderer.setRenderTarget(null);
      renderer.clear(true, false, false);
    }

    if (!document.hidden && inViewport && (motionActive || parallaxSettling)) {
      rafId = window.requestAnimationFrame(renderFrame);
    } else {
      lastTimestamp = 0;
    }
  };

  const renderFrame = (time: number) => {
    try { drawFrame(time); }
    catch (error) {
      if (params.onError) params.onError(error);
      else throw error;
    }
  };

  const scheduleFrame = () => {
    if (disposed || document.hidden || !inViewport) return;
    if (!rafId) {
      rafId = window.requestAnimationFrame(renderFrame);
    }
  };

  const mediaQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  prefersReducedMotion = mediaQuery.matches;
  const handleMotion = (e: MediaQueryListEvent) => {
    prefersReducedMotion = e.matches;
    scheduleFrame();
  };
  mediaQuery.addEventListener("change", handleMotion);
  cleanup.push(() => mediaQuery.removeEventListener("change", handleMotion));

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

  const handleContainerResize = () => {
    cachedRectW = Math.max(2, container.clientWidth || 2);
    cachedRectH = Math.max(2, container.clientHeight || 2);
    scheduleFrame();
  };
  const handleStudioRestore = () => {
    firstFrame = true;
    cachedStationKey = "";
    scheduleFrame();
  };

  const ro = new ResizeObserver(handleContainerResize);
  cleanup.push(() => ro.disconnect());
  ro.observe(container);
  window.addEventListener("resize", handleContainerResize);
  cleanup.push(() => window.removeEventListener("resize", handleContainerResize));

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
  cleanup.push(() => io.disconnect());
  io.observe(container);

  document.addEventListener("visibilitychange", handleVisibility);
  cleanup.push(() => document.removeEventListener("visibilitychange", handleVisibility));
  if (studio) {
    canvas.addEventListener("webglcontextrestored", handleStudioRestore);
    cleanup.push(() => canvas.removeEventListener("webglcontextrestored", handleStudioRestore));
  }

  cleanup.push(() => {
    disposed = true;
    if (rafId) window.cancelAnimationFrame(rafId);
  });

  handleContainerResize();

  return scheduleFrame;
}
