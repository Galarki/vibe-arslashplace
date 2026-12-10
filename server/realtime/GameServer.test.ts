import { beforeEach, describe, expect, it } from "vitest";
import { POSE_INTERVAL_MS, type ServerMessage } from "@/shared/protocol";
import { MemoryUserStore, MemoryWorldStore } from "../stores/memory";
import { GameServer, type SessionHandle } from "./GameServer";

/** A fake connection that records what the server sends. */
class FakeClient {
  received: ServerMessage[] = [];
  closed = false;
  handle!: SessionHandle;

  connectTo(server: GameServer) {
    this.handle = server.connect({
      send: (data) => this.received.push(JSON.parse(data)),
      close: () => (this.closed = true),
    });
    return this;
  }

  send(message: unknown) {
    return this.handle.onMessage(JSON.stringify(message));
  }

  last() {
    return this.received.at(-1);
  }

  take() {
    const all = this.received;
    this.received = [];
    return all;
  }
}

let server: GameServer;
/** Fake clock for the server (ms). */
let clock: number;

beforeEach(() => {
  clock = 1_000_000;
  server = new GameServer({
    users: new MemoryUserStore(),
    world: new MemoryWorldStore(),
    config: { cooldownMs: 0, maxColumnsPerClient: 4 },
    now: () => clock,
  });
});

async function joined(username: string) {
  const client = new FakeClient().connectTo(server);
  await client.send({ type: "hello", username });
  client.take();
  return client;
}

describe("hello", () => {
  it("claims a username and returns a token once", async () => {
    const client = new FakeClient().connectTo(server);
    await client.send({ type: "hello", username: "alice" });
    const welcome = client.last();
    expect(welcome).toMatchObject({ type: "welcome", user: { username: "alice" }, cooldownMs: 0 });
    expect(welcome?.type === "welcome" && welcome.token).toBeTruthy();
  });

  it("resumes with a token, without sending it again", async () => {
    const first = new FakeClient().connectTo(server);
    await first.send({ type: "hello", username: "alice" });
    const { token, user } = first.last() as Extract<ServerMessage, { type: "welcome" }>;

    const second = new FakeClient().connectTo(server);
    await second.send({ type: "hello", token });
    expect(second.last()).toEqual({ type: "welcome", user, cooldownMs: 0 });
  });

  it("rejects taken names, unknown tokens, empty hellos and double hellos", async () => {
    await joined("alice");
    const c = new FakeClient().connectTo(server);
    await c.send({ type: "hello", username: "ALICE" });
    expect(c.last()).toMatchObject({ type: "error", code: "username_taken" });
    await c.send({ type: "hello", token: "x".repeat(43) });
    expect(c.last()).toMatchObject({ type: "error", code: "invalid_token" });
    await c.send({ type: "hello" });
    expect(c.last()).toMatchObject({ type: "error", code: "bad_message" });
    await c.send({ type: "hello", username: "bob" });
    await c.send({ type: "hello", username: "carol" });
    expect(c.last()).toMatchObject({ type: "error", code: "bad_message", message: "Already authenticated" });
  });

  it("requires hello before anything else", async () => {
    const c = new FakeClient().connectTo(server);
    await c.send({ type: "place", x: 0, y: 0, z: 0, color: 0 });
    expect(c.last()).toMatchObject({ type: "error", code: "not_authenticated" });
  });

  it("reports invalid messages", async () => {
    const c = new FakeClient().connectTo(server);
    await c.handle.onMessage("{nope");
    expect(c.last()).toEqual({ type: "error", code: "bad_message", message: "Invalid JSON" });
  });
});

