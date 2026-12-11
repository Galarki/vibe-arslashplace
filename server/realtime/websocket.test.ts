/**
 * Integration test: a real HTTP server + real WebSocket clients, without Next.
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { WS_PATH, type ServerMessage } from "@/shared/protocol";
import { MemoryUserStore, MemoryWorldStore } from "../stores/memory";
import { GameServer } from "./GameServer";
import { createRealtime } from "./websocket";

let http: Server;
let realtime: ReturnType<typeof createRealtime>;
let url: string;
const sockets: WebSocket[] = [];

beforeEach(async () => {
  const game = new GameServer({
    users: new MemoryUserStore(),
    world: new MemoryWorldStore(),
    config: { cooldownMs: 0, maxColumnsPerClient: 64 },
  });
  realtime = createRealtime(game);
  http = createServer((_req, res) => res.end("ok"));
  http.on("upgrade", (req, socket, head) => {
    if (!realtime.handleUpgrade(req, socket, head)) socket.destroy();
  });
  await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}`;
});

afterEach(async () => {
  for (const s of sockets.splice(0)) s.terminate();
  await realtime.close();
  await new Promise((resolve) => http.close(resolve));
});

/** Opens a client that queues incoming messages so none are missed. */
async function open(path = WS_PATH) {
  const ws = new WebSocket(url + path);
  sockets.push(ws);
  const inbox: ServerMessage[] = [];
  const waiters: ((m: ServerMessage) => void)[] = [];
  ws.on("message", (data) => {
    const msg = JSON.parse(data.toString()) as ServerMessage;
    const waiter = waiters.shift();
    if (waiter) waiter(msg);
    else inbox.push(msg);
  });
  await new Promise((resolve, reject) => {
    ws.once("open", resolve);
    ws.once("error", reject);
  });
  return {
    ws,
    send: (m: unknown) => ws.send(JSON.stringify(m)),
    next: () =>
      new Promise<ServerMessage>((resolve) => {
        const queued = inbox.shift();
        if (queued) resolve(queued);
        else waiters.push(resolve);
      }),
  };
}

describe("WebSocket transport", () => {
  it("syncs a placed voxel between two clients", async () => {
    const alice = await open();
    const bob = await open();

    alice.send({ type: "hello", username: "alice" });
    bob.send({ type: "hello", username: "bob" });
    expect(await alice.next()).toMatchObject({ type: "welcome", user: { username: "alice" } });
    expect(await bob.next()).toMatchObject({ type: "welcome", user: { username: "bob" } });

    bob.send({ type: "subscribe", columns: [{ cx: 0, cz: 0 }] });
    expect(await bob.next()).toEqual({ type: "column", cx: 0, cz: 0, voxels: [] });

    alice.send({ type: "place", x: 2, y: 0, z: 2, color: 4 });
    const expected = { type: "voxel", action: "place", x: 2, y: 0, z: 2, color: 4, by: "alice" };
    expect(await bob.next()).toEqual(expected);
    expect(await alice.next()).toEqual(expected);
  });

  it("rejects upgrades on other paths", async () => {
    await expect(open("/not-ws")).rejects.toThrow();
  });

  it("closes the connection on binary frames", async () => {
    const c = await open();
    const closed = new Promise<number>((resolve) => c.ws.once("close", resolve));
    c.ws.send(Buffer.from([1, 2, 3]));
    expect(await closed).toBe(1003);
  });
});

describe("connections per address", () => {
  /** A separate server with a low limit, optionally trusting X-Forwarded-For. */
  async function limitedServer(trustProxy: boolean) {
    const game = new GameServer({
      users: new MemoryUserStore(),
      world: new MemoryWorldStore(),
      config: { cooldownMs: 0, maxColumnsPerClient: 64 },
    });
    const rt = createRealtime(game, { maxConnectionsPerIp: 3, trustProxy });
    const srv = createServer();
    srv.on("upgrade", (req, socket, head) => {
      if (!rt.handleUpgrade(req, socket, head)) socket.destroy();
    });
    await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", resolve));
    const base = `ws://127.0.0.1:${(srv.address() as AddressInfo).port}${WS_PATH}`;
    return {
      /** Resolves "open", or the HTTP status the server refused with. */
      connect(forwardedFor?: string) {
        const ws = new WebSocket(base, forwardedFor ? { headers: { "x-forwarded-for": forwardedFor } } : {});
        sockets.push(ws);
        return new Promise<string>((resolve) => {
          ws.once("open", () => resolve("open"));
          ws.once("unexpected-response", (_req, res) => resolve(String(res.statusCode)));
          ws.once("error", () => resolve("error"));
        });
      },
      async close() {
        await rt.close();
        await new Promise((resolve) => srv.close(resolve));
      },
    };
  }

  it("refuses connections over the limit with HTTP 429, and allows new ones once some close", async () => {
    const s = await limitedServer(false);
    const results = [];
    for (let i = 0; i < 4; i++) results.push(await s.connect());
    expect(results).toEqual(["open", "open", "open", "429"]);

    sockets.find((w) => w.readyState === WebSocket.OPEN)!.close();
    await new Promise((r) => setTimeout(r, 100));
    expect(await s.connect()).toBe("open");
    await s.close();
  });

  it("ignores X-Forwarded-For unless the proxy is trusted", async () => {
    const s = await limitedServer(false);
    const results = [];
    for (let i = 0; i < 4; i++) results.push(await s.connect(`198.51.100.${i}`)); // fake, all from 127.0.0.1
    expect(results.at(-1)).toBe("429");
    await s.close();
  });

  it("counts each forwarded address separately behind a trusted proxy", async () => {
    const s = await limitedServer(true);
    const results = [];
    for (let i = 0; i < 6; i++) results.push(await s.connect(`198.51.100.${i % 2}`)); // two visitors, 3 each
    expect(results).toEqual(["open", "open", "open", "open", "open", "open"]);
    expect(await s.connect("198.51.100.0")).toBe("429");
    await s.close();
  });
});
