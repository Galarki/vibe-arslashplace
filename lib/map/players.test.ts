import { describe, expect, it } from "vitest";
import { lonLatToMercator, lonLatToVoxel, mercatorToVoxel } from "@/shared/coords";
import { avatarColor } from "@/engine/PlayerAvatars";
import { markerColor, poseToMercator } from "./players";

const pose = (x: number, y: number, z: number) => ({ position: { x, y, z }, quaternion: [0, 0, 0, 1] as [number, number, number, number] });

describe("markerColor", () => {
  it("matches the 3D avatar colour", () => {
    for (const name of ["alice", "bob", "bot1234", "Dilano_2", "x-y-z", ""]) {
      expect(markerColor(name)).toBe(avatarColor(name));
    }
  });
});

describe("poseToMercator", () => {
  it("flips z into Mercator y", () => {
    expect(poseToMercator(pose(10.5, 3, 20.25))).toEqual([10.5, -20.25]);
    expect(poseToMercator(pose(0, 0, 0))).toEqual([0, 0]);
  });

  it("puts a player standing on a voxel inside that voxel on the map", () => {
    const voxel = lonLatToVoxel({ lat: 52.3731, lon: 4.8936 });
    const [x, y] = poseToMercator(pose(voxel.x + 0.5, 4, voxel.z + 0.5));
    expect(mercatorToVoxel({ x, y })).toEqual(voxel);
    // And close to the lon/lat that voxel came from (within one voxel).
    const m = lonLatToMercator({ lat: 52.3731, lon: 4.8936 });
    expect(Math.abs(x - m.x)).toBeLessThan(1);
    expect(Math.abs(y - m.y)).toBeLessThan(1);
  });
});
