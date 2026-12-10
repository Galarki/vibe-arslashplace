import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { PALETTE } from "@/shared/palette";
import type { Pose } from "@/shared/protocol";
import { avatarColor, PlayerAvatars, smoothingStep } from "./PlayerAvatars";

const ORIGIN = { x: 544753, y: 0, z: -6867870 };
const pose = (dx: number, y: number, dz: number, quaternion: Pose["quaternion"] = [0, 0, 0, 1]): Pose => ({
  position: { x: ORIGIN.x + dx, y, z: ORIGIN.z + dz },
  quaternion,
});
const make = () => new PlayerAvatars(ORIGIN, () => null);

/** Runs `seconds` of 60 fps frames. */
function run(avatars: PlayerAvatars, seconds: number) {
  for (let i = 0; i < seconds * 60; i++) avatars.update(1 / 60);
}

describe("avatarColor", () => {
  it("is a palette colour and stable per username", () => {
    const hexes = PALETTE.map((c) => c.hex.toLowerCase());
    for (const name of ["alice", "bob", "x", "Galarki", "tester1"]) {
      expect(hexes).toContain(avatarColor(name).toLowerCase());
      expect(avatarColor(name)).toBe(avatarColor(name));
    }
  });

  it("spreads different names over several colours", () => {
    const colours = new Set(Array.from({ length: 50 }, (_, i) => avatarColor(`player${i}`)));
    expect(colours.size).toBeGreaterThan(8);
  });
});

describe("smoothingStep", () => {
  it("is 0 for no time, approaches 1 for long times, and is frame-rate independent", () => {
    expect(smoothingStep(0)).toBe(0);
    expect(smoothingStep(10)).toBeCloseTo(1);
    // Two 1/120 s steps cover the same distance as one 1/60 s step.
    const half = smoothingStep(1 / 120);
    expect(1 - (1 - half) ** 2).toBeCloseTo(smoothingStep(1 / 60));
  });
});

describe("PlayerAvatars", () => {
  it("places a joined player relative to the render origin", () => {
    const a = make();
    a.join(1, "bob", pose(3, 20, -4));
    expect(a.count).toBe(1);
    const root = a.group.children[0];
    expect(root.position.toArray()).toEqual([3, 20, -4]);
  });

  it("glides towards new poses instead of jumping", () => {
    const a = make();
    a.join(1, "bob", pose(0, 10, 0));
    a.move(1, pose(10, 10, 0));
    a.update(1 / 60);
    const after1 = a.positionOf(1)!.x - ORIGIN.x;
    expect(after1).toBeGreaterThan(0);
    expect(after1).toBeLessThan(5);
    run(a, 1);
    expect(a.positionOf(1)!.x - ORIGIN.x).toBeCloseTo(10, 3);
  });

  it("turns towards the new rotation smoothly", () => {
    const a = make();
    a.join(1, "bob", pose(0, 10, 0));
    const turned = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2);
    a.move(1, pose(0, 10, 0, turned.toArray() as Pose["quaternion"]));
    const head = (a.group.children[0] as THREE.Group).children[0];
    a.update(1 / 60);
    expect(head.quaternion.angleTo(turned)).toBeGreaterThan(0.1);
    run(a, 1);
    expect(head.quaternion.angleTo(turned)).toBeLessThan(1e-3);
  });

  it("snaps across big jumps (teleports)", () => {
    const a = make();
    a.join(1, "bob", pose(0, 10, 0));
    a.move(1, pose(5000, 10, 0));
    a.update(1 / 60);
    expect(a.positionOf(1)!.x - ORIGIN.x).toBe(5000);
  });

  it("ignores poses for unknown players and doesn't duplicate on a second join", () => {
    const a = make();
    a.move(7, pose(1, 1, 1));
    expect(a.count).toBe(0);
    a.join(1, "bob", pose(0, 10, 0));
    a.join(1, "bob", pose(1, 10, 0));
    expect(a.count).toBe(1);
    expect(a.group.children).toHaveLength(1);
  });

  it("removes players on leave and clear", () => {
    const a = make();
    a.join(1, "bob", pose(0, 10, 0));
    a.join(2, "carol", pose(1, 10, 0));
    a.leave(1);
    a.leave(99); // unknown: no-op
    expect(a.count).toBe(1);
    a.clear();
    expect(a.count).toBe(0);
    expect(a.group.children).toHaveLength(0);
  });

  it("moves avatars when the render origin changes", () => {
    const a = make();
    a.join(1, "bob", pose(3, 20, -4));
    a.setOrigin({ x: ORIGIN.x + 600, y: 0, z: ORIGIN.z - 100 });
    expect(a.group.children[0].position.toArray()).toEqual([3 - 600, 20, -4 + 100]);
  });

  it("hides avatars right next to your own camera", () => {
    const a = make();
    a.join(1, "bob", pose(3, 20, -4));
    const root = a.group.children[0];
    a.update(1 / 60, { x: 3, y: 20, z: -4 }); // same spot
    expect(root.visible).toBe(false);
    a.update(1 / 60, { x: 3, y: 23.5, z: -4 }); // 3.5 voxels away
    expect(root.visible).toBe(false);
    a.update(1 / 60, { x: 3, y: 25, z: -4 }); // 5 voxels away: shown
    expect(root.visible).toBe(true);
    a.update(1 / 60); // no camera given: always visible
    expect(root.visible).toBe(true);
  });

  it("draws the tether from under the head down to the ground", () => {
    const a = make();
    a.join(1, "bob", pose(0, 20, 0));
    const tether = (a.group.children[0] as THREE.Group).children[1] as THREE.Line;
    const p = tether.geometry.getAttribute("position");
    expect(p.getY(0)).toBeCloseTo(-0.4);
    expect(p.getY(1)).toBe(-20); // root is at y=20, ground at 0
  });
});
