/**
 * The address of the person on the other end of a WebSocket, for per-address
 * limits (connections, new usernames).
 *
 * Directly on the internet, that's the TCP connection's address. Behind a
 * reverse proxy such as Caddy (the production setup, see README), every
 * connection comes from the proxy itself, 127.0.0.1, and the real address is
 * in the X-Forwarded-For header. That header can be faked by anyone, so it is
 * only used when TRUST_PROXY says a proxy we control sets it. The proxy
 * appends the address it saw, so the *last* entry is the one to trust.
 */
import type { IncomingMessage } from "node:http";

export function clientIp(req: Pick<IncomingMessage, "headers" | "socket">, trustProxy: boolean): string {
  if (trustProxy) {
    const header = req.headers["x-forwarded-for"];
    const value = Array.isArray(header) ? header.join(",") : header;
    const last = value?.split(",").map((s) => s.trim()).filter(Boolean).at(-1);
    if (last) return normalise(last);
  }
  return normalise(req.socket.remoteAddress ?? "unknown");
}

/** "::ffff:1.2.3.4" (IPv4 written as IPv6) -> "1.2.3.4", so both forms count as one address. */
function normalise(ip: string): string {
  return ip.startsWith("::ffff:") ? ip.slice(7) : ip;
}
