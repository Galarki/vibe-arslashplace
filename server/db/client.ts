/**
 * Opens the SQLite database and brings its schema up to date.
 */
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import * as schema from "./schema";

export type Db = BetterSQLite3Database<typeof schema>;

/** Resolved from the project root, which is where npm scripts run. */
const MIGRATIONS_DIR = join(process.cwd(), "server", "db", "migrations");

/** Opens (or creates) the database at `path`. Use ":memory:" for tests. */
export function openDatabase(path: string): { db: Db; close: () => void } {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });

  const sqlite = new Database(path);
  // WAL: readers don't block the writer, and writes are faster.
  sqlite.pragma("journal_mode = WAL");
  // SQLite doesn't enforce foreign keys unless asked to.
  sqlite.pragma("foreign_keys = ON");

  const db = drizzle({ client: sqlite, schema });
  migrate(db, { migrationsFolder: MIGRATIONS_DIR });

  return { db, close: () => sqlite.close() };
}
