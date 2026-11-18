/**
 * Keeps one Three.js mesh per non-empty chunk in sync with the ClientWorld.
 * Meshing runs on the main thread for now; Phase 5 moves it to a Web Worker.
 */
import * as THREE from "three";
import { chunkOrigin, parseChunkKey } from "@/shared/chunks";
import type { VoxelPos } from "@/shared/coords";
import type { ClientWorld } from "./world/ClientWorld";
import { meshChunk } from "./world/mesher";

export class ChunkMeshes {
  readonly group = new THREE.Group();
  readonly #meshes = new Map<string, THREE.Mesh>();
  readonly #material = new THREE.MeshBasicMaterial({ vertexColors: true });

  constructor(
    private readonly world: ClientWorld,
    private readonly origin: VoxelPos,
  ) {}

  /** Meshes to raycast against. */
  get meshes(): THREE.Mesh[] {
    return [...this.#meshes.values()];
  }

  get count() {
    return this.#meshes.size;
  }

  /** Chunks waiting for a rebuild (a Set, so repeated changes coalesce). */
  readonly #pending = new Set<string>();

  /**
   * Rebuilds up to `budget` dirty chunks this frame; the rest wait for the
   * next one, so loading many columns at once doesn't freeze the page.
   */
  update(budget = 8): { remaining: number } {
    for (const key of this.world.takeDirty()) {
      // Most dirty keys are empty chunk slots next to loaded columns. With no
      // data and no mesh there's nothing to do, so skip them right away
      // instead of letting them eat the per-frame budget.
      if (!this.world.chunk(key) && !this.#meshes.has(key)) continue;
      this.#pending.add(key);
    }
    let done = 0;
    for (const key of this.#pending) {
      if (done++ >= budget) break;
      this.#pending.delete(key);
      this.#rebuild(key);
    }
    return { remaining: this.#pending.size };
  }

  dispose() {
    for (const key of [...this.#meshes.keys()]) this.#remove(key);
    this.#material.dispose();
  }

  #rebuild(key: string) {
    const data = this.world.chunk(key);
    if (!data) return this.#remove(key);

    const chunk = parseChunkKey(key);
    const o = chunkOrigin(chunk);
    const mesh = meshChunk(data, (lx, ly, lz) => {
      const y = o.y + ly;
      if (y < 0) return 1; // treat below-ground as solid: no bottom faces on the ground
      return this.world.cell({ x: o.x + lx, y, z: o.z + lz });
    });

    if (mesh.indices.length === 0) return this.#remove(key);

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(mesh.positions, 3));
    geometry.setAttribute("normal", new THREE.BufferAttribute(mesh.normals, 3));
    geometry.setAttribute("color", new THREE.BufferAttribute(mesh.colors, 3));
    geometry.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
    geometry.computeBoundingSphere();

    let object = this.#meshes.get(key);
    if (object) {
      object.geometry.dispose();
      object.geometry = geometry;
    } else {
      object = new THREE.Mesh(geometry, this.#material);
      object.position.set(o.x - this.origin.x, o.y - this.origin.y, o.z - this.origin.z);
      object.matrixAutoUpdate = false; // chunks never move
      object.updateMatrix();
      this.#meshes.set(key, object);
      this.group.add(object);
    }
  }

  #remove(key: string) {
    const object = this.#meshes.get(key);
    if (!object) return;
    object.geometry.dispose();
    this.group.remove(object);
    this.#meshes.delete(key);
  }
}
