import crypto from "node:crypto";
import type { Request, Response, NextFunction } from "express";

type Bucket = { count: number; resetAt: number };

/**
 * Fail closed only when a deployment explicitly opts in. Locking every user
 * out of sign-in because Redis hiccuped is worse than per-replica limits,
 * which still bound brute-force attempts.
 */
const FAIL_CLOSED = process.env.RATE_LIMIT_FAIL_CLOSED === "true";

/** Do not retry a dead Redis connection on every request. */
const REDIS_RETRY_COOLDOWN_MS = 30_000;

/**
 * Rate limiter with Redis backing for multi-replica deployments.
 * Falls back to in-memory when Redis is unavailable.
 */
export function createRateLimiter(options: {
  windowMs: number;
  max: number;
  keyFn?: (req: Request) => string;
  message?: string;
  /** Do not count requests that end with a 2xx/3xx response (login success). */
  skipSuccessfulRequests?: boolean;
}) {
  const {
    windowMs,
    max,
    message = "Too many requests, please try again later",
    skipSuccessfulRequests = false,
  } = options;
  const keyFn = options.keyFn ?? ((req) => req.ip || "unknown");

  // In-memory fallback (single-replica only)
  const buckets = new Map<string, Bucket>();
  const cleanup = setInterval(() => {
    const now = Date.now();
    for (const [key, bucket] of buckets) {
      if (bucket.resetAt <= now) buckets.delete(key);
    }
  }, Math.min(windowMs, 60_000));
  if (typeof cleanup.unref === "function") cleanup.unref();

  let redisClient: any = null;
  let redisConnecting = false;
  let redisUnavailableUntil = 0;

  async function getRedis() {
    if (redisClient) return redisClient;
    if (redisConnecting) return null;
    if (Date.now() < redisUnavailableUntil) return null;
    const url = process.env.REDIS_URL;
    if (!url) return null;
    redisConnecting = true;
    try {
      const Redis = (await import("ioredis")).default;
      redisClient = new Redis(url, {
        maxRetriesPerRequest: 3,
        lazyConnect: true,
        // Fail fast when Redis is down; the memory limiter covers the gap.
        connectTimeout: 2000,
        retryStrategy: () => null,
      });
      await redisClient.connect();
      console.log("[rateLimit] Redis connected — distributed rate limiting enabled");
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

  return async (req: Request, res: Response, next: NextFunction) => {
    const key = `ratelimit:${keyFn(req)}`;
    const now = Date.now();
    /** Undo this request's increment when it succeeds (skipSuccessfulRequests). */
    const releaseOnSuccess = (release: () => void | Promise<void>) => {
      if (!skipSuccessfulRequests) return;
      res.on("finish", () => {
        if (res.statusCode >= 400) return;
        try {
          // Never let a Redis hiccup become an unhandled rejection.
          Promise.resolve(release()).catch(() => undefined);
        } catch {
          /* ignore */
        }
      });
    };

    const redis = await getRedis();
    if (!redis && FAIL_CLOSED) {
      // Explicit opt-in only: refusing sign-in entirely when Redis is down is
      // an availability outage, so it is not the default.
      console.error(
        "[rateLimit] Redis unavailable and RATE_LIMIT_FAIL_CLOSED=true - refusing request."
      );
      res.status(503).json({
        error: "Service temporarily unavailable. Please try again shortly.",
      });
      return;
    }
    if (redis) {
      try {
        const member = `${now}-${Math.random()}`;
        const multi = redis.multi();
        multi.zremrangebyscore(key, 0, now - windowMs);
        multi.zadd(key, now.toString(), member);
        multi.zcard(key);
        multi.pexpire(key, windowMs);
        const results = await multi.exec();
        const count = Number(results[2][1]);
        const resetAt = now + windowMs;

        res.setHeader("X-RateLimit-Limit", String(max));
        res.setHeader("X-RateLimit-Remaining", String(Math.max(0, max - count)));
        res.setHeader("X-RateLimit-Reset", String(Math.ceil(resetAt / 1000)));

        if (count > max) {
          void import("../utils/logger")
            .then(({ logSystemEvent }) =>
              logSystemEvent(
                "rate_limit_exceeded",
                "SECURITY",
                `Rate limit exceeded for ${keyFn(req)}`,
                "WARNING",
                req,
                {
                  category: "SECURITY",
                  statusCode: 429,
                  endpoint: req.originalUrl || req.url,
                  httpMethod: req.method,
                  tags: ["rate_limit", "security"],
                }
              )
            )
            .catch(() => undefined);
          return res.status(429).json({ error: message });
        }
        releaseOnSuccess(() => redis.zrem(key, member));
        return next();
      } catch {
        // Redis error — fall through to in-memory
      }
    }

    // In-memory fallback
    let bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + windowMs };
      buckets.set(key, bucket);
    }
    bucket.count += 1;
    res.setHeader("X-RateLimit-Limit", String(max));
    res.setHeader("X-RateLimit-Remaining", String(Math.max(0, max - bucket.count)));
    res.setHeader("X-RateLimit-Reset", String(Math.ceil(bucket.resetAt / 1000)));

    if (bucket.count > max) {
      void import("../utils/logger")
        .then(({ logSystemEvent }) =>
          logSystemEvent(
            "rate_limit_exceeded",
            "SECURITY",
            `Rate limit exceeded for ${keyFn(req)}`,
            "WARNING",
            req,
            {
              category: "SECURITY",
              statusCode: 429,
              endpoint: req.originalUrl || req.url,
              httpMethod: req.method,
              tags: ["rate_limit", "security"],
            }
          )
        )
        .catch(() => undefined);
      return res.status(429).json({ error: message });
    }
    releaseOnSuccess(() => {
      bucket.count = Math.max(0, bucket.count - 1);
    });
    next();
  };
}

