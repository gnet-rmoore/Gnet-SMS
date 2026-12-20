/**
 * Fixed-TTL LRU cache for Grade Review reports (R-01).
 *
 * Reads never extend a TTL. A sliding window looked harmless, but the report UI
 * polls section by section, so every poll refreshed the entry and a stale
 * report could live forever. Writes invalidate the school's entries instead.
 */

export type ReportCacheOptions = {
  ttlMs?: number;
  maxEntries?: number;
  /** Injectable clock for tests. */
  now?: () => number;
};

export function createReportCache<T>(opts: ReportCacheOptions = {}) {
  const ttlMs = Math.max(1, opts.ttlMs ?? 60_000);
  const maxEntries = Math.max(1, opts.maxEntries ?? 2);
  const now = opts.now ?? Date.now;
  const entries = new Map<string, { value: T; expiresAt: number }>();

  const evictExpired = () => {
    const at = now();
    for (const [key, entry] of entries) {
      if (entry.expiresAt <= at) entries.delete(key);
    }
  };

  return {
    get(key: string): T | null {
      const hit = entries.get(key);
      if (!hit) return null;
      if (hit.expiresAt <= now()) {
        entries.delete(key);
        return null;
      }
      return hit.value;
    },
    set(key: string, value: T): void {
      entries.delete(key);
      entries.set(key, { value, expiresAt: now() + ttlMs });
      evictExpired();
      while (entries.size > maxEntries) {
        const oldest = entries.keys().next().value as string | undefined;
        if (oldest === undefined) break;
        entries.delete(oldest);
      }
    },
    /** Drop every entry whose key belongs to the school (`schoolId:` prefix). */
    invalidateSchool(schoolId: string): number {
      let removed = 0;
      const prefix = `${schoolId}:`;
      for (const key of [...entries.keys()]) {
        if (key.startsWith(prefix)) {
          entries.delete(key);
          removed += 1;
        }
      }
      return removed;
    },
    clear(): void {
      entries.clear();
    },
    get size(): number {
      return entries.size;
    },
  };
}

export type ReportCache<T> = ReturnType<typeof createReportCache<T>>;
