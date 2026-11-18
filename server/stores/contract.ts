/**
 * Behaviour every UserStore/WorldStore must have. Each implementation's test
 * file calls `describeStoreContract`, so memory and SQLite can't drift apart.
 */
import { describe, expect, it } from "vitest";
import type { UserStore, WorldStore } from "./types";

export interface StoreFixture {
  users: UserStore;
  world: WorldStore;
}

export function describeStoreContract(name: string, create: () => StoreFixture) {
  describe(`${name}: UserStore contract`, () => {
    it("claims a username and finds the user by token", async () => {
      const { users } = create();
      const claimed = await users.claim("Dilano");
      expect(claimed?.user).toEqual({ id: expect.any(Number), username: "Dilano" });
      expect(claimed?.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(await users.findByToken(claimed!.token)).toEqual(claimed!.user);
    });

    it("rejects taken usernames case-insensitively", async () => {
      const { users } = create();
      await users.claim("Dilano");
      expect(await users.claim("dilano")).toBeNull();
      expect(await users.claim("DILANO")).toBeNull();
    });

    it("gives different users different ids and tokens", async () => {
      const { users } = create();
      const a = await users.claim("alice");
      const b = await users.claim("bob");
      expect(a!.user.id).not.toBe(b!.user.id);
      expect(a!.token).not.toBe(b!.token);
      expect(await users.findByToken(b!.token)).toEqual(b!.user);
    });

    it("returns null for unknown tokens", async () => {
      const { users } = create();
      await users.claim("someone");
      expect(await users.findByToken("x".repeat(43))).toBeNull();
    });
  });

  describe(`${name}: WorldStore contract`, () => {
    async function withUser() {
      const fixture = create();
      const claimed = await fixture.users.claim("builder");
      return { ...fixture, userId: claimed!.user.id };
    }

    it("places, rejects occupied, and removes", async () => {
      const { world, userId } = await withUser();
      expect(await world.place({ x: 1, y: 0, z: 1, color: 4 }, userId)).toBe("ok");
      expect(await world.place({ x: 1, y: 0, z: 1, color: 5 }, userId)).toBe("occupied");
      expect(await world.getColumn({ cx: 0, cz: 0 })).toEqual([{ x: 1, y: 0, z: 1, color: 4 }]);
      expect(await world.remove({ x: 1, y: 0, z: 1 }, userId)).toBe("ok");
      expect(await world.remove({ x: 1, y: 0, z: 1 }, userId)).toBe("empty");
      expect(await world.getColumn({ cx: 0, cz: 0 })).toEqual([]);
    });

    it("returns only the voxels in the requested column", async () => {
      const { world, userId } = await withUser();
      await world.place({ x: 0, y: 0, z: 0, color: 1 }, userId);
      await world.place({ x: 15, y: 200, z: 15, color: 2 }, userId); // same column (0,0)
      await world.place({ x: 16, y: 0, z: 0, color: 3 }, userId); // column (1,0)
      await world.place({ x: -1, y: 0, z: 0, color: 4 }, userId); // column (-1,0)

      const col = await world.getColumn({ cx: 0, cz: 0 });
      expect(col).toHaveLength(2);
      expect(col).toContainEqual({ x: 0, y: 0, z: 0, color: 1 });
      expect(col).toContainEqual({ x: 15, y: 200, z: 15, color: 2 });
      expect(await world.getColumn({ cx: -1, cz: 0 })).toEqual([{ x: -1, y: 0, z: 0, color: 4 }]);
      expect(await world.getColumn({ cx: 9, cz: 9 })).toEqual([]);
    });

    it("handles far-away real-world coordinates", async () => {
      const { world, userId } = await withUser();
      const dam = { x: 544753, y: 3, z: -6867870, color: 7 };
      await world.place(dam, userId);
      expect(await world.getColumn({ cx: Math.floor(dam.x / 16), cz: Math.floor(dam.z / 16) })).toEqual([dam]);
    });
  });
}
