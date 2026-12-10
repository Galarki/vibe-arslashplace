import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { lonLatToVoxel, metresPerVoxel } from "@/shared/coords";
import {
  cameraHeading,
  circularMeanDegrees,
  createAnchor,
  lonLatToWorld,
  rotateAnchor,
  surfaceTarget,
  voxelToXr,
  worldTransform,
  wrapDegrees,
  xrHeading,
  xrToVoxel,
  yawFromHeadings,
  type Anchor,
  type Vec3,
} from "./anchor";

const DAM = { lat: 52.3731, lon: 4.8936 };
const anchorAt = (yawDegrees: number) => createAnchor(DAM, yawDegrees);

const expectClose = (a: Vec3, b: Vec3, digits = 9) => {
  expect(a.x).toBeCloseTo(b.x, digits);
  expect(a.y).toBeCloseTo(b.y, digits);
  expect(a.z).toBeCloseTo(b.z, digits);
};

/** Compass heading of a horizontal direction in voxel space (north = -Z, east = +X). */
const voxelHeading = (d: Vec3) => (((Math.atan2(d.x, -d.z) * 180) / Math.PI) % 360 + 360) % 360;

/** Direction (not position) from voxel space to XR space. */
const dirToXr = (a: Anchor, d: Vec3) => {
  const o = voxelToXr(a, { x: a.center.x, y: 0, z: a.center.z });
  const p = voxelToXr(a, { x: a.center.x + d.x, y: d.y, z: a.center.z + d.z });
  return { x: p.x - o.x, y: p.y - o.y, z: p.z - o.z };
};

describe("angle helpers", () => {
  it("wraps degrees into (-180, 180]", () => {
    expect(wrapDegrees(0)).toBe(0);
    expect(wrapDegrees(190)).toBe(-170);
    expect(wrapDegrees(-190)).toBe(170);
    expect(wrapDegrees(180)).toBe(180);
    expect(wrapDegrees(-180)).toBe(180);
    expect(wrapDegrees(720 + 45)).toBe(45);
  });

  it("averages angles on the circle", () => {
    expect(circularMeanDegrees([350, 10])).toBeCloseTo(0, 9);
    expect(circularMeanDegrees([170, -170])).toBeCloseTo(180, 9);
    expect(circularMeanDegrees([80, 90, 100])).toBeCloseTo(90, 9);
  });

  it("measures XR headings clockwise from -Z", () => {
    expect(xrHeading({ x: 0, y: 0, z: -1 })).toBeCloseTo(0, 9);
    expect(xrHeading({ x: 1, y: 0, z: 0 })).toBeCloseTo(90, 9);
    expect(xrHeading({ x: 0, y: 0, z: 1 })).toBeCloseTo(180, 9);
    expect(xrHeading({ x: -1, y: 0, z: 0 })).toBeCloseTo(270, 9);
    // Looking 45° down at the floor still has a heading...
    expect(xrHeading({ x: 1, y: -1, z: 0 })).toBeCloseTo(90, 9);
    // ...but straight down does not.
    expect(xrHeading({ x: 0.01, y: -1, z: 0 })).toBeNull();
  });

  it("matches three.js: a camera turned by rotation.y = +90° (left) has XR heading 270", () => {
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2);
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(q);
    expect(xrHeading(forward)).toBeCloseTo(270, 9);
  });
});

describe("cameraHeading (deviceorientationabsolute -> back camera heading)", () => {
  it("phone upright: heading is minus alpha (alpha grows counter-clockwise)", () => {
    expect(cameraHeading(0, 90, 0)).toBeCloseTo(0, 9); // looking north
    expect(cameraHeading(90, 90, 0)).toBeCloseTo(270, 9); // turned left: west
    expect(cameraHeading(180, 90, 0)).toBeCloseTo(180, 9);
    expect(cameraHeading(270, 90, 0)).toBeCloseTo(90, 9); // turned right: east
  });

  it("tilting the phone forward (camera towards the floor) keeps the heading", () => {
    expect(cameraHeading(270, 45, 0)).toBeCloseTo(90, 9);
    expect(cameraHeading(30, 30, 0)).toBeCloseTo(330, 9);
  });

  it("is unaffected by the screen rotating to landscape (rolling about the camera axis)", () => {
    // Phone held upright in landscape (its X axis vertical) is beta = 0, gamma = -90.
    // Then alpha = 0 has the top pointing north and the camera looking east...
    expect(cameraHeading(0, 0, -90)).toBeCloseTo(90, 9);
    // ...and alpha = 90 (turned left) has the camera looking north.
    expect(cameraHeading(90, 0, -90)).toBeCloseTo(0, 9);
  });

  it("has no heading when the camera points straight down (phone flat)", () => {
    expect(cameraHeading(123, 0, 0)).toBeNull();
    expect(cameraHeading(123, 5, 3)).toBeNull();
  });

  it("agrees with rotating (0,0,-1) by the spec's Z-X'-Y'' angles with three.js", () => {
    for (const [a, b, g] of [
      [10, 70, 5],
      [200, 60, -20],
      [300, 120, 10],
      [45, 80, 170],
    ]) {
      const euler = new THREE.Euler(
        THREE.MathUtils.degToRad(b),
        THREE.MathUtils.degToRad(g),
        THREE.MathUtils.degToRad(a),
        "ZXY",
      );
      const v = new THREE.Vector3(0, 0, -1).applyEuler(euler); // x = east, y = north
      const expected = (((Math.atan2(v.x, v.y) * 180) / Math.PI) % 360 + 360) % 360;
      expect(cameraHeading(a, b, g)).toBeCloseTo(expected, 9);
    }
  });
});

