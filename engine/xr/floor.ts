/**
 * Measures the height of the real floor in AR from WebXR hit-test results.
 *
 * Why: Chrome's "local-floor" space puts y = 0 roughly at the floor, but it
 * is only a guess, and the first thing the hit test finds can just as well be
 * a table, a wall or noise (worse in poor light). The voxel ground layer has
 * to sit on the actual floor, and taps must not put voxels on tables.
 *
 * How:
 *  - Only horizontal, up-facing hits count: the hit pose's +Y axis (the
 *    surface normal) within MAX_TILT_DEG of straight up. Walls and slopes
 *    are ignored.
 *  - And only hits well below the phone: at least MIN_BELOW_CAMERA_M under
 *    the camera at that moment. Held at chest height (about 1.2-1.5 m), the
 *    floor is over a metre down, while a table top is only 0.5-0.7 m down.
 *    So a table can't be taken for the floor, not even before the real floor
 *    has been seen. (Crouching low, the floor won't count either: the hint
 *    keeps asking to scan.) Both heights are in the same XR space, so this
 *    doesn't depend on Chrome's own floor guess.
 *  - Their heights go into BIN_M (5 cm) bins, over the last WINDOW samples.
 *  - The floor is the lowest bin that, together with its two neighbours,
 *    holds at least MIN_SAMPLES samples. Its height is the median of the
 *    samples around the fullest bin there, so a stray sample doesn't pull it.
 *    A one-off low outlier never collects enough samples to count.
 *  - Once confirmed, a new candidate within REFINE_M (2 bins, 10 cm) of the
 *    floor is the same surface measured better, so it is accepted in both
 *    directions. A candidate clearly lower replaces it (a table was seen
 *    first, the floor later). A candidate clearly higher is rejected:
 *    looking at a table for a while must never lift the floor onto it.
 *    reset() starts over ("Re-scan floor").
 *
 * Plain numbers only (no DOM, no three.js), so it is easy to test.
 */
import type { Vec3 } from "./anchor";

/** Bin size for grouping heights, metres. */
export const BIN_M = 0.05;
/** How many recent samples are kept. */
export const WINDOW = 300;
/** Samples a bin (with its neighbours) needs to count as a surface. */
export const MIN_SAMPLES = 15;
/** A candidate this close to the confirmed floor (either way) is a refinement of it. */
export const REFINE_M = 2 * BIN_M;
/** A floor sample must be at least this far below the camera (rules out table tops). */
export const MIN_BELOW_CAMERA_M = 0.8;
/** How far a surface may tilt from horizontal and still count. */
export const MAX_TILT_DEG = 15;

const MIN_UP = Math.cos((MAX_TILT_DEG * Math.PI) / 180);

/** A unit quaternion's local +Y axis, i.e. what a hit pose says "up" (the surface normal) is. */
export function upAxis(q: { x: number; y: number; z: number; w: number }): Vec3 {
  return {
    x: 2 * (q.x * q.y - q.w * q.z),
    y: 1 - 2 * (q.x * q.x + q.z * q.z),
    z: 2 * (q.y * q.z + q.w * q.x),
  };
}

/** Whether a surface with this normal is horizontal and faces up (within MAX_TILT_DEG). */
export function isFloorLike(normal: Vec3): boolean {
  const length = Math.hypot(normal.x, normal.y, normal.z);
  return length > 0 && normal.y / length >= MIN_UP;
}

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

export class FloorEstimator {
  /** Recent heights, oldest first (at most WINDOW). */
  #heights: number[] = [];
  #floor: number | null = null;

  /** The floor height in XR metres, or null while it isn't confirmed yet. */
  get height(): number | null {
    return this.#floor;
  }

  /**
   * Offers one hit: its height, surface normal and (optionally) the camera's
   * height at that moment. Returns whether it was used (false for walls,
   * slopes, anything not facing up, and surfaces too close below the camera).
   */
  add(y: number, normal: Vec3, cameraY?: number): boolean {
    if (!isFloorLike(normal) || !Number.isFinite(y)) return false;
    if (cameraY !== undefined && cameraY - y < MIN_BELOW_CAMERA_M) return false;
    this.#heights.push(y);
    if (this.#heights.length > WINDOW) this.#heights.shift();

    const candidate = this.#lowestSurface();
    // Confirm the first surface. After that: lower or about the same height
    // is accepted, clearly higher (a table) is not.
    if (candidate !== null && (this.#floor === null || candidate <= this.#floor + REFINE_M)) this.#floor = candidate;
    return true;
  }

  /** Forgets everything: the floor is unknown until confirmed again. */
  reset() {
    this.#heights = [];
    this.#floor = null;
  }

  /** Height of the lowest well-supported surface in the window, or null. */
  #lowestSurface(): number | null {
    const bins = new Map<number, number[]>();
    for (const y of this.#heights) {
      const b = Math.floor(y / BIN_M);
      let list = bins.get(b);
      if (!list) bins.set(b, (list = []));
      list.push(y);
    }
    const count = (b: number) => bins.get(b)?.length ?? 0;

    for (const b of [...bins.keys()].sort((x, y) => x - y)) {
      if (count(b - 1) + count(b) + count(b + 1) < MIN_SAMPLES) continue;
      // Centre on the fullest of the three, so the cluster isn't cut in half.
      const peak = [b - 1, b, b + 1].reduce((best, k) => (count(k) > count(best) ? k : best), b);
      return median([peak - 1, peak, peak + 1].flatMap((k) => bins.get(k) ?? []));
    }
    return null;
  }
}
