/**
 * What the AR crosshair (the middle of the screen) points at.
 *
 * Two things can be in the way of the centre ray: a voxel (found by a normal
 * raycast against the chunk meshes) and a real surface (found by the WebXR
 * hit test, e.g. the floor or a table). Whichever is nearer wins:
 *
 *  - a voxel: place against the face that was hit, or delete that voxel,
 *    exactly like clicking on desktop (pickTarget);
 *  - a real surface: place in the cell at the hit point (surfaceTarget).
 *    There's nothing to delete on a real surface.
 */
import type { VoxelPos } from "@/shared/coords";
import { pickTarget, type PickMode, type Vec3 } from "../picking";
import { surfaceTarget, type Anchor } from "./anchor";

export interface VoxelHit {
  /** World-group space (voxel units, relative to the render origin). */
  point: Vec3;
  normal: Vec3;
  /** Metres from the camera. */
  distance: number;
}

export interface SurfaceHit {
  /** XR space, metres. */
  point: Vec3;
  /** Metres from the camera. */
  distance: number;
}

export function arTarget(
  mode: PickMode,
  anchor: Anchor,
  origin: VoxelPos,
  voxel: VoxelHit | null,
  surface: SurfaceHit | null,
): VoxelPos | null {
  if (voxel && (!surface || voxel.distance <= surface.distance)) {
    return pickTarget(mode, voxel.point, voxel.normal, origin);
  }
  if (surface && mode === "place") return surfaceTarget(anchor, surface.point);
  return null;
}
