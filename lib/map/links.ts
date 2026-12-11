/**
 * Links between the game and the map. Both pages take `?at=<lat>,<lon>`
 * (parsed by parseSpawn in engine/spawn.ts), so a spot can be handed from
 * one to the other, or shared.
 *
 * 5 decimals is about a metre, which is one or two voxels.
 */
import type { LonLat } from "@/shared/coords";

export function formatAt({ lat, lon }: LonLat): string {
  return `${lat.toFixed(5)},${lon.toFixed(5)}`;
}

/** The 3D game, centred on a spot. */
export function playUrl(at: LonLat): string {
  return `/?at=${formatAt(at)}`;
}

/** The map, centred on a spot. */
export function mapUrl(at: LonLat): string {
  return `/map?at=${formatAt(at)}`;
}
