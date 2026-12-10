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
import { Presence } from "./Presence";
import { Rooms } from "./rooms";

export interface Connection {
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

export interface GameServerConfig {
  /** Sent to clients in `welcome`. Enforcement comes in Phase 10. */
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

/** What the transport layer gets back for each new connection. */
export interface SessionHandle {
  onMessage(raw: string): Promise<void>;
  onClose(): void;
}

class Session {
  user: PublicUser | null = null;
  /** When the last accepted pose arrived. */
  lastPoseAt = -Infinity;
  readonly columns = new Set<string>();
  /** Messages from one client are handled one at a time, in order. */
  queue: Promise<void> = Promise.resolve();

  /** `id` identifies this connection to other players (see player:join). */
  constructor(
    readonly conn: Connection,
    readonly id: number,
  ) {}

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
    const session = new Session(conn, this.#nextSessionId++);
    this.#sessions.add(session);

    return {
      onMessage: (raw) => {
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
    const { x, y, z, color } = msg;
    const result = await this.#world.place({ x, y, z, color }, user.id);
    if (result === "occupied") return session.error("occupied", "There is already a voxel there");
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
    const { x, y, z } = msg;
    const result = await this.#world.remove({ x, y, z }, user.id);
    if (result === "empty") return session.error("empty", "There is no voxel there");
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
