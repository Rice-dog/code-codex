import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

export type Track = <T extends THREE.BufferGeometry>(geometry: T) => T;
export type Point = [number, number, number];
// Collect model-space pieces by finish. Only the merged buffers reach the GPU.
export class ModelParts {
  private batches = new Map<THREE.Material, THREE.BufferGeometry[]>();
  frame = new THREE.Matrix4();

  add(geometry: THREE.BufferGeometry, material: THREE.Material, at: Point = [0, 0, 0]) {
    geometry.translate(...at).applyMatrix4(this.frame);
    if (!geometry.index)
      geometry.setIndex(Array.from({ length: geometry.attributes.position.count }, (_, i) => i));
    const batch = this.batches.get(material);
    if (batch) batch.push(geometry);
    else this.batches.set(material, [geometry]);
  }

  box(material: THREE.Material, at: Point, size: Point) {
    this.add(new THREE.BoxGeometry(...size), material, at);
  }

  beam(material: THREE.Material, a: Point, b: Point, width: number, thickness: number) {
    const start = new THREE.Vector3(...a);
    const end = new THREE.Vector3(...b);
    const direction = end.clone().sub(start);
    const geometry = new THREE.BoxGeometry(direction.length(), thickness, width);
    geometry.applyQuaternion(
      new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(1, 0, 0), direction.normalize()),
    );
    const mid = start.lerp(end, 0.5);
    this.add(geometry, material, [mid.x, mid.y, mid.z]);
  }

  finish(track: Track) {
    const group = new THREE.Group();
    for (const [material, pieces] of this.batches) {
      const geometry = mergeGeometries(pieces);
      for (const piece of pieces) piece.dispose();
      if (!geometry) throw new Error("Crystal Palace model geometry could not be batched");
      group.add(new THREE.Mesh(track(geometry), material));
    }
    this.batches.clear();
    return group;
  }
}

