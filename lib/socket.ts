/**
 * Browser-side WebSocket client for the game.
 *
 * - Typed send helpers and typed `on(type, handler)` listeners.
 * - Remembers the device token (localStorage) and logs in with it automatically.
 * - Reconnects with exponential backoff, then logs in again and re-subscribes
 *   to the same columns, so callers don't have to handle drops themselves.
 *
 * It uses the standard WebSocket API, so it also runs in Node 22+ (tests).
 */
import { columnKey, parseColumnKey, type ColumnPos } from "@/shared/chunks";
import type { VoxelPos } from "@/shared/coords";
import type { ColorIndex } from "@/shared/palette";
import {
  MAX_COLUMNS_PER_MESSAGE,
  WS_PATH,
  type ClientMessage,
  type Pose,
  type PublicUser,
  type ServerMessage,
} from "@/shared/protocol";

export type SocketStatus =
  | "connecting" // opening the socket
  | "authenticating" // sent hello with a stored token
  | "needs_username" // connected, but no identity yet: call claim()
  | "ready" // logged in
  | "reconnecting"; // connection lost, waiting to retry

type MessageOf<T extends ServerMessage["type"]> = Extract<ServerMessage, { type: T }>;
type Handler<T extends ServerMessage["type"]> = (message: MessageOf<T>) => void;

/** Minimal storage interface (localStorage, or a fake in tests). */
export interface TokenStorage {
  get(): string | null;
  set(token: string): void;
  clear(): void;
}

const TOKEN_KEY = "arslashplace:token";

/** localStorage can throw (private mode, blocked storage), so guard every call. */
export const localTokenStorage: TokenStorage = {
  get: () => {
    try {
      return localStorage.getItem(TOKEN_KEY);
    } catch {
      return null;
    }
  },
  set: (token) => {
    try {
      localStorage.setItem(TOKEN_KEY, token);
    } catch {}
  },
  clear: () => {
    try {
      localStorage.removeItem(TOKEN_KEY);
    } catch {}
  },
};

