import { describe, expect, it } from "vitest";
import {
  MAX_COLUMNS_PER_MESSAGE,
  MAX_MESSAGE_BYTES,
  parseClientMessage,
  type ClientMessage,
} from "./protocol";
import { MAX_XZ, MAX_Y } from "./world";

const parse = (msg: unknown) => parseClientMessage(JSON.stringify(msg));

function expectOk(msg: unknown): ClientMessage {
  const r = parse(msg);
  if (!r.ok) throw new Error(`Expected ok, got: ${r.error}`);
  return r.message;
}

function expectError(msg: unknown, match?: RegExp) {
  const r = parse(msg);
  expect(r.ok).toBe(false);
  if (!r.ok && match) expect(r.error).toMatch(match);
}

const pose = { position: { x: 544753.5, y: 3, z: -6867870.2 }, quaternion: [0, 0, 0, 1] };

describe("parseClientMessage: valid messages", () => {
  it("accepts every message type", () => {
    expectOk({ type: "hello", username: "dilano_01" });
    expectOk({ type: "hello", token: "a".repeat(32) });
    expectOk({ type: "hello" });
    expectOk({ type: "subscribe", columns: [{ cx: 1, cz: -2 }] });
    expectOk({ type: "unsubscribe", columns: [{ cx: 1, cz: -2 }] });
    expectOk({ type: "place", x: 544753, y: 0, z: -6867870, color: 4 });
    expectOk({ type: "delete", x: 0, y: MAX_Y, z: MAX_XZ });
    expectOk({ type: "pose", pose });
  });

  it("returns typed data", () => {
    const m = expectOk({ type: "place", x: 1, y: 2, z: 3, color: 15 });
    expect(m).toEqual({ type: "place", x: 1, y: 2, z: 3, color: 15 });
  });
});

describe("parseClientMessage: rejects bad input", () => {
  it("rejects non-JSON and non-objects", () => {
    expect(parseClientMessage("not json")).toEqual({ ok: false, error: "Invalid JSON" });
    expectError(42);
    expectError(null);
    expectError([]);
  });

  it("rejects oversized messages before parsing", () => {
    expect(parseClientMessage("x".repeat(MAX_MESSAGE_BYTES + 1))).toEqual({
      ok: false,
      error: "Message too large",
    });
  });

  it("rejects unknown types and extra keys", () => {
    expectError({ type: "explode" });
    expectError({ type: "delete", x: 0, y: 0, z: 0, color: 1 }, /Unrecognized key/);
  });

  it("validates usernames", () => {
    expectError({ type: "hello", username: "ab" }, /at least 3/);
    expectError({ type: "hello", username: "a".repeat(21) }, /at most 20/);
    expectError({ type: "hello", username: "no spaces" }, /letters, digits/);
    expectError({ type: "hello", username: "<script>" }, /letters, digits/);
  });

  it("validates voxel positions and colours", () => {
    expectError({ type: "place", x: 0, y: -1, z: 0, color: 0 }, /^y:/);
    expectError({ type: "place", x: 0, y: MAX_Y + 1, z: 0, color: 0 }, /^y:/);
    expectError({ type: "place", x: MAX_XZ + 1, y: 0, z: 0, color: 0 }, /^x:/);
    expectError({ type: "place", x: 0.5, y: 0, z: 0, color: 0 }, /^x:/);
    expectError({ type: "place", x: "1", y: 0, z: 0, color: 0 }, /^x:/);
    expectError({ type: "place", x: 0, y: 0, z: 0, color: 16 }, /^color:/);
    expectError({ type: "place", x: 0, y: 0, z: 0 }, /^color:/);
  });

  it("limits column lists", () => {
    expectError({ type: "subscribe", columns: [] });
    const many = Array.from({ length: MAX_COLUMNS_PER_MESSAGE + 1 }, (_, i) => ({ cx: i, cz: 0 }));
    expectError({ type: "subscribe", columns: many });
    expectError({ type: "subscribe", columns: [{ cx: 0.5, cz: 0 }] });
  });

  it("validates poses", () => {
    expectError({ type: "pose", pose: { ...pose, quaternion: [0, 0, 1] } });
    expectError({ type: "pose", pose: { ...pose, quaternion: [0, 0, 0, 2] } });
    // NaN/Infinity serialise to null in JSON, which must be rejected too.
    expectError({ type: "pose", pose: { ...pose, position: { x: NaN, y: 0, z: 0 } } });
  });
});
