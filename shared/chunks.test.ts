import { describe, expect, it } from "vitest";
import {
  CHUNK_VOLUME,
  chunkKey,
  chunkOrigin,
  columnKey,
  columnsInRadius,
  indexToLocal,
  localIndex,
  localToVoxel,
  MAX_CY,
  MIN_CY,
  parseChunkKey,
  parseColumnKey,
  voxelToChunk,
  voxelToColumn,
  voxelToLocal,
} from "./chunks";
import { CHUNK_SIZE } from "./world";

describe("voxel -> chunk", () => {
  it("handles positive coordinates and chunk boundaries", () => {
    expect(voxelToChunk({ x: 0, y: 0, z: 0 })).toEqual({ cx: 0, cy: 0, cz: 0 });
    expect(voxelToChunk({ x: 15, y: 15, z: 15 })).toEqual({ cx: 0, cy: 0, cz: 0 });
    expect(voxelToChunk({ x: 16, y: 31, z: 32 })).toEqual({ cx: 1, cy: 1, cz: 2 });
  });

  it("floors negative coordinates (not truncates)", () => {
    expect(voxelToChunk({ x: -1, y: 0, z: -16 })).toEqual({ cx: -1, cy: 0, cz: -1 });
    expect(voxelToChunk({ x: -17, y: 0, z: -15 })).toEqual({ cx: -2, cy: 0, cz: -1 });
  });

  it("gives local positions in [0, CHUNK_SIZE) even for negatives", () => {
    expect(voxelToLocal({ x: -1, y: 5, z: -16 })).toEqual({ lx: 15, ly: 5, lz: 0 });
    expect(voxelToLocal({ x: 17, y: 0, z: -17 })).toEqual({ lx: 1, ly: 0, lz: 15 });
  });

  it("never produces negative zero", () => {
    const c = voxelToChunk({ x: 0, y: 0, z: 0 });
    const l = voxelToLocal({ x: -16, y: 0, z: 0 });
    expect(Object.is(c.cx, 0) && Object.is(l.lx, 0)).toBe(true);
  });

  it("round-trips chunk + local back to the voxel", () => {
    for (const v of [
      { x: 0, y: 0, z: 0 },
      { x: -1, y: 255, z: -1 },
      { x: 544753, y: 7, z: -6867870 },
    ]) {
      expect(localToVoxel(voxelToChunk(v), voxelToLocal(v))).toEqual(v);
    }
  });

  it("matches columns with chunks", () => {
    const v = { x: -20, y: 100, z: 40 };
    const { cx, cz } = voxelToChunk(v);
    expect(voxelToColumn(v)).toEqual({ cx, cz });
  });

  it("computes chunk origins", () => {
    expect(chunkOrigin({ cx: -2, cy: 1, cz: 3 })).toEqual({ x: -32, y: 16, z: 48 });
  });

  it("spans the world height in 16 vertical chunks", () => {
    expect(MIN_CY).toBe(0);
    expect(MAX_CY).toBe(15);
  });
});

describe("flat indexing", () => {
  it("is a bijection over the whole chunk", () => {
    const seen = new Set<number>();
    for (let ly = 0; ly < CHUNK_SIZE; ly++)
      for (let lz = 0; lz < CHUNK_SIZE; lz++)
        for (let lx = 0; lx < CHUNK_SIZE; lx++) {
          const i = localIndex({ lx, ly, lz });
          expect(indexToLocal(i)).toEqual({ lx, ly, lz });
          seen.add(i);
        }
    expect(seen.size).toBe(CHUNK_VOLUME);
    expect(Math.min(...seen)).toBe(0);
    expect(Math.max(...seen)).toBe(CHUNK_VOLUME - 1);
  });
});

describe("keys", () => {
  it("round-trips chunk and column keys", () => {
    const c = { cx: -3, cy: 2, cz: 429241 };
    expect(parseChunkKey(chunkKey(c))).toEqual(c);
    const col = { cx: -3, cz: 429241 };
    expect(columnKey(col)).toBe("-3,429241");
    expect(parseColumnKey(columnKey(col))).toEqual(col);
  });

  it("rejects malformed keys", () => {
    expect(() => parseChunkKey("1,2")).toThrow();
    expect(() => parseColumnKey("1,2,3")).toThrow();
    expect(() => parseColumnKey("x,1")).toThrow();
  });
});

describe("columnsInRadius", () => {
  it("returns just the centre for radius 0", () => {
    expect(columnsInRadius({ cx: 5, cz: -5 }, 0)).toEqual([{ cx: 5, cz: -5 }]);
  });

  it("returns a circle of columns, nearest first, without duplicates", () => {
    const center = { cx: 10, cz: 10 };
    const cols = columnsInRadius(center, 2);
    // dx²+dz² <= 4 → 13 columns (not the 25 of a square).
    expect(cols).toHaveLength(13);
    expect(cols[0]).toEqual(center);
    expect(new Set(cols.map(columnKey)).size).toBe(13);
    const d2 = cols.map((c) => (c.cx - 10) ** 2 + (c.cz - 10) ** 2);
    expect(d2).toEqual([...d2].sort((a, b) => a - b));
    expect(cols).not.toContainEqual({ cx: 12, cz: 12 });
  });

  it("rejects bad radii", () => {
    expect(() => columnsInRadius({ cx: 0, cz: 0 }, -1)).toThrow(RangeError);
    expect(() => columnsInRadius({ cx: 0, cz: 0 }, 1.5)).toThrow(RangeError);
  });
});
