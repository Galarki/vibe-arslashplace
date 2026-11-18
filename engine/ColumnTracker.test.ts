import { describe, expect, it } from "vitest";
import { columnKey } from "@/shared/chunks";
import { ColumnTracker } from "./ColumnTracker";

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

  it("adds the leading edge and drops the trailing edge when moving", () => {
    const t = new ColumnTracker(1);
    t.update({ cx: 0, cz: 0 });
    const r = t.update({ cx: 1, cz: 0 })!;
    expect(new Set(r.add.map(columnKey))).toEqual(new Set(["2,0", "1,1", "1,-1"]));
    expect(new Set(r.remove.map(columnKey))).toEqual(new Set(["-1,0", "0,1", "0,-1"]));
    expect(t.loadedCount).toBe(5);
  });
});
