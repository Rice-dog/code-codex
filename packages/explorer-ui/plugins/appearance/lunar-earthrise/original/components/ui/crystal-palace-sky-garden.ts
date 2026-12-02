import * as THREE from "three";
import { ModelParts, type Point, type Track } from "./crystal-palace-model-parts";

interface GardenBay {
  inner: number;
  outer: number;
  start: number;
  end: number;
  floor: number;
}

interface GardenMaterials {
  paving: THREE.Material;
  frame: THREE.Material;
  foliage: THREE.Material;
  bark: THREE.Material;
  windows: THREE.Material;
  lamps: THREE.Material;
}

export function buildSkyGarden(bay: GardenBay, m: GardenMaterials, track: Track) {
  const parts = new ModelParts();
  const angle = (u: number) => bay.start + (bay.end - bay.start) * u;
  // u follows the curve of the ring, v runs from the inner wall to the outer glass.
  function point(u: number, v: number, h: number): Point {
    const radius = THREE.MathUtils.lerp(bay.inner, bay.outer, v);
    return [Math.cos(angle(u)) * radius, bay.floor + h, Math.sin(angle(u)) * radius];
  }
  function block(mat: THREE.Material, u: number, v: number, h: number, size: Point) {
    parts.add(new THREE.BoxGeometry(...size).rotateY(-angle(u)), mat, point(u, v, h));
  }
  function galleryArc(mat: THREE.Material, v: number, h: number, width: number, thickness: number) {
    const start = 0.055, end = 0.945, count = 16;
    for (let i = 0; i < count; i++) {
      parts.beam(mat, point(start + (end - start) * i / count, v, h),
        point(start + (end - start) * (i + 1) / count, v, h), width, thickness);
    }
  }

  const deck = 0.039;
  galleryArc(m.paving, 0.82, deck - 0.0018, 0.016, 0.0036);
  galleryArc(m.frame, 0.89, deck + 0.005, 0.0012, 0.0012);
  galleryArc(m.lamps, 0.889, deck - 0.0014, 0.0009, 0.0011);
  for (let i = 0; i <= 12; i++) {
    const u = 0.055 + 0.89 * i / 12;
    block(m.frame, u, 0.89, deck + 0.0025, [0.001, 0.005, 0.0011]);
    if (i % 2 === 0) block(m.frame, u, 0.82, deck / 2, [0.008, deck, 0.004]);
  }

  // A shallow arch carries a diagonal footbridge over the planting beds.
  function crossing(t: number, flank = 0, lift = 0): Point {
    return point(0.46 + 0.10 * t + flank, 0.82 - 0.64 * t, deck + 0.005 * Math.sin(Math.PI * t) + lift);
  }
  for (let i = 0; i < 8; i++) {
    const a = i / 8, b = (i + 1) / 8;
    parts.beam(m.paving, crossing(a), crossing(b), 0.012, 0.0028);
    for (const flank of [-0.015, 0.015]) {
      parts.beam(m.frame, crossing(a, flank, 0.005), crossing(b, flank, 0.005), 0.001, 0.001);
      parts.beam(m.frame, crossing(a, flank), crossing(a, flank, 0.005), 0.0009, 0.0009);
    }
  }
  for (const t of [0, 1]) {
    for (const flank of [-0.015, 0.015]) {
      const p = crossing(t, flank, 0.003);
      parts.box(m.frame, p, [0.0023, 0.006, 0.0023]);
      parts.box(m.lamps, [p[0], p[1] + 0.003, p[2]], [0.0024, 0.0015, 0.0024]);
    }
  }
  block(m.paving, 0.56, 0.18, deck / 2, [0.018, deck, 0.030]);
  for (let i = 0; i < 9; i++) {
    const height = deck * (9 - i) / 10;
    block(m.paving, 0.61 + i * 0.010, 0.18, height / 2, [0.014, height, 0.0045]);
  }

  // Two groves, each with a taller crown and two understory trees.
  for (const [u, v, size, twist] of [
    [0.25, 0.53, 1.0, 0.3], [0.19, 0.49, 0.72, 1.5], [0.31, 0.50, 0.80, 2.1],
    [0.74, 0.52, 0.94, 2.8], [0.68, 0.54, 0.76, 1.1], [0.80, 0.48, 0.73, 3.6],
  ]) {
    const base = point(u, v, 0);
    parts.add(new THREE.CylinderGeometry(0.014 * size, 0.016 * size, 0.003, 12), m.paving,
      [base[0], base[1] + 0.0015, base[2]]);
    const fork: Point = [base[0], base[1] + 0.032 * size, base[2]];
    parts.add(new THREE.CylinderGeometry(0.0015 * size, 0.0027 * size, 0.032 * size, 6),
      m.bark, [base[0], base[1] + 0.016 * size, base[2]]);
    for (let j = 0; j < 4; j++) {
      const a = twist + j * 2.4;
      const offset = j === 3 ? 0 : size * 0.009;
      const tip: Point = [fork[0] + Math.cos(a) * offset,
        base[1] + size * (j === 3 ? 0.054 : 0.041 + j * 0.002), fork[2] + Math.sin(a) * offset];
      parts.beam(m.bark, fork, tip, 0.002 * size, 0.002 * size);
      const crown = new THREE.IcosahedronGeometry(1, 1);
      const pos = crown.attributes.position;
      const colors = [];
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
        const relief = Math.sin(5 * x + a) * Math.cos(4 * z - y + twist);
        const radius = 1 + 0.19 * relief;
        pos.setXYZ(i, x * radius + 0.15 * y, y * radius, z * radius);
        const sun = 0.78 + 0.15 * y + 0.07 * relief;
        colors.push(sun * (0.90 + 0.08 * y), sun, sun * 0.86);
      }
      crown.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
      crown.computeVertexNormals();
      crown.scale(0.016 * size, 0.010 * size, 0.013 * size);
      parts.add(crown.rotateY(a).rotateZ(0.15 * Math.sin(a)), m.foliage, tip);
    }
  }

  // Setbacks put the tallest rooms at the back and keep the bridge's view corridor open.
  for (const [u, v, h, width] of [
    [0.15, 0.25, 0.054, 0.026], [0.26, 0.28, 0.081, 0.033], [0.36, 0.23, 0.065, 0.025],
    [0.76, 0.21, 0.043, 0.026], [0.85, 0.28, 0.057, 0.030],
  ]) {
    block(m.paving, u, v, h * 0.30, [0.019, h * 0.60, width]);
    block(m.windows, u, v, h * 0.64, [0.018, h * 0.08, width * 0.95]);
    block(m.paving, u, v, h * 0.82, [0.014, h * 0.28, width * 0.75]);
    block(m.frame, u, v, h * 0.98, [0.015, h * 0.04, width * 0.79]);
    const frontage = v + 0.0096 / (bay.outer - bay.inner);
    block(m.windows, u, frontage, h * 0.32, [0.0005, h * 0.43, width * 0.52]);
    for (const side of [-1, 1]) {
      const jamb = u + side * width * 0.28 / ((bay.end - bay.start) * bay.inner);
      block(m.frame, jamb, frontage, h * 0.32, [0.0011, h * 0.47, 0.0016]);
    }
  }

  const group = parts.finish(track);
  group.name = "Crystal Palace Sky Garden";
  return group;
}
