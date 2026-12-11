/**
 * The game server: all realtime game logic, independent of the transport.
 *
 * It doesn't know about `ws`. A connection is anything that can `send` a string
 * and `close`, which keeps this class easy to unit-test with fake connections.
 * `websocket.ts` connects it to real WebSockets.
 */
import { columnKey, voxelToColumn } from "@/shared/chunks";
import {
  parseClientMessage,
  POSE_INTERVAL_MS,
  type ClientMessage,
  type ColumnRef,
  type ErrorCode,
  type PublicUser,
  type ServerMessage,
} from "@/shared/protocol";
import type { UserStore, WorldStore } from "../stores/types";
import { KeyedLimiter, TokenBucket } from "./limits";
import { Presence } from "./Presence";
import { Rooms } from "./rooms";

export interface Connection {
  send(data: string): void;
  close(code?: number, reason?: string): void;
  /** The client's address, for per-address limits (see clientIp.ts). */
  ip?: string;
}

export interface GameServerConfig {
  /** Minimum time between two edits (place or delete) by one user. 0 = off. */
  cooldownMs: number;
  /** Max columns one client may be subscribed to at once. */
  maxColumnsPerClient: number;
}

export interface GameServerDeps {
  users: UserStore;
  world: WorldStore;
  config: GameServerConfig;
  log?: (message: string) => void;
  /** Clock in ms, replaceable in tests. */
  now?: () => number;
}

/** Poses closer together than this are dropped (clients send every POSE_INTERVAL_MS). */
const MIN_POSE_GAP_MS = POSE_INTERVAL_MS / 2;

/**
 * Messages per connection: bursts of up to MESSAGE_BURST, on average at most
 * MESSAGES_PER_SECOND. A normal client sends 10 poses a second plus the odd
 * subscribe or edit, far below this.
 */
const MESSAGE_BURST = 60;
const MESSAGES_PER_SECOND = 30;
/** A connection that keeps flooding (this many dropped messages within FLOOD_WINDOW_MS) is closed. */
const FLOOD_DROPS = 150;
const FLOOD_WINDOW_MS = 10_000;
/**
 * New usernames per address: 20 at once, then one more every 30 s. Generous
 * on purpose: a school class or a café shares one address behind its router.
 * Enough to stop a script filling the database, not a group joining together.
 */
const CLAIM_BURST = 20;
const CLAIMS_PER_SECOND = 1 / 30;

/** What the transport layer gets back for each new connection. */
export interface SessionHandle {
  onMessage(raw: string): Promise<void>;
  onClose(): void;
}

class Session {
  user: PublicUser | null = null;
  /** When the last accepted pose arrived. */
  lastPoseAt = -Infinity;
  /** Message rate limit (see MESSAGE_BURST). */
  readonly bucket: TokenBucket;
  /** Dropped messages in the current flood window, and when it started. */
  drops = 0;
  dropsSince = 0;
  /** When we last told this client to slow down (at most once a second). */
  lastSlowDownAt = -Infinity;
  readonly columns = new Set<string>();
  /** Messages from one client are handled one at a time, in order. */
  queue: Promise<void> = Promise.resolve();

  /** `id` identifies this connection to other players (see player:join). */
  constructor(
    readonly conn: Connection,
    readonly id: number,
    now: number,
  ) {
    this.bucket = new TokenBucket(MESSAGE_BURST, MESSAGES_PER_SECOND, now);
  }

  send(message: ServerMessage) {
    this.conn.send(JSON.stringify(message));
  }

  error(code: ErrorCode, message: string) {
    this.send({ type: "error", code, message });
  }
}

export class GameServer {
  readonly #users: UserStore;
  readonly #world: WorldStore;
  readonly #config: GameServerConfig;
  readonly #log: (message: string) => void;
  readonly #now: () => number;
  readonly #rooms = new Rooms<Session>();
  readonly #presence = new Presence<Session>(this.#rooms, (to, data) => to.conn.send(data));
  readonly #sessions = new Set<Session>();
  /** User id -> when (server clock, ms) that user may edit again. */
  readonly #cooldowns = new Map<number, number>();
  /** New usernames per client address. */
  readonly #claims = new KeyedLimiter(CLAIM_BURST, CLAIMS_PER_SECOND);
  #nextSessionId = 1;

