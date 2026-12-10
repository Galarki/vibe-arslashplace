import { describe, expect, it } from "vitest";
import { FACES, meshChunk, PADDED_SIZE, PADDED_VOLUME, paddedIndex, PALETTE_LINEAR } from "./mesher";

const S = PADDED_SIZE - 2;

/** A padded chunk with the given cells set; coordinates may be -1..16 (border). */
function paddedWith(cells: [number, number, number, number][]) {
  const data = new Uint8Array(PADDED_VOLUME);
  for (const [lx, ly, lz, value] of cells) data[paddedIndex(lx, ly, lz)] = value;
  return data;
}

/** Fills the inside of the chunk (not the border). */
function fillInside(data: Uint8Array, value: (lx: number, ly: number, lz: number) => number) {
  for (let ly = 0; ly < S; ly++)
    for (let lz = 0; lz < S; lz++) for (let lx = 0; lx < S; lx++) data[paddedIndex(lx, ly, lz)] = value(lx, ly, lz);
  return data;
}

const faceCount = (m: ReturnType<typeof meshChunk>) => m.indices.length / 6;

describe("FACES table", () => {
  it("winds every face counter-clockwise around its normal", () => {
    for (const { dir, corners } of FACES) {
      const [v0, v1, v2] = corners;
      const a = v1.map((n, i) => n - v0[i]);
      const b = v2.map((n, i) => n - v0[i]);
      const cross = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]].map(
        (n) => n + 0, // -0 -> 0
      );
      expect(cross).toEqual(dir);
    }
  });
});

describe("paddedIndex", () => {
  it("maps -1..16 on every axis onto 0..PADDED_VOLUME-1 without overlap", () => {
    const seen = new Set<number>();
    for (let y = -1; y <= S; y++)
      for (let z = -1; z <= S; z++) for (let x = -1; x <= S; x++) seen.add(paddedIndex(x, y, z));
    expect(seen.size).toBe(PADDED_VOLUME);
    expect(Math.min(...seen)).toBe(0);
    expect(Math.max(...seen)).toBe(PADDED_VOLUME - 1);
  });
});

describe("meshChunk", () => {
  it("rejects input of the wrong size", () => {
    expect(() => meshChunk(new Uint8Array(16 ** 3))).toThrow(RangeError);
  });

  it("produces nothing for an empty chunk", () => {
    const m = meshChunk(new Uint8Array(PADDED_VOLUME));
    expect(m.positions.length).toBe(0);
    expect(m.indices.length).toBe(0);
  });

  it("ignores filled border cells (they belong to neighbours)", () => {
    expect(faceCount(meshChunk(paddedWith([[-1, 3, 3, 1], [16, 3, 3, 1], [3, 16, 3, 1]])))).toBe(0);
  });

  it("emits 6 faces for a lone voxel, positioned at its cell", () => {
    const m = meshChunk(paddedWith([[3, 4, 5, 1]]));
    expect(faceCount(m)).toBe(6);
    expect(m.positions.length).toBe(6 * 4 * 3);
    const xs = m.positions.filter((_, i) => i % 3 === 0);
    const ys = m.positions.filter((_, i) => i % 3 === 1);
    const zs = m.positions.filter((_, i) => i % 3 === 2);
    expect([Math.min(...xs), Math.max(...xs)]).toEqual([3, 4]);
    expect([Math.min(...ys), Math.max(...ys)]).toEqual([4, 5]);
    expect([Math.min(...zs), Math.max(...zs)]).toEqual([5, 6]);
  });

  it("culls faces between touching voxels", () => {
    const m = meshChunk(paddedWith([[0, 0, 0, 1], [1, 0, 0, 1]]));
    expect(faceCount(m)).toBe(10); // 12 minus the 2 shared ones
  });

  it("culls border faces using the padding", () => {
    // Corner voxel touching three chunk borders.
    expect(faceCount(meshChunk(paddedWith([[0, 0, 0, 1]])))).toBe(6);
    expect(faceCount(meshChunk(paddedWith([[0, 0, 0, 1], [-1, 0, 0, 1], [0, -1, 0, 1], [0, 0, -1, 1]])))).toBe(3);
    // Opposite corner, high-side borders.
    expect(faceCount(meshChunk(paddedWith([[15, 15, 15, 1], [16, 15, 15, 1], [15, 16, 15, 1], [15, 15, 16, 1]])))).toBe(3);
  });

  it("only draws the outer shell of a full chunk", () => {
    const m = meshChunk(fillInside(new Uint8Array(PADDED_VOLUME), () => 1));
    expect(faceCount(m)).toBe(6 * 16 * 16);
    expect(m.indices).toBeInstanceOf(Uint16Array); // 6144 vertices fit
  });

  it("fits the worst case (a checkerboard) in 16-bit indices", () => {
    // Every filled cell shows all 6 faces -> 2048 · 24 = 49,152 vertices.
    const data = fillInside(new Uint8Array(PADDED_VOLUME), (x, y, z) => ((x + y + z) % 2 === 0 ? 1 : 0));
    const m = meshChunk(data);
    expect(faceCount(m)).toBe(2048 * 6);
    expect(m.positions.length / 3).toBeLessThanOrEqual(0xffff);
    expect(Math.max(...m.indices)).toBe(m.positions.length / 3 - 1);
  });

  it("colours vertices with the palette colour times the face shade", () => {
    const m = meshChunk(paddedWith([[0, 0, 0, 5]])); // colour index 4
    const [r, g, b] = PALETTE_LINEAR[4];
    const topFace = FACES.findIndex((f) => f.dir[1] === 1);
    const firstVertexOfTop = topFace * 4 * 3;
    expect(m.colors[firstVertexOfTop]).toBeCloseTo(r);
    expect(m.colors[firstVertexOfTop + 1]).toBeCloseTo(g);
    expect(m.colors[firstVertexOfTop + 2]).toBeCloseTo(b);
  });
});