describe("subscriptions and voxels", () => {
  it("sends a column snapshot on subscribe", async () => {
    const alice = await joined("alice");
    await alice.send({ type: "place", x: 3, y: 0, z: 3, color: 4 });
    alice.take();

    const bob = await joined("bob");
    await bob.send({ type: "subscribe", columns: [{ cx: 0, cz: 0 }, { cx: 1, cz: 0 }] });
    expect(bob.take()).toEqual([
      { type: "column", cx: 0, cz: 0, voxels: [{ x: 3, y: 0, z: 3, color: 4 }] },
      { type: "column", cx: 1, cz: 0, voxels: [] },
    ]);
  });

  it("broadcasts places and deletes only to subscribers of that column", async () => {
    const alice = await joined("alice");
    const bob = await joined("bob");
    const carol = await joined("carol");
    await bob.send({ type: "subscribe", columns: [{ cx: 0, cz: 0 }] });
    await carol.send({ type: "subscribe", columns: [{ cx: 5, cz: 5 }] });
    bob.take();
    carol.take();

    await alice.send({ type: "place", x: 1, y: 2, z: 3, color: 7 });
    const placed = { type: "voxel", action: "place", x: 1, y: 2, z: 3, color: 7, by: "alice" };
    expect(bob.take()).toEqual([placed]);
    expect(alice.take()).toEqual([placed]); // confirmation for the sender
    expect(carol.take()).toEqual([]);

    await bob.send({ type: "delete", x: 1, y: 2, z: 3 });
    const deleted = { type: "voxel", action: "delete", x: 1, y: 2, z: 3, by: "bob" };
    expect(bob.take()).toEqual([deleted]);
    expect(alice.take()).toEqual([]); // not subscribed, and not the sender this time
  });

  it("doesn't send the sender a duplicate when they are subscribed", async () => {
    const alice = await joined("alice");
    await alice.send({ type: "subscribe", columns: [{ cx: 0, cz: 0 }] });
    alice.take();
    await alice.send({ type: "place", x: 0, y: 0, z: 0, color: 0 });
    expect(alice.take()).toHaveLength(1);
  });

  it("rejects placing on occupied and deleting empty voxels", async () => {
    const alice = await joined("alice");
    await alice.send({ type: "place", x: 0, y: 0, z: 0, color: 0 });
    await alice.send({ type: "place", x: 0, y: 0, z: 0, color: 1 });
    expect(alice.last()).toMatchObject({ type: "error", code: "occupied" });
    await alice.send({ type: "delete", x: 9, y: 9, z: 9 });
    expect(alice.last()).toMatchObject({ type: "error", code: "empty" });
  });

  it("stops broadcasting after unsubscribe and disconnect", async () => {
    const alice = await joined("alice");
    const bob = await joined("bob");
    await bob.send({ type: "subscribe", columns: [{ cx: 0, cz: 0 }, { cx: 1, cz: 0 }] });
    expect(server.roomCount).toBe(2);
    await bob.send({ type: "unsubscribe", columns: [{ cx: 0, cz: 0 }] });
    expect(server.roomCount).toBe(1);
    bob.take();

    await alice.send({ type: "place", x: 0, y: 0, z: 0, color: 0 });
    expect(bob.take()).toEqual([]);

    bob.handle.onClose();
    expect(server.roomCount).toBe(0);
    expect(server.connectionCount).toBe(1);
  });

  it("limits the number of subscribed columns", async () => {
    const alice = await joined("alice");
    const columns = Array.from({ length: 6 }, (_, i) => ({ cx: i, cz: 0 }));
    await alice.send({ type: "subscribe", columns });
    const msgs = alice.take();
    expect(msgs.filter((m) => m.type === "column")).toHaveLength(4);
    expect(msgs.at(-1)).toMatchObject({ type: "error", code: "rate_limited" });
  });

  it("handles one client's messages in order", async () => {
    const alice = await joined("alice");
    // Fired without awaiting each other: the delete must still see the place.
    const p1 = alice.send({ type: "place", x: 0, y: 0, z: 0, color: 0 });
    const p2 = alice.send({ type: "delete", x: 0, y: 0, z: 0 });
    await Promise.all([p1, p2]);
    expect(alice.take().map((m) => (m.type === "voxel" ? m.action : m.type))).toEqual(["place", "delete"]);
  });
});

