/**
 * Bounded O(1) TTL LRU Cache with Single-Flight Request Coalescing
 *
 * Uses JavaScript Map insertion order for O(1) LRU promotion and eviction.
 * Concurrent callers requesting the same uncached key share a single in-flight
 * loader promise so bursts of duplicate lookups collapse into one network call.
 */

interface CacheEntry<V> {
  value: V;
  expiresAt: number;
}

export interface CacheLoadResult<V> {
  value: V;
  /** Whether this result should be stored in the cache. Omit or false for errors. */
  cacheable: boolean;
  /** Optional TTL override in milliseconds (defaults to cache's defaultTtlMs). */
  ttlMs?: number;
}

interface InFlightLoad<V> {
  promise: Promise<V>;
  token: object;
}

export class TtlLruCache<V> {
  private readonly entries = new Map<string, CacheEntry<V>>();
  private readonly inFlight = new Map<string, InFlightLoad<V>>();

  constructor(
    private readonly maxEntries: number,
    private readonly defaultTtlMs: number,
  ) {
    if (!Number.isSafeInteger(maxEntries) || maxEntries <= 0) {
      throw new Error('maxEntries must be a positive integer');
    }
    if (!Number.isFinite(defaultTtlMs) || defaultTtlMs <= 0) {
      throw new Error('defaultTtlMs must be a positive number');
    }
  }

  get(key: string, now = Date.now()): {hit: true; value: V} | {hit: false} {
    const entry = this.entries.get(key);
    if (!entry) {
      return {hit: false};
    }
    if (now >= entry.expiresAt) {
      this.entries.delete(key);
      return {hit: false};
    }
    // Promote to most-recently-used in O(1).
    this.entries.delete(key);
    this.entries.set(key, entry);
    return {hit: true, value: entry.value};
  }

  set(key: string, value: V, ttlMs = this.defaultTtlMs, now = Date.now()): void {
    if (ttlMs <= 0) {
      this.entries.delete(key);
      return;
    }
    if (this.entries.has(key)) {
      this.entries.delete(key);
    } else if (this.entries.size >= this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey !== undefined) {
        this.entries.delete(oldestKey);
      }
    }
    this.entries.set(key, {value, expiresAt: now + ttlMs});
  }

  delete(key: string): void {
    this.entries.delete(key);
    this.inFlight.delete(key);
  }

  clear(): void {
    this.entries.clear();
    this.inFlight.clear();
  }

  get size(): number {
    return this.entries.size;
  }

  /**
   * Return a fresh cached value, join an existing in-flight load for `key`,
   * or run `loader` once and cache its result when `cacheable` is true.
   */
  async getOrLoad(key: string, loader: () => Promise<CacheLoadResult<V>>): Promise<V> {
    const cached = this.get(key);
    if (cached.hit) {
      return cached.value;
    }

    const existing = this.inFlight.get(key);
    if (existing) {
      return existing.promise;
    }

    const token = {};
    const promise = (async () => {
      const result = await loader();
      if (result.cacheable && this.inFlight.get(key)?.token === token) {
        this.set(key, result.value, result.ttlMs ?? this.defaultTtlMs);
      }
      return result.value;
    })();

    this.inFlight.set(key, {promise, token});
    try {
      return await promise;
    } finally {
      if (this.inFlight.get(key)?.token === token) {
        this.inFlight.delete(key);
      }
    }
  }
}
