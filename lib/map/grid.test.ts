import { describe, expect, it } from "vitest";
import { columnKey, voxelToColumn, voxelToLocal } from "@/shared/chunks";
import { lonLatToMercator, lonLatToVoxel, mercatorToVoxel } from "@/shared/coords";
import { columnExtent, columnPixelRect, columnsInExtent, type Extent } from "./grid";

// Dam Square, Amsterdam.
const DAM = { lon: 4.8936, lat: 52.3731 };
const keys = (cs: { cx: number; cz: number }[]) => cs.map(columnKey).sort();

describe("columnExtent", () => {
  it("flips z: column (0, 0) lies just south of the equator line", () => {
    expect(columnExtent({ cx: 0, cz: 0 })).toEqual([0, -16, 16, 0]);
    expect(columnExtent({ cx: -1, cz: -1 })).toEqual([-16, 0, 0, 16]);
    expect(columnExtent({ cx: 2, cz: -3 })).toEqual([32, 32, 48, 48]);
  });

  it("contains exactly the voxels of its column", () => {
    const voxel = lonLatToVoxel(DAM);
    const column = voxelToColumn(voxel);
    const [minX, minY, maxX, maxY] = columnExtent(column);
    const eps = 1e-6;

    // Every point inside the extent belongs to this column...
    for (const [x, y] of [
      [minX + eps, maxY - eps],
      [maxX - eps, minY + eps],
      [(minX + maxX) / 2, (minY + maxY) / 2],
    ]) {
      expect(voxelToColumn(mercatorToVoxel({ x, y }))).toEqual(column);
    }
    // ...and just outside the edges is a neighbour.
    expect(voxelToColumn(mercatorToVoxel({ x: minX - eps, y: maxY - eps }))).toEqual({ cx: column.cx - 1, cz: column.cz });
    expect(voxelToColumn(mercatorToVoxel({ x: minX + eps, y: maxY + eps }))).toEqual({ cx: column.cx, cz: column.cz - 1 });
  });

  it("puts local z = 0 at the top (north) edge and z = 15 at the bottom", () => {
    const [minX, minY, , maxY] = columnExtent({ cx: 10, cz: 20 });
    const top = { x: minX + 0.5, y: maxY - 0.5 };
    const bottom = { x: minX + 0.5, y: minY + 0.5 };
    expect(voxelToLocal({ ...mercatorToVoxel(top), y: 0 }).lz).toBe(0);
    expect(voxelToLocal({ ...mercatorToVoxel(bottom), y: 0 }).lz).toBe(15);
  });
});

describe("columnsInExtent", () => {
  it("covers every column the extent touches", () => {
    // x from 1 to 40 -> columns 0..2; y from -1 to -20 -> z from 1 to 20 -> columns 0..1.
    const extent: Extent = [1, -20, 40, -1];
    expect(keys(columnsInExtent(extent, 100)!)).toEqual(keys([
      { cx: 0, cz: 0 }, { cx: 1, cz: 0 }, { cx: 2, cz: 0 },
      { cx: 0, cz: 1 }, { cx: 1, cz: 1 }, { cx: 2, cz: 1 },
    ]));
  });

  it("includes the column of a point in the extent (real coordinates)", () => {
    const m = lonLatToMercator(DAM);
    const extent: Extent = [m.x - 100, m.y - 80, m.x + 100, m.y + 80];
    const columns = columnsInExtent(extent, 1000)!;
    expect(keys(columns)).toContain(columnKey(voxelToColumn(lonLatToVoxel(DAM))));
  });

  it("returns the centre first", () => {
    const columns = columnsInExtent([0, -48, 48, 0], 100)!; // 3 x 3 columns
    expect(columns[0]).toEqual({ cx: 1, cz: 1 });
    expect(columns).toHaveLength(9);
  });

  it("adds a margin on every side", () => {
    expect(columnsInExtent([0, -16, 16, 0], 100, 1)).toHaveLength(9);
  });

  it("returns null above the cap, and the list at the cap", () => {
    const extent: Extent = [0, -160, 160, 0]; // 10 x 10 columns
    expect(columnsInExtent(extent, 100)).toHaveLength(100);
    expect(columnsInExtent(extent, 99)).toBeNull();
    // Zoomed out to the whole world: no huge loop, just null.
    expect(columnsInExtent([-2e7, -2e7, 2e7, 2e7], 600)).toBeNull();
  });

  it("stays inside the world", () => {
    const columns = columnsInExtent([20037500, -20037600, 20037600, -20037500], 100, 2)!;
    expect(Math.max(...columns.map((c) => c.cx))).toBe(Math.floor((Math.ceil(20037508.342789244) - 1) / 16));
    expect(Math.max(...columns.map((c) => c.cz))).toBe(Math.floor((Math.ceil(20037508.342789244) - 1) / 16));
  });
});

describe("columnPixelRect", () => {
  it("places a column inside a canvas, top-left first", () => {
    // Canvas shows x 0..64, y -64..0 at 0.5 units per pixel (128 x 128 px).
    const image: Extent = [0, -64, 64, 0];
    expect(columnPixelRect({ cx: 0, cz: 0 }, image, 0.5, 1)).toEqual({ x: 0, y: 0, width: 32, height: 32 });
    expect(columnPixelRect({ cx: 1, cz: 2 }, image, 0.5, 1)).toEqual({ x: 32, y: 64, width: 32, height: 32 });
  });

  it("scales with the pixel ratio", () => {
    expect(columnPixelRect({ cx: 1, cz: 0 }, [0, -64, 64, 0], 1, 2)).toEqual({ x: 32, y: 0, width: 32, height: 32 });
  });

  it("leaves no gaps between neighbours at odd scales", () => {
    const image: Extent = [3.3, -100, 103.3, 0.7];
    const a = columnPixelRect({ cx: 1, cz: 1 }, image, 0.37, 1.5);
    const b = columnPixelRect({ cx: 2, cz: 1 }, image, 0.37, 1.5);
    const c = columnPixelRect({ cx: 1, cz: 2 }, image, 0.37, 1.5);
    expect(a.x + a.width).toBe(b.x);
    expect(a.y + a.height).toBe(c.y);
  });
});