/** ws(s)://<current host>/ws */
export function defaultSocketUrl(): string {
  const protocol = location.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${location.host}${WS_PATH}`;
}

export interface GameSocketOptions {
  url: string;
  storage?: TokenStorage;
  minBackoffMs?: number;
  maxBackoffMs?: number;
}

export class GameSocket {
  readonly #url: string;
  readonly #storage: TokenStorage;
  readonly #minBackoff: number;
  readonly #maxBackoff: number;

  #ws: WebSocket | null = null;
  #status: SocketStatus = "connecting";
  #user: PublicUser | null = null;
  #attempt = 0;
  #retryTimer: ReturnType<typeof setTimeout> | null = null;
  #closedByUser = false;
  /** Columns we want, so they can be re-subscribed after a reconnect. */
  #columns = new Set<string>();

  #handlers = new Map<string, Set<(message: ServerMessage) => void>>();
  #statusHandlers = new Set<(status: SocketStatus) => void>();

  constructor({ url, storage = localTokenStorage, minBackoffMs = 500, maxBackoffMs = 10_000 }: GameSocketOptions) {
    this.#url = url;
    this.#storage = storage;
    this.#minBackoff = minBackoffMs;
    this.#maxBackoff = maxBackoffMs;
  }

  get status() {
    return this.#status;
  }

  get user() {
    return this.#user;
  }

  // --- Lifecycle ----------------------------------------------------------------

  connect() {
    this.#closedByUser = false;
    this.#open();
  }

  close() {
    this.#closedByUser = true;
    if (this.#retryTimer) clearTimeout(this.#retryTimer);
    const ws = this.#ws;
    this.#ws = null;
    if (!ws) return;
    // Closing a socket that is still connecting logs a browser warning (this
    // happens on every React dev-mode double mount), so close it once open.
    if (ws.readyState === WebSocket.CONNECTING) {
      ws.addEventListener("open", () => ws.close(1000, "Client closed"));
    } else {
      ws.close(1000, "Client closed");
    }
  }

  /**
   * Starts a fresh connection right away, replacing the current one if there
   * is one. For when the device comes back online: a connection that looks
   * open may still have lost messages while offline, and the next automatic
   * retry can be seconds away. Logging in again re-subscribes, and the
   * server's fresh column snapshots replace anything that went stale.
   */
  reconnectNow() {
    if (this.#closedByUser) return;
    if (this.#retryTimer) clearTimeout(this.#retryTimer);
    this.#retryTimer = null;
    const old = this.#ws;
    this.#ws = null; // its events are ignored from now on
    if (old?.readyState === WebSocket.CONNECTING) old.addEventListener("open", () => old.close(1000, "Reconnecting"));
    else old?.close(1000, "Reconnecting");
    this.#attempt = 0;
    this.#open();
  }

  /** Forget the stored identity (e.g. to pick another username). */
  forgetIdentity() {
    this.#storage.clear();
    this.#user = null;
  }

  #open() {
    this.#setStatus(this.#attempt === 0 ? "connecting" : "reconnecting");
    const ws = new WebSocket(this.#url);
    this.#ws = ws;

    ws.addEventListener("open", () => {
      if (this.#ws !== ws) return; // closed or replaced while connecting
      this.#attempt = 0;
      const token = this.#storage.get();
      if (token) {
        this.#setStatus("authenticating");
        this.#send({ type: "hello", token });
      } else {
        this.#setStatus("needs_username");
      }
    });

    ws.addEventListener("message", (event) => {
      if (this.#ws !== ws) return;
      let message: ServerMessage;
      try {
        message = JSON.parse(String(event.data));
      } catch {
        return;
      }
      this.#receive(message);
    });

    ws.addEventListener("close", () => {
      if (this.#ws !== ws) return; // an old socket we already replaced
      this.#ws = null;
      if (this.#closedByUser) return;
      this.#scheduleReconnect();
    });

    // Errors are always followed by "close", which handles the retry.
    ws.addEventListener("error", () => {});
  }

  #scheduleReconnect() {
    this.#setStatus("reconnecting");
    // Exponential backoff with jitter: 0.5s, 1s, 2s, ... up to maxBackoff.
    const base = Math.min(this.#maxBackoff, this.#minBackoff * 2 ** this.#attempt);
    const delay = base / 2 + Math.random() * (base / 2);
    this.#attempt++;
    this.#retryTimer = setTimeout(() => this.#open(), delay);
  }

  #receive(message: ServerMessage) {
    if (message.type === "welcome") {
      this.#user = message.user;
      if (message.token) this.#storage.set(message.token);
      this.#setStatus("ready");
      // Re-subscribe after (re)connecting.
      if (this.#columns.size) this.#sendColumns("subscribe", [...this.#columns].map(parseColumnKey));
    } else if (message.type === "error" && message.code === "invalid_token") {
      this.#storage.clear();
      this.#setStatus("needs_username");
    }
    this.#handlers.get(message.type)?.forEach((handler) => handler(message));
  }

  // --- Events -------------------------------------------------------------------

  /** Listen for a server message type. Returns an unsubscribe function. */
  on<T extends ServerMessage["type"]>(type: T, handler: Handler<T>): () => void {
    let set = this.#handlers.get(type);
    if (!set) {
      set = new Set();
      this.#handlers.set(type, set);
    }
    const h = handler as (message: ServerMessage) => void;
    set.add(h);
    return () => set.delete(h);
  }

  onStatus(handler: (status: SocketStatus) => void): () => void {
    this.#statusHandlers.add(handler);
    handler(this.#status);
    return () => this.#statusHandlers.delete(handler);
  }

  #setStatus(status: SocketStatus) {
    if (status === this.#status) return;
    this.#status = status;
    this.#statusHandlers.forEach((handler) => handler(status));
  }

  // --- Actions ------------------------------------------------------------------

  /** Claim a username. Only valid while status is "needs_username". */
  claim(username: string) {
    this.#send({ type: "hello", username });
  }

  subscribe(columns: ColumnPos[]) {
    const fresh = columns.filter((c) => {
      const key = columnKey(c);
      if (this.#columns.has(key)) return false;
      this.#columns.add(key);
      return true;
    });
    if (this.#status === "ready") this.#sendColumns("subscribe", fresh);
  }

  unsubscribe(columns: ColumnPos[]) {
    const removed = columns.filter((c) => this.#columns.delete(columnKey(c)));
    if (this.#status === "ready") this.#sendColumns("unsubscribe", removed);
  }

  place(pos: VoxelPos, color: ColorIndex) {
    this.#send({ type: "place", ...pos, color });
  }

  delete(pos: VoxelPos) {
    this.#send({ type: "delete", ...pos });
  }

  /** Sends the camera pose. Dropped while not logged in (callers keep sending). */
  pose(pose: Pose) {
    if (this.#status === "ready") this.#send({ type: "pose", pose });
  }

  // --- Sending ------------------------------------------------------------------

  #sendColumns(type: "subscribe" | "unsubscribe", columns: ColumnPos[]) {
    // Stay under the server's per-message limit (and never send an empty list).
    for (let i = 0; i < columns.length; i += MAX_COLUMNS_PER_MESSAGE) {
      this.#send({ type, columns: columns.slice(i, i + MAX_COLUMNS_PER_MESSAGE) });
    }
  }

  /** Returns false if not connected (the message is dropped). */
  #send(message: ClientMessage): boolean {
    if (this.#ws?.readyState !== WebSocket.OPEN) return false;
    this.#ws.send(JSON.stringify(message));
    return true;
  }
}
