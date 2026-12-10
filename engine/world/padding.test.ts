import { describe, expect, it } from "vitest";
import { chunkKey, CHUNK_VOLUME, localIndex, MAX_CY, MIN_CY, type ChunkPos } from "@/shared/chunks";
import { meshChunk, PADDED_SIZE, paddedIndex } from "./mesher";
import { padChunk } from "./padding";

const S = PADDED_SIZE - 2;

/** A tiny world: chunk key -> data, with helpers to set single cells. */
function world() {
  const chunks = new Map<string, Uint8Array>();
  return {
    get: (key: string) => chunks.get(key),
    set(chunk: ChunkPos, lx: number, ly: number, lz: number, value: number) {
      const key = chunkKey(chunk);
      if (!chunks.has(key)) chunks.set(key, new Uint8Array(CHUNK_VOLUME));
      chunks.get(key)![localIndex({ lx, ly, lz })] = value;
    },
  };
}

const C = { cx: 5, cy: 3, cz: -7 };

describe("padChunk", () => {
  it("copies the chunk's own cells into the inside", () => {
    const w = world();
    w.set(C, 0, 0, 0, 2);
    w.set(C, 15, 15, 15, 3);
    w.set(C, 4, 9, 12, 7);
    const p = padChunk(C, w.get);
    expect(p[paddedIndex(0, 0, 0)]).toBe(2);
    expect(p[paddedIndex(15, 15, 15)]).toBe(3);
    expect(p[paddedIndex(4, 9, 12)]).toBe(7);
    expect(p.reduce((n, v) => n + (v ? 1 : 0), 0)).toBe(3);
  });

  it("copies the touching layer of each of the 6 neighbours", () => {
    const w = world();
    w.set({ ...C, cx: C.cx - 1 }, 15, 1, 2, 11); // west, its east edge
    w.set({ ...C, cx: C.cx + 1 }, 0, 3, 4, 12); // east, its west edge
    w.set({ ...C, cz: C.cz - 1 }, 5, 6, 15, 13); // north, its south edge
    w.set({ ...C, cz: C.cz + 1 }, 7, 8, 0, 14); // south, its north edge
    w.set({ ...C, cy: C.cy - 1 }, 9, 15, 10, 15); // below, its top
    w.set({ ...C, cy: C.cy + 1 }, 11, 0, 12, 16); // above, its bottom
    // Cells *not* on the touching layer must be ignored.
    w.set({ ...C, cx: C.cx - 1 }, 14, 1, 2, 99);
    w.set({ ...C, cy: C.cy + 1 }, 11, 1, 12, 99);

    const p = padChunk(C, w.get);
    expect(p[paddedIndex(-1, 1, 2)]).toBe(11);
    expect(p[paddedIndex(S, 3, 4)]).toBe(12);
    expect(p[paddedIndex(5, 6, -1)]).toBe(13);
    expect(p[paddedIndex(7, 8, S)]).toBe(14);
    expect(p[paddedIndex(9, -1, 10)]).toBe(15);
    expect(p[paddedIndex(11, S, 12)]).toBe(16);
    expect(p.includes(99)).toBe(false);
    expect(p.reduce((n, v) => n + (v ? 1 : 0), 0)).toBe(6);
  });

  it("treats below the ground as solid", () => {
    const ground = { cx: 0, cy: MIN_CY, cz: 0 };
    const p = padChunk(ground, () => undefined);
    for (let lz = 0; lz < S; lz++) for (let lx = 0; lx < S; lx++) expect(p[paddedIndex(lx, -1, lz)]).toBe(1);
  });

  it("treats above the top of the world as empty", () => {
    const top = { cx: 0, cy: MAX_CY, cz: 0 };
    const w = world();
    w.set({ ...top, cy: MAX_CY + 1 }, 0, 0, 0, 5); // shouldn't exist, and must not be read
    const p = padChunk(top, w.get);
    expect(p[paddedIndex(0, S, 0)]).toBe(0);
  });

  it("gives the same faces as meshing the whole world: no faces between chunks", () => {
    // Two voxels side by side across a chunk border; both sides hide the shared face.
    const w = world();
    const a = { cx: 0, cy: 0, cz: 0 };
    const b = { cx: 1, cy: 0, cz: 0 };
    w.set(a, 15, 0, 0, 1);
    w.set(b, 0, 0, 0, 1);
    const faces = (c: ChunkPos) => meshChunk(padChunk(c, w.get)).indices.length / 6;
    // Each voxel: 6 faces - bottom (ground) - the shared one = 4.
    expect(faces(a)).toBe(4);
    expect(faces(b)).toBe(4);
  });
});
