import { describe, expect, it } from "vitest";
import { KeyedLimiter, TokenBucket } from "./limits";

describe("TokenBucket", () => {
  it("allows a burst up to its capacity, then refuses", () => {
    const b = new TokenBucket(3, 1, 0);
    expect([b.take(0), b.take(0), b.take(0), b.take(0)]).toEqual([true, true, true, false]);
  });

  it("refills at its rate, never above capacity", () => {
    const b = new TokenBucket(2, 4, 0); // 4 tokens a second
    b.take(0);
    b.take(0);
    expect(b.take(100)).toBe(false); // 0.4 tokens
    expect(b.take(250)).toBe(true); // 1 token after 250 ms
    expect(b.isFull(10_000)).toBe(true);
    expect([b.take(10_000), b.take(10_000), b.take(10_000)]).toEqual([true, true, false]);
  });

  it("caps the average rate during a long flood", () => {
    const b = new TokenBucket(10, 5, 0);
    let allowed = 0;
    for (let t = 0; t < 10_000; t += 10) if (b.take(t)) allowed++; // 1000 attempts over 10 s
    expect(allowed).toBeGreaterThanOrEqual(58); // 10 burst + 5/s · 10 s
    expect(allowed).toBeLessThanOrEqual(61);
  });

  it("ignores a clock that goes backwards", () => {
    const b = new TokenBucket(1, 1, 1000);
    b.take(1000);
    expect(b.take(500)).toBe(false);
  });
});

describe("KeyedLimiter", () => {
  it("keeps a separate bucket per key", () => {
    const l = new KeyedLimiter(1, 0.001);
    expect(l.take("a", 0)).toBe(true);
    expect(l.take("a", 0)).toBe(false);
    expect(l.take("b", 0)).toBe(true);
  });

  it("forgets refilled buckets once it holds many", () => {
    const l = new KeyedLimiter(1, 1);
    for (let i = 0; i < 1000; i++) l.take(`ip${i}`, 0);
    expect(l.size).toBe(1000);
    l.take("new", 5_000); // all old buckets are full again by now
    expect(l.size).toBe(1);
  });
});
