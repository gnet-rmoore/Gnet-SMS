/**
 * Performance revalidation queue (Phase 4).
 *
 * SWR responses are served stale and refreshed in the background. In a
 * multi-replica deployment the refresh must be de-duplicated across replicas,
 * bounded, and safe to fail: a revalidation error must never surface to the
 * user or kill the worker.
 *
 * The queue is injected (BullMQ adapter at the call site) so this module stays
 * dependency-free and testable.
 */

export type RevalidationJob = {
  /** Cache key of the entry to refresh. */
  key: string;
  /** Scope hash captured when the entry was written; never recompute across it. */
  scope: string;
  route: string;
  enqueuedAt: number;
  /** Do not run the job after the entry would have expired anyway. */
  expiresAt: number;
};

export type RevalidationQueue = {
  /** Returns false when an equivalent job is already queued/running. */
  enqueue(job: RevalidationJob): Promise<boolean>;
  /** Starts the worker; the returned function stops it and drains in-flight work. */
  start(
    handler: (job: RevalidationJob) => Promise<void>,
    opts?: { concurrency?: number; now?: () => number; onError?: (err: unknown, job: RevalidationJob) => void }
  ): () => Promise<void>;
  size(): number;
};

export function createMemoryRevalidationQueue(): RevalidationQueue {
  const pending: RevalidationJob[] = [];
  const active = new Set<string>();
  const seen = new Set<string>();

  return {
    async enqueue(job) {
      if (seen.has(job.key)) return false;
      seen.add(job.key);
      pending.push(job);
      return true;
    },

    start(handler, opts = {}) {
      const concurrency = Math.max(1, opts.concurrency ?? 2);
      const now = opts.now ?? (() => Date.now());
      let running = true;
      let activeCount = 0;

      const worker = async () => {
        while (running) {
          const job = pending.shift();
          if (!job) {
            // Small poll keeps shutdown race-free without keeping the loop hot.
            await new Promise((resolve) => setTimeout(resolve, 20));
            continue;
          }
          active.add(job.key);
          activeCount += 1;
          try {
            if (now() >= job.expiresAt) {
              // Entry already expired: nothing to refresh.
              continue;
            }
            await handler(job);
          } catch (err) {
            opts.onError?.(err, job);
          } finally {
            activeCount -= 1;
            active.delete(job.key);
            seen.delete(job.key);
          }
        }
      };

      const workers = Array.from({ length: concurrency }, () => worker());
      void Promise.all(workers);

      return async () => {
        running = false;
        // Let in-flight jobs finish.
        while (activeCount > 0) {
          await new Promise((resolve) => setTimeout(resolve, 5));
        }
      };
    },

    size() {
      return pending.length + active.size;
    },
  };
}
