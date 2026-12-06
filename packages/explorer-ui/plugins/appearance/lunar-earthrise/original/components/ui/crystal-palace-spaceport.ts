import * as THREE from "three";
import { ModelParts as Parts, type Point, type Track } from "./crystal-palace-model-parts";

type Materials = {
  hull: THREE.Material;
  silver: THREE.Material;
  structure: THREE.Material;
  trim: THREE.Material;
  glass: THREE.Material;
  cabin: THREE.Material;
  cool: THREE.Material;
  portLight: THREE.Material;
};

function turned(profile: [number, number][], segments: number) {
  return new THREE.LatheGeometry(
    profile.map(([radius, height]) => new THREE.Vector2(radius, height)),
    segments,
  );
}

// Positive Z is the liner's nose. This point is both the outer door face and the bridge seal datum.
const door: Point = [0.0101, 0.001, 0.008];
const mooringRadius = 0.559;
const mooringScale = 1.22;
const deckY = -0.478;
const linerY = -0.476;

function buildLiner(m: Materials, track: Track) {
  const parts = new Parts();
  const body = turned(
    [
      [0, -0.084],
      [0.0064, -0.083],
      [0.0098, -0.068],
      [0.0102, -0.042],
      [0.0102, 0.009],
      [0.0094, 0.023],
      [0.0072, 0.037],
      [0.0036, 0.064],
      [0.00035, 0.095],
      [0, 0.096],
    ],
    20,
  );
  parts.add(body.rotateX(Math.PI / 2).scale(1, 0.7, 1), m.hull);
  const visor = turned(
    [
      [0, -0.013],
      [0.0049, -0.011],
      [0.0057, -0.004],
      [0.0044, 0.004],
      [0.001, 0.018],
      [0, 0.019],
    ],
    8,
  );
  parts.add(visor.rotateX(Math.PI / 2).scale(1, 0.53, 1), m.glass, [0, 0.0055, 0.026]);
  parts.beam(m.silver, [0, 0.0085, 0.019], [0, 0.0057, 0.042], 0.00055, 0.00065);
  for (const side of [-1, 1]) {
    // A thick blended root tapers to a fine cranked delta tip. Each section has its own chord.
    const sections = [
      [0.005, 0.025, -0.072, 0.0041],
      [0.014, -0.011, -0.08, 0.0028],
      [0.036, -0.051, -0.079, 0.0015],
      [0.045, -0.07, -0.076, 0.00065],
    ];
    const vertices: number[] = [],
      uv: number[] = [],
      indices: number[] = [];
    for (const [x, lead, aft, thick] of sections) {
      const mid = 0.64 * lead + 0.36 * aft;
      for (const [z, y] of [
        [lead, 0],
        [mid, thick],
        [aft, 0],
        [mid, -thick * 0.62],
      ]) {
        vertices.push(side * x, y - 0.0011, z);
        uv.push(x / 0.05, (z + 0.09) / 0.12);
      }
    }
    for (let row = 0; row < sections.length - 1; row++) {
      for (let j = 0; j < 4; j++) {
        const a = row * 4 + j,
          b = row * 4 + ((j + 1) % 4);
        indices.push(a, b, a + 4, b, b + 4, a + 4);
      }
    }
    indices.push(12, 13, 14, 12, 14, 15);
    if (side > 0)
      for (let k = 0; k < indices.length; k += 3)
        [indices[k + 1], indices[k + 2]] = [indices[k + 2], indices[k + 1]];
    const wing = new THREE.BufferGeometry();
    wing.setIndex(indices);
    wing.setAttribute("position", new THREE.Float32BufferAttribute(vertices, 3));
    wing.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    wing.computeVertexNormals();
    parts.add(wing, m.hull);
    parts.beam(m.trim, [side * 0.016, 0.001, -0.024], [side * 0.04, 0, -0.07], 0.001, 0.0008);

    const tail = new THREE.Shape();
    tail.moveTo(-0.069, 0);
    tail.lineTo(-0.082, 0);
    tail.lineTo(-0.082, 0.012);
    tail.lineTo(-0.078, 0.014);
    tail.lineTo(-0.059, 0);
    tail.closePath();
    const fin = new THREE.ExtrudeGeometry(tail, { depth: 0.0013, bevelEnabled: false });
    fin.rotateY(-Math.PI / 2).rotateZ(-side * 0.33);
    parts.add(fin, m.hull, [side * 0.008, 0.002, 0]);

    const engine = turned(
      [
        [0, -0.0058],
        [0.0025, -0.0058],
        [0.0034, -0.009],
        [0.0038, -0.009],
        [0.005, -0.005],
        [0.005, 0.008],
        [0.003, 0.014],
        [0, 0.014],
      ],
      16,
    );
    parts.add(engine.rotateX(Math.PI / 2), m.structure, [side * 0.006, -0.001, -0.076]);
    const rim = new THREE.TorusGeometry(0.0039, 0.00085, 6, 18);
    parts.add(rim, m.silver, [side * 0.006, -0.001, -0.0854]);
    parts.add(
      new THREE.SphereGeometry(1, 10, 6).scale(0.0017, 0.0011, 0.0026),
      side > 0 ? m.cool : m.portLight,
      [side * 0.0435, 0, -0.0725],
    );

    for (let j = 0; j < 18; j++) {
      const z = -0.061 + j * 0.0045;
      if (side === 1 && Math.abs(z - door[2]) < 0.0058) continue;
      const x = Math.abs(z) > 0.052 ? 0.0099 : 0.0101;
      parts.box(m.cabin, [side * x, 0.0019, z], [0.0009, 0.0022, 0.0028]);
    }
  }
  parts.box(m.structure, [door[0] - 0.0006, door[1], door[2]], [0.0013, 0.0074, 0.0094]);
  parts.box(m.trim, [door[0] + 0.0001, door[1] + 0.0028, door[2]], [0.0005, 0.0008, 0.0088]);
  return parts.finish(track);
}

