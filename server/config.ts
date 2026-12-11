/**
 * Server configuration from environment variables (see .env.example).
 * Read after Next.js has loaded the .env files.
 */
/**
 * Default address to listen on: the IPv4 loopback, not "localhost".
 *
 * "localhost" resolves to either ::1 (IPv6) or 127.0.0.1 (IPv4), and the
 * server only listens on whichever comes first. Browsers on this PC try both,
 * so they never notice, but `adb reverse` (phone testing over USB) always
 * connects to 127.0.0.1 and gets nothing when the server picked ::1.
 * Listening on 127.0.0.1 works for both; http://localhost:3000 still opens it.
 */
export const DEFAULT_HOST = "127.0.0.1";

function int(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`Environment variable ${name} must be a non-negative integer, got "${raw}"`);
  }
  return value;
}

export function loadConfig() {
  return {
    port: int("PORT", 3000),
    hostname: process.env.HOST || DEFAULT_HOST,
    databasePath: process.env.DATABASE_PATH || "./data/arslashplace.db",
    cooldownMs: int("PLACE_COOLDOWN_MS", 0),
    maxColumnsPerClient: int("MAX_COLUMNS_PER_CLIENT", 1024),
    maxConnectionsPerIp: int("MAX_CONNECTIONS_PER_IP", 16),
    // Only behind a reverse proxy that sets X-Forwarded-For (see README, Caddy).
    trustProxy: process.env.TRUST_PROXY === "1" || process.env.TRUST_PROXY === "true",
  };
}

export type Config = ReturnType<typeof loadConfig>;
