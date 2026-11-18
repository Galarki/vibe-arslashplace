import { describe, expect, it } from "vitest";
import {
  isValidVoxelPos,
  lonLatToMercator,
  lonLatToVoxel,
  mercatorToLonLat,
  mercatorToVoxel,
  metresPerVoxel,
  parseVoxelKey,
  voxelKey,
  voxelToLonLat,
  voxelToMercator,
} from "./coords";
import { MAX_LATITUDE, MAX_XZ, MAX_Y, MERCATOR_EXTENT, MIN_XZ } from "./world";

// Dam Square, Amsterdam.
const DAM = { lon: 4.8936, lat: 52.3731 };

describe("lonLat <-> mercator", () => {
  it("maps the origin and the antimeridian", () => {
    const o = lonLatToMercator({ lon: 0, lat: 0 });
    expect(o.x).toBe(0);
    expect(o.y).toBeCloseTo(0, 6);
    expect(lonLatToMercator({ lon: 180, lat: 0 }).x).toBeCloseTo(MERCATOR_EXTENT, 3);
    expect(lonLatToMercator({ lon: -180, lat: 0 }).x).toBeCloseTo(-MERCATOR_EXTENT, 3);
  });

  it("matches standard EPSG:3857 reference values", () => {
    // 1° of longitude at the equator, and the northing of latitude 45°.
    expect(lonLatToMercator({ lon: 1, lat: 0 }).x).toBeCloseTo(111319.49079327357, 6);
    expect(lonLatToMercator({ lon: 0, lat: 45 }).y).toBeCloseTo(5621521.486192066, 6);
  });

  it("clamps latitude to the Mercator cut-off", () => {
    const top = lonLatToMercator({ lon: 0, lat: MAX_LATITUDE });
    expect(top.y).toBeCloseTo(MERCATOR_EXTENT, 0);
    expect(lonLatToMercator({ lon: 0, lat: 90 }).y).toBeCloseTo(top.y, 6);
  });

  it("round-trips", () => {
    for (const p of [DAM, { lon: -122.4194, lat: 37.7749 }, { lon: 151.2093, lat: -33.8688 }]) {
      const back = mercatorToLonLat(lonLatToMercator(p));
      expect(back.lon).toBeCloseTo(p.lon, 9);
      expect(back.lat).toBeCloseTo(p.lat, 9);
    }
  });
});

describe("mercator <-> voxel", () => {
  it("floors into the containing cell, with +Z pointing south", () => {
    expect(mercatorToVoxel({ x: 0.2, y: 0.2 })).toEqual({ x: 0, z: -1 });
    expect(mercatorToVoxel({ x: -0.2, y: -0.2 })).toEqual({ x: -1, z: 0 });
    expect(mercatorToVoxel({ x: 10.99, y: -3.01 })).toEqual({ x: 10, z: 3 });
  });

  it("never produces negative zero", () => {
    const v = mercatorToVoxel({ x: 0, y: 0 });
    expect(Object.is(v.x, 0)).toBe(true);
    expect(Object.is(v.z, 0)).toBe(true);
  });

  it("returns cell centres that map back to the same cell", () => {
    for (const v of [
      { x: 0, z: 0 },
      { x: -1, z: -1 },
      { x: 544759, z: -6867163 },
    ]) {
      const c = voxelToMercator(v);
      expect(c.x - v.x).toBe(0.5);
      expect(mercatorToVoxel(c)).toEqual(v);
    }
  });

  it("places Dam Square in the expected voxel and back", () => {
    const v = lonLatToVoxel(DAM);
    // Mercator ≈ (544753.06, 6867869.91) -> floor(x), floor(-y)
    expect(v).toEqual({ x: 544753, z: -6867870 });
    const back = voxelToLonLat(v);
    // Within one voxel (well under 1e-5 degrees).
    expect(Math.abs(back.lon - DAM.lon)).toBeLessThan(1e-5);
    expect(Math.abs(back.lat - DAM.lat)).toBeLessThan(1e-5);
  });
});

describe("metresPerVoxel", () => {
  it("is 1 at the equator and ~0.61 in Amsterdam", () => {
    expect(metresPerVoxel(0)).toBe(1);
    expect(metresPerVoxel(DAM.lat)).toBeCloseTo(0.61, 2);
    expect(metresPerVoxel(-DAM.lat)).toBeCloseTo(metresPerVoxel(DAM.lat), 12);
  });
});

describe("validation and keys", () => {
  it("accepts in-range integer positions only", () => {
    expect(isValidVoxelPos({ x: 0, y: 0, z: 0 })).toBe(true);
    expect(isValidVoxelPos({ x: MIN_XZ, y: MAX_Y, z: MAX_XZ })).toBe(true);
    expect(isValidVoxelPos({ x: 0, y: -1, z: 0 })).toBe(false);
    expect(isValidVoxelPos({ x: 0, y: MAX_Y + 1, z: 0 })).toBe(false);
    expect(isValidVoxelPos({ x: MAX_XZ + 1, y: 0, z: 0 })).toBe(false);
    expect(isValidVoxelPos({ x: 0.5, y: 0, z: 0 })).toBe(false);
    expect(isValidVoxelPos({ x: NaN, y: 0, z: 0 })).toBe(false);
  });

  it("round-trips voxel keys", () => {
    const p = { x: -12, y: 3, z: 6867163 };
    expect(voxelKey(p)).toBe("-12,3,6867163");
    expect(parseVoxelKey(voxelKey(p))).toEqual(p);
  });

  it("rejects malformed keys", () => {
    expect(() => parseVoxelKey("1,2")).toThrow();
    expect(() => parseVoxelKey("1,2,a")).toThrow();
    expect(() => parseVoxelKey("1,2,3.5")).toThrow();
  });
});
