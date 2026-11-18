/**
 * Decides which chunk columns should be loaded around the player.
 * When the player moves into another column, it reports which columns to
 * subscribe to (newly in range) and which to drop (out of range).
 */
import { columnKey, columnsInRadius, parseColumnKey, type ColumnPos } from "@/shared/chunks";

export class ColumnTracker {
  #center: string | null = null;
  #loaded = new Set<string>();

  constructor(private readonly radius: number) {}

  get loadedCount() {
    return this.#loaded.size;
  }

  /** Returns null when the centre column hasn't changed (nothing to do). */
  update(center: ColumnPos): { add: ColumnPos[]; remove: ColumnPos[] } | null {
    const key = columnKey(center);
    if (key === this.#center) return null;
    this.#center = key;

    const wanted = columnsInRadius(center, this.radius); // nearest first
    const wantedKeys = new Set(wanted.map(columnKey));

    const add = wanted.filter((c) => !this.#loaded.has(columnKey(c)));
    const remove = [...this.#loaded].filter((k) => !wantedKeys.has(k)).map(parseColumnKey);

    this.#loaded = wantedKeys;
    return { add, remove };
  }
}
