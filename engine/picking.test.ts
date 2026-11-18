import { describe, expect, it } from "vitest";
import { MAX_Y } from "@/shared/world";
import { pickTarget } from "./picking";

const ORIGIN = { x: 0, y: 0, z: 0 };
const UP = { x: 0, y: 1, z: 0 };

describe("pickTarget", () => {
  it("places on the ground in the cell that was hit", () => {
    expect(pickTarget("place", { x: 2.3, y: 0, z: -4.7 }, UP, ORIGIN)).toEqual({ x: 2, y: 0, z: -5 });
  });

  it("can't delete the ground", () => {
    expect(pickTarget("delete", { x: 2.3, y: 0, z: -4.7 }, UP, ORIGIN)).toBeNull();
  });

  it("places on top of / deletes the voxel whose top face was hit", () => {
    // Top face of voxel (2,0,3) is at y = 1.
    const hit = { x: 2.5, y: 1, z: 3.5 };
    expect(pickTarget("place", hit, UP, ORIGIN)).toEqual({ x: 2, y: 1, z: 3 });
    expect(pickTarget("delete", hit, UP, ORIGIN)).toEqual({ x: 2, y: 0, z: 3 });
  });

  it("handles side faces, including negative directions", () => {
    // -X face of voxel (5,0,0) is at x = 5.
    const hit = { x: 5, y: 0.5, z: 0.5 };
    const minusX = { x: -1, y: 0, z: 0 };
    expect(pickTarget("place", hit, minusX, ORIGIN)).toEqual({ x: 4, y: 0, z: 0 });
    expect(pickTarget("delete", hit, minusX, ORIGIN)).toEqual({ x: 5, y: 0, z: 0 });
  });

  it("adds the render origin back to get world coordinates", () => {
    const origin = { x: 544753, y: 0, z: -6867870 };
    expect(pickTarget("place", { x: 0.5, y: 0, z: 0.5 }, UP, origin)).toEqual(origin);
  });

  it("refuses targets above the build limit", () => {
    expect(pickTarget("place", { x: 0.5, y: MAX_Y + 1, z: 0.5 }, UP, ORIGIN)).toBeNull();
  });
});
