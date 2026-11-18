/**
 * Turns one chunk into triangle data. Pure function, no Three.js, so it can be
 * unit-tested and moved into a Web Worker (Phase 5).
 *
 * Face culling: a face is only emitted when the neighbouring cell is empty, so
 * a solid 16³ block has 6·16² faces instead of 6·16³.
 *
 * Lighting is baked into vertex colours (top bright, sides darker, bottom
 * darkest). Cheap, and it reads well for voxels without real lights.
 */
import { CHUNK_SIZE } from "@/shared/world";
import { PALETTE } from "@/shared/palette";

export interface MeshData {
  /** xyz per vertex, relative to the chunk's minimum corner (0..CHUNK_SIZE). */
  positions: Float32Array;
  normals: Float32Array;
  /** Linear RGB per vertex. */
  colors: Float32Array;
  indices: Uint16Array;
}

/**
 * Cell lookup for positions just outside the chunk (one of lx/ly/lz is -1 or
 * CHUNK_SIZE). Return 0 for empty. Used to cull faces at chunk borders.
 */
export type NeighbourLookup = (lx: number, ly: number, lz: number) => number;

interface Face {
  dir: [number, number, number];
  /** Four corners, counter-clockwise when seen from outside. */
  corners: [number, number, number][];
  shade: number;
}

export const FACES: Face[] = [
  { dir: [1, 0, 0], corners: [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]], shade: 0.8 },
  { dir: [-1, 0, 0], corners: [[0, 0, 1], [0, 1, 1], [0, 1, 0], [0, 0, 0]], shade: 0.8 },
  { dir: [0, 1, 0], corners: [[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]], shade: 1.0 },
  { dir: [0, -1, 0], corners: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]], shade: 0.5 },
  { dir: [0, 0, 1], corners: [[1, 0, 1], [1, 1, 1], [0, 1, 1], [0, 0, 1]], shade: 0.65 },
  { dir: [0, 0, -1], corners: [[0, 0, 0], [0, 1, 0], [1, 1, 0], [1, 0, 0]], shade: 0.65 },
];

/** sRGB (0..1) -> linear, which is what Three.js expects for vertex colours. */
function srgbToLinear(c: number) {
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/** Palette as linear RGB triplets, computed once. */
export const PALETTE_LINEAR: [number, number, number][] = PALETTE.map(({ hex }) => {
  const n = parseInt(hex.slice(1), 16);
  return [srgbToLinear(((n >> 16) & 255) / 255), srgbToLinear(((n >> 8) & 255) / 255), srgbToLinear((n & 255) / 255)];
});

const S = CHUNK_SIZE;

export function meshChunk(data: Uint8Array, neighbour: NeighbourLookup): MeshData {
  const cellAt = (lx: number, ly: number, lz: number) =>
    lx >= 0 && lx < S && ly >= 0 && ly < S && lz >= 0 && lz < S
      ? data[lx + lz * S + ly * S * S]
      : neighbour(lx, ly, lz);

  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  for (let ly = 0; ly < S; ly++) {
    for (let lz = 0; lz < S; lz++) {
      for (let lx = 0; lx < S; lx++) {
        const cell = data[lx + lz * S + ly * S * S];
        if (cell === 0) continue;
        const [r, g, b] = PALETTE_LINEAR[cell - 1];

        for (const face of FACES) {
          const [dx, dy, dz] = face.dir;
          if (cellAt(lx + dx, ly + dy, lz + dz) !== 0) continue; // hidden

          const base = positions.length / 3;
          for (const [cx, cy, cz] of face.corners) {
            positions.push(lx + cx, ly + cy, lz + cz);
            normals.push(dx, dy, dz);
            colors.push(r * face.shade, g * face.shade, b * face.shade);
          }
          indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
        }
      }
    }
  }

  // The worst case (a 3D checkerboard) is 2048 voxels · 6 faces · 4 vertices =
  // 49,152 vertices, so 16-bit indices are always enough for a 16³ chunk.
  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    colors: new Float32Array(colors),
    indices: new Uint16Array(indices),
  };
}
