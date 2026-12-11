import { describe, expect, it } from "vitest";
import { FloorEstimator, isFloorLike, MAX_TILT_DEG, MIN_BELOW_CAMERA_M, MIN_SAMPLES, upAxis, WINDOW } from "./floor";

const UP = { x: 0, y: 1, z: 0 };

/** Quaternion for a turn of `deg` degrees about the X axis: tips the pose's "up" over. */
const tiltX = (deg: number) => {
  const h = (deg * Math.PI) / 360;
  return { x: Math.sin(h), y: 0, z: 0, w: Math.cos(h) };
};

/** Feeds `n` hits at height `y` facing up. */
const feed = (f: FloorEstimator, y: number, n: number) => {
  for (let i = 0; i < n; i++) f.add(y, UP);
};

describe("upAxis / isFloorLike", () => {
  it("the identity pose faces up", () => {
    const up = upAxis({ x: 0, y: 0, z: 0, w: 1 });
    expect(up).toEqual({ x: 0, y: 1, z: 0 });
    expect(isFloorLike(up)).toBe(true);
  });

  it("a wall's pose (turned 90 degrees) does not", () => {
    const n = upAxis(tiltX(90));
    expect(n.y).toBeCloseTo(0, 12);
    expect(n.z).toBeCloseTo(1, 12);
    expect(isFloorLike(n)).toBe(false);
  });

  it("allows a 10 degree tilt but not 20", () => {
    expect(isFloorLike(upAxis(tiltX(10)))).toBe(true);
    expect(isFloorLike(upAxis(tiltX(20)))).toBe(false);
    expect(MAX_TILT_DEG).toBeGreaterThan(10);
    expect(MAX_TILT_DEG).toBeLessThan(20);
  });

  it("rejects a ceiling (facing down) and a zero vector", () => {
    expect(isFloorLike({ x: 0, y: -1, z: 0 })).toBe(false);
    expect(isFloorLike({ x: 0, y: 0, z: 0 })).toBe(false);
  });
});

describe("FloorEstimator", () => {
  it("is unknown until MIN_SAMPLES hits agree", () => {
    const f = new FloorEstimator();
    feed(f, 0.02, MIN_SAMPLES - 1);
    expect(f.height).toBeNull();
    feed(f, 0.02, 1);
    expect(f.height).toBeCloseTo(0.02, 9);
  });

  it("takes the median, not a stray sample, as the height", () => {
    const f = new FloorEstimator();
    feed(f, 0.01, 10);
    feed(f, 0.03, 10);
    f.add(0.06, UP);
    expect(f.height).toBeGreaterThanOrEqual(0.01);
    expect(f.height).toBeLessThanOrEqual(0.03);
  });

  it("moves down to the floor when a table cluster came first", () => {
    const f = new FloorEstimator();
    feed(f, 0.75, 30);
    expect(f.height).toBeCloseTo(0.75, 9);
    feed(f, 0.02, MIN_SAMPLES);
    expect(f.height).toBeCloseTo(0.02, 9);
  });

  it("never moves up onto a table cluster afterwards", () => {
    const f = new FloorEstimator();
    feed(f, 0.02, 30);
    // Plenty to push every floor sample out of the window.
    feed(f, 0.75, WINDOW + 50);
    expect(f.height).toBeCloseTo(0.02, 9);
  });

  it("follows small refinements in both directions", () => {
    const f = new FloorEstimator();
    feed(f, 0.02, 30);
    feed(f, 0.09, WINDOW); // 7 cm higher: still the same surface
    expect(f.height).toBeCloseTo(0.09, 9);
    feed(f, -0.01, WINDOW); // and 10 cm lower
    expect(f.height).toBeCloseTo(-0.01, 9);
  });

  it("ignores a few one-off low outliers", () => {
    const f = new FloorEstimator();
    feed(f, 0.02, 20);
    feed(f, -0.5, MIN_SAMPLES - 1);
    expect(f.height).toBeCloseTo(0.02, 9);

    const g = new FloorEstimator(); // also while still unconfirmed
    feed(g, -0.5, 3);
    feed(g, 0.02, 20);
    expect(g.height).toBeCloseTo(0.02, 9);
  });

  it("ignores walls and slopes", () => {
    const f = new FloorEstimator();
    for (let i = 0; i < 100; i++) {
      expect(f.add(0.5, upAxis(tiltX(90)))).toBe(false);
      expect(f.add(0.5, upAxis(tiltX(30)))).toBe(false);
    }
    expect(f.height).toBeNull();
    expect(f.add(0.5, UP)).toBe(true);
  });

  it("only remembers the last WINDOW samples", () => {
    const f = new FloorEstimator();
    feed(f, 0.3, MIN_SAMPLES - 1);
    // Samples 1 m apart never form a cluster, and push the 0.3 ones out.
    for (let i = 0; i < WINDOW; i++) f.add(2 + i, UP);
    f.add(0.3, UP); // would have been the 15th if the old ones were kept
    expect(f.height).toBeNull();
  });

  it("reset() forgets the floor", () => {
    const f = new FloorEstimator();
    feed(f, 0.02, 30);
    f.reset();
    expect(f.height).toBeNull();
    feed(f, 0.75, MIN_SAMPLES);
    expect(f.height).toBeCloseTo(0.75, 9); // a higher surface is fine again after a reset
  });
  it("ignores surfaces too close below the camera, so a table is never taken for the floor", () => {
    const f = new FloorEstimator();
    const camera = 1.5; // phone at chest height
    for (let i = 0; i < 60; i++) expect(f.add(0.75, UP, camera)).toBe(false); // table: 0.75 m below
    expect(f.height).toBeNull(); // still scanning, not a "temporary" table floor
    for (let i = 0; i < MIN_SAMPLES; i++) expect(f.add(0.02, UP, camera)).toBe(true); // floor: 1.48 m below
    expect(f.height).toBeCloseTo(0.02, 9);
  });

  it("counts a surface exactly MIN_BELOW_CAMERA_M below the camera", () => {
    const f = new FloorEstimator();
    expect(f.add(0, UP, MIN_BELOW_CAMERA_M)).toBe(true);
    expect(f.add(0, UP, MIN_BELOW_CAMERA_M - 0.01)).toBe(false);
  });
});
