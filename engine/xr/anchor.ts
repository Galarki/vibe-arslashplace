/**
 * The maths that pins the voxel world onto the real world in AR.
 *
 * Two coordinate spaces meet here:
 *
 *  - World voxels: +X east, +Y up (height layer), +Z south, so north is -Z.
 *    One unit is one Web Mercator unit (see shared/coords.ts).
 *  - XR space ("local-floor"): metres, +Y up, and the origin roughly where
 *    the phone was when the AR session started. Chrome puts y = 0 about on the
 *    floor, but that is only a guess; the real floor is measured (floor.ts)
 *    and called `floorY` below. Its X and
 *    Z axes point in whatever direction the phone happened to face, so they
 *    have nothing to do with north.
 *
 * An Anchor says how to go from one to the other, in three plain steps:
 *
 *  1. Shift: the GPS position (`center`, in world voxels) becomes the XR
 *     origin horizontally. Vertically, voxel y = 0, the ground layer, goes to
 *     the measured floor (`floorY` metres in XR space; 0 until it is known).
 *  2. Scale: a Mercator unit is cos(latitude) real metres (about 0.61 m in
 *     the Netherlands), so voxel units are multiplied by that (`scale`). The
 *     same factor on every axis, so cubes stay cubes.
 *  3. Turn: rotate about the vertical axis by `yaw` so that voxel north (-Z)
 *     points where the compass says north is.
 *
 *     voxelToXr(p) = turn(yaw, scale * (p - center)), and y = scale * p.y + floorY
 *     xrToVoxel(q) = turn(-yaw, q) / scale + center, and y = (q.y - floorY) / scale
 *
 * Angle conventions (all checked by anchor.test.ts):
 *
 *  - A "heading" is in degrees, clockwise from north seen from above, like a
 *    compass: 0 = north, 90 = east, 180 = south, 270 = west.
 *  - An "XR heading" is the same idea inside XR space, measured clockwise from
 *    XR -Z (the session's initial forward direction).
 *  - `yaw` is in radians, counter-clockwise seen from above. That is the
 *    three.js convention for `rotation.y`, so it can be used as is.
 *
 * Finding the yaw: at one moment we know which way the phone's camera points
 * in both spaces. The compass gives its real heading H (say 90: the camera
 * looks east) and the XR pose gives its XR heading X (say 0: the camera looks
 * along XR -Z). Real north is then H degrees counter-clockwise from the camera
 * direction, so the voxel world must be turned H - X degrees counter-clockwise
 * for its north to land there. Camera looks east, so north is to the left:
 * turning -Z by 90 degrees counter-clockwise gives -X, which is the left. Yes.
 *
 * Plain numbers only (no DOM, no three.js), so it is easy to test.
 */
import { isValidVoxelPos, lonLatToMercator, metresPerVoxel, type LonLat, type VoxelPos } from "@/shared/coords";

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Anchor {
  /** The world point (fractional voxel coordinates) that sits at the XR origin. */
  center: { x: number; z: number };
  /** Real metres per voxel edge: cos(latitude) of the GPS fix. */
  scale: number;
  /** Turn from voxel space to XR space, radians, counter-clockwise seen from above. */
  yaw: number;
  /** Height of the real floor in XR metres: where voxel y = 0 (the ground layer) sits. */
  floorY: number;
}

const DEG = Math.PI / 180;

/** Below this horizontal length a direction counts as "straight up or down": no usable heading. */
const MIN_HORIZONTAL = 0.25;

/** Wraps an angle in degrees into (-180, 180]. */
export function wrapDegrees(deg: number): number {
  const d = ((((deg + 180) % 360) + 360) % 360) - 180;
  return d === -180 ? 180 : d + 0; // + 0 drops -0
}

/** Wraps an angle in degrees into [0, 360), for display as a compass heading. */
export function compassDegrees(deg: number): number {
  return (((deg % 360) + 360) % 360) + 0;
}

/**
 * Average of angles in degrees, done on the circle: the mean of 350 and 10
 * is 0, not 180. Used to smooth out compass jitter over several readings.
 */
export function circularMeanDegrees(values: number[]): number {
  let x = 0;
  let y = 0;
  for (const v of values) {
    x += Math.cos(v * DEG);
    y += Math.sin(v * DEG);
  }
  return wrapDegrees(Math.atan2(y, x) / DEG);
}

/**
 * Compass heading of the phone's back camera, from a `deviceorientationabsolute`
 * event (Android Chrome). Returns null when the camera points (almost) straight
 * up or down, because a vertical direction has no heading.
 *
 * The event describes the phone with three angles, applied in the order
 * alpha (about the vertical axis), beta (about the phone's X axis), gamma
 * (about its Y axis), in an earth frame of X = east, Y = north, Z = up.
 * Alpha grows counter-clockwise seen from above (the opposite of a compass)
 * and is 0 when the top of a flat phone points north.
 *
 * The back camera looks along the phone's -Z axis (out of its back). Rotating
 * (0, 0, -1) by those angles gives its direction in east/north/up:
 *
 *   east  = -cos(a)·sin(g) - sin(a)·sin(b)·cos(g)
 *   north = -sin(a)·sin(g) + cos(a)·sin(b)·cos(g)
 *
 * and the heading is atan2(east, north). Example: phone upright (beta = 90,
 * gamma = 0) gives east = -sin(a), north = cos(a), so heading = -alpha:
 * alpha = 90 (turned left from north) means the camera looks west (270).
 *
 * The -Z axis does not change when the screen rotates between portrait and
 * landscape, so the screen orientation does not matter here.
 */