describe("createAnchor / voxelToXr / xrToVoxel", () => {
  it("scales by cos(latitude), the real size of a Mercator unit", () => {
    const a = anchorAt(0);
    expect(a.scale).toBeCloseTo(Math.cos((DAM.lat * Math.PI) / 180), 12);
    expect(a.scale).toBeCloseTo(metresPerVoxel(DAM.lat), 12);
    expect(a.scale).toBeGreaterThan(0.6);
    expect(a.scale).toBeLessThan(0.62);
    // One voxel step east is `scale` metres long in XR, in any direction and at any yaw.
    for (const yaw of [0, 33, 90, 200]) {
      const b = anchorAt(yaw);
      for (const d of [{ x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 }]) {
        const v = dirToXr(b, d);
        expect(Math.hypot(v.x, v.y, v.z)).toBeCloseTo(b.scale, 9);
      }
    }
  });

  it("puts the GPS position at the XR origin, inside the GPS voxel", () => {
    for (const yaw of [0, 90, -135]) {
      const a = anchorAt(yaw);
      const gps = lonLatToWorld(DAM);
      expectClose(voxelToXr(a, { x: gps.x, y: 0, z: gps.z }), { x: 0, y: 0, z: 0 });
      // The XR origin falls in the same voxel column as the GPS fix.
      const atOrigin = xrToVoxel(a, { x: 0, y: 0, z: 0 });
      const cell = lonLatToVoxel(DAM);
      expect(Math.floor(atOrigin.x)).toBe(cell.x);
      expect(Math.floor(atOrigin.z)).toBe(cell.z);
    }
  });

  it("puts the ground layer on the floor", () => {
    const a = anchorAt(42);
    const cell = lonLatToVoxel(DAM);
    // The bottom of a ground-layer voxel is at floor height, its top one voxel higher.
    expect(voxelToXr(a, { x: cell.x, y: 0, z: cell.z }).y).toBe(0);
    expect(voxelToXr(a, { x: cell.x + 3, y: 1, z: cell.z - 7 }).y).toBeCloseTo(a.scale, 12);
    expect(xrToVoxel(a, { x: 1.5, y: 0, z: -2 }).y).toBe(0);
  });

  it("puts the ground layer on the measured floor, not on y = 0", () => {
    const a = createAnchor(DAM, 42, 0.02);
    const cell = lonLatToVoxel(DAM);
    expect(a.floorY).toBe(0.02);
    expect(voxelToXr(a, { x: cell.x, y: 0, z: cell.z }).y).toBeCloseTo(0.02, 12);
    // One voxel up is one voxel (scale metres) above the floor.
    expect(voxelToXr(a, { x: cell.x + 3, y: 1, z: cell.z - 7 }).y).toBeCloseTo(0.02 + a.scale, 12);
    expect(xrToVoxel(a, { x: 1.5, y: 0.02, z: -2 }).y).toBeCloseTo(0, 12);
    expect(xrToVoxel(a, { x: 1.5, y: 0.02 + a.scale, z: -2 }).y).toBeCloseTo(1, 12);
    // A table 0.75 m up is about 1.2 voxels above the ground layer.
    expect(xrToVoxel(a, { x: 0, y: 0.75, z: 0 }).y).toBeCloseTo((0.75 - 0.02) / a.scale, 12);
  });

  it("round-trips with a floor height too", () => {
    const cell = lonLatToVoxel(DAM);
    for (const floorY of [-0.3, 0.02, 0.4]) {
      const a = createAnchor(DAM, 17, floorY);
      for (const p of [
        { x: cell.x, y: 0, z: cell.z },
        { x: cell.x + 12.25, y: 3.5, z: cell.z - 40.75 },
      ]) {
        expectClose(xrToVoxel(a, voxelToXr(a, p)), p, 6);
      }
      const q = { x: 3.2, y: 1.1, z: -7.9 };
      expectClose(voxelToXr(a, xrToVoxel(a, q)), q, 6);
    }
  });

  it("round-trips voxel -> XR -> voxel", () => {
    const cell = lonLatToVoxel(DAM);
    for (const yaw of [0, 17, 90, 180, -90, 271]) {
      const a = anchorAt(yaw);
      for (const p of [
        { x: cell.x, y: 0, z: cell.z },
        { x: cell.x + 12.25, y: 3.5, z: cell.z - 40.75 },
        { x: cell.x - 80, y: 255, z: cell.z + 80 },
      ]) {
        expectClose(xrToVoxel(a, voxelToXr(a, p)), p, 6);
      }
      const q = { x: 3.2, y: 1.1, z: -7.9 };
      expectClose(voxelToXr(a, xrToVoxel(a, q)), q, 6);
    }
  });

  it("lines voxel north up with the compass, for headings 0, 90, 180 and 270", () => {
    for (const heading of [0, 90, 180, 270]) {
      // The camera looks along XR -Z (XR heading 0) and the compass says it faces `heading`.
      const a = createAnchor(DAM, yawFromHeadings(heading, 0));
      // So what the camera looks at in XR must be that compass direction in the voxel world...
      const forward = xrToVoxel(a, { x: 0, y: 0, z: -1 });
      const origin = xrToVoxel(a, { x: 0, y: 0, z: 0 });
      const seen = voxelHeading({ x: forward.x - origin.x, y: 0, z: forward.z - origin.z });
      expect(wrapDegrees(seen - heading)).toBeCloseTo(0, 9);
      // ...and voxel north (-Z) points `heading` degrees to the left of the camera.
      const north = dirToXr(a, { x: 0, y: 0, z: -1 });
      expect(wrapDegrees(xrHeading(north)! + heading)).toBeCloseTo(0, 9);
    }
  });

  it("works when the camera is not facing XR -Z (uses the difference of the headings)", () => {
    // Camera faces XR +X (XR heading 90), compass says east (90): north is XR -Z.
    const a = createAnchor(DAM, yawFromHeadings(90, 90));
    expect(xrHeading(dirToXr(a, { x: 0, y: 0, z: -1 }))).toBeCloseTo(0, 9);
    // Camera faces XR +X, compass says north (0): voxel north must be XR +X.
    const b = createAnchor(DAM, yawFromHeadings(0, 90));
    expect(xrHeading(dirToXr(b, { x: 0, y: 0, z: -1 }))).toBeCloseTo(90, 9);
    // And voxel east is then XR +Z (90° clockwise from north).
    expect(xrHeading(dirToXr(b, { x: 1, y: 0, z: 0 }))).toBeCloseTo(180, 9);
  });
});

