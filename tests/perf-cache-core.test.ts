/**
 * Performance cache core (pure) - Phase 2.
 * Run: npx tsx tests/perf-cache-core.test.ts
 */
import assert from "node:assert/strict";
import {
  CLOSED_BREAKER,
  DEFAULT_POLICY,
  breakerAfterFailure,
  breakerAfterSuccess,
  breakerAllows,
  buildPerfKey,
  entryState,
  hashString,
  makeEntry,
  normalizeParams,
  parseEntry,
  resolvePolicy,
  scopeHashOf,
  serializeEntry,
  versionOf,
  type PerfPolicy,
} from "../services/shared/src/lib/perfCacheCore.ts";

let passed = 0;
function check(label: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`PASSED: ${label}`);
}

const policy = (over: Partial<PerfPolicy>): PerfPolicy => ({
  route: "GET /api/schools/:schoolId/grades/pending",
  mode: "swr",
  ttlSeconds: 120,
  staleSeconds: 15,
  scope: "tenant",
  tags: ["grades", "people"],
  keyFields: ["page", "limit", "teacherId"],
  ignoredFields: ["t"],
  ...over,
});

check("hash is stable and short", () => {
  assert.equal(hashString("abc"), hashString("abc"));
  assert.notEqual(hashString("abc"), hashString("abd"));
  assert.equal(hashString("abc").length, 8);
});

check("policy resolution is most-specific and defaults to no-store", () => {
  const registry = [
    policy({ route: "GET /api/schools/:schoolId/calendar", mode: "cache" }),
    policy({ route: "GET /api/schools/:schoolId/grades/pending", mode: "cache" }),
    policy({ route: "GET /api/schools/:schoolId/grades/my-submissions", mode: "swr" }),
  ];
  assert.equal(resolvePolicy(registry, "GET", "/api/schools/s1/grades/pending").mode, "cache");
  assert.equal(resolvePolicy(registry, "GET", "/api/schools/s1/grades/my-submissions").mode, "swr");
  assert.equal(resolvePolicy(registry, "GET", "/api/schools/s1/other").mode, "no-store");
  assert.equal(resolvePolicy(registry, "POST", "/api/schools/s1/grades/pending").mode, "no-store");
});

check("params are normalized, arrays sorted, ignored dropped", () => {
  const { params, unknown } = normalizeParams(
    { limit: "20", page: 2, teacherId: "t1", t: "123", stream: ["SCIENCE", "ARTS"] },
    policy({ keyFields: ["page", "limit", "teacherId", "stream"] })
  );
  assert.deepEqual(params, {
    limit: "20",
    page: "2",
    stream: "ARTS,SCIENCE",
    teacherId: "t1",
  });
  assert.deepEqual(unknown, []);
});

check("an unknown query param disables caching", () => {
  const { unknown } = normalizeParams({ page: "1", newFilter: "x" }, policy({}));
  assert.deepEqual(unknown, ["newFilter"]);
});

check("scope hash separates users, capability sets and roles", () => {
  assert.notEqual(scopeHashOf({ userId: "u1" }), scopeHashOf({ userId: "u2" }));
  assert.equal(
    scopeHashOf({ capabilities: ["a", "b"] }),
    scopeHashOf({ capabilities: ["b", "a"] })
  );
  assert.notEqual(
    scopeHashOf({ capabilities: ["a", "b"] }),
    scopeHashOf({ capabilities: ["a"] })
  );
  assert.notEqual(scopeHashOf({ role: "TEACHER" }), scopeHashOf({ role: "PRINCIPAL" }));
});

check("the version changes only when a dependent tag changes", () => {
  const before = versionOf(["grades", "people"], { grades: 1, people: 1, settings: 9 });
  const afterGrades = versionOf(["grades", "people"], { grades: 2, people: 1, settings: 9 });
  const afterUnrelated = versionOf(["grades", "people"], { grades: 1, people: 1, settings: 10 });
  assert.notEqual(before, afterGrades);
  assert.equal(before, afterUnrelated);
});

