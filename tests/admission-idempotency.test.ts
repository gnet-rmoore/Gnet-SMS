/**
 * Admission mutation idempotency (A-04): claim, replay, sanitize, release.
 * Run: npx tsx tests/admission-idempotency.test.ts
 */
import {
  sanitizeIdempotentResult,
  withAdmissionIdempotency,
  type IdempotencyRecord,
  type IdempotencyStore,
} from "../services/lifecycle/src/domain/admissionIdempotency.ts";

let failed = 0;
function check(cond: boolean, label: string) {
  if (cond) console.log(`PASSED: ${label}`);
  else {
    failed++;
    console.error(`FAILED: ${label}`);
  }
}

class MemoryStore implements IdempotencyStore {
  rows = new Map<string, IdempotencyRecord>();
  pruned = 0;
  private seq = 0;

  private mapKey(applicationId: string, action: string, key: string) {
    return `${applicationId}|${action}|${key}`;
  }

  async find(applicationId: string, action: string, key: string) {
    return this.rows.get(this.mapKey(applicationId, action, key)) ?? null;
  }

  async create(input: {
    schoolId: string;
    applicationId: string;
    action: string;
    idempotencyKey: string;
  }) {
    const k = this.mapKey(input.applicationId, input.action, input.idempotencyKey);
    if (this.rows.has(k)) throw Object.assign(new Error("duplicate"), { code: "P2002" });
    const row: IdempotencyRecord = {
      id: `row-${++this.seq}`,
      applicationId: input.applicationId,
      action: input.action,
      idempotencyKey: input.idempotencyKey,
      resultJson: null,
      createdAt: new Date(),
    };
    this.rows.set(k, row);
    return row;
  }

  async complete(id: string, resultJson: unknown) {
    for (const row of this.rows.values()) if (row.id === id) row.resultJson = resultJson;
  }

  async release(id: string) {
    for (const [k, row] of this.rows) if (row.id === id) this.rows.delete(k);
  }

  async prune() {
    this.pruned++;
  }
}

async function run() {
  const base = { schoolId: "school-1", applicationId: "app-1" };

  // No key: always executes (unchanged behavior).
  {
    const store = new MemoryStore();
    let runs = 0;
    const execute = async () => ++runs;
    await withAdmissionIdempotency({ ...base, action: "ENROLL", execute, store });
    await withAdmissionIdempotency({ ...base, action: "ENROLL", execute, store });
    check(runs === 2, "without a key every call executes");
  }

  // Same key: the second call replays the stored result.
  {
    const store = new MemoryStore();
    let runs = 0;
    const execute = async () => ({ runs: ++runs, status: "ENROLLED" });
    const first = await withAdmissionIdempotency({
      ...base,
      action: "ENROLL",
      key: "key-1",
      execute,
      store,
    });
    const second = await withAdmissionIdempotency({
      ...base,
      action: "ENROLL",
      key: "key-1",
      execute,
      store,
    });
    check(runs === 1, "a repeated key executes the mutation once");
    check(first.runs === 1, "the first call returns the live result");
    check(
      second.runs === 1 && (second as any).idempotent === true && (second as any).idempotencyKey === "key-1",
      "the retry replays the stored result"
    );
    check(store.pruned === 2, "expired rows are pruned before each keyed call");
  }

  // Different action with the same key is a different mutation.
  {
    const store = new MemoryStore();
    let runs = 0;
    const execute = async () => ++runs;
    await withAdmissionIdempotency({ ...base, action: "ENROLL", key: "shared", execute, store });
    await withAdmissionIdempotency({ ...base, action: "TRANSITION:APPROVED", key: "shared", execute, store });
    check(runs === 2, "the same key under a different action executes separately");
  }

  // A retry while the first request is still running is refused.
  {
    const store = new MemoryStore();
    await store.create({ ...base, action: "ENROLL", idempotencyKey: "inflight" });
    let code = "";
    try {
      await withAdmissionIdempotency({
        ...base,
        action: "ENROLL",
        key: "inflight",
        execute: async () => "never",
        store,
      });
    } catch (err: any) {
      code = err.code;
    }
    check(code === "IDEMPOTENCY_IN_PROGRESS", "a concurrent retry gets 409 IDEMPOTENCY_IN_PROGRESS");
  }

  // A claim left behind by a crash is taken over after it goes stale.
  {
    const store = new MemoryStore();
    const abandoned = await store.create({
      ...base,
      action: "ENROLL",
      idempotencyKey: "abandoned",
    });
    abandoned.createdAt = new Date(Date.now() - 10 * 60 * 1000);
    let runs = 0;
    const result = await withAdmissionIdempotency({
      ...base,
      action: "ENROLL",
      key: "abandoned",
      execute: async () => ({ runs: ++runs }),
      store,
    });
    check(runs === 1 && result.runs === 1, "a stale in-progress claim is taken over");
    const replayAgain = await withAdmissionIdempotency({
      ...base,
      action: "ENROLL",
      key: "abandoned",
      execute: async () => ({ runs: ++runs }),
      store,
    });
    check(runs === 1 && replayAgain.runs === 1, "the taken-over result is replayed");
  }

  // A failed mutation releases the claim so a retry can run.
  {
    const store = new MemoryStore();
    let attempts = 0;
    const execute = async () => {
      attempts++;
      if (attempts === 1) throw new Error("boom");
      return "ok";
    };
    let firstFailed = false;
    try {
      await withAdmissionIdempotency({ ...base, action: "ENROLL", key: "retry", execute, store });
    } catch {
      firstFailed = true;
    }
    const retry = await withAdmissionIdempotency({
      ...base,
      action: "ENROLL",
      key: "retry",
      execute,
      store,
    });
    check(firstFailed && retry === "ok", "a failed mutation can be retried with the same key");
  }

  // Stored responses never contain credentials or tokens.
  {
    const sanitized = sanitizeIdempotentResult({
      id: "app-1",
      accessToken: "raw-token",
      statusTokenHash: "hash",
      parentPassword: "secret",
      credentials: { studentPassword: "pw", studentEmail: "s@example.com" },
    }) as any;
    check(!("accessToken" in sanitized), "top-level tokens are stripped");
    check(!("statusTokenHash" in sanitized), "top-level hashes are stripped");
    check(!("parentPassword" in sanitized), "top-level passwords are stripped");
    check(sanitized.credentials === null, "credentials are never persisted");
    check(sanitized.id === "app-1", "non-sensitive fields are kept");
  }
}

run()
  .catch((err) => {
    failed++;
    console.error("FAILED: unexpected error", err);
  })
  .finally(() => {
    console.log("");
    if (failed) {
      console.error(`${failed} idempotency assertion(s) failed`);
      process.exit(1);
    }
    console.log("All idempotency checks passed");
  });
