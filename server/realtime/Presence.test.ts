import { beforeEach, describe, expect, it } from "vitest";
import type { Pose, ServerMessage } from "@/shared/protocol";
import { Presence, poseColumn } from "./Presence";
import { Rooms } from "./rooms";

/** Pose with the camera at voxel (x, 10, z). */
const at = (x: number, z: number): Pose => ({ position: { x: x + 0.5, y: 10, z: z + 0.5 }, quaternion: [0, 0, 0, 1] });

let rooms: Rooms<string>;
let presence: Presence<string>;
let inbox: Map<string, ServerMessage[]>;

/** Messages a member received since the last call. */
const take = (member: string) => {
  const list = inbox.get(member) ?? [];
  inbox.set(member, []);
  return list;
};
const types = (member: string) => take(member).map((m) => `${m.type}${"id" in m ? `:${m.id}` : ""}`);

const ids: Record<string, number> = { a: 1, b: 2, c: 3 };
const move = (m: string, x: number, z: number) => presence.move(m, { id: ids[m], username: m.toUpperCase() }, at(x, z));
const subscribe = (m: string, column: string) => {
  rooms.join(column, m);
  presence.subscribed(m, column);
};
const unsubscribe = (m: string, column: string) => {
  rooms.leave(column, m);
  presence.unsubscribed(m, column);
};

beforeEach(() => {
  rooms = new Rooms();
  inbox = new Map();
  presence = new Presence(rooms, (to, data) => {
    if (!inbox.has(to)) inbox.set(to, []);
    inbox.get(to)!.push(JSON.parse(data));
  });
});

describe("poseColumn", () => {
  it("uses the column of the voxel the camera is in", () => {
    expect(poseColumn(at(0, 0))).toBe("0,0");
    expect(poseColumn(at(15, 16))).toBe("0,1");
    expect(poseColumn({ ...at(0, 0), position: { x: -0.1, y: 0, z: -16.5 } })).toBe("-1,-2");
  });
});

describe("Presence", () => {
  it("sends join, then poses, to members subscribed to the player's column", () => {
    subscribe("a", "0,0");
    move("b", 3, 3);
    const [join] = take("a");
    expect(join).toEqual({ type: "player:join", id: 2, username: "B", pose: at(3, 3) });
    move("b", 4, 3);
    expect(take("a")).toEqual([{ type: "player:pose", id: 2, pose: at(4, 3) }]);
  });

  it("never shows players to themselves", () => {
    subscribe("a", "0,0");
    move("a", 1, 1);
    expect(take("a")).toEqual([]);
  });

  it("ignores members subscribed elsewhere", () => {
    subscribe("a", "5,5");
    move("b", 3, 3);
    expect(take("a")).toEqual([]);
  });

  it("sends leave when the player moves out of view and join when it comes back", () => {
    subscribe("a", "0,0");
    move("b", 3, 3);
    move("b", 40, 3); // column 2,0: a isn't subscribed there
    expect(types("a")).toEqual(["player:join:2", "player:leave:2"]);
    move("b", 41, 3);
    expect(take("a")).toEqual([]);
    move("b", 1, 1);
    expect(types("a")).toEqual(["player:join:2"]);
  });

  it("keeps poses flowing when moving between two watched columns", () => {
    subscribe("a", "0,0");
    subscribe("a", "1,0");
    move("b", 3, 3);
    move("b", 20, 3);
    expect(types("a")).toEqual(["player:join:2", "player:pose:2"]);
  });

  it("shows players that are already there when someone subscribes", () => {
    move("b", 3, 3);
    move("c", 70, 3); // column 4,0
    subscribe("a", "0,0");
    expect(types("a")).toEqual(["player:join:2"]);
    subscribe("a", "0,0"); // repeated: no duplicate join
    expect(take("a")).toEqual([]);
  });

  it("hides players in a column when unsubscribing from it", () => {
    subscribe("a", "0,0");
    subscribe("a", "1,0");
    move("b", 3, 3);
    move("c", 20, 3);
    take("a");
    unsubscribe("a", "0,0");
    expect(types("a")).toEqual(["player:leave:2"]);
    move("b", 4, 4);
    expect(take("a")).toEqual([]); // not watching b any more
    move("c", 21, 3);
    expect(types("a")).toEqual(["player:pose:3"]);
  });

  it("removes a disconnected player from everyone's view", () => {
    subscribe("a", "0,0");
    subscribe("c", "0,0");
    move("b", 3, 3);
    take("a");
    take("c");
    presence.remove("b");
    expect(types("a")).toEqual(["player:leave:2"]);
    expect(types("c")).toEqual(["player:leave:2"]);
    expect(presence.playerCount).toBe(0);
  });

  it("forgets a disconnected watcher, so it isn't messaged again", () => {
    subscribe("a", "0,0");
    move("b", 3, 3);
    take("a");
    rooms.leave("0,0", "a");
    presence.remove("a");
    move("b", 4, 4);
    move("b", 40, 40);
    expect(take("a")).toEqual([]);
  });

  it("only knows about players after their first pose", () => {
    subscribe("a", "0,0");
    rooms.join("0,0", "b"); // b subscribed but never moved
    presence.subscribed("b", "0,0");
    expect(take("a")).toEqual([]);
    expect(presence.playerCount).toBe(0);
  });
});
