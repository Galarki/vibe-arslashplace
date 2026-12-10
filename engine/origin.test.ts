import { describe, expect, it } from "vitest";
import { rebaseShift } from "./origin";

describe("rebaseShift", () => {
  it("does nothing while the target is within the threshold", () => {
    expect(rebaseShift({ x: 0, z: 0 }, 256)).toBeNull();
    expect(rebaseShift({ x: 256, z: -256 }, 256)).toBeNull();
    expect(rebaseShift({ x: -100.5, z: 200.9 }, 256)).toBeNull();
  });

  it("shifts by whole voxels once either axis is past the threshold", () => {
    expect(rebaseShift({ x: 300.7, z: 10.2 }, 256)).toEqual({ x: 300, z: 10 });
    expect(rebaseShift({ x: 5.5, z: -257.25 }, 256)).toEqual({ x: 5, z: -258 });
  });

  it("leaves the target inside voxel (0,0) after shifting", () => {
    for (const t of [{ x: 1000.3, z: -999.99 }, { x: -12345.5, z: 0.5 }, { x: 257, z: 257 }]) {
      const s = rebaseShift(t, 256)!;
      const after = { x: t.x - s.x, z: t.z - s.z };
      expect(after.x).toBeGreaterThanOrEqual(0);
      expect(after.x).toBeLessThan(1);
      expect(after.z).toBeGreaterThanOrEqual(0);
      expect(after.z).toBeLessThan(1);
      expect(Number.isInteger(s.x) && Number.isInteger(s.z)).toBe(true);
    }
  });

  it("never returns negative zero", () => {
    const s = rebaseShift({ x: 0.5, z: 300 }, 256)!;
    expect(Object.is(s.x, -0)).toBe(false);
  });
});
