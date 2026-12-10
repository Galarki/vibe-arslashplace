import { describe, expect, it } from "vitest";
import { lonLatToVoxel } from "@/shared/coords";
import { arTarget } from "./aim";
import { createAnchor } from "./anchor";

const DAM = { lat: 52.3731, lon: 4.8936 };
const anchor = createAnchor(DAM, 0);
const cell = lonLatToVoxel(DAM);
const ORIGIN = { x: cell.x, y: 0, z: cell.z };
const UP = { x: 0, y: 1, z: 0 };

// The top face of the voxel at the origin cell, 2 m away.
const voxelTop = { point: { x: 0.5, y: 1, z: 0.5 }, normal: UP, distance: 2 };
// The floor right under the XR origin (= the origin cell), at some distance.
const floor = (distance: number) => ({ point: { x: 0, y: 0, z: 0 }, distance });

describe("arTarget", () => {
  it("places on the floor cell when only a real surface is hit", () => {
    expect(arTarget("place", anchor, ORIGIN, null, floor(1.5))).toEqual(ORIGIN);
  });

  it("has nothing to delete on a real surface", () => {
    expect(arTarget("delete", anchor, ORIGIN, null, floor(1.5))).toBeNull();
  });

  it("aims at nothing when nothing is hit", () => {
    expect(arTarget("place", anchor, ORIGIN, null, null)).toBeNull();
  });

  it("prefers a voxel in front of the surface: place on top / delete it", () => {
    expect(arTarget("place", anchor, ORIGIN, voxelTop, floor(3))).toEqual({ ...ORIGIN, y: 1 });
    expect(arTarget("delete", anchor, ORIGIN, voxelTop, floor(3))).toEqual(ORIGIN);
  });

  it("uses the voxel when no surface is found (e.g. looking at a tower against the sky)", () => {
    expect(arTarget("delete", anchor, ORIGIN, voxelTop, null)).toEqual(ORIGIN);
  });

  it("uses the surface when it is nearer than the voxel (voxel hidden behind a real wall)", () => {
    expect(arTarget("place", anchor, ORIGIN, voxelTop, floor(1))).toEqual(ORIGIN);
    expect(arTarget("delete", anchor, ORIGIN, voxelTop, floor(1))).toBeNull();
  });
});
