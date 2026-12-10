import { describe, expect, it } from "vitest";
import { lonLatToVoxel } from "@/shared/coords";
import { aimAtFloor, arTarget, MAX_FLOOR_DISTANCE_M, type FloorHit, type Ray } from "./aim";
import { createAnchor, lonLatToWorld } from "./anchor";

const DAM = { lat: 52.3731, lon: 4.8936 };
const FLOOR_Y = 0.02;
const anchor = createAnchor(DAM, 0, FLOOR_Y);
const cell = lonLatToVoxel(DAM);
const ORIGIN = { x: cell.x, y: 0, z: cell.z };
const UP = { x: 0, y: 1, z: 0 };

/** A phone held 1.5 m up, looking straight down at the XR origin. */
const straightDown: Ray = { origin: { x: 0, y: 1.5, z: 0 }, direction: { x: 0, y: -1, z: 0 } };

describe("aimAtFloor (ray vs the floor plane)", () => {
  it("hits the plane at the floor height, in the cell under the ray", () => {
    const hit = aimAtFloor(anchor, straightDown)!;
    expect(hit.point).toEqual({ x: 0, y: FLOOR_Y, z: 0 });
    expect(hit.distance).toBeCloseTo(1.5 - FLOOR_Y, 12);
    expect(hit.target).toEqual({ x: cell.x, y: 0, z: cell.z });
  });

  it("works with a slanted, non-unit ray (45 degrees down, looking along -Z)", () => {
    const hit = aimAtFloor(anchor, { origin: { x: 0, y: 1.02, z: 0 }, direction: { x: 0, y: -2, z: -2 } })!;
    expect(hit.point.x).toBeCloseTo(0, 12);
    expect(hit.point.y).toBe(FLOOR_Y);
    expect(hit.point.z).toBeCloseTo(-1, 12);
    expect(hit.distance).toBeCloseTo(Math.SQRT2, 12);
    // One metre north (yaw 0: XR -Z is north) is 1 / scale voxels north.
    const center = lonLatToWorld(DAM);
    expect(hit.target).toEqual({ x: cell.x, y: 0, z: Math.floor(center.z - 1 / anchor.scale) });
  });

  it("always answers at voxel y = 0, wherever the floor is", () => {
    for (const floorY of [-0.4, 0, 0.3]) {
      const a = createAnchor(DAM, 0, floorY);
      const hit = aimAtFloor(a, { origin: { x: 0, y: floorY + 1.4, z: 0 }, direction: { x: 0, y: -1, z: 0 } })!;
      expect(hit.target).toEqual({ x: cell.x, y: 0, z: cell.z });
      expect(hit.point.y).toBe(floorY);
    }
  });

  it("does not care what is in between (a table at 0.75 m): the plane is the floor", () => {
    const hit = aimAtFloor(anchor, { origin: { x: 0, y: 1.3, z: 0 }, direction: { x: 0, y: -1, z: -0.5 } })!;
    expect(hit.target!.y).toBe(0);
    expect(hit.point.y).toBe(FLOOR_Y);
  });

  it("needs the ray to point downwards", () => {
    expect(aimAtFloor(anchor, { origin: straightDown.origin, direction: { x: 0, y: 0, z: -1 } })).toBeNull();
    expect(aimAtFloor(anchor, { origin: straightDown.origin, direction: { x: 0, y: 1, z: -1 } })).toBeNull();
    expect(aimAtFloor(anchor, { origin: straightDown.origin, direction: { x: 0, y: 0, z: 0 } })).toBeNull();
  });

  it("has no floor ahead when the camera is below it", () => {
    expect(aimAtFloor(anchor, { origin: { x: 0, y: -0.5, z: 0 }, direction: { x: 0, y: -1, z: 0 } })).toBeNull();
  });

  it("gives up beyond the maximum distance", () => {
    // 1.5 m up, tilted so the floor is just inside / just outside MAX_FLOOR_DISTANCE_M.
    const along = (d: number): Ray => {
      const h = 1.5 - FLOOR_Y;
      const run = Math.sqrt(d * d - h * h);
      return { origin: { x: 0, y: 1.5, z: 0 }, direction: { x: 0, y: -h, z: -run } };
    };
    expect(aimAtFloor(anchor, along(MAX_FLOOR_DISTANCE_M - 0.1))).not.toBeNull();
    expect(aimAtFloor(anchor, along(MAX_FLOOR_DISTANCE_M + 0.1))).toBeNull();
  });
});

// The top face of the voxel at the origin cell, 2 m away.
const voxelTop = { point: { x: 0.5, y: 1, z: 0.5 }, normal: UP, distance: 2 };
const floorAt = (distance: number): FloorHit => ({ point: { x: 0, y: FLOOR_Y, z: 0 }, distance, target: ORIGIN });

describe("arTarget", () => {
  it("places in the ground-layer cell when only the floor is in the way", () => {
    expect(arTarget("place", ORIGIN, null, floorAt(1.5))).toEqual(ORIGIN);
  });

  it("has nothing to delete on the floor", () => {
    expect(arTarget("delete", ORIGIN, null, floorAt(1.5))).toBeNull();
  });

  it("aims at nothing when there is no floor point (unknown floor, looking up)", () => {
    expect(arTarget("place", ORIGIN, null, null)).toBeNull();
  });

  it("aims at nothing when the floor point is outside the world", () => {
    expect(arTarget("place", ORIGIN, null, { ...floorAt(1), target: null })).toBeNull();
  });

  it("prefers a voxel in front of the floor: place on top / delete it", () => {
    expect(arTarget("place", ORIGIN, voxelTop, floorAt(3))).toEqual({ ...ORIGIN, y: 1 });
    expect(arTarget("delete", ORIGIN, voxelTop, floorAt(3))).toEqual(ORIGIN);
  });

  it("uses the voxel when there is no floor point (e.g. a tower against the sky, or floor unknown)", () => {
    expect(arTarget("delete", ORIGIN, voxelTop, null)).toEqual(ORIGIN);
    expect(arTarget("place", ORIGIN, voxelTop, null)).toEqual({ ...ORIGIN, y: 1 });
  });

  it("uses the floor when it is nearer than the voxel", () => {
    expect(arTarget("place", ORIGIN, voxelTop, floorAt(1))).toEqual(ORIGIN);
    expect(arTarget("delete", ORIGIN, voxelTop, floorAt(1))).toBeNull();
  });
});
