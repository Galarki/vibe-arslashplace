/**
 * Builds the padded chunk the mesher needs: the chunk's own cells plus a
 * 1-cell border copied from the 6 face-touching neighbour chunks.
 *
 * Only the 6 faces of the border are filled; the 12 edges and 8 corners stay
 * 0 because face culling never looks diagonally.
 *
 * Below the ground (y < 0) counts as solid, so no bottom faces are drawn on
 * voxels resting on the ground. Above the world's top counts as empty.
 */
import { chunkKey, localIndex, MAX_CY, MIN_CY, type ChunkPos } from "@/shared/chunks";
import { CHUNK_SIZE } from "@/shared/world";
import { PADDED_VOLUME, paddedIndex } from "./mesher";

const S = CHUNK_SIZE;
const LAST = S - 1;
const SOLID = 1;

export type ChunkLookup = (key: string) => Uint8Array | undefined;

export function padChunk(pos: ChunkPos, getChunk: ChunkLookup): Uint8Array {
  const padded = new Uint8Array(PADDED_VOLUME);
  const { cx, cy, cz } = pos;

  // The chunk itself: copy one 16-cell x-row at a time.
  const own = getChunk(chunkKey(pos));
  if (own) {
    for (let ly = 0; ly < S; ly++) {
      for (let lz = 0; lz < S; lz++) {
        const from = localIndex({ lx: 0, ly, lz });
        padded.set(own.subarray(from, from + S), paddedIndex(0, ly, lz));
      }
    }
  }

  // West/east neighbours (x): their touching column of cells.
  const west = getChunk(chunkKey({ cx: cx - 1, cy, cz }));
  const east = getChunk(chunkKey({ cx: cx + 1, cy, cz }));
  // North/south neighbours (z).
  const north = getChunk(chunkKey({ cx, cy, cz: cz - 1 }));
  const south = getChunk(chunkKey({ cx, cy, cz: cz + 1 }));
  // Below/above (y). The chunk below the lowest layer is the solid ground.
  const below = cy > MIN_CY ? getChunk(chunkKey({ cx, cy: cy - 1, cz })) : undefined;
  const above = cy < MAX_CY ? getChunk(chunkKey({ cx, cy: cy + 1, cz })) : undefined;
  const onGround = cy === MIN_CY;

  for (let a = 0; a < S; a++) {
    for (let b = 0; b < S; b++) {
      // a/b are the two coordinates along the face, named per face below.
      if (west) padded[paddedIndex(-1, a, b)] = west[localIndex({ lx: LAST, ly: a, lz: b })];
      if (east) padded[paddedIndex(S, a, b)] = east[localIndex({ lx: 0, ly: a, lz: b })];
      if (north) padded[paddedIndex(b, a, -1)] = north[localIndex({ lx: b, ly: a, lz: LAST })];
      if (south) padded[paddedIndex(b, a, S)] = south[localIndex({ lx: b, ly: a, lz: 0 })];
      if (onGround) padded[paddedIndex(b, -1, a)] = SOLID;
      else if (below) padded[paddedIndex(b, -1, a)] = below[localIndex({ lx: b, ly: LAST, lz: a })];
      if (above) padded[paddedIndex(b, S, a)] = above[localIndex({ lx: b, ly: 0, lz: a })];
    }
  }

  return padded;
}
