/**
 * GameSocket against a real server (Node's built-in WebSocket as the client).
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { WS_PATH, type ServerMessage } from "@/shared/protocol";
import { GameServer } from "@/server/realtime/GameServer";
import { createRealtime } from "@/server/realtime/websocket";
import { MemoryUserStore, MemoryWorldStore } from "@/server/stores/memory";
import { GameSocket, type SocketStatus, type TokenStorage } from "./socket";

let http: Server;
let realtime: ReturnType<typeof createRealtime>;
let url: string;
const sockets: GameSocket[] = [];

beforeEach(async () => {
  const game = new GameServer({
    users: new MemoryUserStore(),
    world: new MemoryWorldStore(),
    config: { cooldownMs: 0, maxColumnsPerClient: 64 },
  });
  realtime = createRealtime(game);
  http = createServer();
  http.on("upgrade", (req, socket, head) => realtime.handleUpgrade(req, socket, head));
  await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}${WS_PATH}`;
});

afterEach(async () => {
  for (const s of sockets.splice(0)) s.close();
  await realtime.close();
  await new Promise((resolve) => http.close(resolve));
});

function memoryStorage(): TokenStorage & { token: string | null } {
  return {
    token: null,
    get() {
      return this.token;
    },
    set(t) {
      this.token = t;
    },
    clear() {
      this.token = null;
    },
  };
}

function makeSocket(storage = memoryStorage()) {
  const socket = new GameSocket({ url, storage, minBackoffMs: 10, maxBackoffMs: 50 });
  sockets.push(socket);
  return { socket, storage };
}

function waitForStatus(socket: GameSocket, status: SocketStatus) {
  return new Promise<void>((resolve) => {
    const off = socket.onStatus((s) => {
      if (s === status) {
        queueMicrotask(() => off());
        resolve();
      }
    });
  });
}

function waitFor<T extends ServerMessage["type"]>(socket: GameSocket, type: T) {
  return new Promise<Extract<ServerMessage, { type: T }>>((resolve) => {
    const off = socket.on(type, (m) => {
      off();
      resolve(m);
    });
  });
}

describe("GameSocket", () => {
  it("claims a username and stores the token", async () => {
    const { socket, storage } = makeSocket();
    socket.connect();
    await waitForStatus(socket, "needs_username");
    socket.claim("alice");
    await waitForStatus(socket, "ready");
    expect(socket.user?.username).toBe("alice");
    expect(storage.token).toHaveLength(43);
  });

  it("logs in with a stored token on the next visit", async () => {
    const first = makeSocket();
    first.socket.connect();
    await waitForStatus(first.socket, "needs_username");
    first.socket.claim("alice");
    await waitForStatus(first.socket, "ready");
    first.socket.close();

    const second = makeSocket(first.storage);
    second.socket.connect();
    await waitForStatus(second.socket, "ready");
    expect(second.socket.user?.username).toBe("alice");
  });

  it("clears a stale token and asks for a username", async () => {
    const storage = memoryStorage();
    storage.token = "t".repeat(43);
    const { socket } = makeSocket(storage);
    socket.connect();
    await waitForStatus(socket, "needs_username");
    expect(storage.token).toBeNull();
  });

  it("reconnects, logs in again and re-subscribes after a drop", async () => {
    const { socket } = makeSocket();
    socket.connect();
    await waitForStatus(socket, "needs_username");
    socket.claim("alice");
    await waitForStatus(socket, "ready");
    socket.subscribe([{ cx: 0, cz: 0 }]);
    await waitFor(socket, "column");

    // Kill the connection from the server side.
    const reconnected = waitForStatus(socket, "reconnecting");
    const resubscribed = waitFor(socket, "column");
    await realtime.close();
    realtime = createRealtime(
      new GameServer({
        users: new MemoryUserStore(),
        world: new MemoryWorldStore(),
        config: { cooldownMs: 0, maxColumnsPerClient: 64 },
      }),
    );
    await reconnected;
    // New server doesn't know the token -> needs a username again; claim it.
    await waitForStatus(socket, "needs_username");
    socket.claim("alice");
    expect(await resubscribed).toMatchObject({ type: "column", cx: 0, cz: 0 });
  });

  it("sends poses only once logged in, and they reach nearby players", async () => {
    const alice = makeSocket().socket;
    alice.connect();
    await waitForStatus(alice, "needs_username");
    alice.claim("alice");
    await waitForStatus(alice, "ready");
    alice.subscribe([{ cx: 0, cz: 0 }]);
    await waitFor(alice, "column");

    const bob = makeSocket().socket;
    const errors: string[] = [];
    bob.on("error", (m) => errors.push(m.code));
    bob.connect();
    await waitForStatus(bob, "needs_username");
    const early = { position: { x: 1, y: 5, z: 1 }, quaternion: [0, 0, 0, 1] as [number, number, number, number] };
    bob.pose(early); // not logged in yet: must be dropped, not sent
    bob.claim("bob");
    await waitForStatus(bob, "ready");

    const joined = waitFor(alice, "player:join");
    const pose = { ...early, position: { x: 5.5, y: 12, z: 6.25 } };
    bob.pose(pose);
    expect(await joined).toMatchObject({ type: "player:join", username: "bob", pose });
    expect(errors).toEqual([]); // the early pose didn't cause "not_authenticated"
  });

  it("reconnectNow reconnects at once instead of waiting for the backoff", async () => {
    const storage = memoryStorage();
    const socket = new GameSocket({ url, storage, minBackoffMs: 60_000, maxBackoffMs: 60_000 });
    sockets.push(socket);
    socket.connect();
    await waitForStatus(socket, "needs_username");
    socket.claim("alice");
    await waitForStatus(socket, "ready");

    const reconnecting = waitForStatus(socket, "reconnecting");
    await realtime.close(); // the next automatic retry is 30-60 s away
    realtime = createRealtime(
      new GameServer({
        users: new MemoryUserStore(),
        world: new MemoryWorldStore(),
        config: { cooldownMs: 0, maxColumnsPerClient: 64 },
      }),
    );
    await reconnecting;
    const t0 = Date.now();
    socket.reconnectNow();
    await waitForStatus(socket, "needs_username"); // new server: connected again
    expect(Date.now() - t0).toBeLessThan(5000);
  });

  it("reconnectNow replaces an open connection and fetches fresh column snapshots", async () => {
    const { socket } = makeSocket();
    socket.connect();
    await waitForStatus(socket, "needs_username");
    socket.claim("alice");
    await waitForStatus(socket, "ready");
    socket.subscribe([{ cx: 0, cz: 0 }]);
    await waitFor(socket, "column");

    const snapshot = waitFor(socket, "column");
    socket.reconnectNow(); // the old connection looked fine, but may have missed messages
    expect(await snapshot).toMatchObject({ type: "column", cx: 0, cz: 0 });
    expect(socket.status).toBe("ready");
  });
});
