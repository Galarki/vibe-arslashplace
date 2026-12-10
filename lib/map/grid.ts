/**
 * Where chunk columns are on the 2D map.
 *
 * The map uses Web Mercator (EPSG:3857), and so does our world grid: one
 * voxel is one Mercator unit (see shared/coords.ts). The only catch is the
 * second axis. Mercator Y points north, but voxel Z points south
 * (`voxelZ = floor(-mercY)`), so a column's top edge on the map (largest Y)
 * is its *smallest* Z.
 *
 * Column (cx, cz) covers:
 *   mercX in [cx·16, cx·16 + 16)
 *   mercY in (-(cz·16 + 16), -cz·16]
 *
 * Plain math, no OpenLayers, so it can be unit tested.
 */
import type { ColumnPos } from "@/shared/chunks";
import { CHUNK_SIZE, MAX_XZ, MIN_XZ } from "@/shared/world";

/** [minX, minY, maxX, maxY] in Mercator units, the same layout OpenLayers uses. */
export type Extent = [number, number, number, number];

/** Smallest and largest column index that exists (the edge of the world). */
const MIN_C = Math.floor(MIN_XZ / CHUNK_SIZE);
const MAX_C = Math.floor(MAX_XZ / CHUNK_SIZE);

/** + 0 turns -0 into 0, so results compare equal in tests and keys. */
const n = (value: number) => value + 0;

/** The area a column covers on the map. */
export function columnExtent({ cx, cz }: ColumnPos): Extent {
  return [n(cx * CHUNK_SIZE), n(-(cz + 1) * CHUNK_SIZE), n((cx + 1) * CHUNK_SIZE), n(-cz * CHUNK_SIZE)];
}

/**
 * The columns that overlap an extent, plus `margin` extra columns on every
 * side (so a small pan doesn't have to wait for the edge to load), nearest
 * to the centre first.
 *
 * Returns null when that would be more than `maxColumns`: the caller is
 * zoomed out too far to load voxels.
 */
export function columnsInExtent([minX, minY, maxX, maxY]: Extent, maxColumns: number, margin = 0): ColumnPos[] | null {
  const clamp = (c: number) => Math.max(MIN_C, Math.min(MAX_C, c));
  // The far edges use ceil - 1, so an edge lying exactly on a column border
  // doesn't pull in the (invisible) column on the other side.
  const minCx = clamp(Math.floor(minX / CHUNK_SIZE) - margin);
  const maxCx = clamp(Math.max(minCx, Math.ceil(maxX / CHUNK_SIZE) - 1 + margin));
  // The y-flip: the top of the extent (maxY) is the smallest z.
  const minCz = clamp(Math.floor(-maxY / CHUNK_SIZE) - margin);
  const maxCz = clamp(Math.max(minCz, Math.ceil(-minY / CHUNK_SIZE) - 1 + margin));

  const count = (maxCx - minCx + 1) * (maxCz - minCz + 1);
  if (count > maxColumns) return null;

  const midX = (minCx + maxCx) / 2;
  const midZ = (minCz + maxCz) / 2;
  const result: { pos: ColumnPos; d2: number }[] = [];
  for (let cx = minCx; cx <= maxCx; cx++) {
    for (let cz = minCz; cz <= maxCz; cz++) {
      result.push({ pos: { cx, cz }, d2: (cx - midX) ** 2 + (cz - midZ) ** 2 });
    }
  }
  return result.sort((a, b) => a.d2 - b.d2).map((r) => r.pos);
}

/**
 * Where to draw a column inside a canvas that shows `imageExtent` at
 * `resolution` Mercator units per CSS pixel. Edges are rounded to whole
 * pixels so neighbouring columns meet without gaps or overlaps.
 */
export function columnPixelRect(
  column: ColumnPos,
  imageExtent: Extent,
  resolution: number,
  pixelRatio: number,
): { x: number; y: number; width: number; height: number } {
  const [minX, minY, maxX, maxY] = columnExtent(column);
  const scale = pixelRatio / resolution;
  // Canvas y grows downwards, so it is measured from the extent's top (maxY).
  const left = Math.round((minX - imageExtent[0]) * scale);
  const right = Math.round((maxX - imageExtent[0]) * scale);
  const top = Math.round((imageExtent[3] - maxY) * scale);
  const bottom = Math.round((imageExtent[3] - minY) * scale);
  return { x: left, y: top, width: right - left, height: bottom - top };
}