export function cameraHeading(alpha: number, beta: number, gamma: number): number | null {
  const a = alpha * DEG;
  const b = beta * DEG;
  const g = gamma * DEG;
  const east = -Math.cos(a) * Math.sin(g) - Math.sin(a) * Math.sin(b) * Math.cos(g);
  const north = -Math.sin(a) * Math.sin(g) + Math.cos(a) * Math.sin(b) * Math.cos(g);
  if (Math.hypot(east, north) < MIN_HORIZONTAL) return null;
  return compassDegrees(Math.atan2(east, north) / DEG);
}

/**
 * XR heading of a direction in XR space (e.g. where the camera looks):
 * degrees clockwise from -Z seen from above, so -Z = 0 and +X = 90.
 * Null for (almost) vertical directions.
 */
export function xrHeading(direction: Vec3): number | null {
  const { x, y, z } = direction;
  const length = Math.hypot(x, y, z);
  if (length === 0 || Math.hypot(x, z) / length < MIN_HORIZONTAL) return null;
  return compassDegrees(Math.atan2(x, -z) / DEG);
}

/**
 * How far to turn the voxel world (degrees, counter-clockwise seen from
 * above) so its north matches real north, given which way the camera points
 * in both spaces at the same moment. See the header for why it is H - X.
 */
export function yawFromHeadings(compassHeading: number, xrCameraHeading: number): number {
  return wrapDegrees(compassHeading - xrCameraHeading);
}

/** World position in fractional voxel units (not floored), for precise anchoring. */
export function lonLatToWorld(lonLat: LonLat): { x: number; z: number } {
  const m = lonLatToMercator(lonLat);
  return { x: m.x, z: -m.y + 0 };
}

/**
 * Builds an anchor from a GPS fix and a yaw in degrees (see yawFromHeadings).
 * `floorY` is the measured floor height, or 0 (Chrome's local-floor guess)
 * while it isn't known yet.
 */
export function createAnchor(lonLat: LonLat, yawDegrees: number, floorY = 0): Anchor {
  return {
    center: lonLatToWorld(lonLat),
    scale: metresPerVoxel(lonLat.lat),
    yaw: wrapDegrees(yawDegrees) * DEG,
    floorY,
  };
}

/** Rotates a horizontal vector by `yaw` radians counter-clockwise seen from above (three.js rotation.y). */
function turn(yaw: number, x: number, z: number): { x: number; z: number } {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return { x: x * c + z * s, z: -x * s + z * c };
}

/** World voxel coordinates -> XR metres. */
export function voxelToXr(anchor: Anchor, p: Vec3): Vec3 {
  const { center, scale, yaw } = anchor;
  const h = turn(yaw, (p.x - center.x) * scale, (p.z - center.z) * scale);
  return { x: h.x, y: p.y * scale + anchor.floorY, z: h.z };
}

/** XR metres -> world voxel coordinates (fractional). */
export function xrToVoxel(anchor: Anchor, q: Vec3): Vec3 {
  const { center, scale, yaw, floorY } = anchor;
  const h = turn(-yaw, q.x, q.z);
  return { x: h.x / scale + center.x, y: (q.y - floorY) / scale, z: h.z / scale + center.z };
}

/**
 * Where to put the group that holds the voxel world, given the render origin
 * (scene position 0,0,0 = world voxel `origin`, see Engine.ts). The group
 * maps scene units to XR metres: scaled by `scale`, turned by `yaw`, and
 * moved so the origin voxel's corner lands where voxelToXr puts it. The
 * origin is at y = 0, so that is also what lifts the ground layer onto the
 * measured floor (position.y = floorY).
 */
export function worldTransform(anchor: Anchor, origin: VoxelPos): { position: Vec3; yaw: number; scale: number } {
  return { position: voxelToXr(anchor, origin), yaw: anchor.yaw, scale: anchor.scale };
}

/**
 * Turns the world by `degrees` (counter-clockwise seen from above) around a
 * point in XR space, usually where the player stands, so the world near them
 * stays put while the rest swings into line. For manual calibration.
 */
export function rotateAnchor(anchor: Anchor, degrees: number, pivot: { x: number; z: number } = { x: 0, z: 0 }): Anchor {
  const fixed = xrToVoxel(anchor, { x: pivot.x, y: 0, z: pivot.z }); // world point under the pivot
  const yaw = wrapDegrees((anchor.yaw / DEG) + degrees) * DEG;
  // Choose the new center so `fixed` still lands on the pivot: solve voxelToXr(new, fixed) = pivot.
  const back = turn(-yaw, pivot.x, pivot.z);
  return {
    ...anchor,
    yaw,
    center: { x: fixed.x - back.x / anchor.scale, z: fixed.z - back.z / anchor.scale },
  };
}

/**
 * The voxel to place when the screen-centre ray hits a real surface (and no
 * voxel is in front of it): the cell the hit point falls in. Floors are
 * measured a few centimetres off, so a hit just below y = 0 still means the
 * ground layer (y is clamped to at least 0).
 */
export function surfaceTarget(anchor: Anchor, point: Vec3): VoxelPos | null {
  const v = xrToVoxel(anchor, point);
  const target = { x: Math.floor(v.x) + 0, y: Math.max(0, Math.floor(v.y)), z: Math.floor(v.z) + 0 };
  return isValidVoxelPos(target) ? target : null;
}
