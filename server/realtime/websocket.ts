/**
 * Glue between the `ws` library and the GameServer.
 *
 * The WebSocketServer runs in `noServer` mode: it doesn't listen by itself.
 * Instead, server.ts passes it HTTP upgrade requests for WS_PATH, so one HTTP
 * server (and one port) serves both Next.js and the WebSocket.
 */
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocket, WebSocketServer } from "ws";
import { MAX_MESSAGE_BYTES, WS_PATH } from "@/shared/protocol";
import { clientIp } from "./clientIp";
import type { GameServer } from "./GameServer";

export interface RealtimeOptions {
  /** How often to ping clients; a client that misses a ping is dropped. */
  heartbeatMs?: number;
  /** Open WebSockets allowed per client address; more are refused with HTTP 429. */
  maxConnectionsPerIp?: number;
  /** Behind a reverse proxy we control: take the client address from X-Forwarded-For. */
  trustProxy?: boolean;
}

export function createRealtime(
  game: GameServer,
  { heartbeatMs = 30_000, maxConnectionsPerIp = 16, trustProxy = false }: RealtimeOptions = {},
) {
  // maxPayload: ws closes the connection (code 1009) on bigger frames.
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES });
  const alive = new WeakMap<WebSocket, boolean>();
  /** Open connections per client address. */
  const perIp = new Map<string, number>();

  wss.on("connection", (ws, req: IncomingMessage) => {
    alive.set(ws, true);
    ws.on("pong", () => alive.set(ws, true));

    const ip = clientIp(req, trustProxy);
    perIp.set(ip, (perIp.get(ip) ?? 0) + 1);
    ws.on("close", () => {
      const left = (perIp.get(ip) ?? 1) - 1;
      if (left > 0) perIp.set(ip, left);
      else perIp.delete(ip);
    });

    const session = game.connect({
      send: (data) => {
        if (ws.readyState === WebSocket.OPEN) ws.send(data);
      },
      close: (code, reason) => ws.close(code, reason),
      ip,
    });

    ws.on("message", (data, isBinary) => {
      if (isBinary) return ws.close(1003, "Binary messages are not supported");
      void session.onMessage(data.toString());
    });
    ws.on("close", () => session.onClose());
    ws.on("error", () => ws.terminate());
  });

  // Heartbeat: detects connections that died without a close frame (e.g. a
  // phone that lost signal), so they don't stay subscribed forever.
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!alive.get(ws)) {
        ws.terminate();
        continue;
      }
      alive.set(ws, false);
      ws.ping();
    }
  }, heartbeatMs);
  heartbeat.unref();

  return {
    /**
     * Handles the upgrade if it's for WS_PATH. Returns false otherwise, so the
     * caller can leave it to Next.js (which handles its own HMR socket).
     */
    handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): boolean {
      const { pathname } = new URL(req.url ?? "/", "http://localhost");
      if (pathname !== WS_PATH) return false;
      // Too many open connections from this address: refuse before upgrading.
      if ((perIp.get(clientIp(req, trustProxy)) ?? 0) >= maxConnectionsPerIp) {
        socket.end("HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
        return true;
      }
      wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
      return true;
    },

    close(): Promise<void> {
      clearInterval(heartbeat);
      for (const ws of wss.clients) ws.close(1001, "Server shutting down");
      return new Promise((resolve) => wss.close(() => resolve()));
    },
  };
}
