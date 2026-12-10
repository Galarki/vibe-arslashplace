import { describe, expect, it } from "vitest";
import { POSE_INTERVAL_MS, poseSchema, type Pose } from "@/shared/protocol";
import { cameraPose, PoseThrottle } from "./pose";

const ORIGIN = { x: 544753, y: 0, z: -6867870 };
const pose = (x: number): Pose => ({ position: { x, y: 10, z: 0 }, quaternion: [0, 0, 0, 1] });

describe("cameraPose", () => {
  it("adds the render origin and rounds", () => {
    const p = cameraPose({ x: 1.23456, y: 14.0049, z: -2.5 }, [0.123456, -0.5, 0, 0.8571], ORIGIN);
    expect(p.position).toEqual({ x: 544754.23, y: 14, z: -6867872.5 });
    expect(p.quaternion).toEqual([0.1235, -0.5, 0, 0.8571]);
  });

  it("always passes the server's validation", () => {
    // Rounding can push a component of a unit quaternion just past 1.
    const p = cameraPose({ x: 0, y: 0, z: 0 }, [1.00004, -1.00004, -0, 0], ORIGIN);
    expect(poseSchema.safeParse(p).success).toBe(true);
    expect(Object.is(p.quaternion[2], -0)).toBe(false);
  });
});

describe("PoseThrottle", () => {
  it("sends the first pose right away", () => {
    expect(new PoseThrottle().poll(0, pose(1))).toEqual(pose(1));
  });

  it("waits an interval between sends", () => {
    const t = new PoseThrottle();
    t.poll(0, pose(1));
    expect(t.poll(POSE_INTERVAL_MS - 1, pose(2))).toBeNull();
    expect(t.poll(POSE_INTERVAL_MS, pose(2))).toEqual(pose(2));
  });

  it("doesn't resend an unchanged pose", () => {
    const t = new PoseThrottle();
    t.poll(0, pose(1));
    expect(t.poll(1000, pose(1))).toBeNull();
    expect(t.poll(5000, pose(1))).toBeNull();
  });

  it("sends the final pose after movement stops", () => {
    const t = new PoseThrottle();
    let sent: Pose | null = null;
    // Moving every 16 ms frame for a while, then standing still at x=30.
    for (let frame = 0; frame <= 60; frame++) {
      const x = Math.min(frame, 30);
      sent = t.poll(frame * 16, pose(x)) ?? sent;
    }
    expect(sent).toEqual(pose(30));
  });

  it("sends again after reset, even if nothing changed", () => {
    const t = new PoseThrottle();
    t.poll(0, pose(1));
    t.reset();
    expect(t.poll(1, pose(1))).toEqual(pose(1));
  });
});
