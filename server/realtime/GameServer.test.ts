import { beforeEach, describe, expect, it } from "vitest";
import { POSE_INTERVAL_MS, type ServerMessage } from "@/shared/protocol";
import { MemoryUserStore, MemoryWorldStore } from "../stores/memory";
import { GameServer, type SessionHandle } from "./GameServer";

/** A fake connection that records what the server sends. */
class FakeClient {
  received: ServerMessage[] = [];
  closed = false;
  handle!: SessionHandle;

  connectTo(server: GameServer, ip = "203.0.113.1") {
    this.handle = server.connect({
      send: (data) => this.received.push(JSON.parse(data)),
      close: () => (this.closed = true),
      ip,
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

describe("edit cooldown", () => {
  /** A server with a 3 s cooldown, using the shared fake clock. */
  function cooldownServer() {
    return new GameServer({
      users: new MemoryUserStore(),
      world: new MemoryWorldStore(),
      config: { cooldownMs: 3000, maxColumnsPerClient: 4 },
      now: () => clock,
    });
  }
  async function login(srv: GameServer, username: string) {
    const c = new FakeClient().connectTo(srv);
    await c.send({ type: "hello", username });
    return c;
  }

  it("starts after an edit and refuses edits until it is over", async () => {
    const srv = cooldownServer();
    const alice = await login(srv, "alice");
    alice.take();
    await alice.send({ type: "place", x: 0, y: 0, z: 0, color: 1 });
    expect(alice.take()).toEqual([
      { type: "cooldown", ms: 3000 },
      { type: "voxel", action: "place", x: 0, y: 0, z: 0, color: 1, by: "alice" },
    ]);

    clock += 1000;
    await alice.send({ type: "place", x: 1, y: 0, z: 0, color: 1 });
    expect(alice.take()).toEqual([
      { type: "cooldown", ms: 2000 },
      { type: "error", code: "cooldown", message: "Wait 2 s before the next edit" },
    ]);

    clock += 2000;
    await alice.send({ type: "delete", x: 0, y: 0, z: 0 }); // deleting counts as an edit too
    expect(alice.take().map((m) => m.type)).toEqual(["cooldown", "voxel"]);
  });

  it("is shared by all of a user's connections", async () => {
    const srv = cooldownServer();
    const tab1 = new FakeClient().connectTo(srv);
    await tab1.send({ type: "hello", username: "alice" });
    const { token } = tab1.last() as Extract<ServerMessage, { type: "welcome" }>;
    const tab2 = new FakeClient().connectTo(srv);
    await tab2.send({ type: "hello", token });
    tab1.take();
    tab2.take();

    await tab1.send({ type: "place", x: 0, y: 0, z: 0, color: 1 });
    expect(tab2.take()).toEqual([{ type: "cooldown", ms: 3000 }]); // the other tab is told too
    await tab2.send({ type: "place", x: 1, y: 0, z: 0, color: 1 });
    expect(tab2.last()).toMatchObject({ type: "error", code: "cooldown" });
  });

  it("doesn't count edits that change nothing", async () => {
    const srv = cooldownServer();
    const alice = await login(srv, "alice");
    const bob = await login(srv, "bob");
    await bob.send({ type: "place", x: 5, y: 0, z: 5, color: 2 });
    alice.take();
    await alice.send({ type: "place", x: 5, y: 0, z: 5, color: 1 }); // occupied
    await alice.send({ type: "delete", x: 9, y: 0, z: 9 }); // empty
    await alice.send({ type: "place", x: 6, y: 0, z: 5, color: 1 }); // allowed straight away
    expect(alice.take().map((m) => (m.type === "error" ? m.code : m.type))).toEqual([
      "occupied",
      "empty",
      "cooldown",
      "voxel",
    ]);
  });

  it("can't be dodged by sending two edits at once", async () => {
    const srv = cooldownServer();
    const alice = await login(srv, "alice");
    alice.take();
    await Promise.all([
      alice.send({ type: "place", x: 0, y: 0, z: 0, color: 1 }),
      alice.send({ type: "place", x: 1, y: 0, z: 0, color: 1 }),
    ]);
    expect(alice.take().filter((m) => m.type === "voxel")).toHaveLength(1);
  });

  it("is off with cooldownMs 0: no cooldown messages at all", async () => {
    const alice = await joined("alice"); // the default server has no cooldown
    await alice.send({ type: "place", x: 0, y: 0, z: 0, color: 1 });
    await alice.send({ type: "place", x: 1, y: 0, z: 0, color: 1 });
    expect(alice.take().map((m) => m.type)).toEqual(["voxel", "voxel"]);
  });
});

describe("rate limits", () => {
  it("drops messages over the limit and says so at most once a second", async () => {
    const alice = await joined("alice");
    const sends = [];
    for (let i = 0; i < 100; i++) sends.push(alice.send({ type: "unsubscribe", columns: [{ cx: i, cz: 0 }] }));
    await Promise.all(sends);
    const errors = alice.take().filter((m) => m.type === "error");
    expect(errors).toEqual([{ type: "error", code: "rate_limited", message: "Too many messages, slow down" }]);
    expect(alice.closed).toBe(false);

    clock += 1000; // refilled 30 tokens, and a second has passed
    await alice.send({ type: "subscribe", columns: [{ cx: 0, cz: 0 }] });
    expect(alice.take()).toMatchObject([{ type: "column" }]);
  });

  it("closes a connection that keeps flooding", async () => {
    const alice = await joined("alice");
    const sends = [];
    for (let i = 0; i < 300; i++) sends.push(alice.send({ type: "unsubscribe", columns: [{ cx: 0, cz: 0 }] }));
    await Promise.all(sends);
    expect(alice.closed).toBe(true);
  });

  it("refuses more than 20 new usernames from one address, other addresses unaffected", async () => {
    const results: string[] = [];
    for (let i = 0; i < 21; i++) {
      const c = new FakeClient().connectTo(server, "198.51.100.5");
      await c.send({ type: "hello", username: `spam${i}` });
      results.push(c.last()!.type === "error" ? (c.last() as { code: string }).code : c.last()!.type);
    }
    expect(results.filter((r) => r === "welcome")).toHaveLength(20);
    expect(results.at(-1)).toBe("rate_limited");

    const other = new FakeClient().connectTo(server, "198.51.100.6");
    await other.send({ type: "hello", username: "legit" });
    expect(other.last()).toMatchObject({ type: "welcome" });

    clock += 30_000; // one more claim every 30 s
    const later = new FakeClient().connectTo(server, "198.51.100.5");
    await later.send({ type: "hello", username: "spam21" });
    expect(later.last()).toMatchObject({ type: "welcome" });
  });

  it("doesn't limit logging in with a token", async () => {
    const first = new FakeClient().connectTo(server, "198.51.100.7");
    await first.send({ type: "hello", username: "alice" });
    const { token } = first.last() as Extract<ServerMessage, { type: "welcome" }>;
    for (let i = 0; i < 10; i++) {
      const c = new FakeClient().connectTo(server, "198.51.100.7");
      await c.send({ type: "hello", token });
      expect(c.last()).toMatchObject({ type: "welcome" });
    }
  });
});