describe("presence", () => {
  const pose = (x: number, z: number) => ({ position: { x, y: 20, z }, quaternion: [0, 0, 0, 1] });

  /** Sends a pose, a comfortable POSE_INTERVAL_MS after the previous one. */
  async function moveTo(client: FakeClient, x: number, z: number) {
    clock += POSE_INTERVAL_MS;
    await client.send({ type: "pose", pose: pose(x, z) });
  }

  it("shows a nearby player joining, moving and disconnecting", async () => {
    const alice = await joined("alice");
    const bob = await joined("bob");
    await alice.send({ type: "subscribe", columns: [{ cx: 0, cz: 0 }] });
    alice.take();

    await moveTo(bob, 5.5, 6.5);
    const join = alice.take();
    expect(join).toEqual([{ type: "player:join", id: expect.any(Number), username: "bob", pose: pose(5.5, 6.5) }]);
    const id = (join[0] as Extract<ServerMessage, { type: "player:join" }>).id;

    await moveTo(bob, 7, 6.5);
    expect(alice.take()).toEqual([{ type: "player:pose", id, pose: pose(7, 6.5) }]);
    expect(bob.take()).toEqual([]); // bob doesn't see himself

    bob.handle.onClose();
    expect(alice.take()).toEqual([{ type: "player:leave", id }]);
    expect(server.playerCount).toBe(0);
  });

  it("shows players already standing in a column you subscribe to", async () => {
    const alice = await joined("alice");
    const bob = await joined("bob");
    await moveTo(bob, 20, 20); // column 1,1
    await alice.send({ type: "subscribe", columns: [{ cx: 0, cz: 0 }, { cx: 1, cz: 1 }] });
    const msgs = alice.take();
    expect(msgs.filter((m) => m.type === "player:join")).toHaveLength(1);

    await alice.send({ type: "unsubscribe", columns: [{ cx: 1, cz: 1 }] });
    expect(alice.take()).toMatchObject([{ type: "player:leave" }]);
  });

  it("treats the same user in two tabs as two players", async () => {
    const watcher = await joined("watcher");
    await watcher.send({ type: "subscribe", columns: [{ cx: 0, cz: 0 }] });
    watcher.take();
    const tab1 = new FakeClient().connectTo(server);
    await tab1.send({ type: "hello", username: "alice" });
    const { token } = tab1.last() as Extract<ServerMessage, { type: "welcome" }>;
    const tab2 = new FakeClient().connectTo(server);
    await tab2.send({ type: "hello", token });
    await moveTo(tab1, 1, 1);
    await moveTo(tab2, 2, 2);
    const joins = watcher.take().filter((m) => m.type === "player:join");
    expect(joins).toHaveLength(2);
    expect(new Set(joins.map((m) => (m as { id: number }).id)).size).toBe(2);
  });

  it("drops poses that arrive faster than half the pose interval", async () => {
    const alice = await joined("alice");
    const bob = await joined("bob");
    await alice.send({ type: "subscribe", columns: [{ cx: 0, cz: 0 }] });
    alice.take();
    await moveTo(bob, 1, 1);
    clock += POSE_INTERVAL_MS / 2 - 1;
    await bob.send({ type: "pose", pose: pose(2, 2) }); // 49 ms after the last accepted one: dropped
    clock += 1;
    await bob.send({ type: "pose", pose: pose(3, 3) }); // 50 ms after it: accepted
    const poses = alice.take().filter((m) => m.type === "player:pose");
    expect(poses).toHaveLength(1);
    expect(poses[0]).toMatchObject({ pose: pose(3, 3) });
  });

  it("requires hello before sending poses", async () => {
    const c = new FakeClient().connectTo(server);
    await c.send({ type: "pose", pose: pose(0, 0) });
    expect(c.last()).toMatchObject({ type: "error", code: "not_authenticated" });
    expect(server.playerCount).toBe(0);
  });
});
