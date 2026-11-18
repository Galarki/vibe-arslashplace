/**
 * Storage interfaces used by the game server.
 *
 * The game logic only talks to these interfaces, so the in-memory version
 * (Phase 2) can be swapped for SQLite (Phase 3) without changing it.
 * Methods are async so a networked database (e.g. Postgres) would fit too.
 *
 * Operations that check and then change state (claim, place, remove) are a
 * single method each, so the store can make them atomic.
 */
import type { ColumnPos } from "@/shared/chunks";
import type { VoxelPos } from "@/shared/coords";
import type { PublicUser, VoxelData } from "@/shared/protocol";

export interface UserStore {
  /** The user owning this (plain) token, or null if unknown. */
  findByToken(token: string): Promise<PublicUser | null>;

  /**
   * Claims a username (case-insensitive unique). Returns the new user and its
   * plain token (to send to the client once), or null if the name is taken.
   */
  claim(username: string): Promise<{ user: PublicUser; token: string } | null>;
}

export interface WorldStore {
  /** Places a voxel. "occupied" if something is already there. */
  place(voxel: VoxelData, userId: number): Promise<"ok" | "occupied">;

  /** Removes a voxel. "empty" if nothing is there. */
  remove(pos: VoxelPos, userId: number): Promise<"ok" | "empty">;

  /** All voxels in a chunk column. */
  getColumn(column: ColumnPos): Promise<VoxelData[]>;
}
