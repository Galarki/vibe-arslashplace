/**
 * Keeps one Three.js mesh per non-empty chunk in sync with the ClientWorld.
 *
 * Flow per chunk:  dirty in ClientWorld -> #pending -> padded + sent to a
 * mesher worker (#inFlight) -> result queued (#done) -> turned into a mesh.
 *
 * Each chunk has at most one job in flight. If it changes meanwhile it stays
 * in #pending and is meshed again once the result is in. Every job gets a
 * ticket number; a result is only used if its ticket is still the chunk's
 * current one, so results for chunks that were removed in the meantime (or
 * after a dispose) are dropped.
 */
import * as THREE from "three";
import { chunkOrigin, parseChunkKey } from "@/shared/chunks";
import type { VoxelPos } from "@/shared/coords";
import type { Mesher } from "./world/MeshWorkers";
import type { ClientWorld } from "./world/ClientWorld";
import type { MeshData } from "./world/mesher";
import { padChunk } from "./world/padding";

/** Finished meshes turned into GPU geometry per frame (keeps frames even). */
const UPLOADS_PER_FRAME = 24;

export class ChunkMeshes {
  readonly group = new THREE.Group();
  readonly #meshes = new Map<string, THREE.Mesh>();
  readonly #material = new THREE.MeshBasicMaterial({ vertexColors: true });

  /** Chunks waiting to be meshed (a Set, so repeated changes coalesce). */
  readonly #pending = new Set<string>();
  /** Chunk key -> ticket of its newest job still being meshed. */
  readonly #inFlight = new Map<string, number>();
  /** Results back from the mesher, applied in update(). */
  #done: { key: string; ticket: number; mesh: MeshData }[] = [];
  #nextTicket = 1;
  #origin: VoxelPos;
  #meshList: THREE.Mesh[] | null = [];
  #disposed = false;

  constructor(
    private readonly world: ClientWorld,
    private readonly mesher: Mesher,
    origin: VoxelPos,
  ) {
    this.#origin = { ...origin };
  }

  /** Meshes to raycast against (cached until the set of meshes changes). */
  get meshes(): THREE.Mesh[] {
    return (this.#meshList ??= [...this.#meshes.values()]);
  }

  get count() {
    return this.#meshes.size;
  }

  /** Chunks not yet up to date on screen: waiting, being meshed or about to upload. */
  get backlog() {
    return this.#pending.size + this.#inFlight.size;
  }

  /** Moves every mesh after the render origin changed (see Engine.ts). */
  setOrigin(origin: VoxelPos) {
    this.#origin = { ...origin };
    for (const [key, mesh] of this.#meshes) this.#place(key, mesh);
  }

  /** Call once per frame. */
  update() {
    for (const key of this.world.takeDirty()) {
      // Most dirty keys are empty chunk slots next to loaded columns. With no
      // data and no mesh there's nothing to do, so skip them right away.
      if (!this.world.chunk(key) && !this.#meshes.has(key) && !this.#inFlight.has(key)) continue;
      this.#pending.add(key);
    }

    // Turn finished results into meshes first (a limited number per frame),
    // so chunks that changed while being meshed can be sent off again below.
    const ready = this.#done.splice(0, UPLOADS_PER_FRAME);
    for (const { key, ticket, mesh } of ready) {
      if (this.#inFlight.get(key) !== ticket) continue; // chunk was removed meanwhile
      this.#inFlight.delete(key);
      this.#apply(key, mesh);
    }

    // Hand out work while the mesher has room; the rest waits in #pending.
    for (const key of this.#pending) {
      if (!this.world.chunk(key)) {
        // Chunk became empty or was unloaded: no worker needed, drop it now.
        this.#pending.delete(key);
        this.#inFlight.delete(key); // a result still on its way is now stale
        this.#remove(key);
        continue;
      }
      // One job per chunk at a time: if it's already being meshed, it waits
      // for that result and gets meshed again afterwards.
      if (this.#inFlight.has(key)) continue;
      if (this.mesher.busy >= this.mesher.capacity) break;
      this.#pending.delete(key);
      this.#start(key);
    }
  }

  dispose() {
    this.#disposed = true;
    for (const key of [...this.#meshes.keys()]) this.#remove(key);
    this.#material.dispose();
  }

  // --- internals ----------------------------------------------------------------

  #start(key: string) {
    const ticket = this.#nextTicket++;
    this.#inFlight.set(key, ticket);
    const padded = padChunk(parseChunkKey(key), (k) => this.world.chunk(k));
    this.mesher.mesh(padded).then(
      (mesh) => {
        if (!this.#disposed) this.#done.push({ key, ticket, mesh });
      },
      (err) => {
        if (this.#disposed) return;
        console.error(`Meshing chunk ${key} failed`, err);
        if (this.#inFlight.get(key) === ticket) this.#inFlight.delete(key);
      },
    );
  }

  #apply(key: string, mesh: MeshData) {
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
      object.matrixAutoUpdate = false; // chunks only move when the origin does
      this.#place(key, object);
      this.#meshes.set(key, object);
      this.group.add(object);
      this.#meshList = null;
    }
  }

  /** Positions a chunk mesh relative to the render origin. */
  #place(key: string, object: THREE.Mesh) {
    const o = chunkOrigin(parseChunkKey(key));
    object.position.set(o.x - this.#origin.x, o.y - this.#origin.y, o.z - this.#origin.z);
    object.updateMatrix();
  }

  #remove(key: string) {
    const object = this.#meshes.get(key);
    if (!object) return;
    object.geometry.dispose();
    this.group.remove(object);
    this.#meshes.delete(key);
    this.#meshList = null;
  }
}
