import { describe, expect, it } from "vitest";
import { colorHex, DEFAULT_COLOR, isValidColor, PALETTE, PALETTE_SIZE } from "./palette";

describe("palette", () => {
  it("has 16 unique, well-formed colours", () => {
    expect(PALETTE_SIZE).toBe(16);
    const hexes = PALETTE.map((c) => c.hex);
    expect(new Set(hexes).size).toBe(hexes.length);
    for (const hex of hexes) expect(hex).toMatch(/^#[0-9a-f]{6}$/);
  });

  it("validates colour indices", () => {
    expect(isValidColor(0)).toBe(true);
    expect(isValidColor(15)).toBe(true);
    expect(isValidColor(16)).toBe(false);
    expect(isValidColor(-1)).toBe(false);
    expect(isValidColor(1.5)).toBe(false);
    expect(isValidColor("3")).toBe(false);
    expect(isValidColor(null)).toBe(false);
  });

  it("looks up hex values and rejects bad indices", () => {
    expect(colorHex(DEFAULT_COLOR)).toBe("#e53935");
    expect(() => colorHex(99)).toThrow(RangeError);
  });
});
