import { describe, expect, it } from "vitest";
import { MapWorld } from "./MapWorld";
import { columnCell, RASTER_SIZE, rasterColumn } from "./raster";

/** Alpha of pixel (lx, lz) after rasterising a column. */
const alpha = (world: MapWorld, key: string, lx: number, lz: number) =>
  rasterColumn(world.voxels(key))[(lx + lz * RASTER_SIZE) * 4 + 3];

describe("MapWorld", () => {
  it("loads a column snapshot and packs it for the rasteriser", () => {
    const w = new MapWorld();
    const key = w.loadColumn(2, -1, [
      { x: 33, y: 0, z: -16, color: 4 },
      { x: 34, y: 3, z: -15, color: 7 },
    ]);
    expect(key).toBe("2,-1");
    const { cells, colors } = w.voxels(key);
    expect([...cells]).toEqual([columnCell(33, 0, -16), columnCell(34, 3, -15)]);
    expect([...colors]).toEqual([4, 7]);
  });

  it("applies place and delete events to loaded columns", () => {
    const w = new MapWorld();
    w.loadColumn(0, 0, []);
    expect(w.set({ x: 5, y: 0, z: 6, color: 1 })).toBe("0,0");
    expect(alpha(w, "0,0", 5, 6)).toBe(255);
    expect(w.remove({ x: 5, y: 0, z: 6 })).toBe("0,0");
    expect(alpha(w, "0,0", 5, 6)).toBe(0);
  });

  it("ignores events for columns it doesn't have", () => {
    const w = new MapWorld();
    expect(w.set({ x: 100, y: 0, z: 100, color: 1 })).toBeNull();
    expect(w.remove({ x: 100, y: 0, z: 100 })).toBeNull();
    expect(w.size).toBe(0);
  });

  it("replaces a column on a new snapshot and forgets it on unload", () => {
    const w = new MapWorld();
    w.loadColumn(0, 0, [{ x: 1, y: 0, z: 1, color: 2 }]);
    w.loadColumn(0, 0, [{ x: 2, y: 0, z: 2, color: 3 }]);
    expect(w.voxels("0,0").cells).toHaveLength(1);
    w.unloadColumn("0,0");
    expect(w.has("0,0")).toBe(false);
    expect(w.voxels("0,0").cells).toHaveLength(0);
  });
});
