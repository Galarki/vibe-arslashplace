/**
 * Turns one chunk into triangle data. Pure function, no Three.js and no DOM,
 * so it is unit-tested directly and runs inside the mesher Web Worker.
 *
 * Input is a *padded* chunk: the chunk's 16³ cells plus a 1-cell border taken
 * from the neighbouring chunks (see padding.ts). The border lets the mesher
 * decide whether a face on the chunk's edge is hidden without asking anyone,
 * which is what makes it possible to run it in a worker.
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

const S = CHUNK_SIZE;

/** Edge length of a padded chunk: the chunk plus one cell on every side. */
export const PADDED_SIZE = S + 2;
export const PADDED_VOLUME = PADDED_SIZE ** 3;

/**
 * Index into a padded chunk. Local coordinates run from -1 to CHUNK_SIZE
 * (inclusive); same x-then-z-then-y layout as normal chunk data.
 */
export function paddedIndex(lx: number, ly: number, lz: number): number {
  return lx + 1 + (lz + 1) * PADDED_SIZE + (ly + 1) * PADDED_SIZE * PADDED_SIZE;
}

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

/** How far the neighbour in each face direction is, in padded-array steps. */
const FACE_OFFSETS = FACES.map(({ dir: [dx, dy, dz] }) => dx + dz * PADDED_SIZE + dy * PADDED_SIZE * PADDED_SIZE);

/** sRGB (0..1) -> linear, which is what Three.js expects for vertex colours. */
function srgbToLinear(c: number) {
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/** Palette as linear RGB triplets, computed once. */
export const PALETTE_LINEAR: [number, number, number][] = PALETTE.map(({ hex }) => {
  const n = parseInt(hex.slice(1), 16);
  return [srgbToLinear(((n >> 16) & 255) / 255), srgbToLinear(((n >> 8) & 255) / 255), srgbToLinear((n & 255) / 255)];
});

export function meshChunk(padded: Uint8Array): MeshData {
  if (padded.length !== PADDED_VOLUME) {
    throw new RangeError(`Expected a padded chunk of ${PADDED_VOLUME} cells, got ${padded.length}`);
  }

  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  for (let ly = 0; ly < S; ly++) {
    for (let lz = 0; lz < S; lz++) {
      for (let lx = 0; lx < S; lx++) {
        const i = paddedIndex(lx, ly, lz);
        const cell = padded[i];
        if (cell === 0) continue;
        const [r, g, b] = PALETTE_LINEAR[cell - 1];

        for (let f = 0; f < FACES.length; f++) {
          if (padded[i + FACE_OFFSETS[f]] !== 0) continue; // hidden by a neighbour
          const face = FACES[f];
          const [dx, dy, dz] = face.dir;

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
