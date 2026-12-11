/**
 * The WebSocket protocol between client and server.
 *
 * Every message is a JSON object with a `type` field.
 *  - Client -> server messages are untrusted, so they get zod schemas and the
 *    server validates them with `parseClientMessage()`.
 *  - Server -> client messages are built by our own server, so plain
 *    TypeScript types are enough.
 *
 * Both sides import this file, so changing a message here shows type errors
 * everywhere it's used.
 */
import { z } from "zod";
import { PALETTE_SIZE, type ColorIndex } from "./palette";
import { CHUNK_SIZE, MAX_XZ, MAX_Y, MIN_XZ, MIN_Y } from "./world";

// --- Limits -------------------------------------------------------------------

/** Messages larger than this are rejected before parsing. */
export const MAX_MESSAGE_BYTES = 16 * 1024;

/** Max columns in one subscribe/unsubscribe message. */
export const MAX_COLUMNS_PER_MESSAGE = 256;

/**
 * Clients send their pose at most this often. The server drops poses that
 * arrive faster than half of it (some slack for network jitter).
 */
export const POSE_INTERVAL_MS = 100;

export const USERNAME_MIN = 3;
export const USERNAME_MAX = 20;
export const USERNAME_PATTERN = /^[A-Za-z0-9_-]+$/;

/** Path the WebSocket server listens on. */
export const WS_PATH = "/ws";

// --- Building blocks ------------------------------------------------------------

const voxelXZ = z.number().int().min(MIN_XZ).max(MAX_XZ);
const voxelY = z.number().int().min(MIN_Y).max(MAX_Y);
const chunkXZ = z
  .number()
  .int()
  .min(Math.floor(MIN_XZ / CHUNK_SIZE))
  .max(Math.floor(MAX_XZ / CHUNK_SIZE));
const color = z.number().int().min(0).max(PALETTE_SIZE - 1);

/** Finite float within the world's horizontal bounds. */
const worldFloat = z.number().finite().min(MIN_XZ).max(MAX_XZ);

export const usernameSchema = z
  .string()
  .min(USERNAME_MIN, `Username must be at least ${USERNAME_MIN} characters`)
  .max(USERNAME_MAX, `Username must be at most ${USERNAME_MAX} characters`)
  .regex(USERNAME_PATTERN, "Username may only contain letters, digits, _ and -");

const columnSchema = z.strictObject({ cx: chunkXZ, cz: chunkXZ });
const columnList = z.array(columnSchema).min(1).max(MAX_COLUMNS_PER_MESSAGE);

/** Camera/player pose: position in voxel space + rotation as a unit quaternion. */
export const poseSchema = z.strictObject({
  position: z.strictObject({ x: worldFloat, y: z.number().finite().min(-1000).max(10000), z: worldFloat }),
  quaternion: z.tuple([
    z.number().finite().min(-1).max(1),
    z.number().finite().min(-1).max(1),
    z.number().finite().min(-1).max(1),
    z.number().finite().min(-1).max(1),
  ]),
});

// --- Client -> server -----------------------------------------------------------

export const clientMessageSchema = z.discriminatedUnion("type", [
  /**
   * First message after connecting. Send `token` to resume an existing
   * identity, or `username` to claim a new one.
   */
  z.strictObject({
    type: z.literal("hello"),
    token: z.string().min(16).max(128).optional(),
    username: usernameSchema.optional(),
  }),
  z.strictObject({ type: z.literal("subscribe"), columns: columnList }),
  z.strictObject({ type: z.literal("unsubscribe"), columns: columnList }),
  z.strictObject({ type: z.literal("place"), x: voxelXZ, y: voxelY, z: voxelXZ, color }),
  z.strictObject({ type: z.literal("delete"), x: voxelXZ, y: voxelY, z: voxelXZ }),
  z.strictObject({ type: z.literal("pose"), pose: poseSchema }),
]);

export type ClientMessage = z.infer<typeof clientMessageSchema>;
export type Pose = z.infer<typeof poseSchema>;
export type ColumnRef = z.infer<typeof columnSchema>;

export type ParseResult = { ok: true; message: ClientMessage } | { ok: false; error: string };

/** Parses and validates a raw message from a client. Never throws. */
export function parseClientMessage(raw: string): ParseResult {
  // String length counts UTF-16 units; good enough as a cheap pre-check.
  if (raw.length > MAX_MESSAGE_BYTES) return { ok: false, error: "Message too large" };

  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return { ok: false, error: "Invalid JSON" };
  }

  const result = clientMessageSchema.safeParse(json);
  if (!result.success) {
    const issue = result.error.issues[0];
    const where = issue.path.length ? `${issue.path.join(".")}: ` : "";
    return { ok: false, error: `${where}${issue.message}` };
  }
  return { ok: true, message: result.data };
}

// --- Server -> client -----------------------------------------------------------

export interface PublicUser {
  id: number;
  username: string;
}

export interface VoxelData {
  x: number;
  y: number;
  z: number;
  color: ColorIndex;
}

export type ErrorCode =
  | "bad_message" // failed validation
  | "not_authenticated" // sent something before a successful hello
  | "username_taken"
  | "invalid_token"
  | "cooldown" // editing again before the cooldown is over
  | "occupied" // place on a filled voxel
  | "empty" // delete on an empty voxel
  | "rate_limited"; // too many messages

export type ServerMessage =
  /** Reply to a successful hello. `token` is only sent when a new username was claimed. */
  | { type: "welcome"; user: PublicUser; token?: string; cooldownMs: number }
  | { type: "error"; code: ErrorCode; message: string }
  /** Snapshot of all voxels in a column, sent after subscribing to it. */
  | { type: "column"; cx: number; cz: number; voxels: VoxelData[] }
  | ({ type: "voxel"; action: "place"; by: string } & VoxelData)
  | { type: "voxel"; action: "delete"; x: number; y: number; z: number; by: string }
  /**
   * How long until this user may place or delete again, in ms. A duration,
   * not a time of day, so a phone with a wrong clock still counts down right.
   */
  | { type: "cooldown"; ms: number }
  /**
   * Another player came into view (their camera is in a column you're
   * subscribed to). `id` identifies the connection, not the user: the same
   * user in two tabs is two players with the same username.
   */
  | { type: "player:join"; id: number; username: string; pose: Pose }
  | { type: "player:pose"; id: number; pose: Pose }
  | { type: "player:leave"; id: number };

export type ServerMessageType = ServerMessage["type"];
