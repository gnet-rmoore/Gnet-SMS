/**
 * Internal service-to-service credentials (per-service tokens + legacy).
 * Run: npx tsx tests/internal-service-auth.test.ts
 */
import assert from "node:assert/strict";
import { authenticateInternal } from "../services/shared/src/middleware/auth.ts";

type Result = { next: boolean; status?: number; service?: string };

function run(token: string | undefined): Result {
  const req: any = { headers: token ? { "x-internal-token": token } : {} };
  const result: Result = { next: false };
  const res: any = {
    status(code: number) {
      result.status = code;
      return this;
    },
    json() {
      return this;
    },
  };
  authenticateInternal(req, res, () => {
    result.next = true;
    result.service = req.internalService;
  });
  return result;
}

const saved = {
  perService: process.env.INTERNAL_SERVICE_TOKENS,
  legacy: process.env.INTERNAL_SERVICE_TOKEN,
  nodeEnv: process.env.NODE_ENV,
};

process.env.INTERNAL_SERVICE_TOKENS = JSON.stringify({
  academic: "academic-token-123",
  identity: "identity-token-456",
});
process.env.INTERNAL_SERVICE_TOKEN = "legacy-token-789";

let passed = 0;
function check(label: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`PASSED: ${label}`);
}

check("a per-service token identifies its service", () => {
  const r = run("academic-token-123");
  assert.equal(r.next, true);
  assert.equal(r.service, "academic");
});

check("a second per-service token identifies the other service", () => {
  const r = run("identity-token-456");
  assert.equal(r.next, true);
  assert.equal(r.service, "identity");
});

check("the legacy shared token still works during migration", () => {
  const r = run("legacy-token-789");
  assert.equal(r.next, true);
  assert.equal(r.service, "legacy");
});

check("an unknown token is rejected", () => {
  const r = run("nope");
  assert.equal(r.next, false);
  assert.equal(r.status, 401);
});

check("a missing token is rejected", () => {
  const r = run(undefined);
  assert.equal(r.next, false);
  assert.equal(r.status, 401);
});

check("pair-list format is accepted too", () => {
  process.env.INTERNAL_SERVICE_TOKENS = "finance:fin-token,ops:ops-token";
  const r = run("fin-token");
  assert.equal(r.next, true);
  assert.equal(r.service, "finance");
  process.env.INTERNAL_SERVICE_TOKENS = JSON.stringify({ academic: "academic-token-123" });
});

check("no credentials configured refuses in production", () => {
  delete process.env.INTERNAL_SERVICE_TOKENS;
  delete process.env.INTERNAL_SERVICE_TOKEN;
  process.env.NODE_ENV = "production";
  const r = run("anything");
  assert.equal(r.next, false);
  assert.equal(r.status, 500);
});

process.env.INTERNAL_SERVICE_TOKENS = saved.perService;
process.env.INTERNAL_SERVICE_TOKEN = saved.legacy;
process.env.NODE_ENV = saved.nodeEnv;

console.log(`\n=====================================`);
console.log(`internal service auth: ${passed} passed, 0 failed`);
console.log(`=====================================`);
