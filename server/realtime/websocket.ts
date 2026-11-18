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
import type { GameServer } from "./GameServer";

export interface RealtimeOptions {
  /** How often to ping clients; a client that misses a ping is dropped. */
  heartbeatMs?: number;
}

export function createRealtime(game: GameServer, { heartbeatMs = 30_000 }: RealtimeOptions = {}) {
  // maxPayload: ws closes the connection (code 1009) on bigger frames.
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES });
  const alive = new WeakMap<WebSocket, boolean>();

  wss.on("connection", (ws) => {
    alive.set(ws, true);
    ws.on("pong", () => alive.set(ws, true));

    const session = game.connect({
      send: (data) => {
        if (ws.readyState === WebSocket.OPEN) ws.send(data);
      },
      close: (code, reason) => ws.close(code, reason),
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
