/**
 * Floating origin: the scene is drawn relative to an integer voxel `origin`
 * near the player (see Engine.ts). Once the camera target wanders more than
 * `threshold` voxels away from it, the origin jumps to the target's voxel and
 * everything in the scene shifts back by the same amount. The jump is a whole
 * number of voxels, so nothing visibly moves.
 */
export interface Shift {
  x: number;
  z: number;
}

/**
 * How far to move the origin, in whole voxels, given the camera target in
 * scene space. Returns null while the target is still close enough.
 * Only X and Z: the world is at most 256 voxels tall, so Y never gets large.
 */
export function rebaseShift(target: { x: number; z: number }, threshold: number): Shift | null {
  if (Math.abs(target.x) <= threshold && Math.abs(target.z) <= threshold) return null;
  return { x: Math.floor(target.x) + 0, z: Math.floor(target.z) + 0 }; // + 0 drops -0
}
