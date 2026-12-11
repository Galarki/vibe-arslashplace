import { describe, expect, it } from "vitest";
import { columnKey } from "@/shared/chunks";
import { ViewColumns } from "./ViewColumns";

const keys = (cs: { cx: number; cz: number }[]) => cs.map(columnKey).sort();
const row = (cz: number, from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => ({ cx: from + i, cz }));

describe("ViewColumns", () => {
  it("subscribes to everything on the first update, in the given order", () => {
    const v = new ViewColumns();
    const r = v.update([{ cx: 1, cz: 1 }, { cx: 0, cz: 1 }, { cx: 2, cz: 1 }]);
    expect(r.add).toEqual([{ cx: 1, cz: 1 }, { cx: 0, cz: 1 }, { cx: 2, cz: 1 }]);
    expect(r.remove).toEqual([]);
    expect(v.size).toBe(3);
  });

  it("adds the new edge and drops the old edge when the view pans", () => {
    const v = new ViewColumns();
    v.update(row(0, 0, 4));
    const r = v.update(row(0, 2, 6));
    expect(keys(r.add)).toEqual(["5,0", "6,0"]);
    expect(keys(r.remove)).toEqual(["0,0", "1,0"]);
    expect(v.has({ cx: 0, cz: 0 })).toBe(false);
    expect(v.has({ cx: 6, cz: 0 })).toBe(true);
  });

  it("changes nothing when the view stays the same", () => {
    const v = new ViewColumns();
    v.update(row(3, 0, 9));
    expect(v.update(row(3, 0, 9))).toEqual({ add: [], remove: [] });
  });

  it("drops everything when zoomed out too far (null)", () => {
    const v = new ViewColumns();
    v.update(row(0, 0, 2));
    const r = v.update(null);
    expect(r.add).toEqual([]);
    expect(keys(r.remove)).toEqual(["0,0", "1,0", "2,0"]);
    expect(v.size).toBe(0);
    // Zooming back in subscribes again.
    expect(v.update(row(0, 0, 2)).add).toHaveLength(3);
  });

  it("ignores duplicates in the wanted list", () => {
    const v = new ViewColumns();
    expect(v.update([{ cx: 1, cz: 1 }, { cx: 1, cz: 1 }]).add).toEqual([{ cx: 1, cz: 1 }]);
  });
});
