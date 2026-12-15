/**
 * Performance cache runtime - Phase 2.
 *
 * Thin shell over perfCacheCore with the safety rules from the plan:
 * - the cache can never turn a successful request into an error (fail open);
 * - a circuit breaker stops hammering a failing Redis;
 * - scope mismatch is always a miss;
 * - SWR revalidation is single-flight and never blocks the response;
 * - metrics carry no PII.
 */
import {
  CLOSED_BREAKER,
  breakerAfterFailure,
  breakerAfterSuccess,
  breakerAllows,
  buildPerfKey,
  entryState,
  makeEntry,
  normalizeParams,
  parseEntry,
  resolvePolicy,
  resolvePolicyTags,
  scopeHashOf,
  serializeEntry,
  type BreakerState,
  type PerfPolicy,
} from "./perfCacheCore";

export type PerfRedis = {
  get(key: string): Promise<string | null>;
  mget(keys: string[]): Promise<Array<string | null>>;
  set(
    key: string,
    value: string,
    opts?: { ttlMs?: number; onlyIfAbsent?: boolean }
  ): Promise<boolean>;
  incr(key: string): Promise<number>;
};

export type PerfMetricEvent = {
  route: string;
  outcome: "hit" | "stale" | "miss" | "store" | "bypass" | "error";
  durationMs?: number;
  bytes?: number;
};

export type PerfRuntimeOptions = {
  service: string;
  registry: PerfPolicy[];
  redis: PerfRedis | null;
  metrics?: { record(event: PerfMetricEvent): void };
  logger?: { warn(message: string): void };
  now?: () => number;
};

export type PerfRequestLike = {
  method: string;
  path: string;
  query: Record<string, unknown>;
  schoolId?: string | null;
  user?: { id?: string | null; capabilities?: string[] | null; role?: string | null };
};

export function createPerfRuntime(options: PerfRuntimeOptions) {
  const now = options.now ?? (() => Date.now());
  const log = options.logger ?? { warn: (message: string) => console.warn(message) };
  const metrics = options.metrics ?? { record: () => undefined };
  const redis = options.redis;
  let breaker: BreakerState = CLOSED_BREAKER;

  const onFailure = (err: unknown) => {
    breaker = breakerAfterFailure(breaker, now());
    log.warn(`[perf] cache unavailable: ${(err as Error)?.message || err}`);
  };

  const tagVersions = async (tags: string[]): Promise<Record<string, number>> => {
    const versions: Record<string, number> = {};
    if (!redis || !tags.length || !breakerAllows(breaker, now())) return versions;
    try {
      const values = await redis.mget(tags.map((tag) => `perf:tag:${tag}`));
      breaker = breakerAfterSuccess();
      tags.forEach((tag, index) => {
        versions[tag] = Number(values[index]) || 0;
      });
    } catch (err) {
      onFailure(err);
    }
    return versions;
  };

  /** Bump every tag version (entries become misses without a key scan). */
  const invalidate = async (tags: string[]): Promise<void> => {
    if (!redis || !tags.length) return;
    try {
      await Promise.all(tags.map((tag) => redis.incr(`perf:tag:${tag}`)));
      breaker = breakerAfterSuccess();
    } catch (err) {
      onFailure(err);
    }
  };

  const read = async (key: string) => {
    if (!redis || !breakerAllows(breaker, now())) return null;
    try {
      const raw = await redis.get(key);
      breaker = breakerAfterSuccess();
      return parseEntry(raw);
    } catch (err) {
      onFailure(err);
      return null;
    }
  };

  const write = async (
    key: string,
    policy: PerfPolicy,
    scope: string,
    payload: unknown
  ): Promise<void> => {
    if (!redis || !breakerAllows(breaker, now())) return;
    const entry = makeEntry({
      scope,
      payload,
      now: now(),
      ttlSeconds: policy.ttlSeconds,
      staleSeconds: policy.staleSeconds,
    });
    const serialized = serializeEntry(entry, policy.maxBytes);
    if (!serialized) return;
    try {
      await redis.set(key, serialized, { ttlMs: policy.ttlSeconds * 1000 });
      breaker = breakerAfterSuccess();
      metrics.record({ route: policy.route, outcome: "store", bytes: serialized.length });
    } catch (err) {
      onFailure(err);
    }
  };

  const isEmptyPayload = (value: unknown): boolean =>
    value === null ||
    value === undefined ||
    (Array.isArray(value) && value.length === 0);

  /** Background refresh with a TTL lock (never deletes another owner's lock). */
  const revalidate = async (
    key: string,
    policy: PerfPolicy,
    scope: string,
    compute: () => Promise<unknown>
  ): Promise<void> => {
    if (!redis) return;
    try {
      const locked = await redis.set(`${key}:lock`, "1", {
        ttlMs: 30_000,
        onlyIfAbsent: true,
      });
      if (!locked) return;
    } catch {
      return;
    }
    try {
      const value = await compute();
      if (!policy.cacheEmpty && isEmptyPayload(value)) return;
      await write(key, policy, scope, value);
    } catch (err) {
      log.warn(`[perf] revalidation failed: ${(err as Error)?.message || err}`);
    }
  };

  /**
   * Cache-aware read. `compute` (and the background revalidation that reuses
   * it) must be a pure data producer - never touch req/res inside it.
   */
  async function wrap<T>(input: PerfRequestLike & { compute: () => Promise<T> }): Promise<T> {
    const startedAt = now();
    const policy = resolvePolicy(options.registry, input.method, input.path);
    if (policy.mode === "no-store" || policy.ttlSeconds <= 0) {
      return input.compute();
    }

    const { params, unknown } = normalizeParams(input.query || {}, policy);
    if (unknown.length) {
      metrics.record({ route: policy.route, outcome: "bypass" });
      return input.compute();
    }

    const scope =
      policy.scope === "user"
        ? scopeHashOf({ userId: input.user?.id })
        : scopeHashOf({
            userId: null,
            capabilities: input.user?.capabilities,
            role: input.user?.role,
          });

    // Resolve per-school tag placeholders before versioning/keying.
    const tags = resolvePolicyTags(policy.tags, { schoolId: input.schoolId });
    const effectivePolicy = tags === policy.tags ? policy : { ...policy, tags };

    const key = buildPerfKey({
      service: options.service,
      schoolId: input.schoolId,
      scopeHash: scope,
      policy: effectivePolicy,
      params,
      tagVersions: await tagVersions(tags),
    });

    const entry = await read(key);
    const state = entryState(entry, { scope, now: now() });
    if (state === "fresh") {
      metrics.record({
        route: policy.route,
        outcome: "hit",
        durationMs: now() - startedAt,
      });
      return entry!.payload as T;
    }
    if (state === "stale") {
      metrics.record({
        route: policy.route,
        outcome: "stale",
        durationMs: now() - startedAt,
      });
      // Serve immediately; refresh in the background.
      void revalidate(key, policy, scope, input.compute);
      return entry!.payload as T;
    }

    const value = await input.compute();
    metrics.record({
      route: policy.route,
      outcome: "miss",
      durationMs: now() - startedAt,
    });
    if (policy.cacheEmpty || !isEmptyPayload(value)) {
      await write(key, policy, scope, value);
    }
    return value;
  }

  return {
    wrap,
    invalidate,
    tagVersions,
    /** Exposed for tests/health checks. */
    breakerState: () => breaker,
  };
}

export type PerfRuntime = ReturnType<typeof createPerfRuntime>;
