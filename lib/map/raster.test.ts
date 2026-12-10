import { describe, expect, it } from "vitest";
import { PALETTE } from "@/shared/palette";
import { columnCell, RASTER_SIZE, rasterColumn, shade, type ColumnVoxels } from "./raster";

/** Builds the compact column form from [x, y, z, color] tuples. */
function column(voxels: [number, number, number, number][]): ColumnVoxels {
  return {
    cells: Uint16Array.from(voxels.map(([x, y, z]) => columnCell(x, y, z))),
    colors: Uint8Array.from(voxels.map(([, , , c]) => c)),
  };
}

/** RGBA of pixel (lx, lz). */
function pixel(rgba: Uint8ClampedArray, lx: number, lz: number) {
  const i = (lx + lz * RASTER_SIZE) * 4;
  return [...rgba.slice(i, i + 4)];
}

const rgb = (color: number, y: number) =>
  [1, 3, 5].map((i) => Math.round(parseInt(PALETTE[color].hex.slice(i, i + 2), 16) * shade(y)));

describe("columnCell", () => {
  it("packs local x, local z and height into one number", () => {
    expect(columnCell(0, 0, 0)).toBe(0);
    expect(columnCell(1, 0, 0)).toBe(1);
    expect(columnCell(0, 0, 1)).toBe(16);
    expect(columnCell(0, 1, 0)).toBe(256);
    expect(columnCell(15, 255, 15)).toBe(65535);
  });

  it("uses local coordinates, also for negative world coordinates", () => {
    expect(columnCell(16 * 1000 + 3, 2, 16 * 7 + 5)).toBe(columnCell(3, 2, 5));
    expect(columnCell(-1, 0, -16)).toBe(columnCell(15, 0, 0));
  });
});

describe("rasterColumn", () => {
  it("is fully transparent for an empty column", () => {
    const rgba = rasterColumn(column([]));
    expect(rgba).toHaveLength(RASTER_SIZE * RASTER_SIZE * 4);
    expect(rgba.every((v) => v === 0)).toBe(true);
  });

  it("colours the cell of a voxel and leaves the rest transparent", () => {
    const rgba = rasterColumn(column([[3, 0, 5, 4]])); // red on the ground
    expect(pixel(rgba, 3, 5)).toEqual([...rgb(4, 0), 255]);
    expect(pixel(rgba, 5, 3)[3]).toBe(0); // x and z not swapped
    expect(pixel(rgba, 0, 0)[3]).toBe(0);
  });

  it("puts local z = 0 in the top row and z = 15 in the bottom row", () => {
    const rgba = rasterColumn(column([[0, 0, 0, 0], [0, 0, 15, 3]]));
    expect(pixel(rgba, 0, 0)).toEqual([...rgb(0, 0), 255]);
    expect(pixel(rgba, 0, 15)).toEqual([...rgb(3, 0), 255]);
    // Byte offset of the bottom-left pixel is the start of the last row.
    expect(rgba[(15 * RASTER_SIZE) * 4 + 3]).toBe(255);
  });

  it("shows the top-most voxel, whatever order the voxels come in", () => {
    const stack: [number, number, number, number][] = [[7, 0, 7, 2], [7, 12, 7, 10], [7, 4, 7, 6]];
    const expected = [...rgb(10, 12), 255];
    expect(pixel(rasterColumn(column(stack)), 7, 7)).toEqual(expected);
    expect(pixel(rasterColumn(column([...stack].reverse())), 7, 7)).toEqual(expected);
  });

  it("draws lower voxels slightly darker", () => {
    const rgba = rasterColumn(column([[0, 0, 0, 0], [1, 20, 0, 0]])); // white at y 0 and y 20
    expect(pixel(rgba, 1, 0)).toEqual([255, 255, 255, 255]);
    const ground = pixel(rgba, 0, 0);
    expect(ground[0]).toBeLessThan(255);
    expect(ground[0]).toBeGreaterThan(200);
  });
});

describe("shade", () => {
  it("rises from the ground and stops at full brightness", () => {
    expect(shade(0)).toBeCloseTo(0.85);
    expect(shade(5)).toBeGreaterThan(shade(0));
    expect(shade(10)).toBe(1);
    expect(shade(255)).toBe(1);
  });
});
