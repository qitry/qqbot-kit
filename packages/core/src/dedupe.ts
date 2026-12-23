export interface InboundDeduperOptions {
  /** Maximum number of keys kept in memory. Defaults to 5000. */
  maxSize?: number;
  /** How long a seen key stays valid in milliseconds. Defaults to 10 minutes. */
  ttlMs?: number;
  /** Clock injection for tests. */
  now?: () => number;
}

/**
 * Bounded LRU-ish deduper for inbound platform events.
 *
 * QQ delivers gateway events with at-least-once semantics: retries, RESUME
 * replays, or overlapping sessions can deliver the same message/interaction
 * more than once. The official message/interaction IDs are stable across
 * duplicates, so we keep a bounded window of recently accepted IDs.
 */
export class InboundDeduper {
  private readonly seen = new Map<string, number>();
  private readonly maxSize: number;
  private readonly ttlMs: number;
  private readonly now: () => number;

  constructor(options: InboundDeduperOptions = {}) {
    this.maxSize = Math.max(1, options.maxSize ?? 5000);
    this.ttlMs = Math.max(0, options.ttlMs ?? 10 * 60_000);
    this.now = options.now ?? Date.now;
  }

  /** Record `key`; returns false when it was already seen within the TTL. */
  accept(key: string): boolean {
    const now = this.now();
    const previous = this.seen.get(key);
    if (previous !== undefined) {
      if (now - previous <= this.ttlMs) return false;
      this.seen.delete(key);
    }
    this.seen.set(key, now);
    this.evict(now);
    return true;
  }

  has(key: string): boolean {
    const timestamp = this.seen.get(key);
    if (timestamp === undefined) return false;
    if (this.now() - timestamp > this.ttlMs) {
      this.seen.delete(key);
      return false;
    }
    return true;
  }

  clear(): void {
    this.seen.clear();
  }

  get size(): number {
    return this.seen.size;
  }

  private evict(now: number): void {
    for (const [key, timestamp] of this.seen) {
      if (this.seen.size <= this.maxSize && now - timestamp <= this.ttlMs) break;
      this.seen.delete(key);
    }
  }
}
