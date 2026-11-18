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
