/**
 * The translucent preview cube that shows where a click will place or delete,
 * like the original project's ghost mesh.
 */
import * as THREE from "three";
import type { VoxelPos } from "@/shared/coords";
import { colorHex, type ColorIndex } from "@/shared/palette";
import type { PickMode } from "./picking";

const DELETE_COLOR = 0xff3b30;

export class Ghost {
  readonly object = new THREE.Group();
  readonly #fill: THREE.Mesh<THREE.BoxGeometry, THREE.MeshBasicMaterial>;
  readonly #edges: THREE.LineSegments<THREE.EdgesGeometry, THREE.LineBasicMaterial>;

  #origin: VoxelPos;

  constructor(origin: VoxelPos) {
    this.#origin = { ...origin };
    // Slightly larger than a voxel so it doesn't z-fight with the one it covers.
    const box = new THREE.BoxGeometry(1.02, 1.02, 1.02).translate(0.5, 0.5, 0.5);
    this.#fill = new THREE.Mesh(
      box,
      new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.35, depthWrite: false }),
    );
    this.#edges = new THREE.LineSegments(new THREE.EdgesGeometry(box), new THREE.LineBasicMaterial());
    this.object.add(this.#fill, this.#edges);
    this.object.visible = false;
  }

  /** The render origin moved (see Engine.ts); positions are relative to it. */
  setOrigin(origin: VoxelPos) {
    this.#origin = { ...origin };
  }

  /** Shows the ghost at a world voxel position, or hides it with null. */
  show(pos: VoxelPos | null, mode: PickMode, color: ColorIndex) {
    if (!pos) {
      this.object.visible = false;
      return;
    }
    const hex = mode === "delete" ? DELETE_COLOR : colorHex(color);
    this.#fill.material.color.set(hex);
    this.#edges.material.color.set(mode === "delete" ? DELETE_COLOR : 0xffffff);
    // The box spans -0.01..1.01, so it's centred on the cell at its integer corner.
    this.object.position.set(pos.x - this.#origin.x, pos.y - this.#origin.y, pos.z - this.#origin.z);
    this.object.visible = true;
  }

  dispose() {
    this.#fill.geometry.dispose();
    this.#fill.material.dispose();
    this.#edges.geometry.dispose();
    this.#edges.material.dispose();
  }
}
