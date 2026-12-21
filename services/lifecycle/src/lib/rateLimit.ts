import { allowRequest as allowRequestInMemory } from "../domain/admissionReporting";

/**
 * Shared fixed-window limiter for lifecycle.
 *
 * Uses Redis when REDIS_URL is configured so the limit is enforced across
 * replicas; otherwise (or when Redis is unhealthy) falls back to the
 * in-process limiter. This mirrors the identity service's rate limiter
 * behavior without pulling in its Express middleware.
 */

/** Do not retry a dead Redis connection on every request. */
const REDIS_RETRY_COOLDOWN_MS = 30_000;

let redisClient: any = null;
let redisConnecting = false;
let redisUnavailableUntil = 0;

async function getRedis(): Promise<any | null> {
  if (redisClient) return redisClient;
  if (redisConnecting) return null;
  if (Date.now() < redisUnavailableUntil) return null;
  const url = process.env.REDIS_URL;
  if (!url) return null;
  redisConnecting = true;
  try {
    const Redis = (await import("ioredis")).default;
    redisClient = new Redis(url, {
      maxRetriesPerRequest: 1,
      lazyConnect: true,
      // A hung Redis command must not hold an admission request open.
      commandTimeout: 5000,
      // Fail fast when Redis is down; the memory limiter covers the gap.
      connectTimeout: 2000,
      enableOfflineQueue: false,
      retryStrategy: () => null,
    });
    await redisClient.connect();
    console.log("[rateLimit] Redis connected — distributed lifecycle rate limiting enabled");
    return redisClient;
  } catch {
    redisUnavailableUntil = Date.now() + REDIS_RETRY_COOLDOWN_MS;
    console.warn(
      "[rateLimit] Redis unavailable — using the in-memory limiter (per-replica; retry in 30s)"
    );
    redisClient = null;
    return null;
  } finally {
    redisConnecting = false;
  }
}

/**
 * Returns true when the request is allowed. `key` should identify the caller
 * and the route (e.g. `apply:${ip}`, `verify-send:${ip}`).
 */
export async function allowRequestShared(
  key: string,
  limit = 15,
  windowMs = 60_000
): Promise<boolean> {
  const redis = await getRedis();
  if (redis) {
    try {
      const redisKey = `ratelimit:lifecycle:${key}`;
      const multi = redis.multi();
      multi.incr(redisKey);
      multi.pttl(redisKey);
      const results = await multi.exec();
      // A null result means the transaction was aborted: fall back to memory
      // instead of treating it as an allowed request.
      if (!results) throw new Error("redis transaction aborted");
      const count = Number(results[0]?.[1] ?? 0);
      const ttl = Number(results[1]?.[1] ?? -1);
      // First hit (or a lost expiry): start the window.
      if (ttl < 0) await redis.pexpire(redisKey, windowMs);
      return count <= limit;
    } catch {
      // Redis error — fall through to the in-memory limiter.
    }
  }
  return allowRequestInMemory(key, limit, windowMs);
}

export function allowPublicApplyShared(
  ip: string,
  limit = 15,
  windowMs = 60_000
): Promise<boolean> {
  return allowRequestShared(`apply:${ip || "unknown"}`, limit, windowMs);
}

/** Test helper: forget the Redis connection so a later test can reconfigure it. */
export async function _resetSharedRateLimit(): Promise<void> {
  if (redisClient) {
    try {
      await redisClient.quit();
    } catch {
      /* ignore */
    }
  }
  redisClient = null;
  redisConnecting = false;
  redisUnavailableUntil = 0;
}
