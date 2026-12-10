/**
 * The local player's pose (camera position + rotation) and when to send it.
 *
 * Positions are sent in world voxel coordinates (scene position + render
 * origin), so they mean the same thing to every client.
 */
import type { VoxelPos } from "@/shared/coords";
import { POSE_INTERVAL_MS, type Pose } from "@/shared/protocol";
import type { Vec3 } from "./picking";

type Quat = [number, number, number, number];

const round = (n: number, decimals: number) => {
  const f = 10 ** decimals;
  return Math.round(n * f) / f + 0; // + 0 drops -0
};
const clamp1 = (n: number) => Math.min(1, Math.max(-1, n));

/** Camera (scene space) -> pose (world space), rounded to keep messages short. */
export function cameraPose(position: Vec3, quaternion: Quat, origin: VoxelPos): Pose {
  return {
    position: {
      x: round(position.x + origin.x, 2),
      y: round(position.y + origin.y, 2),
      z: round(position.z + origin.z, 2),
    },
    quaternion: quaternion.map((q) => clamp1(round(q, 4))) as Quat,
  };
}

function samePose(a: Pose, b: Pose) {
  return (
    a.position.x === b.position.x &&
    a.position.y === b.position.y &&
    a.position.z === b.position.z &&
    a.quaternion.every((q, i) => q === b.quaternion[i])
  );
}

/**
 * Decides when to send the pose: only when it changed, and at most once per
 * POSE_INTERVAL_MS. Call `poll` every frame; because it keeps checking, the
 * final pose after the camera stops is always sent too (at most one interval
 * later).
 */
export class PoseThrottle {
  #last: Pose | null = null;
  #lastAt = -Infinity;

  constructor(private readonly interval = POSE_INTERVAL_MS) {}

  /** Returns the pose to send now, or null. */
  poll(now: number, pose: Pose): Pose | null {
    if (now - this.#lastAt < this.interval) return null;
    if (this.#last && samePose(this.#last, pose)) return null;
    this.#last = pose;
    this.#lastAt = now;
    return pose;
  }

  /** Forget what was sent (e.g. after reconnecting), so the next poll sends. */
  reset() {
    this.#last = null;
    this.#lastAt = -Infinity;
  }
}