// The orbital shuttle faces +Z, matching the flight path's forward direction.
function buildOrbitalShuttle(m: Materials, track: Track) {
  const parts = new Parts();
  const plate = (outline: [number, number][], top: number, depth: number, bevel: number, material: THREE.Material) => {
    const shape = new THREE.Shape(outline.map(([x, z]) => new THREE.Vector2(x, z)));
    const geometry = new THREE.ExtrudeGeometry(shape, {
      depth,
      bevelEnabled: true,
      bevelSize: bevel,
      bevelThickness: bevel,
      bevelSegments: 1,
    });
    parts.add(geometry.rotateX(Math.PI / 2), material, [0, top, 0]);
  };

  plate([
    [-0.014, -0.078], [0.014, -0.078], [0.023, -0.055], [0.023, 0.032],
    [0.015, 0.067], [0.009, 0.084], [-0.009, 0.084], [-0.015, 0.067],
    [-0.023, 0.032], [-0.023, -0.055],
  ], 0.011, 0.022, 0.0028, m.hull);
  plate([
    [-0.010, -0.070], [0.010, -0.070], [0.018, -0.046],
    [0.014, 0.050], [-0.014, 0.050], [-0.018, -0.046],
  ], -0.008, 0.009, 0.0018, m.structure);
  plate([
    [-0.014, 0.019], [0.014, 0.019], [0.013, 0.049],
    [0.008, 0.066], [-0.008, 0.066], [-0.013, 0.049],
  ], 0.015, 0.005, 0.0012, m.glass);
  parts.beam(m.silver, [0, 0.016, 0.021], [0, 0.0157, 0.063], 0.0009, 0.0012);
  parts.box(m.trim, [0, 0.013, -0.054], [0.021, 0.004, 0.024]);
  parts.add(new THREE.TorusGeometry(0.0082, 0.0014, 6, 16).rotateX(Math.PI / 2), m.silver, [0, 0.0138, -0.009]);
  parts.add(new THREE.CircleGeometry(0.0068, 16).rotateX(-Math.PI / 2), m.structure, [0, 0.012, -0.009]);

  for (const side of [-1, 1]) {
    const engineX = side * 0.032;
    const engineY = -0.001;
    parts.box(m.structure, [side * 0.023, engineY, -0.030], [0.016, 0.011, 0.040]);
    parts.add(
      new THREE.CylinderGeometry(0.0092, 0.0108, 0.054, 8).rotateX(Math.PI / 2),
      m.hull,
      [engineX, engineY, -0.035],
    );
    parts.add(
      new THREE.CylinderGeometry(0.0072, 0.0092, 0.008, 8).rotateX(Math.PI / 2),
      m.structure,
      [engineX, engineY, -0.004],
    );
    for (const z of [-0.054, -0.021]) {
      parts.add(new THREE.TorusGeometry(0.010, 0.0013, 5, 12), m.silver, [engineX, engineY, z]);
    }
    const bell = turned([
      [0.0041, -0.001], [0.006, -0.017], [0.0088, -0.017],
      [0.0104, -0.012], [0.0075, 0.006],
    ], 16);
    parts.add(bell.rotateX(Math.PI / 2), m.structure, [engineX, engineY, -0.071]);
    parts.add(new THREE.TorusGeometry(0.0086, 0.00115, 6, 16), m.trim, [engineX, engineY, -0.088]);
    parts.add(new THREE.CircleGeometry(0.0058, 16).rotateY(Math.PI), m.cool, [engineX, engineY, -0.086]);
    parts.box(m.cool, [engineX, 0.009, -0.034], [0.0025, 0.0018, 0.029]);

    for (const z of [0.028, -0.044]) {
      parts.add(
        new THREE.CylinderGeometry(0.0026, 0.0034, 0.0045, 8).rotateZ(-side * Math.PI / 2),
        m.structure,
        [side * (z > 0 ? 0.022 : 0.040), -0.001, z],
      );
    }
    for (const z of [-0.033, -0.022, 0.004]) {
      parts.box(m.cabin, [side * 0.023, 0.0058, z], [0.0018, 0.0024, 0.006]);
    }
    parts.box(side < 0 ? m.portLight : m.cool, [side * 0.017, 0.011, 0.053], [0.003, 0.0019, 0.006]);
  }
  const shuttle = parts.finish(track);
  shuttle.name = "Orbital Shuttle";
  return shuttle;
}

