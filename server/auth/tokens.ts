/**
 * Device tokens: the "password" of a password-less username.
 *
 * When someone claims a username, the server generates a random token, sends
 * it to the browser once (stored in localStorage), and keeps only its SHA-256
 * hash. A leaked database therefore doesn't leak usable tokens. SHA-256
 * without a salt is fine here: unlike passwords, the tokens are long and random,
 * so they can't be brute-forced or looked up in a table.
 */
import { createHash, randomBytes } from "node:crypto";

/** 32 random bytes → 43 URL-safe characters. */
export function generateToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}
