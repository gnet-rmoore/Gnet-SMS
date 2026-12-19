import Redis from "ioredis";

const redisUrl = process.env.REDIS_URL;
const redis = redisUrl ? new Redis(redisUrl) : null;

if (redis) {
  redis.on("error", (err) => {
    console.warn("[exam-rate-limit] redis error:", err?.message || err);
  });
}

export type RateLimitResult = {
  allowed: boolean;
  remaining: number;
  retryAfter: number;
  limit: number;
};

export async function examRateLimit(
  key: string,
  limit: number,
  windowSec: number,
  opts: { failClosed?: boolean } = {}
): Promise<RateLimitResult> {
  // No Redis configured (e.g. local dev) -> fail open, do not throttle.
  if (!redis) {
    return { allowed: true, remaining: limit, retryAfter: windowSec, limit };
  }
  const bucket = Math.floor(Date.now() / 1000 / windowSec);
  const k = `rl:exam:${key}:${bucket}`;
  try {
    const c = await redis.incr(k);
    if (c === 1) {
      await redis.expire(k, windowSec + 5);
    }
    return {
      allowed: c <= limit,
      remaining: Math.max(0, limit - c),
      retryAfter: windowSec,
      limit,
    };
  } catch (err: any) {
    console.warn("[exam-rate-limit] incr failed:", err?.message || err);
    // Autosave/heartbeat fail open so a limiter outage never drops answers.
    // Start/submit/retake fail closed: without the limiter they are the
    // endpoints most worth abusing.
    if (opts.failClosed) {
      return { allowed: false, remaining: 0, retryAfter: windowSec, limit };
    }
    return { allowed: true, remaining: limit, retryAfter: windowSec, limit };
  }
}
