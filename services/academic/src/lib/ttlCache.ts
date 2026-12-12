/**
 * Small in-process TTL cache with single-flight loading.
 *
 * Used for short-lived academic lookups (school settings, classroom metadata,
 * rosters). It is intentionally not a distributed cache: PII stays in-process
 * and expires quickly. A cache miss or loader error never changes correctness.
 */

type Entry<V> = { value: V; expiresAt: number };

export function createTtlCache<K, V>(opts: {
  ttlMs: number;
  maxEntries?: number;
}) {
  const ttlMs = Math.max(1, opts.ttlMs);
  const maxEntries = Math.max(1, opts.maxEntries ?? 500);
  const entries = new Map<K, Entry<V>>();
  const inFlight = new Map<K, Promise<V>>();

  const prune = (now: number) => {
    for (const [key, entry] of entries) {
      if (entry.expiresAt <= now) entries.delete(key);
    }
    while (entries.size > maxEntries) {
      const oldest = entries.keys().next().value;
      if (oldest === undefined) break;
      entries.delete(oldest);
    }
  };

  return {
    get(key: K): V | undefined {
      const now = Date.now();
      const entry = entries.get(key);
      if (!entry || entry.expiresAt <= now) {
        if (entry) entries.delete(key);
        return undefined;
      }
      // LRU-ish refresh.
      entries.delete(key);
      entries.set(key, entry);
      return entry.value;
    },
    set(key: K, value: V): void {
      const now = Date.now();
      entries.delete(key);
      entries.set(key, { value, expiresAt: now + ttlMs });
      prune(now);
    },
    delete(key: K): void {
      entries.delete(key);
    },
    clear(): void {
      entries.clear();
      inFlight.clear();
    },
    async getOrLoad(key: K, loader: () => Promise<V>): Promise<V> {
      const cached = this.get(key);
      if (cached !== undefined) return cached;
      const pending = inFlight.get(key);
      if (pending) return pending;
      const promise = loader()
        .then((value) => {
          this.set(key, value);
          return value;
        })
        .finally(() => {
          inFlight.delete(key);
        });
      inFlight.set(key, promise);
      return promise;
    },
  };
}
