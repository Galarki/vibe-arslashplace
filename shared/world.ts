/**
 * Global world constants shared by client and server.
 *
 * The world grid is Web Mercator (EPSG:3857): one voxel = one Mercator unit.
 * See PLAN.md §2 for the reasoning.
 */

/** Edge length of a chunk, in voxels. Chunks are CHUNK_SIZE³. */
export const CHUNK_SIZE = 16;

/** Lowest buildable layer (the ground). */
export const MIN_Y = 0;

/** Highest buildable layer (inclusive). */
export const MAX_Y = 255;

/**
 * Half the width of the Web Mercator world in metres (2π·R / 2).
 * Valid Mercator X and Y values lie in [-MERCATOR_EXTENT, MERCATOR_EXTENT].
 */
export const MERCATOR_EXTENT = 20037508.342789244;

/** Earth radius used by Web Mercator (WGS84 semi-major axis), in metres. */
export const EARTH_RADIUS = 6378137;

/** Latitude where Web Mercator is cut off to make the map square. */
export const MAX_LATITUDE = 85.0511287798066;

/** Voxel coordinates are integers in this range on the X and Z axes. */
export const MIN_XZ = -Math.ceil(MERCATOR_EXTENT);
export const MAX_XZ = Math.ceil(MERCATOR_EXTENT) - 1;