describe("worldTransform", () => {
  it("builds a group matrix that agrees with voxelToXr for scene positions", () => {
    const cell = lonLatToVoxel(DAM);
    const origin = { x: cell.x, y: 0, z: cell.z };
    for (const yaw of [0, 63, -120]) {
      const a = anchorAt(yaw);
      const t = worldTransform(a, origin);
      const group = new THREE.Object3D();
      group.position.set(t.position.x, t.position.y, t.position.z);
      group.rotation.y = t.yaw;
      group.scale.setScalar(t.scale);
      group.updateMatrixWorld();
      for (const scene of [
        { x: 0, y: 0, z: 0 },
        { x: 5.5, y: 2, z: -9.25 },
        { x: -30, y: 0, z: 44 },
      ]) {
        const viaGroup = new THREE.Vector3(scene.x, scene.y, scene.z).applyMatrix4(group.matrixWorld);
        const world = { x: scene.x + origin.x, y: scene.y + origin.y, z: scene.z + origin.z };
        expectClose(viaGroup, voxelToXr(a, world), 4); // float32-free but large numbers: 0.1 mm is plenty
      }
    }
  });

  it("lifts the group onto the measured floor", () => {
    const cell = lonLatToVoxel(DAM);
    const origin = { x: cell.x, y: 0, z: cell.z };
    const t = worldTransform(createAnchor(DAM, 10, 0.02), origin);
    expect(t.position.y).toBeCloseTo(0.02, 12);
    // A scene point on the ground layer (y = 0) lands on the floor.
    const a = createAnchor(DAM, 77, -0.15);
    const group = new THREE.Object3D();
    const u = worldTransform(a, origin);
    group.position.set(u.position.x, u.position.y, u.position.z);
    group.rotation.y = u.yaw;
    group.scale.setScalar(u.scale);
    group.updateMatrixWorld();
    expect(new THREE.Vector3(4, 0, -3).applyMatrix4(group.matrixWorld).y).toBeCloseTo(-0.15, 9);
  });

  it("keeps the numbers small when the origin is the GPS voxel", () => {
    const cell = lonLatToVoxel(DAM);
    const t = worldTransform(anchorAt(10), { x: cell.x, y: 0, z: cell.z });
    expect(Math.hypot(t.position.x, t.position.z)).toBeLessThan(1);
  });
});

