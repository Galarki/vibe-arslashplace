/**
 * Decides which chunk columns should be loaded around the player.
 * When the player moves into another column, it reports which columns to
 * subscribe to (newly in range) and which to drop (out of range).
 *
 * Hysteresis: columns load within `loadRadius` but are only dropped once they
 * are further than `unloadRadius`. Without that gap, moving back and forth
 * over a column border would unload and reload the same row every time.
 */
import { columnKey, columnsInRadius, parseColumnKey, type ColumnPos } from "@/shared/chunks";

export class ColumnTracker {
  #center: string | null = null;
  #loaded = new Set<string>();

  constructor(
    private readonly loadRadius: number,
    private readonly unloadRadius = loadRadius + 1,
  ) {
    if (unloadRadius < loadRadius) throw new RangeError("unloadRadius must be >= loadRadius");
  }

  get loadedCount() {
    return this.#loaded.size;
  }

  /** Whether a column is currently loaded (wanted). */
  has(column: ColumnPos): boolean {
    return this.#loaded.has(columnKey(column));
  }

  /** Returns null when the centre column hasn't changed (nothing to do). */
  update(center: ColumnPos): { add: ColumnPos[]; remove: ColumnPos[] } | null {
    const key = columnKey(center);
    if (key === this.#center) return null;
    this.#center = key;

    const wanted = columnsInRadius(center, this.loadRadius); // nearest first
    const add = wanted.filter((c) => !this.#loaded.has(columnKey(c)));

    const keep2 = this.unloadRadius * this.unloadRadius;
    const remove: ColumnPos[] = [];
    for (const k of this.#loaded) {
      const c = parseColumnKey(k);
      const dx = c.cx - center.cx;
      const dz = c.cz - center.cz;
      if (dx * dx + dz * dz > keep2) remove.push(c);
    }

    for (const c of remove) this.#loaded.delete(columnKey(c));
    for (const c of add) this.#loaded.add(columnKey(c));
    return { add, remove };
  }
}
