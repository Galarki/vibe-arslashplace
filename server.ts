/**
 * Custom server: one Node HTTP server for both Next.js and the WebSocket.
 *
 *   HTTP requests            -> Next.js
 *   Upgrade on /ws           -> our WebSocket server (server/realtime)
 *   Other upgrades (HMR)     -> Next.js. Next attaches its own "upgrade"
 *                               listener on the first request and ignores
 *                               paths it doesn't own, so the two don't clash.
 *
 * Run with `npm run dev` (tsx watch) or `npm start` after `npm run build`.
 */
import { createServer } from "node:http";
import next from "next";
import { DEFAULT_HOST, loadConfig } from "./server/config";
import { openDatabase } from "./server/db/client";
import { GameServer } from "./server/realtime/GameServer";
import { createRealtime } from "./server/realtime/websocket";
import { SqliteUserStore, SqliteWorldStore } from "./server/stores/sqlite";
import { WS_PATH } from "./shared/protocol";

const dev = process.env.NODE_ENV !== "production";
const log = (message: string) => console.log(`[ws] ${message}`);

async function main() {
  // Next loads .env* files during prepare(), so read our config after it.
  const preliminary = { port: Number(process.env.PORT) || 3000, hostname: process.env.HOST || DEFAULT_HOST };
  const app = next({ dev, ...preliminary });
  const handle = app.getRequestHandler();
  await app.prepare();
  const config = loadConfig();

  const database = openDatabase(config.databasePath);
  console.log(`> Database at ${config.databasePath}`);

  const game = new GameServer({
    users: new SqliteUserStore(database.db),
    world: new SqliteWorldStore(database.db),
    config: { cooldownMs: config.cooldownMs, maxColumnsPerClient: config.maxColumnsPerClient },
    log,
  });
  const realtime = createRealtime(game, {
    maxConnectionsPerIp: config.maxConnectionsPerIp,
    trustProxy: config.trustProxy,
  });

  const server = createServer((req, res) => handle(req, res));
  server.on("upgrade", (req, socket, head) => {
    realtime.handleUpgrade(req, socket, head);
  });

  server.listen(config.port, config.hostname, () => {
    console.log(`> Ready on http://${config.hostname}:${config.port} (${dev ? "development" : "production"})`);
    console.log(`> WebSocket on ws://${config.hostname}:${config.port}${WS_PATH}`);
  });

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`> ${signal} received, shutting down`);
    await realtime.close();
    server.close();
    await app.close();
    database.close();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