describe("rotateAnchor", () => {
  it("turns voxel north by the given degrees, counter-clockwise for positive", () => {
    const a = anchorAt(0);
    expect(xrHeading(dirToXr(a, { x: 0, y: 0, z: -1 }))).toBeCloseTo(0, 9);
    expect(xrHeading(dirToXr(rotateAnchor(a, 5), { x: 0, y: 0, z: -1 }))).toBeCloseTo(355, 9);
    expect(xrHeading(dirToXr(rotateAnchor(a, -5), { x: 0, y: 0, z: -1 }))).toBeCloseTo(5, 9);
    expect(xrHeading(dirToXr(rotateAnchor(rotateAnchor(a, 5), 5), { x: 0, y: 0, z: -1 }))).toBeCloseTo(350, 9);
  });

  it("keeps the world point under the pivot where it is", () => {
    const a = anchorAt(30);
    const pivot = { x: 4, z: -6 };
    const under = xrToVoxel(a, { x: pivot.x, y: 0, z: pivot.z });
    const b = rotateAnchor(a, 5, pivot);
    expectClose(voxelToXr(b, under), { x: pivot.x, y: 0, z: pivot.z }, 6);
    expect(b.scale).toBe(a.scale);
  });

  it("keeps the floor height when rotating", () => {
    const a = createAnchor(DAM, 30, 0.02);
    expect(rotateAnchor(a, 5).floorY).toBe(0.02);
    expect(rotateAnchor(a, -5, { x: 2, z: 1 }).floorY).toBe(0.02);
  });

  it("rotates about the XR origin by default and undoes cleanly", () => {
    const a = anchorAt(-75);
    const back = rotateAnchor(rotateAnchor(a, 5), -5);
    expect(back.yaw).toBeCloseTo(a.yaw, 12);
    expect(back.center.x).toBeCloseTo(a.center.x, 6);
    expect(back.center.z).toBeCloseTo(a.center.z, 6);
  });
});

describe("surfaceTarget (real-world hit -> voxel to place)", () => {
  const a = anchorAt(0);
  const gpsCell = lonLatToVoxel(DAM);

  it("places in the ground-layer cell under a floor hit", () => {
    // Floor right at the XR origin: the GPS voxel.
    expect(surfaceTarget(a, { x: 0, y: 0, z: 0 })).toEqual({ x: gpsCell.x, y: 0, z: gpsCell.z });
  });

  it("clamps floor hits slightly below y = 0 to the ground layer", () => {
    expect(surfaceTarget(a, { x: 0, y: -0.04, z: 0 })!.y).toBe(0);
    expect(surfaceTarget(a, { x: 0, y: 0.03, z: 0 })!.y).toBe(0);
  });

  it("finds the right cell further away, with the yaw applied", () => {
    // yaw 0: XR -Z is north. Two voxels north and one east of the GPS point.
    const s = a.scale;
    const center = lonLatToWorld(DAM);
    const expected = {
      x: Math.floor(center.x + 1),
      y: 0,
      z: Math.floor(center.z - 2),
    };
    expect(surfaceTarget(a, { x: 1 * s, y: 0, z: -2 * s })).toEqual(expected);
    // Turned 90° counter-clockwise: XR -Z is now east. Same real spot seen in XR: rotate the offset.
    const b = anchorAt(90);
    expect(surfaceTarget(b, { x: -2 * s, y: 0, z: -1 * s })).toEqual(expected);
  });

  it("stacks on raised surfaces (a table one voxel up)", () => {
    expect(surfaceTarget(a, { x: 0, y: a.scale * 1.2, z: 0 })!.y).toBe(1);
  });

  it("refuses targets above the build limit", () => {
    expect(surfaceTarget(a, { x: 0, y: 1000, z: 0 })).toBeNull();
  });
});
