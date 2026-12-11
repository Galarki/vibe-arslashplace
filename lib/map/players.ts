/**
 * Small helpers for drawing other players on the map.
 */
import { colorHex, PALETTE_SIZE } from "@/shared/palette";
import type { Pose } from "@/shared/protocol";

/**
 * A stable palette colour for a username (FNV-1a hash).
 *
 * This is the same function as `avatarColor` in engine/PlayerAvatars.ts, so a
 * player has the same colour on the map as in 3D. It's repeated here so the
 * map page doesn't pull in Three.js; a test checks that both still agree.
 */
export function markerColor(username: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < username.length; i++) {
    hash ^= username.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return colorHex((hash >>> 0) % PALETTE_SIZE);
}

/**
 * Where a pose is on the map, as Mercator [x, y]. Voxel x is Mercator x, and
 * voxel z points south, so Mercator y is -z. Height is ignored.
 */
export function poseToMercator(pose: Pose): [number, number] {
  return [pose.position.x, -pose.position.z + 0];
}
