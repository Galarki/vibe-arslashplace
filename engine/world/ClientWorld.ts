/**
 * The client's copy of the voxels it has loaded, stored per chunk.
 *
 * Each chunk is a Uint8Array of CHUNK_VOLUME cells: 0 = empty, otherwise
 * colour index + 1. It also tracks which chunks changed ("dirty") so the
 * renderer only rebuilds meshes that need it.
 */
import {
  chunkKey,
  CHUNK_VOLUME,
  localIndex,
  MAX_CY,
  MIN_CY,
  voxelToChunk,
  voxelToLocal,
  type ChunkPos,
} from "@/shared/chunks";
import type { VoxelPos } from "@/shared/coords";
import type { ColorIndex } from "@/shared/palette";
import type { VoxelData } from "@/shared/protocol";
import { CHUNK_SIZE } from "@/shared/world";

export const EMPTY = 0;

export class ClientWorld {
  #chunks = new Map<string, Uint8Array>();
  #dirty = new Set<string>();

  /** Chunk data by key, or undefined if not loaded / empty. */
  chunk(key: string): Uint8Array | undefined {
    return this.#chunks.get(key);
  }

  get chunkCount() {
    return this.#chunks.size;
  }

  /** Raw cell value at a world voxel position (0 = empty or not loaded). */
  cell(pos: VoxelPos): number {
    const data = this.#chunks.get(chunkKey(voxelToChunk(pos)));
    return data ? data[localIndex(voxelToLocal(pos))] : EMPTY;
  }

  color(pos: VoxelPos): ColorIndex | null {
    const cell = this.cell(pos);
    return cell === EMPTY ? null : cell - 1;
  }

  set(voxel: VoxelData) {
    this.#write(voxel, voxel.color + 1);
  }

  remove(pos: VoxelPos) {
    this.#write(pos, EMPTY);
  }

  /** Replaces everything in a column with a server snapshot. */
  loadColumn(cx: number, cz: number, voxels: VoxelData[]) {
    this.#clearColumn(cx, cz);
    for (const v of voxels) {
      const key = chunkKey(voxelToChunk(v));
      let data = this.#chunks.get(key);
      if (!data) {
        data = new Uint8Array(CHUNK_VOLUME);
        this.#chunks.set(key, data);
      }
      data[localIndex(voxelToLocal(v))] = v.color + 1;
    }
    this.#markColumnDirty(cx, cz);
  }

  unloadColumn(cx: number, cz: number) {
    this.#clearColumn(cx, cz);
    this.#markColumnDirty(cx, cz);
  }

  /** Returns and clears the set of chunk keys whose mesh must be rebuilt. */
  takeDirty(): string[] {
    const keys = [...this.#dirty];
    this.#dirty.clear();
    return keys;
  }

  // --- internals ----------------------------------------------------------------

  #write(pos: VoxelPos, value: number) {
    const c = voxelToChunk(pos);
    const key = chunkKey(c);
    let data = this.#chunks.get(key);
    if (!data) {
      if (value === EMPTY) return;
      data = new Uint8Array(CHUNK_VOLUME);
      this.#chunks.set(key, data);
    }
    const l = voxelToLocal(pos);
    data[localIndex(l)] = value;
    if (value === EMPTY && data.every((v) => v === EMPTY)) this.#chunks.delete(key);

    this.#dirty.add(key);
    // A voxel on a chunk edge changes which faces the neighbour must draw.
    const last = CHUNK_SIZE - 1;
    if (l.lx === 0) this.#dirty.add(chunkKey({ ...c, cx: c.cx - 1 }));
    if (l.lx === last) this.#dirty.add(chunkKey({ ...c, cx: c.cx + 1 }));
    if (l.ly === 0 && c.cy > MIN_CY) this.#dirty.add(chunkKey({ ...c, cy: c.cy - 1 }));
    if (l.ly === last && c.cy < MAX_CY) this.#dirty.add(chunkKey({ ...c, cy: c.cy + 1 }));
    if (l.lz === 0) this.#dirty.add(chunkKey({ ...c, cz: c.cz - 1 }));
    if (l.lz === last) this.#dirty.add(chunkKey({ ...c, cz: c.cz + 1 }));
  }

  #clearColumn(cx: number, cz: number) {
    for (let cy = MIN_CY; cy <= MAX_CY; cy++) this.#chunks.delete(chunkKey({ cx, cy, cz }));
  }

  /** The column's chunks and the touching chunks of its 4 neighbours. */
  #markColumnDirty(cx: number, cz: number) {
    for (let cy = MIN_CY; cy <= MAX_CY; cy++) {
      for (const c of [
        { cx, cy, cz },
        { cx: cx - 1, cy, cz },
        { cx: cx + 1, cy, cz },
        { cx, cy, cz: cz - 1 },
        { cx, cy, cz: cz + 1 },
      ] satisfies ChunkPos[]) {
        this.#dirty.add(chunkKey(c));
      }
    }
  }
}