  constructor({ users, world, config, log = () => {}, now = Date.now }: GameServerDeps) {
    this.#users = users;
    this.#world = world;
    this.#config = config;
    this.#log = log;
    this.#now = now;
  }

  get connectionCount() {
    return this.#sessions.size;
  }

  connect(conn: Connection): SessionHandle {
    const session = new Session(conn, this.#nextSessionId++, this.#now());
    this.#sessions.add(session);

    return {
      onMessage: (raw) => {
        // Checked before queueing, so a flood can't pile up work.
        if (!session.bucket.take(this.#now())) {
          this.#dropped(session);
          return session.queue;
        }
        session.queue = session.queue
          .then(() => this.#handle(session, raw))
          .catch((err) => {
            this.#log(`Error handling message: ${err instanceof Error ? err.stack : err}`);
            session.error("bad_message", "Internal server error");
          });
        return session.queue;
      },
      onClose: () => this.#disconnect(session),
    };
  }

  // --- Dispatch ---------------------------------------------------------------

  async #handle(session: Session, raw: string) {
    const parsed = parseClientMessage(raw);
    if (!parsed.ok) return session.error("bad_message", parsed.error);
    const msg = parsed.message;

    if (msg.type === "hello") return this.#hello(session, msg);
    if (!session.user) return session.error("not_authenticated", "Send hello first");

    switch (msg.type) {
      case "subscribe":
        return this.#subscribe(session, msg.columns);
      case "unsubscribe":
        return this.#unsubscribe(session, msg.columns);
      case "place":
        return this.#place(session, session.user, msg);
      case "delete":
        return this.#delete(session, session.user, msg);
      case "pose":
        return this.#pose(session, session.user, msg);
    }
  }

  // --- Handlers ---------------------------------------------------------------

  async #hello(session: Session, msg: Extract<ClientMessage, { type: "hello" }>) {
    if (session.user) return session.error("bad_message", "Already authenticated");
    const { cooldownMs } = this.#config;

    if (msg.token) {
      const user = await this.#users.findByToken(msg.token);
      if (!user) return session.error("invalid_token", "Unknown token, claim a username instead");
      session.user = user;
      this.#log(`${user.username} reconnected`);
      return session.send({ type: "welcome", user, cooldownMs });
    }

    if (msg.username) {
      // Every attempt counts (taken names too), so nobody can fill the database with accounts.
      if (!this.#claims.take(session.conn.ip ?? "unknown", this.#now())) {
        return session.error("rate_limited", "Too many new usernames from your address. Try again in a few minutes.");
      }
      const claimed = await this.#users.claim(msg.username);
      if (!claimed) return session.error("username_taken", `"${msg.username}" is already taken`);
      session.user = claimed.user;
      this.#log(`${claimed.user.username} claimed their username`);
      return session.send({ type: "welcome", user: claimed.user, token: claimed.token, cooldownMs });
    }

    session.error("bad_message", "hello needs a token or a username");
  }

  async #subscribe(session: Session, columns: ColumnRef[]) {
    for (const column of columns) {
      const key = columnKey(column);
      if (session.columns.has(key)) continue;
      if (session.columns.size >= this.#config.maxColumnsPerClient) {
        return session.error("rate_limited", "Subscribed to too many columns");
      }
      session.columns.add(key);
      this.#rooms.join(key, session);
      this.#presence.subscribed(session, key);
      const voxels = await this.#world.getColumn(column);
      session.send({ type: "column", cx: column.cx, cz: column.cz, voxels });
    }
  }

