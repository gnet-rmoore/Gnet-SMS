/**
 * Performance invalidation (Phase 3).
 *
 * Writes enqueue tags inside their transaction (outbox), and a drain retries
 * them after commit. This is what makes "invalidated by event" reliable even
 * when Redis is briefly unavailable: the cache may be stale only until the
 * outbox drains (or the entry's hard TTL), never forever.
 *
 * Pure helpers + an injected store, so it is testable without a schema.
 */

/** Canonical tag names - every service must build them through this object. */
export const perfTags = {
  grades: (schoolId: string) => `school:${schoolId}:grades`,
  settings: (schoolId: string) => `school:${schoolId}:settings`,
  calendar: (schoolId: string) => `school:${schoolId}:calendar`,
  people: (schoolId: string) => `school:${schoolId}:people`,
  finance: (schoolId: string) => `school:${schoolId}:finance`,
  attendance: (schoolId: string) => `school:${schoolId}:attendance`,
  comms: (schoolId: string) => `school:${schoolId}:comms`,
  classroom: (classroomId: string) => `classroom:${classroomId}`,
  exam: (examId: string) => `exam:${examId}`,
  student: (studentId: string) => `student:${studentId}`,
};

/** Deduplicate tags while keeping a stable order (sorted for determinism). */
export function mergeTags(...groups: Array<Array<string | null | undefined>>): string[] {
  const set = new Set<string>();
  for (const group of groups) {
    for (const tag of group) {
      if (tag) set.add(String(tag));
    }
  }
  return [...set].sort();
}

/** Exponential backoff with a cap (deterministic; jitter can be added later). */
export function retryDelayMs(attempts: number, baseMs = 1_000, capMs = 5 * 60_000): number {
  const safe = Math.max(1, attempts);
  return Math.min(capMs, baseMs * 2 ** (safe - 1));
}

export type OutboxRow = {
  id: string;
  tags: string[];
  attempts: number;
  /** Epoch ms; rows are only claimed when due. */
  dueAt: number;
};

export type OutboxStore = {
  /** Only rows with dueAt <= now, oldest first. */
  claimDue(now: number, limit: number): Promise<OutboxRow[]>;
  acknowledge(ids: string[]): Promise<void>;
  reschedule(
    id: string,
    opts: { attempts: number; dueAt: number; error: string }
  ): Promise<void>;
  /** Optional; rows exceeding maxAttempts are parked here for an operator. */
  deadLetter?(id: string, error: string): Promise<void>;
};

export type DrainResult = {
  invalidated: number;
  retried: number;
  dead: number;
};

/**
 * Drain due outbox rows. Never throws for a failed invalidation: it
 * reschedules (or dead-letters) instead, so one bad tag cannot block the rest.
 */
export async function drainInvalidationOutbox(opts: {
  store: OutboxStore;
  invalidate: (tags: string[]) => Promise<void>;
  now?: number;
  limit?: number;
  maxAttempts?: number;
  backoffMs?: (attempts: number) => number;
}): Promise<DrainResult> {
  const now = opts.now ?? Date.now();
  const limit = opts.limit ?? 50;
  const maxAttempts = opts.maxAttempts ?? 5;
  const backoff = opts.backoffMs ?? ((attempts: number) => retryDelayMs(attempts));

  const rows = await opts.store.claimDue(now, limit);
  const result: DrainResult = { invalidated: 0, retried: 0, dead: 0 };
  if (!rows.length) return result;

  const acknowledged: string[] = [];
  for (const row of rows) {
    const tags = mergeTags(row.tags);
    if (!tags.length) {
      acknowledged.push(row.id);
      result.invalidated += 1;
      continue;
    }
    try {
      await opts.invalidate(tags);
      acknowledged.push(row.id);
      result.invalidated += 1;
    } catch (err) {
      const attempts = row.attempts + 1;
      const message = (err as Error)?.message || String(err);
      if (attempts >= maxAttempts) {
        await opts.store.deadLetter?.(row.id, message);
        result.dead += 1;
      } else {
        await opts.store.reschedule(row.id, {
          attempts,
          dueAt: now + backoff(attempts),
          error: message,
        });
        result.retried += 1;
      }
    }
  }
  if (acknowledged.length) await opts.store.acknowledge(acknowledged);
  return result;
}
