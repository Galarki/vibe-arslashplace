import { describe, expect, it } from "vitest";
import { CHUNK_VOLUME, localIndex } from "@/shared/chunks";
import { FACES, meshChunk, PALETTE_LINEAR } from "./mesher";

const empty = () => 0;
const solid = () => 1;

function chunkWith(cells: [number, number, number, number][]) {
  const data = new Uint8Array(CHUNK_VOLUME);
  for (const [lx, ly, lz, value] of cells) data[localIndex({ lx, ly, lz })] = value;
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

describe("meshChunk", () => {
  it("produces nothing for an empty chunk", () => {
    const m = meshChunk(new Uint8Array(CHUNK_VOLUME), empty);
    expect(m.positions.length).toBe(0);
    expect(m.indices.length).toBe(0);
  });

  it("emits 6 faces for a lone voxel, positioned at its cell", () => {
    const m = meshChunk(chunkWith([[3, 4, 5, 1]]), empty);
    expect(faceCount(m)).toBe(6);
    expect(m.positions.length).toBe(6 * 4 * 3);
    const xs = m.positions.filter((_, i) => i % 3 === 0);
    expect(Math.min(...xs)).toBe(3);
    expect(Math.max(...xs)).toBe(4);
  });

  it("culls faces between touching voxels", () => {
    const m = meshChunk(chunkWith([[0, 0, 0, 1], [1, 0, 0, 1]]), empty);
    expect(faceCount(m)).toBe(10); // 12 minus the 2 shared ones
  });

  it("culls border faces using the neighbour lookup", () => {
    // Corner voxel touching three chunk borders.
    expect(faceCount(meshChunk(chunkWith([[0, 0, 0, 1]]), empty))).toBe(6);
    expect(faceCount(meshChunk(chunkWith([[0, 0, 0, 1]]), solid))).toBe(3);
  });

  it("only draws the outer shell of a full chunk", () => {
    const m = meshChunk(new Uint8Array(CHUNK_VOLUME).fill(1), empty);
    expect(faceCount(m)).toBe(6 * 16 * 16);
    expect(m.indices).toBeInstanceOf(Uint16Array); // 6144 vertices fit
  });

  it("fits the worst case (a checkerboard) in 16-bit indices", () => {
    // Every filled cell shows all 6 faces -> 2048 · 24 = 49,152 vertices.
    const data = new Uint8Array(CHUNK_VOLUME);
    for (let i = 0; i < CHUNK_VOLUME; i++) {
      const lx = i % 16, lz = Math.floor(i / 16) % 16, ly = Math.floor(i / 256);
      if ((lx + ly + lz) % 2 === 0) data[i] = 1;
    }
    const m = meshChunk(data, empty);
    expect(faceCount(m)).toBe(2048 * 6);
    expect(m.positions.length / 3).toBeLessThanOrEqual(0xffff);
    expect(Math.max(...m.indices)).toBe(m.positions.length / 3 - 1);
  });

  it("colours vertices with the palette colour times the face shade", () => {
    const m = meshChunk(chunkWith([[0, 0, 0, 5]]), empty); // colour index 4
    const [r, g, b] = PALETTE_LINEAR[4];
    const topFace = FACES.findIndex((f) => f.dir[1] === 1);
    const firstVertexOfTop = topFace * 4 * 3;
    expect(m.colors[firstVertexOfTop]).toBeCloseTo(r);
    expect(m.colors[firstVertexOfTop + 1]).toBeCloseTo(g);
    expect(m.colors[firstVertexOfTop + 2]).toBeCloseTo(b);
  });
});
