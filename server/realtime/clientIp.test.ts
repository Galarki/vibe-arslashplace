import { describe, expect, it } from "vitest";
import { clientIp } from "./clientIp";

const req = (remoteAddress: string | undefined, xff?: string | string[]) => ({
  headers: xff === undefined ? {} : { "x-forwarded-for": xff },
  socket: { remoteAddress } as never,
});

describe("clientIp", () => {
  it("uses the connection's address when not behind a trusted proxy", () => {
    expect(clientIp(req("203.0.113.7"), false)).toBe("203.0.113.7");
    expect(clientIp(req("203.0.113.7", "1.2.3.4"), false)).toBe("203.0.113.7"); // header ignored
  });

  it("uses the last X-Forwarded-For entry behind a trusted proxy", () => {
    expect(clientIp(req("127.0.0.1", "198.51.100.9"), true)).toBe("198.51.100.9");
    // A client can send its own fake header; the proxy appends the real address last.
    expect(clientIp(req("127.0.0.1", "6.6.6.6, 198.51.100.9"), true)).toBe("198.51.100.9");
    expect(clientIp(req("127.0.0.1", ["6.6.6.6", "198.51.100.9"]), true)).toBe("198.51.100.9");
  });

  it("falls back to the connection's address without a header", () => {
    expect(clientIp(req("127.0.0.1"), true)).toBe("127.0.0.1");
    expect(clientIp(req("127.0.0.1", " , "), true)).toBe("127.0.0.1");
  });

  it("treats IPv4-mapped IPv6 addresses as IPv4", () => {
    expect(clientIp(req("::ffff:192.0.2.1"), false)).toBe("192.0.2.1");
  });

  it("copes with a missing address", () => {
    expect(clientIp(req(undefined), false)).toBe("unknown");
  });
});
