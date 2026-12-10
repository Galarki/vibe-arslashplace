import { describe, expect, it } from "vitest";
import { betterFix, fixReady, GOOD_ACCURACY_M, MAX_FIX_WAIT_MS, type GpsFix } from "./sensors";

const fix = (accuracy: number, at = 0): GpsFix => ({ lonLat: { lat: 52.37, lon: 4.89 }, accuracy, at });

describe("betterFix", () => {
  it("keeps the more accurate fix", () => {
    expect(betterFix(fix(5), fix(20))).toEqual(fix(5));
    expect(betterFix(fix(20), fix(5))).toEqual(fix(5));
  });

  it("takes the first fix, and the newer one on a tie", () => {
    expect(betterFix(null, fix(30))).toEqual(fix(30));
    expect(betterFix(fix(8, 1), fix(8, 2))).toEqual(fix(8, 2));
  });
});

describe("fixReady", () => {
  it("waits while there is no fix at all", () => {
    expect(fixReady(null, 0)).toBe(false);
    expect(fixReady(null, MAX_FIX_WAIT_MS * 10)).toBe(false);
  });

  it("accepts an accurate fix right away", () => {
    expect(fixReady(fix(GOOD_ACCURACY_M), 0)).toBe(true);
    expect(fixReady(fix(3), 100)).toBe(true);
  });

  it("waits for a better fix for a while, then settles for the best one", () => {
    expect(fixReady(fix(35), 1000)).toBe(false);
    expect(fixReady(fix(35), MAX_FIX_WAIT_MS - 1)).toBe(false);
    expect(fixReady(fix(35), MAX_FIX_WAIT_MS)).toBe(true);
  });
});
