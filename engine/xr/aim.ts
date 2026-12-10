/**
 * What the AR crosshair (the middle of the screen) points at.
 *
 * Two things can be in the way of the centre ray:
 *
 *  - a voxel (found by a normal raycast against the chunk meshes): place
 *    against the face that was hit, or delete that voxel, exactly like
 *    clicking on desktop (pickTarget);
 *  - the floor. Not a surface the phone saw under the crosshair, but a
 *    *virtual* floor: the horizontal plane at the measured floor height
 *    (floor.ts, the ground layer, voxel y = 0). The ray is intersected with
 *    that plane by plain maths, and the voxel to place is the ground-layer
 *    cell there. There is nothing to delete on the floor.
 *
 * Whichever is nearer along the ray wins.
 *
 * Why a virtual floor rather than the hit-test point: the hit test also finds
 * tables, walls and (in poor light) noise, and placing at those puts voxels
 * in mid-air or on furniture. The floor plane has a single, known height, so
 * voxels always land on the ground layer, and it keeps working where ARCore
 * can't see the floor right under the crosshair (a dark or plain floor), as
 * long as the floor height is known from other places.
 */
import { isValidVoxelPos, type VoxelPos } from "@/shared/coords";
import { pickTarget, type PickMode, type Vec3 } from "../picking";
import { xrToVoxel, type Anchor } from "./anchor";

/** Further than this, the floor is too far away to aim at reliably (shallow angle, tracking error). */
export const MAX_FLOOR_DISTANCE_M = 12;

/** Below this (a ray this close to horizontal) the floor is never reached in practice. */
const MIN_DOWNWARD = 1e-3;

/** A ray in XR space (metres). `direction` needn't be a unit vector. */
export interface Ray {
  origin: Vec3;
  direction: Vec3;
}

export interface VoxelHit {
  /** World-group space (voxel units, relative to the render origin). */
  point: Vec3;
  normal: Vec3;
  /** Metres from the camera. */
  distance: number;
}

export interface FloorHit {
  /** Where the ray meets the floor plane, XR space, metres. */
  point: Vec3;
  /** Metres from the camera. */
  distance: number;
  /** The ground-layer cell (y = 0) the point falls in; null outside the world. */
  target: VoxelPos | null;
}

/**
 * Intersects a ray with the horizontal plane at the anchor's floor height
 * and finds the ground-layer voxel there. Null when the ray doesn't point
 * downwards, or the plane is further than `maxDistance` metres away.
 *
 * Ray: p(t) = origin + t * dir, with dir a unit vector. The plane is
 * y = floorY, so origin.y + t * dir.y = floorY and t = (floorY - origin.y) / dir.y.
 * That is positive (in front of the camera) only when the ray goes down
 * (dir.y < 0) from above the floor.
 */
export function aimAtFloor(anchor: Anchor, ray: Ray, maxDistance = MAX_FLOOR_DISTANCE_M): FloorHit | null {
  const { origin, direction } = ray;
  const length = Math.hypot(direction.x, direction.y, direction.z);
  if (length === 0) return null;
  const dir = { x: direction.x / length, y: direction.y / length, z: direction.z / length };
  if (dir.y > -MIN_DOWNWARD) return null;

  const t = (anchor.floorY - origin.y) / dir.y;
  if (t <= 0 || t > maxDistance) return null;

  const point = { x: origin.x + t * dir.x, y: anchor.floorY, z: origin.z + t * dir.z };
  const v = xrToVoxel(anchor, point);
  const target = { x: Math.floor(v.x) + 0, y: 0, z: Math.floor(v.z) + 0 };
  return { point, distance: t, target: isValidVoxelPos(target) ? target : null };
}

/**
 * The voxel a tap would place (mode "place") or delete (mode "delete").
 * `floor` is null while the floor isn't known (floor aiming is off then).
 */
export function arTarget(
  mode: PickMode,
  origin: VoxelPos,
  voxel: VoxelHit | null,
  floor: FloorHit | null,
): VoxelPos | null {
  if (voxel && (!floor || voxel.distance <= floor.distance)) {
    return pickTarget(mode, voxel.point, voxel.normal, origin);
  }
  if (floor && mode === "place") return floor.target;
  return null;
}
