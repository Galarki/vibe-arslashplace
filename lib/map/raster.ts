/**
 * Turns the voxels of one chunk column into a tiny top-down picture for the
 * map: a 16×16 RGBA image, one pixel per (x, z) cell, coloured with the
 * palette colour of the top-most voxel in that cell. Empty cells stay
 * transparent so the street map shows through.
 *
 * Lower voxels are drawn slightly darker than higher ones, which gives a
 * hint of height (a tower stands out from a floor of the same colour).
 *
 * Pure data in, pixels out (no DOM), so it runs in the minimap worker, on the
 * main thread as a fallback, and in tests.
 */
import { PALETTE } from "@/shared/palette";
import { CHUNK_SIZE } from "@/shared/world";

/** Width and height of a column image, in pixels (one per voxel). */
export const RASTER_SIZE = CHUNK_SIZE;

/**
 * A column's voxels in a compact form that is cheap to send to a worker:
 * `cells[i]` is the position of voxel i inside the column (see columnCell)
 * and `colors[i]` its palette index.
 */
export interface ColumnVoxels {
  cells: Uint16Array;
  colors: Uint8Array;
}

/**
 * Position of a voxel inside its column as one number:
 * lx + lz·16 + y·256 (x fastest, then z, then height, like shared/chunks.ts).
 * With y in 0…255 it always fits in 16 bits.
 */
export function columnCell(x: number, y: number, z: number): number {
  const lx = ((x % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
  const lz = ((z % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
  return lx + lz * CHUNK_SIZE + y * CHUNK_SIZE * CHUNK_SIZE;
}

/** Brightness of the ground layer (y = 0); each layer up adds SHADE_STEP. */
const SHADE_GROUND = 0.85;
const SHADE_STEP = 0.015;

/** How bright a top voxel at height y is drawn (0.85 at the ground, 1 from y = 10 up). */
export function shade(y: number): number {
  return Math.min(1, SHADE_GROUND + y * SHADE_STEP);
}

/** Palette colours as [r, g, b], parsed once. */
const PALETTE_RGB = PALETTE.map(({ hex }) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)));
/** Shown for a colour index the palette doesn't have (should never happen). */
const UNKNOWN_RGB = [255, 0, 255];

/**
 * Rasterises one column. Pixel (lx, lz) of the image is the voxel cell
 * (lx, lz): row 0 is the column's north edge, like the map.
 */
export function rasterColumn({ cells, colors }: ColumnVoxels): Uint8ClampedArray {
  const area = RASTER_SIZE * RASTER_SIZE;

  // Pass 1: the top-most voxel of every cell (-1 = empty).
  const topY = new Int16Array(area).fill(-1);
  const topColor = new Uint8Array(area);
  for (let i = 0; i < cells.length; i++) {
    const xz = cells[i] % area; // lx + lz·16
    const y = Math.floor(cells[i] / area);
    if (y > topY[xz]) {
      topY[xz] = y;
      topColor[xz] = colors[i];
    }
  }

  // Pass 2: write RGBA pixels. Untouched pixels stay 0 (transparent).
  const rgba = new Uint8ClampedArray(area * 4);
  for (let xz = 0; xz < area; xz++) {
    if (topY[xz] < 0) continue;
    const [r, g, b] = PALETTE_RGB[topColor[xz]] ?? UNKNOWN_RGB;
    const s = shade(topY[xz]);
    rgba[xz * 4] = r * s;
    rgba[xz * 4 + 1] = g * s;
    rgba[xz * 4 + 2] = b * s;
    rgba[xz * 4 + 3] = 255;
  }
  return rgba;
}
