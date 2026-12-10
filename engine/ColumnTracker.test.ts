import { describe, expect, it } from "vitest";
import { columnKey, columnsInRadius } from "@/shared/chunks";
import { ColumnTracker } from "./ColumnTracker";

const keys = (cs: { cx: number; cz: number }[]) => new Set(cs.map(columnKey));

describe("ColumnTracker", () => {
  it("loads everything in range on the first update, nearest first", () => {
    const t = new ColumnTracker(1);
    const r = t.update({ cx: 0, cz: 0 });
    expect(r?.add[0]).toEqual({ cx: 0, cz: 0 });
    expect(r?.add).toHaveLength(5); // centre + 4 neighbours (radius 1 circle)
    expect(r?.remove).toEqual([]);
  });

  it("does nothing while staying in the same column", () => {
    const t = new ColumnTracker(2);
    t.update({ cx: 3, cz: 3 });
    expect(t.update({ cx: 3, cz: 3 })).toBeNull();
  });

  it("without hysteresis, adds the leading edge and drops the trailing edge", () => {
    const t = new ColumnTracker(1, 1);
    t.update({ cx: 0, cz: 0 });
    const r = t.update({ cx: 1, cz: 0 })!;
    expect(keys(r.add)).toEqual(new Set(["2,0", "1,1", "1,-1"]));
    expect(keys(r.remove)).toEqual(new Set(["-1,0", "0,1", "0,-1"]));
    expect(t.loadedCount).toBe(5);
  });

  it("keeps columns until they are past the unload radius", () => {
    const t = new ColumnTracker(1); // unload radius 2
    t.update({ cx: 0, cz: 0 });
    const r = t.update({ cx: 1, cz: 0 })!;
    expect(keys(r.add)).toEqual(new Set(["2,0", "1,1", "1,-1"]));
    expect(r.remove).toEqual([]); // all old ones are within 2 of (1,0)
    expect(t.has({ cx: -1, cz: 0 })).toBe(true);

    // Moving further drops (-1,0): its distance to (2,0) is 3 > 2.
    const r2 = t.update({ cx: 2, cz: 0 })!;
    expect(keys(r2.remove).has("-1,0")).toBe(true);
    expect(t.has({ cx: -1, cz: 0 })).toBe(false);
  });

  it("doesn't reload anything when stepping back and forth over a border", () => {
    const t = new ColumnTracker(3);
    t.update({ cx: 0, cz: 0 });
    t.update({ cx: 1, cz: 0 });
    for (let i = 0; i < 5; i++) {
      expect(t.update({ cx: 0, cz: 0 })).toEqual({ add: [], remove: [] });
      expect(t.update({ cx: 1, cz: 0 })).toEqual({ add: [], remove: [] });
    }
  });

  it("always has every column in load range loaded, and nothing past the unload range", () => {
    const t = new ColumnTracker(4, 6);
    let x = 0;
    let z = 0;
    // A wandering walk, including big jumps (teleports).
    const steps = [[1, 0], [1, 1], [0, 1], [-1, 0], [30, -12], [1, 0], [0, -1], [-200, 5], [2, 2], [1, 0]];
    for (const [dx, dz] of steps) {
      x += dx;
      z += dz;
      t.update({ cx: x, cz: z });
      for (const c of columnsInRadius({ cx: x, cz: z }, 4)) expect(t.has(c)).toBe(true);
      expect(t.loadedCount).toBeLessThanOrEqual(columnsInRadius({ cx: x, cz: z }, 6).length);
    }
  });

  it("rejects an unload radius smaller than the load radius", () => {
    expect(() => new ColumnTracker(3, 2)).toThrow(RangeError);
  });
});
