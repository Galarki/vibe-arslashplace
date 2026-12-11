/**
 * A token bucket: the usual way to allow short bursts but cap the average rate.
 *
 * The bucket holds up to `capacity` tokens and gains `perSecond` tokens every
 * second. Each action takes one token; with the bucket empty, the action is
 * refused. So a client may send `capacity` messages at once, but on average
 * no more than `perSecond` a second.
 *
 * The clock is passed in, so tests don't have to wait.
 */
export class TokenBucket {
  #tokens: number;
  #last: number;

  constructor(
    private readonly capacity: number,
    private readonly perSecond: number,
    now: number,
  ) {
    this.#tokens = capacity;
    this.#last = now;
  }

  /** Takes one token if there is one. Returns whether the action is allowed. */
  take(now: number): boolean {
    this.#refill(now);
    if (this.#tokens < 1) return false;
    this.#tokens -= 1;
    return true;
  }

  /** Whether the bucket is full again (nothing to remember about this client). */
  isFull(now: number): boolean {
    this.#refill(now);
    return this.#tokens >= this.capacity;
  }

  #refill(now: number) {
    const elapsed = Math.max(0, now - this.#last) / 1000;
    this.#tokens = Math.min(this.capacity, this.#tokens + elapsed * this.perSecond);
    this.#last = now;
  }
}

/**
 * One token bucket per key (e.g. per IP address). Buckets that have filled up
 * again are forgotten now and then, so the map doesn't grow forever.
 */
export class KeyedLimiter {
  readonly #buckets = new Map<string, TokenBucket>();

  constructor(
    private readonly capacity: number,
    private readonly perSecond: number,
  ) {}

  take(key: string, now: number): boolean {
    let bucket = this.#buckets.get(key);
    if (!bucket) {
      if (this.#buckets.size >= 1000) this.#prune(now);
      bucket = new TokenBucket(this.capacity, this.perSecond, now);
      this.#buckets.set(key, bucket);
    }
    return bucket.take(now);
  }

  get size() {
    return this.#buckets.size;
  }

  #prune(now: number) {
    for (const [key, bucket] of this.#buckets) if (bucket.isFull(now)) this.#buckets.delete(key);
  }
}
