import { describe, expect, it } from "vitest";
import { chunkKey } from "@/shared/chunks";
import { ClientWorld } from "./ClientWorld";

describe("ClientWorld", () => {
  it("sets, reads and removes voxels", () => {
    const w = new ClientWorld();
    w.set({ x: -1, y: 5, z: 20, color: 3 });
    expect(w.color({ x: -1, y: 5, z: 20 })).toBe(3);
    expect(w.color({ x: 0, y: 5, z: 20 })).toBeNull();
    w.remove({ x: -1, y: 5, z: 20 });
    expect(w.color({ x: -1, y: 5, z: 20 })).toBeNull();
  });

  it("drops chunks that become empty", () => {
    const w = new ClientWorld();
    w.set({ x: 0, y: 0, z: 0, color: 0 });
    expect(w.chunkCount).toBe(1);
    w.remove({ x: 0, y: 0, z: 0 });
    expect(w.chunkCount).toBe(0);
  });

  it("marks only the chunk for interior changes", () => {
    const w = new ClientWorld();
    w.set({ x: 5, y: 5, z: 5, color: 0 });
    expect(w.takeDirty()).toEqual([chunkKey({ cx: 0, cy: 0, cz: 0 })]);
    expect(w.takeDirty()).toEqual([]);
  });

  it("also marks neighbours for changes on chunk edges", () => {
    const w = new ClientWorld();
    w.set({ x: 16, y: 15, z: 31, color: 0 }); // chunk (1,0,1), local (0,15,15)
    expect(new Set(w.takeDirty())).toEqual(
      new Set(["1,0,1", "0,0,1", "1,1,1", "1,0,2"]),
    );
  });

  it("doesn't mark chunks below the world floor", () => {
    const w = new ClientWorld();
    w.set({ x: 5, y: 0, z: 5, color: 0 });
    expect(w.takeDirty()).toEqual(["0,0,0"]);
  });

  it("loads and replaces a column snapshot", () => {
    const w = new ClientWorld();
    w.set({ x: 1, y: 1, z: 1, color: 1 });
    w.loadColumn(0, 0, [
      { x: 2, y: 0, z: 2, color: 7 },
      { x: 2, y: 100, z: 2, color: 8 },
    ]);
    expect(w.color({ x: 1, y: 1, z: 1 })).toBeNull(); // replaced
    expect(w.color({ x: 2, y: 0, z: 2 })).toBe(7);
    expect(w.color({ x: 2, y: 100, z: 2 })).toBe(8);
    expect(w.chunkCount).toBe(2);
    const dirty = w.takeDirty();
    expect(dirty).toContain("0,6,0");
    expect(dirty).toContain("1,0,0"); // neighbour column
  });

  it("unloads a column", () => {
    const w = new ClientWorld();
    w.loadColumn(3, 3, [{ x: 48, y: 0, z: 48, color: 0 }]);
    w.unloadColumn(3, 3);
    expect(w.chunkCount).toBe(0);
  });
});
