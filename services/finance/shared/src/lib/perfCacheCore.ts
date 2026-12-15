/**
 * Performance cache core (pure) - Phase 2 of
 * docs: PERFORMANCE_ENGINE_IMPLEMENTATION_PLAN.
 *
 * No Redis, no Express: policy resolution, key building, scope hashing,
 * entry lifecycle and the circuit-breaker state machine. The runtime wrapper
 * (perfCache) is a thin shell around these functions, so every safety rule can
 * be unit tested.
 */

export type PerfMode = "no-store" | "cache" | "swr";
export type PerfScope = "public" | "tenant" | "user";

export type PerfPolicy = {
  /** "GET /api/schools/:schoolId/grades/pending" */
  route: string;
  mode: PerfMode;
  /** Hard maximum age; Redis TTL is derived from this. */
  ttlSeconds: number;
  /** For swr: after this age the entry is served but revalidated. */
  staleSeconds?: number;
  scope: PerfScope;
  tags: string[];
  /** Query params that change the response. Everything else disables caching. */
  keyFields?: string[];
  /** Query params known not to change the response. */
  ignoredFields?: string[];
  maxBytes?: number;
  /** Allow caching an empty list/summary (default false). */
  cacheEmpty?: boolean;
};

export const DEFAULT_POLICY: PerfPolicy = {
  route: "*",
  mode: "no-store",
  ttlSeconds: 0,
  scope: "tenant",
  tags: [],
  maxBytes: 512 * 1024,
};