  #unsubscribe(session: Session, columns: ColumnRef[]) {
    for (const column of columns) {
      const key = columnKey(column);
      if (session.columns.delete(key)) {
        this.#rooms.leave(key, session);
        this.#presence.unsubscribed(session, key);
      }
    }
  }

  async #place(session: Session, user: PublicUser, msg: Extract<ClientMessage, { type: "place" }>) {
    const undo = this.#startCooldown(session, user);
    if (!undo) return;
    const { x, y, z, color } = msg;
    const result = await this.#world.place({ x, y, z, color }, user.id);
    if (result === "occupied") {
      undo(); // nothing changed, so it doesn't count
      return session.error("occupied", "There is already a voxel there");
    }
    this.#announceCooldown(user);
    this.#broadcastToColumn(session, columnKey(voxelToColumn(msg)), {
      type: "voxel",
      action: "place",
      x,
      y,
      z,
      color,
      by: user.username,
    });
  }

  async #delete(session: Session, user: PublicUser, msg: Extract<ClientMessage, { type: "delete" }>) {
    const undo = this.#startCooldown(session, user);
    if (!undo) return;
    const { x, y, z } = msg;
    const result = await this.#world.remove({ x, y, z }, user.id);
    if (result === "empty") {
      undo();
      return session.error("empty", "There is no voxel there");
    }
    this.#announceCooldown(user);
    this.#broadcastToColumn(session, columnKey(voxelToColumn(msg)), {
      type: "voxel",
      action: "delete",
      x,
      y,
      z,
      by: user.username,
    });
  }

  #pose(session: Session, user: PublicUser, msg: Extract<ClientMessage, { type: "pose" }>) {
    // Silently drop floods; a well-behaved client never sends this fast.
    const now = this.#now();
    if (now - session.lastPoseAt < MIN_POSE_GAP_MS) return;
    session.lastPoseAt = now;
    this.#presence.move(session, { id: session.id, username: user.username }, msg.pose);
  }

  // --- Limits -----------------------------------------------------------------

  /**
   * Edit cooldown, per user (so two tabs share it). Returns null and tells
   * the client how long to wait if the user is still cooling down. Otherwise
   * starts the cooldown right away, before the database write, so a second
   * tab can't slip an edit in meanwhile, and returns a function that undoes
   * it (for edits that turn out to change nothing).
   */
  #startCooldown(session: Session, user: PublicUser): (() => void) | null {
    const { cooldownMs } = this.#config;
    if (cooldownMs <= 0) return () => {};
    const now = this.#now();
    const previous = this.#cooldowns.get(user.id);
    if (previous !== undefined && now < previous) {
      session.send({ type: "cooldown", ms: previous - now });
      session.error("cooldown", `Wait ${Math.ceil((previous - now) / 1000)} s before the next edit`);
      return null;
    }
    if (this.#cooldowns.size > 1000) {
      for (const [id, until] of this.#cooldowns) if (until <= now) this.#cooldowns.delete(id);
    }
    this.#cooldowns.set(user.id, now + cooldownMs);
    return () => {
      if (previous === undefined) this.#cooldowns.delete(user.id);
      else this.#cooldowns.set(user.id, previous);
    };
  }

  /** Tells all of a user's connections that their cooldown (re)started. */
  #announceCooldown(user: PublicUser) {
    const until = this.#cooldowns.get(user.id);
    if (until === undefined) return;
    const message: ServerMessage = { type: "cooldown", ms: Math.max(0, until - this.#now()) };
    for (const s of this.#sessions) if (s.user?.id === user.id) s.send(message);
  }

  /** A message was over the rate limit: say so (now and then), close persistent flooders. */
  #dropped(session: Session) {
    const now = this.#now();
    if (now - session.dropsSince > FLOOD_WINDOW_MS) {
      session.drops = 0;
      session.dropsSince = now;
    }
    session.drops++;
    if (session.drops > FLOOD_DROPS) {
      this.#log(`Closing a flooding connection (${session.user?.username ?? "not logged in"})`);
      session.conn.close(1008, "Too many messages");
      return;
    }
    if (now - session.lastSlowDownAt >= 1000) {
      session.lastSlowDownAt = now;
      session.error("rate_limited", "Too many messages, slow down");
    }
  }

  // --- Helpers ----------------------------------------------------------------

  /**
   * Sends to everyone subscribed to the column. The sender always gets it too,
   * as confirmation, even if they aren't subscribed to that column.
   */
  #broadcastToColumn(sender: Session, key: string, message: ServerMessage) {
    const data = JSON.stringify(message); // serialise once, not per client
    const members = this.#rooms.members(key);
    for (const member of members) member.conn.send(data);
    if (!members.has(sender)) sender.conn.send(data);
  }

  #disconnect(session: Session) {
    this.#presence.remove(session);
    for (const key of session.columns) this.#rooms.leave(key, session);
    session.columns.clear();
    this.#sessions.delete(session);
    if (session.user) this.#log(`${session.user.username} disconnected`);
  }

  /** For tests: players with a known position. */
  get playerCount() {
    return this.#presence.playerCount;
  }

  /** For tests: number of non-empty column rooms. */
  get roomCount() {
    return this.#rooms.size;
  }
}
