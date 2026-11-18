/**
 * SQLite-backed stores (Drizzle ORM).
 *
 * better-sqlite3 is synchronous, so each method finishes before it returns.
 * Check-then-change operations still use a single statement or a transaction,
 * so they stay correct if the store is ever made truly async.
 */
import { and, eq } from "drizzle-orm";
import { voxelToColumn, type ColumnPos } from "@/shared/chunks";
import type { VoxelPos } from "@/shared/coords";
import type { VoxelData } from "@/shared/protocol";
import { generateToken, hashToken } from "../auth/tokens";
import type { Db } from "../db/client";
import { users, voxelEvents, voxels } from "../db/schema";
import type { UserStore, WorldStore } from "./types";

type Clock = () => Date;
const systemClock: Clock = () => new Date();

export class SqliteUserStore implements UserStore {
  constructor(
    private readonly db: Db,
    private readonly now: Clock = systemClock,
  ) {}

  async findByToken(token: string) {
    const user = this.db
      .select({ id: users.id, username: users.username })
      .from(users)
      .where(eq(users.tokenHash, hashToken(token)))
      .get();
    if (!user) return null;
    this.db.update(users).set({ lastSeenAt: this.now() }).where(eq(users.id, user.id)).run();
    return user;
  }

  async claim(username: string) {
    const token = generateToken();
    const now = this.now();
    // The unique index on username_key does the "is it taken?" check atomically.
    const user = this.db
      .insert(users)
      .values({
        username,
        usernameKey: username.toLowerCase(),
        tokenHash: hashToken(token),
        createdAt: now,
        lastSeenAt: now,
      })
      .onConflictDoNothing({ target: users.usernameKey })
      .returning({ id: users.id, username: users.username })
      .get();
    return user ? { user, token } : null;
  }
}

export class SqliteWorldStore implements WorldStore {
  constructor(
    private readonly db: Db,
    private readonly now: Clock = systemClock,
  ) {}

  async place(voxel: VoxelData, userId: number) {
    const { x, y, z, color } = voxel;
    const { cx, cz } = voxelToColumn(voxel);
    const now = this.now();

    return this.db.transaction((tx) => {
      const inserted = tx
        .insert(voxels)
        .values({ x, y, z, cx, cz, color, userId, placedAt: now })
        .onConflictDoNothing()
        .run();
      if (inserted.changes === 0) return "occupied" as const;
      tx.insert(voxelEvents).values({ action: "place", x, y, z, color, userId, createdAt: now }).run();
      return "ok" as const;
    });
  }

  async remove(pos: VoxelPos, userId: number) {
    const { x, y, z } = pos;
    const now = this.now();

    return this.db.transaction((tx) => {
      const removed = tx
        .delete(voxels)
        .where(and(eq(voxels.x, x), eq(voxels.y, y), eq(voxels.z, z)))
        .returning({ color: voxels.color })
        .get();
      if (!removed) return "empty" as const;
      tx.insert(voxelEvents)
        .values({ action: "delete", x, y, z, color: removed.color, userId, createdAt: now })
        .run();
      return "ok" as const;
    });
  }

  async getColumn({ cx, cz }: ColumnPos) {
    return this.db
      .select({ x: voxels.x, y: voxels.y, z: voxels.z, color: voxels.color })
      .from(voxels)
      .where(and(eq(voxels.cx, cx), eq(voxels.cz, cz)))
      .all();
  }
}