function addConcourse(parts: Parts, m: Materials) {
  // Recess the glazing between two overhanging metallic eaves.
  const body = turned(
    [
      [0.052, -0.502],
      [0.242, -0.495],
      [0.265, -0.486],
      [0.265, -0.484],
      [0.254, -0.483],
      [0.254, -0.473],
      [0.267, -0.472],
      [0.267, -0.469],
      [0.228, -0.461],
      [0.052, -0.461],
      [0.052, -0.502],
    ],
    96,
  );
  parts.add(body, m.hull);
  parts.add(new THREE.CylinderGeometry(0.255, 0.255, 0.01, 96, 1, true), m.glass, [0, deckY, 0]);
  for (let bay = 0; bay < 96; bay++) {
    const angle = (bay * Math.PI) / 48;
    if (bay % 6 !== 0)
      parts.add(new THREE.CylinderGeometry(0.2557, 0.2557, 0.0055, 3, 1, true, angle, 0.044), m.cabin, [
        0,
        deckY,
        0,
      ]);
  }
}

function addGate(parts: Parts, m: Materials, occupied: boolean) {
  // Berth-local X points outboard. The bridge swings sideways before it reaches the nose.
  const doorRadius = mooringRadius - door[2] * mooringScale;
  const doorSide = door[0] * mooringScale;
  const level = linerY + door[1] * mooringScale - deckY;
  parts.box(m.structure, [0.263, level, 0], [0.026, 0.026, 0.035]);
  parts.box(m.silver, [0.275, level, 0], [0.006, 0.025, 0.028]);
  parts.box(m.glass, [0.279, level, 0], [0.004, 0.019, 0.023]);
  for (const side of [-1, 1]) {
    // The deck edge stops at each lock, leaving a clear approach between the rails.
    for (const x of [0.218, 0.235, 0.252]) {
      const surface = 0.017 - Math.max(0, x - 0.228) * 0.21;
      parts.box(m.silver, [x, surface + 0.003, side * 0.022], [0.0011, 0.006, 0.0011]);
    }
    parts.beam(m.silver, [0.218, 0.023, side * 0.022], [0.235, 0.0215, side * 0.022], 0.0011, 0.0011);
    parts.beam(m.silver, [0.235, 0.0215, side * 0.022], [0.252, 0.018, side * 0.022], 0.0011, 0.0011);
    for (let i = 0; i < 4; i++) {
      const x = 0.224 + i * 0.007;
      parts.box(m.cool, [x, 0.017 - (x - 0.228) * 0.21, side * 0.012], [0.0045, 0.0015, 0.0018]);
    }
  }
  function span(from: Point, to: Point, cells: number) {
    const a = new THREE.Vector3(...from),
      b = new THREE.Vector3(...to);
    const axis = b.clone().sub(a).normalize(),
      lateral = new THREE.Vector3(-axis.z, 0, axis.x);
    const at = (t: number, y: number, z: number): Point =>
      a
        .clone()
        .lerp(b, t)
        .addScaledVector(lateral, z)
        .add(new THREE.Vector3(0, y, 0))
        .toArray();
    parts.beam(m.glass, at(0, 0, 0), at(1, 0, 0), 0.014, 0.01);
    parts.beam(m.hull, at(0, 0.006, 0), at(1, 0.006, 0), 0.017, 0.003);
    parts.beam(m.structure, at(0, -0.007, 0), at(1, -0.007, 0), 0.017, 0.004);
    for (const side of [-1, 1]) {
      const z = side * 0.0075;
      parts.beam(m.silver, at(0, -0.017, z), at(1, -0.017, z), 0.0023, 0.0023);
      for (let j = 0; j < cells; j++) {
        const t = j / cells,
          end = (j + 1) / cells;
        parts.beam(m.silver, at(t, 0.0064, z), at(t, -0.006, z), 0.0013, 0.0013);
        parts.beam(m.silver, at(t, -0.007, z), at((t + end) / 2, -0.017, z), 0.0018, 0.0018);
        parts.beam(m.silver, at((t + end) / 2, -0.017, z), at(end, -0.007, z), 0.0018, 0.0018);
        parts.beam(m.cabin, at(t + 0.1 / cells, 0.001, z), at(end - 0.1 / cells, 0.001, z), 0.0011, 0.0038);
      }
    }
  }
  const hinge: Point = [0.403, level, 0.039];
  span([0.275, level, 0], hinge, 4);
  parts.add(new THREE.CylinderGeometry(0.012, 0.012, 0.018, 12), m.trim, hinge);
  parts.add(new THREE.CylinderGeometry(0.008, 0.008, 0.0016, 16), m.structure, [
    hinge[0],
    level + 0.0095,
    hinge[2],
  ]);
  parts.box(m.silver, [hinge[0], level + 0.0106, hinge[2]], [0.011, 0.0013, 0.002]);
  const head = occupied ? doorRadius : 0.429;
  span(hinge, [head, level, hinge[2]], occupied ? 5 : 1);
  const sealEnd = occupied ? doorSide : 0.024;
  parts.box(m.structure, [head, level, (hinge[2] + sealEnd) / 2], [0.012, 0.011, hinge[2] - sealEnd]);
  for (let i = 0; i < 5; i++) {
    const z = sealEnd + 0.002 + i * ((hinge[2] - sealEnd - 0.004) / 4);
    parts.box(m.glass, [head, level, z], [0.014, 0.013, occupied ? 0.0016 : 0.001]);
  }
  parts.box(m.silver, [head, level, sealEnd + 0.0007], [0.014, 0.013, 0.0014]);
}

export function buildCrystalPalaceSpaceport(m: Materials, track: Track) {
  const parts = new Parts();
  addConcourse(parts, m);
  const liner = buildLiner(m, track);
  const terminal = new THREE.Group();
  for (let i = 0; i < 4; i++) {
    const angle = (i * Math.PI) / 2 + 0.22;
    parts.frame.makeRotationY(-angle).setPosition(0, deckY, 0);
    const occupied = i % 2 === 0;
    addGate(parts, m, occupied);
    if (occupied) {
      const ship = liner.clone();
      ship.rotation.y = -angle - Math.PI / 2;
      ship.scale.setScalar(mooringScale);
      ship.position.set(Math.cos(angle) * mooringRadius, linerY, Math.sin(angle) * mooringRadius);
      terminal.add(ship);
    }
  }
  terminal.add(parts.finish(track));
  const shuttle = buildOrbitalShuttle(m, track);
  return { terminal, flyingA: shuttle, flyingB: shuttle.clone() };
}
