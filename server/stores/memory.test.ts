import { describe, expect, it } from "vitest";
import { MemoryUserStore, MemoryWorldStore } from "./memory";

describe("MemoryUserStore", () => {
  it("claims a username and finds the user by token", async () => {
    const store = new MemoryUserStore();
    const claimed = await store.claim("Dilano");
    expect(claimed?.user).toEqual({ id: 1, username: "Dilano" });
    expect(claimed?.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await store.findByToken(claimed!.token)).toEqual(claimed!.user);
  });

  it("rejects taken usernames case-insensitively", async () => {
    const store = new MemoryUserStore();
    await store.claim("Dilano");
    expect(await store.claim("dilano")).toBeNull();
    expect(await store.claim("DILANO")).toBeNull();
  });

  it("returns null for unknown tokens", async () => {
    const store = new MemoryUserStore();
    await store.claim("someone");
    expect(await store.findByToken("x".repeat(43))).toBeNull();
  });
});

describe("MemoryWorldStore", () => {
  it("places, rejects occupied, and removes", async () => {
    const world = new MemoryWorldStore();
    expect(await world.place({ x: 1, y: 0, z: 1, color: 4 }, 1)).toBe("ok");
    expect(await world.place({ x: 1, y: 0, z: 1, color: 5 }, 2)).toBe("occupied");
    expect(await world.remove({ x: 1, y: 0, z: 1 }, 1)).toBe("ok");
    expect(await world.remove({ x: 1, y: 0, z: 1 }, 1)).toBe("empty");
  });

  it("returns only the voxels in the requested column", async () => {
    const world = new MemoryWorldStore();
    await world.place({ x: 0, y: 0, z: 0, color: 1 }, 1);
    await world.place({ x: 15, y: 200, z: 15, color: 2 }, 1); // same column (0,0)
    await world.place({ x: 16, y: 0, z: 0, color: 3 }, 1); // column (1,0)
    await world.place({ x: -1, y: 0, z: 0, color: 4 }, 1); // column (-1,0)

    const col = await world.getColumn({ cx: 0, cz: 0 });
    expect(col).toHaveLength(2);
    expect(col).toContainEqual({ x: 0, y: 0, z: 0, color: 1 });
    expect(col).toContainEqual({ x: 15, y: 200, z: 15, color: 2 });
    expect(await world.getColumn({ cx: -1, cz: 0 })).toEqual([{ x: -1, y: 0, z: 0, color: 4 }]);
    expect(await world.getColumn({ cx: 9, cz: 9 })).toEqual([]);
  });
});
