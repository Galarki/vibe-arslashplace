/**
 * Remembers which chunk columns the map is subscribed to, and works out what
 * changes when the view moves: which columns are new (subscribe) and which
 * have gone out of view (unsubscribe).
 *
 * It plays the same role as engine/ColumnTracker.ts in the 3D game, but the
 * wanted set comes from the visible map area instead of a radius around the
 * camera.
 */
import { columnKey, parseColumnKey, type ColumnPos } from "@/shared/chunks";

export class ViewColumns {
  #wanted = new Set<string>();

  get size() {
    return this.#wanted.size;
  }

  /** Whether a column is currently wanted (its messages should be used). */
  has(column: ColumnPos): boolean {
    return this.#wanted.has(columnKey(column));
  }

  /**
   * Replaces the wanted columns. `null` means "none" (zoomed out too far).
   * Returns what to subscribe to and what to drop; both empty if nothing changed.
   */
  update(wanted: ColumnPos[] | null): { add: ColumnPos[]; remove: ColumnPos[] } {
    const next = new Set((wanted ?? []).map(columnKey));
    const add = [...next].filter((k) => !this.#wanted.has(k)).map(parseColumnKey);
    const remove = [...this.#wanted].filter((k) => !next.has(k)).map(parseColumnKey);
    this.#wanted = next;
    return { add, remove };
  }
}
