/**
 * Cross-instance invalidation for the Grade Review report cache (R-01).
 *
 * In-memory caches are per process. When Redis is available, one pub/sub
 * message clears the same school's entries on every instance; without Redis
 * the invalidation is local (single instance / dev), which is all there is.
 */
import Redis from "ioredis";

type Handler = (schoolId: string) => void;

const CHANNEL = "grade-review:reports:invalidate";
const handlers = new Set<Handler>();
let publisher: Redis | null = null;
let subscriber: Redis | null = null;

export function onGradeReportInvalidated(handler: Handler): void {
  handlers.add(handler);
}

function dispatch(schoolId: string) {
  for (const handler of handlers) {
    try {
      handler(schoolId);
    } catch {
      /* one bad handler must not stop the rest */
    }
  }
}

/** Clear locally now, and on every other instance when Redis is configured. */
export function publishGradeReportInvalidation(schoolId: string): void {
  if (!schoolId) return;
  dispatch(schoolId);
  const url = process.env.REDIS_URL;
  if (!url) return;
  try {
    publisher = publisher || new Redis(url);
    void publisher.publish(CHANNEL, schoolId).catch(() => undefined);
  } catch {
    /* local invalidation already happened */
  }
}

/** Subscribe once at boot so read-only instances also receive invalidations. */
export function startGradeReportInvalidationSubscriber(): void {
  const url = process.env.REDIS_URL;
  if (!url || subscriber) return;
  try {
    subscriber = new Redis(url);
    void subscriber.subscribe(CHANNEL).catch(() => undefined);
    subscriber.on("message", (channel, schoolId) => {
      if (channel === CHANNEL) dispatch(String(schoolId));
    });
  } catch {
    subscriber = null;
  }
}
