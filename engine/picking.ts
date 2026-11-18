/**
 * Turns a ray hit into the voxel to place or delete.
 *
 * A hit lies exactly on a voxel face. Stepping half a voxel *along* the face
 * normal lands in the empty cell in front of it (where a new voxel goes).
 * Stepping half a voxel *against* it lands inside the voxel that was hit
 * (the one to delete). This works the same for the ground plane (normal +Y).
 *
 * Coordinates: the scene is rendered relative to an integer `origin` (in voxel
 * space) to keep numbers small for the GPU; see Engine.ts.
 */
import { isValidVoxelPos, type VoxelPos } from "@/shared/coords";

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export type PickMode = "place" | "delete";

export function pickTarget(mode: PickMode, point: Vec3, normal: Vec3, origin: VoxelPos): VoxelPos | null {
  const sign = mode === "place" ? 0.5 : -0.5;
  const target = {
    x: Math.floor(point.x + normal.x * sign) + origin.x,
    y: Math.floor(point.y + normal.y * sign) + origin.y,
    z: Math.floor(point.z + normal.z * sign) + origin.z,
  };
  return isValidVoxelPos(target) ? target : null;
}