export const loginRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 20,
  keyFn: (req) => `${req.ip}:${(req.body?.email as string) || "anon"}`,
  message: "Too many login attempts. Please wait and try again.",
  skipSuccessfulRequests: true,
});

/** Unauthenticated public lookups (school page, grade levels, background). */
export const publicLookupRateLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 120,
  message: "Too many requests. Please try again shortly.",
});

function parentRateHash(...parts: string[]): string {
  const secret = process.env.PARENT_PAC_SECRET || "parent-rate-limit-key";
  return crypto
    .createHmac("sha256", secret)
    .update(parts.join("|"))
    .digest("hex");
}

function requestPart(req: Request, key: string): string {
  return String(req.body?.[key] || "").trim().toLowerCase();
}

export const parentAccessCodeRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 5,
  keyFn: (req) => `parent-access-code:${parentRateHash(req.ip || "unknown")}`,
  message: "Too many parent code attempts. Please wait and try again.",
  skipSuccessfulRequests: true,
});

export const parentPhoneSendRateLimiter = createRateLimiter({
  windowMs: 10 * 60 * 1000,
  max: 3,
  keyFn: (req) =>
    `parent-phone-send:${parentRateHash(
      req.ip || "unknown",
      requestPart(req, "schoolSlug"),
      requestPart(req, "phone")
    )}`,
  message: "Too many code requests. Please wait and try again.",
  skipSuccessfulRequests: true,
});

export const parentPhoneLoginRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 5,
  keyFn: (req) =>
    `parent-phone-login:${parentRateHash(
      req.ip || "unknown",
      requestPart(req, "schoolSlug"),
      requestPart(req, "phone")
    )}`,
  message: "Too many parent phone sign-in attempts. Please wait and try again.",
  skipSuccessfulRequests: true,
});

export const parentPhoneVerifyRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 5,
  keyFn: (req) =>
    `parent-phone-verify:${parentRateHash(req.ip || "unknown", String(req.params?.id || "unknown"))}`,
  message: "Too many verification attempts. Please wait and try again.",
  skipSuccessfulRequests: true,
});
