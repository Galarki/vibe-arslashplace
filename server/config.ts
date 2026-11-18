/**
 * Server configuration from environment variables (see .env.example).
 * Read after Next.js has loaded the .env files.
 */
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
    hostname: process.env.HOST || "localhost",
    databasePath: process.env.DATABASE_PATH || "./data/arslashplace.db",
    cooldownMs: int("PLACE_COOLDOWN_MS", 0),
    maxColumnsPerClient: int("MAX_COLUMNS_PER_CLIENT", 1024),
  };
}

export type Config = ReturnType<typeof loadConfig>;
