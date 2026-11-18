/**
 * Chunk math.
 *
 * The world is split into CHUNK_SIZE³ chunks. The client builds one mesh per
 * chunk. Subscriptions use whole chunk *columns* (every chunk stacked at one
 * cx,cz), because the world is only 16 chunks tall and most of them are
 * empty: "send me the column" is simpler and cheaper than asking for 16
 * mostly-empty chunks one by one.
 */
import type { VoxelPos } from "./coords";
import { CHUNK_SIZE, MAX_Y, MIN_Y } from "./world";

export interface ChunkPos {
  cx: number;
  cy: number;
  cz: number;
}

export interface ColumnPos {
  cx: number;
  cz: number;
}

/** Voxel position inside a chunk, each axis in [0, CHUNK_SIZE). */
export interface LocalPos {
  lx: number;
  ly: number;
  lz: number;
}

export const MIN_CY = Math.floor(MIN_Y / CHUNK_SIZE);
export const MAX_CY = Math.floor(MAX_Y / CHUNK_SIZE);

/** Number of voxels in one chunk. */
export const CHUNK_VOLUME = CHUNK_SIZE ** 3;

const floorDiv = (n: number) => Math.floor(n / CHUNK_SIZE) + 0; // + 0 drops -0
const mod = (n: number) => (((n % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE) + 0;

// --- Voxel <-> chunk ----------------------------------------------------------

export function voxelToChunk({ x, y, z }: VoxelPos): ChunkPos {
  return { cx: floorDiv(x), cy: floorDiv(y), cz: floorDiv(z) };
}

export function voxelToColumn({ x, z }: Pick<VoxelPos, "x" | "z">): ColumnPos {
  return { cx: floorDiv(x), cz: floorDiv(z) };
}

export function voxelToLocal({ x, y, z }: VoxelPos): LocalPos {
  return { lx: mod(x), ly: mod(y), lz: mod(z) };
}

/** World voxel position of a chunk's minimum corner. */
export function chunkOrigin({ cx, cy, cz }: ChunkPos): VoxelPos {
  return { x: cx * CHUNK_SIZE, y: cy * CHUNK_SIZE, z: cz * CHUNK_SIZE };
}

export function localToVoxel(chunk: ChunkPos, { lx, ly, lz }: LocalPos): VoxelPos {
  const o = chunkOrigin(chunk);
  return { x: o.x + lx, y: o.y + ly, z: o.z + lz };
}

// --- Flat array indexing ------------------------------------------------------
// Chunk data is stored as a flat Uint8Array of CHUNK_VOLUME entries
// (0 = empty, colour index + 1 = filled). Layout is x fastest, then z, then y.

export function localIndex({ lx, ly, lz }: LocalPos): number {
  return lx + lz * CHUNK_SIZE + ly * CHUNK_SIZE * CHUNK_SIZE;
}

export function indexToLocal(index: number): LocalPos {
  return {
    lx: index % CHUNK_SIZE,
    lz: Math.floor(index / CHUNK_SIZE) % CHUNK_SIZE,
    ly: Math.floor(index / (CHUNK_SIZE * CHUNK_SIZE)),
  };
}

// --- Keys ---------------------------------------------------------------------

export function chunkKey({ cx, cy, cz }: ChunkPos): string {
  return `${cx},${cy},${cz}`;
}

export function parseChunkKey(key: string): ChunkPos {
  const parts = key.split(",").map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isInteger(n))) {
    throw new Error(`Invalid chunk key: "${key}"`);
  }
  const [cx, cy, cz] = parts;
  return { cx, cy, cz };
}

export function columnKey({ cx, cz }: ColumnPos): string {
  return `${cx},${cz}`;
}

export function parseColumnKey(key: string): ColumnPos {
  const parts = key.split(",").map(Number);
  if (parts.length !== 2 || parts.some((n) => !Number.isInteger(n))) {
    throw new Error(`Invalid column key: "${key}"`);
  }
  const [cx, cz] = parts;
  return { cx, cz };
}

// --- Neighbourhoods -------------------------------------------------------------

/**
 * All columns within `radius` columns of `center` (a circle, not a square),
 * sorted nearest-first so the client loads what's closest before the rest.
 */
export function columnsInRadius(center: ColumnPos, radius: number): ColumnPos[] {
  if (!Number.isInteger(radius) || radius < 0) throw new RangeError(`Invalid radius: ${radius}`);
  const result: { pos: ColumnPos; d2: number }[] = [];
  const r2 = radius * radius;
  for (let dx = -radius; dx <= radius; dx++) {
    for (let dz = -radius; dz <= radius; dz++) {
      const d2 = dx * dx + dz * dz;
      if (d2 <= r2) result.push({ pos: { cx: center.cx + dx, cz: center.cz + dz }, d2 });
    }
  }
  return result.sort((a, b) => a.d2 - b.d2).map((r) => r.pos);
}