check("the key is deterministic and sensitive to every part", () => {
  const base = {
    service: "academic",
    schoolId: "s1",
    scopeHash: scopeHashOf({ userId: "u1" }),
    policy: policy({}),
    tagVersions: { grades: 1, people: 1 },
  };
  const a = buildPerfKey({ ...base, params: { page: "1", limit: "20" } });
  const b = buildPerfKey({ ...base, params: { limit: "20", page: "1" } });
  assert.equal(a, b);
  assert.notEqual(a, buildPerfKey({ ...base, params: { page: "2", limit: "20" } }));
  assert.notEqual(a, buildPerfKey({ ...base, schoolId: "s2", params: { page: "1", limit: "20" } }));
  assert.notEqual(a, buildPerfKey({ ...base, service: "identity", params: { page: "1", limit: "20" } }));
  assert.notEqual(
    a,
    buildPerfKey({ ...base, tagVersions: { grades: 2, people: 1 }, params: { page: "1", limit: "20" } })
  );
  assert.ok(a.startsWith("perf:v1:academic:s1:"));
});

check("entry lifecycle: fresh, stale, expired", () => {
  const entry = makeEntry({ scope: "sc1", payload: { ok: true }, now: 1000, ttlSeconds: 120, staleSeconds: 15 });
  assert.equal(entryState(entry, { scope: "sc1", now: 1000 }), "fresh");
  assert.equal(entryState(entry, { scope: "sc1", now: 1000 + 105_000 }), "stale");
  assert.equal(entryState(entry, { scope: "sc1", now: 1000 + 120_000 }), "miss");
});

check("a scope mismatch or old format is always a miss", () => {
  const entry = makeEntry({ scope: "sc1", payload: 1, now: 0, ttlSeconds: 60 });
  assert.equal(entryState(entry, { scope: "sc2", now: 1 }), "miss");
  assert.equal(entryState({ ...entry, v: 2 as any }, { scope: "sc1", now: 1 }), "miss");
  assert.equal(entryState(null, { scope: "sc1", now: 1 }), "miss");
});

check("staleSeconds is clamped to the ttl", () => {
  const entry = makeEntry({ scope: "s", payload: 1, now: 0, ttlSeconds: 10, staleSeconds: 999 });
  assert.equal(entry.staleAt, 0);
  assert.equal(entry.expiresAt, 10_000);
});

check("serialization enforces the size cap and rejects non-JSON payloads", () => {
  const entry = makeEntry({ scope: "s", payload: { a: 1 }, now: 0, ttlSeconds: 60 });
  assert.ok(serializeEntry(entry));
  assert.equal(serializeEntry(entry, 5), null);
  const bigIntEntry = makeEntry({ scope: "s", payload: { n: BigInt(1) }, now: 0, ttlSeconds: 60 });
  assert.equal(serializeEntry(bigIntEntry), null);
});

check("corrupt or foreign payloads parse as a miss", () => {
  assert.equal(parseEntry("{not json"), null);
  assert.equal(parseEntry(JSON.stringify({ hello: 1 })), null);
  // Correct version + scope but missing timestamps must still be a miss.
  assert.equal(parseEntry(JSON.stringify({ v: 1, scope: "s", payload: 1 })), null);
  assert.equal(
    parseEntry(JSON.stringify({ v: 1, scope: "s", storedAt: 0, staleAt: "x", expiresAt: 1, payload: 1 })),
    null
  );
  const entry = makeEntry({ scope: "s", payload: [1, 2], now: 0, ttlSeconds: 60 });
  assert.deepEqual(parseEntry(JSON.stringify(entry))?.payload, [1, 2]);
});

check("the breaker opens after repeated failures and resets on success", () => {
  let state = CLOSED_BREAKER;
  for (let i = 0; i < 5; i += 1) {
    state = breakerAfterFailure(state, 1000, { threshold: 5, cooldownMs: 30_000 });
  }
  assert.equal(breakerAllows(state, 1000), false);
  assert.equal(breakerAllows(state, 1000 + 30_000), true);
  assert.deepEqual(breakerAfterSuccess(), CLOSED_BREAKER);
});

check("the default policy never caches", () => {
  assert.equal(DEFAULT_POLICY.mode, "no-store");
  assert.equal(DEFAULT_POLICY.ttlSeconds, 0);
});

console.log(`\n=====================================`);
console.log(`perf-cache-core: ${passed} passed, 0 failed`);
console.log(`=====================================`);