/** Stable 32-bit FNV-1a hash, hex encoded (short keys, no secrets). */
export function hashString(value: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

/**
 * 64-bit-ish hash (two independent 32-bit passes). A 32-bit collision in a
 * cache key could serve another page's or another version's data, so keys use
 * this instead of the plain hash.
 */
export function hash128(value: string): string {
  return `${hashString(value)}${hashString(`salt:${value}`)}`;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const routeMatchers = new Map<string, RegExp>();
function matcherFor(route: string): RegExp {
  let regex = routeMatchers.get(route);
  if (!regex) {
    const pattern = route
      .split("/")
      .map((segment) =>
        segment.startsWith(":") ? "[^/]+" : escapeRegExp(segment)
      )
      .join("/");
    regex = new RegExp(`^${pattern}$`);
    routeMatchers.set(route, regex);
  }
  return regex;
}

/**
 * Most specific policy wins: exact route before parameterized, and a
 * method+path entry before the wildcard. Unknown routes get no-store.
 */
export function resolvePolicy(
  registry: PerfPolicy[],
  method: string,
  path: string
): PerfPolicy {
  const target = `${method.toUpperCase()} ${path.split("?")[0]}`;
  let best: PerfPolicy | null = null;
  let bestScore = -1;
  for (const policy of registry) {
    if (!policy.route.includes(" ")) continue;
    if (!matcherFor(policy.route).test(target)) continue;
    const score = policy.route.split("/").filter((s) => !s.startsWith(":")).length;
    if (score > bestScore) {
      best = policy;
      bestScore = score;
    }
  }
  return best || DEFAULT_POLICY;
}

export type NormalizedParams = {
  params: Record<string, string>;
  /** Query keys the policy does not know about: caching must be skipped. */
  unknown: string[];
};

/** Normalize query params deterministically (sorted, arrays joined). */
export function normalizeParams(
  query: Record<string, unknown>,
  policy: PerfPolicy
): NormalizedParams {
  const allowed = new Set(policy.keyFields || []);
  const ignored = new Set(policy.ignoredFields || []);
  const params: Record<string, string> = {};
  const unknown: string[] = [];

  for (const key of Object.keys(query).sort()) {
    if (ignored.has(key)) continue;
    if (!allowed.has(key)) {
      unknown.push(key);
      continue;
    }
    const raw = query[key];
    if (raw === undefined || raw === null || raw === "") continue;
    const value = Array.isArray(raw)
      ? raw.map(String).sort().join(",")
      : String(raw);
    params[key] = value;
  }
  return { params, unknown };
}

/**
 * Scope hash. Personal data is always scoped by user id; staff-wide data by
 * the effective capability set (never the role name alone).
 */
export function scopeHashOf(input: {
  userId?: string | null;
  capabilities?: string[] | null;
  role?: string | null;
}): string {
  if (input.userId) return hashString(`user:${input.userId}`);
  if (Array.isArray(input.capabilities) && input.capabilities.length) {
    return hashString(`caps:${[...input.capabilities].sort().join(",")}`);
  }
  return hashString(`role:${input.role || "anonymous"}`);
}

/** Composite version from every tag the entry depends on. */
export function versionOf(
  tags: string[],
  tagVersions: Record<string, number>
): string {
  if (!tags.length) return "0";
  return hash128(
    [...tags]
      .sort()
      .map((tag) => `${tag}:${tagVersions[tag] || 0}`)
      .join("|")
  );
}

/**
 * Resolve per-request placeholders in policy tags. Without this a tag like
 * `school:{schoolId}:grades` would never match the tag a write invalidates,
 * silently disabling invalidation across schools.
 */
export function resolvePolicyTags(
  tags: string[],
  vars: { schoolId?: string | null }
): string[] {
  const schoolId = vars.schoolId || "none";
  return tags.map((tag) => tag.replace(/\{schoolId\}/g, schoolId));
}

export function buildPerfKey(input: {
  service: string;
  schoolId?: string | null;
  scopeHash: string;
  policy: PerfPolicy;
  params: Record<string, string>;
  tagVersions: Record<string, number>;
}): string {
  const params = Object.keys(input.params)
    .sort()
    .map((key) => `${key}=${input.params[key]}`)
    .join("&");
  return [
    "perf",
    "v1",
    input.service,
    input.schoolId || "public",
    input.scopeHash,
    hash128(input.policy.route),
    hash128(params),
    versionOf(input.policy.tags, input.tagVersions),
  ].join(":");
}

export type CacheEntry = {
  /** Serialization format version. */
  v: 1;
  scope: string;
  storedAt: number;
  staleAt: number;
  expiresAt: number;
  payload: unknown;
};

export type EntryState = "fresh" | "stale" | "miss";

/** Lifecycle check. A scope mismatch is always a miss (never served). */
export function entryState(
  entry: CacheEntry | null | undefined,
  opts: { scope: string; now: number }
): EntryState {
  if (!entry || entry.v !== 1) return "miss";
  if (entry.scope !== opts.scope) return "miss";
  if (opts.now >= entry.expiresAt) return "miss";
  if (opts.now >= entry.staleAt) return "stale";
  return "fresh";
}

export function makeEntry(input: {
  scope: string;
  payload: unknown;
  now: number;
  ttlSeconds: number;
  staleSeconds?: number;
}): CacheEntry {
  const ttlMs = Math.max(1, input.ttlSeconds) * 1000;
  const staleMs = Math.min(
    ttlMs,
    Math.max(0, input.staleSeconds ?? 0) * 1000
  );
  return {
    v: 1,
    scope: input.scope,
    storedAt: input.now,
    staleAt: input.now + (ttlMs - staleMs),
    expiresAt: input.now + ttlMs,
    payload: input.payload,
  };
}

/** Serialize with the size guard; null means "do not store". */
export function serializeEntry(
  entry: CacheEntry,
  maxBytes = DEFAULT_POLICY.maxBytes || 512 * 1024
): string | null {
  let serialized: string;
  try {
    serialized = JSON.stringify(entry);
  } catch {
    // BigInt / cyclic payloads are never cacheable.
    return null;
  }
  if (!serialized || serialized.length > maxBytes) return null;
  return serialized;
}

export function parseEntry(raw: string | null | undefined): CacheEntry | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || parsed.v !== 1 || typeof parsed.scope !== "string") return null;
    // A truncated/corrupt entry must be a miss, never "fresh with no payload".
    for (const field of ["storedAt", "staleAt", "expiresAt"] as const) {
      if (typeof parsed[field] !== "number" || !Number.isFinite(parsed[field])) {
        return null;
      }
    }
    if (!("payload" in parsed)) return null;
    return parsed as CacheEntry;
  } catch {
    return null;
  }
}

/* ---------------------------------------------------------------------------
 * Circuit breaker (pure state machine)
 * ------------------------------------------------------------------------- */

export type BreakerState = { failures: number; openUntil: number };

export const CLOSED_BREAKER: BreakerState = { failures: 0, openUntil: 0 };

export function breakerAllows(state: BreakerState, now: number): boolean {
  return now >= state.openUntil;
}

export function breakerAfterFailure(
  state: BreakerState,
  now: number,
  opts: { threshold?: number; cooldownMs?: number } = {}
): BreakerState {
  const threshold = opts.threshold ?? 5;
  const cooldownMs = opts.cooldownMs ?? 30_000;
  const failures = state.failures + 1;
  return {
    failures,
    openUntil: failures >= threshold ? now + cooldownMs : state.openUntil,
  };
}

export function breakerAfterSuccess(): BreakerState {
  return { ...CLOSED_BREAKER };
}
