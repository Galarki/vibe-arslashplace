/**
 * Database schema (Drizzle ORM, SQLite).
 *
 * After changing this file, generate a migration with `npm run db:generate`
 * and commit it. Migrations run automatically when the server starts.
 */
import { index, integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const users = sqliteTable(
  "users",
  {
    id: integer().primaryKey({ autoIncrement: true }),
    /** As typed by the user, for display. */
    username: text().notNull(),
    /** Lower-cased copy that enforces case-insensitive uniqueness. */
    usernameKey: text("username_key").notNull().unique(),
    /** SHA-256 of the device token (see server/auth/tokens.ts). */
    tokenHash: text("token_hash").notNull().unique(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    lastSeenAt: integer("last_seen_at", { mode: "timestamp_ms" }).notNull(),
  },
);

/** The current state of the world: one row per filled voxel. */
export const voxels = sqliteTable(
  "voxels",
  {
    x: integer().notNull(),
    y: integer().notNull(),
    z: integer().notNull(),
    /** Chunk column, stored so a column can be loaded with one index lookup. */
    cx: integer().notNull(),
    cz: integer().notNull(),
    color: integer().notNull(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id),
    placedAt: integer("placed_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.x, t.y, t.z] }), index("voxels_column_idx").on(t.cx, t.cz)],
);

/** Append-only history of every place/delete: who did what, when. */
export const voxelEvents = sqliteTable(
  "voxel_events",
  {
    id: integer().primaryKey({ autoIncrement: true }),
    action: text({ enum: ["place", "delete"] }).notNull(),
    x: integer().notNull(),
    y: integer().notNull(),
    z: integer().notNull(),
    /** Colour placed, or the colour that was deleted. */
    color: integer().notNull(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [index("voxel_events_user_idx").on(t.userId), index("voxel_events_position_idx").on(t.x, t.y, t.z)],
);
