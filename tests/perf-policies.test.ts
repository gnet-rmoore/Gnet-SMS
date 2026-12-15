/**
 * First-wave performance policies (Phase 5).
 * Run: npx tsx tests/perf-policies.test.ts
 */
import assert from "node:assert/strict";
import { ACADEMIC_PERF_POLICIES } from "../services/academic/src/lib/perfPolicies.ts";
import {
  resolvePolicy,
  resolvePolicyTags,
} from "../services/shared/src/lib/perfCacheCore.ts";

let passed = 0;
function check(label: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`PASSED: ${label}`);
}

check("only read endpoints are cached, each with a positive ttl", () => {
  assert.ok(ACADEMIC_PERF_POLICIES.length > 0);
  for (const policy of ACADEMIC_PERF_POLICIES) {
    assert.ok(policy.route.startsWith("GET "), `${policy.route} must be a GET`);
    assert.ok(["cache", "swr"].includes(policy.mode), `${policy.route} mode`);
    assert.ok(policy.ttlSeconds > 0, `${policy.route} ttl`);
    assert.ok((policy.maxBytes || 0) > 0, `${policy.route} size cap`);
    assert.ok(policy.tags.length > 0, `${policy.route} tags`);
    assert.ok(Array.isArray(policy.keyFields), `${policy.route} keyFields`);
  }
});

check("routes are unique", () => {
  const seen = new Set<string>();
  for (const policy of ACADEMIC_PERF_POLICIES) {
    assert.ok(!seen.has(policy.route), `duplicate policy for ${policy.route}`);
    seen.add(policy.route);
  }
});

check("every policy resolves for a concrete request path", () => {
  for (const policy of ACADEMIC_PERF_POLICIES) {
    const path = policy.route
      .replace(/^GET\s+/, "")
      .replace(/:schoolId/g, "school-1")
      .replace(/:id/g, "exam-1");
    assert.equal(resolvePolicy(ACADEMIC_PERF_POLICIES, "GET", path).route, policy.route);
  }
});

check("unknown and mutation routes are never cached", () => {
  assert.equal(resolvePolicy(ACADEMIC_PERF_POLICIES, "GET", "/api/unknown").mode, "no-store");
  assert.equal(
    resolvePolicy(ACADEMIC_PERF_POLICIES, "POST", "/api/schools/s1/grades/pending").mode,
    "no-store"
  );
});

check("school tag placeholders resolve to the request's school", () => {
  assert.deepEqual(
    resolvePolicyTags(["school:{schoolId}:grades", "exam:e1"], { schoolId: "s1" }),
    ["school:s1:grades", "exam:e1"]
  );
  assert.deepEqual(resolvePolicyTags(["school:{schoolId}:grades"], {}), [
    "school:none:grades",
  ]);
});

check("review queue keys include the server-side filters", () => {
  const policy = resolvePolicy(
    ACADEMIC_PERF_POLICIES,
    "GET",
    "/api/schools/s1/grades/pending"
  );
  for (const field of ["page", "limit", "teacherId", "classId", "withFacets"]) {
    assert.ok(policy.keyFields?.includes(field), `pending keyFields include ${field}`);
  }
});

console.log(`\n=====================================`);
console.log(`perf-policies: ${passed} passed, 0 failed`);
console.log(`=====================================`);
