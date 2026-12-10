/**
 * The map's copy of the voxels in the columns it is subscribed to.
 *
 * Much simpler than the game's ClientWorld: the map only needs to redraw a
 * column's picture when something in it changes, so each column is just a
 * sparse map from cell (see columnCell) to colour. Every change returns the
 * key of the column that needs a redraw.
 */
import { columnKey, voxelToColumn } from "@/shared/chunks";
import type { VoxelPos } from "@/shared/coords";
import type { VoxelData } from "@/shared/protocol";
import { columnCell, type ColumnVoxels } from "./raster";

export class MapWorld {
  /** Column key -> (cell -> palette index). */
  #columns = new Map<string, Map<number, number>>();

  get size() {
    return this.#columns.size;
  }

  has(key: string): boolean {
    return this.#columns.has(key);
  }

  /** Stores a column snapshot, replacing whatever we had for it. */
  loadColumn(cx: number, cz: number, voxels: VoxelData[]): string {
    const cells = new Map<number, number>();
    for (const v of voxels) cells.set(columnCell(v.x, v.y, v.z), v.color);
    const key = columnKey({ cx, cz });
    this.#columns.set(key, cells);
    return key;
  }

  /** Returns the changed column's key, or null if that column isn't loaded. */
  set(v: VoxelData): string | null {
    const key = columnKey(voxelToColumn(v));
    const cells = this.#columns.get(key);
    if (!cells) return null;
    cells.set(columnCell(v.x, v.y, v.z), v.color);
    return key;
  }

  /** Returns the changed column's key, or null if that column isn't loaded. */
  remove(p: VoxelPos): string | null {
    const key = columnKey(voxelToColumn(p));
    const cells = this.#columns.get(key);
    if (!cells) return null;
    cells.delete(columnCell(p.x, p.y, p.z));
    return key;
  }

  unloadColumn(key: string) {
    this.#columns.delete(key);
  }

  /** The column's voxels packed for the rasteriser (fresh arrays, safe to transfer). */
  voxels(key: string): ColumnVoxels {
    const cells = this.#columns.get(key) ?? new Map<number, number>();
    return {
      cells: Uint16Array.from(cells.keys()),
      colors: Uint8Array.from(cells.values()),
    };
  }
}
