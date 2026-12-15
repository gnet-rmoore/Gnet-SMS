/**
 * Performance warmers - Phase 6.
 * Run: npx tsx tests/perf-warmers.test.ts
 */
import assert from "node:assert/strict";
import { runWarmers } from "../services/shared/src/lib/perfWarmers.ts";
import { serializeEntry, makeEntry } from "../services/shared/src/lib/perfCacheCore.ts";

let passed = 0;
async function checkAsync(label: string, fn: () => Promise<void>) {
  await fn();
  passed += 1;
  console.log(`PASSED: ${label}`);
}

const serialize = (value: unknown, maxBytes?: number) =>
  serializeEntry(
    makeEntry({ scope: "s", payload: value, now: 0, ttlSeconds: 60 }),
    maxBytes
  );

function memoryStore() {
  const rows = new Map<string, { value: string; ttlMs?: number }>();
  return {
    rows,
    store: {
      async set(key: string, value: string, opts?: { ttlMs?: number }) {
        rows.set(key, { value, ttlMs: opts?.ttlMs });
      },
    },
  };
}

const target = (key: string, compute: () => Promise<unknown>) => ({
  key,
  schoolId: "s1",
  scope: "scope-1",
  tags: ["school:s1:grades"],
  compute,
});

async function main() {
  await checkAsync("every target is warmed and stored with a ttl", async () => {
    const { rows, store } = memoryStore();
    const result = await runWarmers({
      targets: [target("a", async () => ({ n: 1 })), target("b", async () => ({ n: 2 }))],
      store,
      serialize,
      ttlSeconds: 120,
    });
    assert.deepEqual(result, { warmed: 2, failed: 0, skipped: 0 });
    assert.equal(rows.size, 2);
    assert.equal(rows.get("a")!.ttlMs, 120_000);
  });

  await checkAsync("one failing target does not stop the rest", async () => {
    const { store } = memoryStore();
    const errors: string[] = [];
    const result = await runWarmers({
      targets: [
        target("bad", async () => {
          throw new Error("boom");
        }),
        target("good", async () => ({ ok: true })),
      ],
      store,
      serialize,
      concurrency: 1,
      onError: (err, item) => errors.push(`${item.key}:${(err as Error).message}`),
    });
    assert.deepEqual(result, { warmed: 1, failed: 1, skipped: 0 });
    assert.deepEqual(errors, ["bad:boom"]);
  });

  await checkAsync("non-serializable or oversized values are skipped, not stored", async () => {
    const { rows, store } = memoryStore();
    const result = await runWarmers({
      targets: [
        target("big", async () => ({ big: BigInt(1) })),
        target("huge", async () => ({ text: "x".repeat(2000) })),
      ],
      store,
      serialize,
      maxBytes: 500,
    });
    assert.deepEqual(result, { warmed: 0, failed: 0, skipped: 2 });
    assert.equal(rows.size, 0);
  });

  await checkAsync("concurrency is bounded", async () => {
    const { store } = memoryStore();
    let active = 0;
    let maxActive = 0;
    const slow = () =>
      new Promise((resolve) => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        setTimeout(() => {
          active -= 1;
          resolve({ ok: true });
        }, 15);
      });
    await runWarmers({
      targets: [target("a", slow), target("b", slow), target("c", slow), target("d", slow)],
      store,
      serialize,
      concurrency: 2,
    });
    assert.equal(maxActive, 2);
  });

  await checkAsync("the kill switch stops the run", async () => {
    const { store } = memoryStore();
    let computed = 0;
    const compute = async () => {
      computed += 1;
      return {};
    };
    const result = await runWarmers({
      targets: [target("a", compute), target("b", compute), target("c", compute)],
      store,
      serialize,
      concurrency: 1,
      shouldStop: () => computed >= 1,
    });
    assert.equal(result.warmed, 1);
    assert.equal(result.skipped, 2);
  });

  console.log(`\n=====================================`);
  console.log(`perf-warmers: ${passed} passed, 0 failed`);
  console.log(`=====================================`);
}

void main();
