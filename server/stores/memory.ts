/**
 * In-memory stores. Everything is lost on restart. Used until Phase 3 adds
 * SQLite, and kept afterwards for fast unit tests.
 */
import { columnKey, voxelToColumn, type ColumnPos } from "@/shared/chunks";
import { parseVoxelKey, voxelKey, type VoxelPos } from "@/shared/coords";
import type { ColorIndex } from "@/shared/palette";
import type { PublicUser, VoxelData } from "@/shared/protocol";
import { generateToken, hashToken } from "../auth/tokens";
import type { UserStore, WorldStore } from "./types";

export class MemoryUserStore implements UserStore {
  #nextId = 1;
  #byTokenHash = new Map<string, PublicUser>();
  #takenNames = new Set<string>(); // lower-cased

  async findByToken(token: string) {
    return this.#byTokenHash.get(hashToken(token)) ?? null;
  }

  async claim(username: string) {
    const lower = username.toLowerCase();
    if (this.#takenNames.has(lower)) return null;
    this.#takenNames.add(lower);

    const user: PublicUser = { id: this.#nextId++, username };
    const token = generateToken();
    this.#byTokenHash.set(hashToken(token), user);
    return { user, token };
  }
}

export class MemoryWorldStore implements WorldStore {
  /** columnKey -> (voxelKey -> colour). Grouped by column so getColumn is cheap. */
  #columns = new Map<string, Map<string, ColorIndex>>();

  #column(pos: VoxelPos, create: true): Map<string, ColorIndex>;
  #column(pos: VoxelPos, create: false): Map<string, ColorIndex> | undefined;
  #column(pos: VoxelPos, create: boolean) {
    const key = columnKey(voxelToColumn(pos));
    let column = this.#columns.get(key);
    if (!column && create) {
      column = new Map();
      this.#columns.set(key, column);
    }
    return column;
  }

  // userId is accepted to match WorldStore; the memory store doesn't record history.
  async place(voxel: VoxelData, _userId: number) {
    const column = this.#column(voxel, true);
    const key = voxelKey(voxel);
    if (column.has(key)) return "occupied" as const;
    column.set(key, voxel.color);
    return "ok" as const;
  }

  async remove(pos: VoxelPos, _userId: number) {
    const column = this.#column(pos, false);
    if (!column?.delete(voxelKey(pos))) return "empty" as const;
    if (column.size === 0) this.#columns.delete(columnKey(voxelToColumn(pos)));
    return "ok" as const;
  }

  async getColumn(pos: ColumnPos) {
    const column = this.#columns.get(columnKey(pos));
    if (!column) return [];
    return [...column].map(([key, color]) => ({ ...parseVoxelKey(key), color }));
  }
}
