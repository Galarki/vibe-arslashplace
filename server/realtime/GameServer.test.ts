import { beforeEach, describe, expect, it } from "vitest";
import type { ServerMessage } from "@/shared/protocol";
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

beforeEach(() => {
  server = new GameServer({
    users: new MemoryUserStore(),
    world: new MemoryWorldStore(),
    config: { cooldownMs: 0, maxColumnsPerClient: 4 },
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
