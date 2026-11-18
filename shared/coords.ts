/**
 * Coordinate conversions between the three spaces the app uses:
 *
 *  - Geographic:  longitude / latitude in degrees (GPS, user-facing).
 *  - Mercator:    EPSG:3857 metres (what OpenLayers uses). +X east, +Y north.
 *  - Voxel:       integer grid cells. 1 voxel = 1 Mercator unit.
 *                 +X east, +Y up (height layer), +Z south (Three.js convention).
 *
 * These are plain math functions (no OpenLayers dependency) so they run on the
 * server, in workers and in tests.
 */
import { EARTH_RADIUS, MAX_LATITUDE, MAX_XZ, MAX_Y, MIN_XZ, MIN_Y } from "./world";

export interface LonLat {
  lon: number;
  lat: number;
}

export interface Mercator {
  x: number;
  y: number;
}

/** A voxel column position on the ground plane (no height). */
export interface VoxelXZ {
  x: number;
  z: number;
}

export interface VoxelPos {
  x: number;
  y: number;
  z: number;
}

const DEG = Math.PI / 180;

/** Turns -0 into 0 so keys and equality checks behave. */
const noNegZero = (n: number) => n + 0;

const clampLat = (lat: number) => Math.max(-MAX_LATITUDE, Math.min(MAX_LATITUDE, lat));

// --- Geographic <-> Mercator ------------------------------------------------

export function lonLatToMercator({ lon, lat }: LonLat): Mercator {
  const phi = clampLat(lat) * DEG;
  return {
    x: EARTH_RADIUS * lon * DEG,
    y: EARTH_RADIUS * Math.log(Math.tan(Math.PI / 4 + phi / 2)),
  };
}

export function mercatorToLonLat({ x, y }: Mercator): LonLat {
  return {
    lon: x / EARTH_RADIUS / DEG,
    lat: (2 * Math.atan(Math.exp(y / EARTH_RADIUS)) - Math.PI / 2) / DEG,
  };
}

// --- Mercator <-> Voxel -----------------------------------------------------

/** The voxel column that contains this Mercator point. */
export function mercatorToVoxel({ x, y }: Mercator): VoxelXZ {
  return { x: noNegZero(Math.floor(x)), z: noNegZero(Math.floor(-y)) };
}

/** The Mercator point at the centre of a voxel column. */
export function voxelToMercator({ x, z }: VoxelXZ): Mercator {
  return { x: x + 0.5, y: noNegZero(-(z + 0.5)) };
}

// --- Geographic <-> Voxel (convenience) ---------------------------------------

export function lonLatToVoxel(p: LonLat): VoxelXZ {
  return mercatorToVoxel(lonLatToMercator(p));
}

export function voxelToLonLat(v: VoxelXZ): LonLat {
  return mercatorToLonLat(voxelToMercator(v));
}

// --- Scale ------------------------------------------------------------------

/**
 * Real-world metres per Mercator unit (and so per voxel edge) at a latitude.
 * About 0.61 in the Netherlands, 1 at the equator. Used in AR to size cubes so
 * they line up with the real ground.
 */
export function metresPerVoxel(lat: number): number {
  return Math.cos(clampLat(lat) * DEG);
}

// --- Validation & keys ------------------------------------------------------

export function isValidVoxelPos(p: VoxelPos): boolean {
  return (
    Number.isInteger(p.x) &&
    Number.isInteger(p.y) &&
    Number.isInteger(p.z) &&
    p.x >= MIN_XZ &&
    p.x <= MAX_XZ &&
    p.z >= MIN_XZ &&
    p.z <= MAX_XZ &&
    p.y >= MIN_Y &&
    p.y <= MAX_Y
  );
}

/** Stable string key for a voxel, e.g. "544759,0,-6867191". */
export function voxelKey({ x, y, z }: VoxelPos): string {
  return `${x},${y},${z}`;
}

export function parseVoxelKey(key: string): VoxelPos {
  const parts = key.split(",").map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isInteger(n))) {
    throw new Error(`Invalid voxel key: "${key}"`);
  }
  const [x, y, z] = parts;
  return { x, y, z };
}
