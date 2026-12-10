import { describe, expect, it } from "vitest";
import { lonLatToVoxel } from "@/shared/coords";
import { parseSpawn } from "@/engine/spawn";
import { formatAt, mapUrl, playUrl } from "./links";

const DAM = { lat: 52.3731, lon: 4.8936 };

describe("links", () => {
  it("writes lat first, with 5 decimals", () => {
    expect(formatAt({ lat: 52.373123456, lon: -4.89 })).toBe("52.37312,-4.89000");
    expect(playUrl(DAM)).toBe("/?at=52.37310,4.89360");
    expect(mapUrl(DAM)).toBe("/map?at=52.37310,4.89360");
  });

  it("is read back by the game's ?at= parser to (almost) the same voxel", () => {
    const at = { lat: 52.3731234, lon: 4.8936789 };
    const parsed = parseSpawn(new URL(playUrl(at), "http://x").searchParams.get("at"))!;
    const a = lonLatToVoxel(at);
    const b = lonLatToVoxel(parsed);
    // 5 decimals of a degree is at most ~1.8 voxels here.
    expect(Math.abs(a.x - b.x)).toBeLessThanOrEqual(2);
    expect(Math.abs(a.z - b.z)).toBeLessThanOrEqual(2);
  });
});
