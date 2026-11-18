import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { openDatabase, type Db } from "../db/client";
import { users as usersTable, voxelEvents } from "../db/schema";
import { describeStoreContract } from "./contract";
import { SqliteUserStore, SqliteWorldStore } from "./sqlite";

const open: { close: () => void }[] = [];
afterEach(() => open.splice(0).forEach((db) => db.close()));

function memoryDb(): Db {
  const handle = openDatabase(":memory:");
  open.push(handle);
  return handle.db;
}

describeStoreContract("sqlite", () => {
  const db = memoryDb();
  return { users: new SqliteUserStore(db), world: new SqliteWorldStore(db) };
});

describe("sqlite specifics", () => {
  it("records every place and delete in the event log", async () => {
    const db = memoryDb();
    let time = 1_000;
    const clock = () => new Date(time++);
    const users = new SqliteUserStore(db, clock);
    const world = new SqliteWorldStore(db, clock);
    const { user } = (await users.claim("alice"))!;

    await world.place({ x: 1, y: 2, z: 3, color: 9 }, user.id);
    await world.place({ x: 1, y: 2, z: 3, color: 1 }, user.id); // occupied: no event
    await world.remove({ x: 1, y: 2, z: 3 }, user.id);
    await world.remove({ x: 1, y: 2, z: 3 }, user.id); // empty: no event

    const events = db.select().from(voxelEvents).all();
    expect(events.map(({ action, color, userId }) => ({ action, color, userId }))).toEqual([
      { action: "place", color: 9, userId: user.id },
      { action: "delete", color: 9, userId: user.id }, // remembers what was deleted
    ]);
    expect(events[0].createdAt).toBeInstanceOf(Date);
  });

  it("updates last_seen_at when a token is used", async () => {
    const db = memoryDb();
    let time = 1_000;
    const users = new SqliteUserStore(db, () => new Date(time));
    const { token } = (await users.claim("alice"))!;
    time = 5_000;
    await users.findByToken(token);
    const row = db.select().from(usersTable).get()!;
    expect(row.createdAt.getTime()).toBe(1_000);
    expect(row.lastSeenAt.getTime()).toBe(5_000);
  });

  it("stores only a hash of the token", async () => {
    const db = memoryDb();
    const { token } = (await new SqliteUserStore(db).claim("alice"))!;
    const row = db.select().from(usersTable).get()!;
    expect(row.tokenHash).not.toContain(token);
    expect(row.tokenHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("keeps data across reopening a database file", async () => {
    const dir = mkdtempSync(join(tmpdir(), "arslashplace-"));
    try {
      const path = join(dir, "nested", "world.db"); // also checks the folder is created
      const first = openDatabase(path);
      const { user, token } = (await new SqliteUserStore(first.db).claim("alice"))!;
      await new SqliteWorldStore(first.db).place({ x: 5, y: 0, z: 5, color: 3 }, user.id);
      first.close();

      const second = openDatabase(path); // runs migrations again: must be a no-op
      open.push(second);
      expect(await new SqliteUserStore(second.db).findByToken(token)).toEqual(user);
      expect(await new SqliteWorldStore(second.db).getColumn({ cx: 0, cz: 0 })).toEqual([
        { x: 5, y: 0, z: 5, color: 3 },
      ]);
      second.close();
      open.pop();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("enforces foreign keys", async () => {
    const db = memoryDb();
    await expect(new SqliteWorldStore(db).place({ x: 0, y: 0, z: 0, color: 0 }, 999)).rejects.toThrow(/FOREIGN KEY/);
  });
});
