/**
 * Performance warmers (Phase 6).
 *
 * Expensive, frequently-read aggregates (dashboards, report summaries) are
 * computed ahead of time instead of on every open. A warmer run is:
 * - scoped: one target per school + scope, never a super-admin context;
 * - bounded: a small concurrency pool;
 * - isolated: one failing target never stops the run;
 * - cancelable: a kill switch or shutdown stops after the current target;
 * - safe: values are serialized with the size guard before they are stored.
 *
 * Dependencies are injected so this stays testable without Redis or the app.
 */

export type WarmerTarget = {
  /** Cache key or logical id (also used for logging). */
  key: string;
  schoolId: string;
  /** Scope hash the value belongs to (user or capability set). */
  scope: string;
  tags: string[];
  compute: () => Promise<unknown>;
};

export type WarmerStore = {
  set(key: string, value: string, opts?: { ttlMs?: number }): Promise<unknown>;
};

export type WarmerResult = {
  warmed: number;
  failed: number;
  skipped: number;
};

export async function runWarmers(opts: {
  targets: WarmerTarget[];
  store: WarmerStore;
  /** Reuse the cache serializer so warming obeys the same size/JSON rules. */
  serialize: (value: unknown, maxBytes?: number) => string | null;
  ttlSeconds?: number;
  maxBytes?: number;
  concurrency?: number;
  now?: () => number;
  shouldStop?: () => boolean;
  onError?: (err: unknown, target: WarmerTarget) => void;
}): Promise<WarmerResult> {
  const concurrency = Math.max(1, opts.concurrency ?? 2);
  const ttlMs = Math.max(1, opts.ttlSeconds ?? 300) * 1000;
  const result: WarmerResult = { warmed: 0, failed: 0, skipped: 0 };
  let cursor = 0;

  const runOne = async (target: WarmerTarget) => {
    try {
      const value = await target.compute();
      const serialized = opts.serialize(value, opts.maxBytes);
      if (!serialized) {
        result.skipped += 1;
        return;
      }
      await opts.store.set(target.key, serialized, { ttlMs });
      result.warmed += 1;
    } catch (err) {
      result.failed += 1;
      opts.onError?.(err, target);
    }
  };

  let stopped = false;
  const worker = async () => {
    while (true) {
      if (!stopped && opts.shouldStop?.()) {
        // Set once so concurrent workers do not each count the remainder.
        stopped = true;
        result.skipped += opts.targets.length - cursor;
      }
      if (stopped) return;
      const index = cursor;
      cursor += 1;
      if (index >= opts.targets.length) return;
      await runOne(opts.targets[index]);
    }
  };

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  return result;
}
