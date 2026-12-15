/**
 * Performance revalidation queue - Phase 4.
 * Run: npx tsx tests/perf-revalidate.test.ts
 */
import assert from "node:assert/strict";
import {
  createMemoryRevalidationQueue,
  type RevalidationJob,
} from "../services/shared/src/lib/perfRevalidate.ts";

let passed = 0;
async function checkAsync(label: string, fn: () => Promise<void>) {
  await fn();
  passed += 1;
  console.log(`PASSED: ${label}`);
}

const tick = (ms = 60) => new Promise((resolve) => setTimeout(resolve, ms));
const job = (key: string, over: Partial<RevalidationJob> = {}): RevalidationJob => ({
  key,
  scope: "scope-1",
  route: "GET /api/things",
  enqueuedAt: Date.now(),
  expiresAt: Date.now() + 60_000,
  ...over,
});

async function main() {
  await checkAsync("jobs are de-duplicated while pending and while running", async () => {
    const queue = createMemoryRevalidationQueue();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const handled: string[] = [];
    const stop = queue.start(
      async (item) => {
        handled.push(item.key);
        await gate;
      },
      { concurrency: 1 }
    );
    assert.equal(await queue.enqueue(job("a")), true);
    assert.equal(await queue.enqueue(job("a")), false, "deduped while pending");
    await tick();
    assert.equal(await queue.enqueue(job("a")), false, "deduped while running");
    release();
    await stop();
    assert.deepEqual(handled, ["a"]);
    assert.equal(await queue.enqueue(job("a")), true, "allowed again after completion");
  });

  await checkAsync("expired jobs are dropped without running", async () => {
    const queue = createMemoryRevalidationQueue();
    const handled: string[] = [];
    const stop = queue.start(async (item) => {
      handled.push(item.key);
    });
    await queue.enqueue(job("old", { expiresAt: Date.now() - 1 }));
    await tick();
    await stop();
    assert.deepEqual(handled, []);
  });

  await checkAsync("concurrency is bounded", async () => {
    const queue = createMemoryRevalidationQueue();
    let active = 0;
    let maxActive = 0;
    const stop = queue.start(
      async () => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        await tick(30);
        active -= 1;
      },
      { concurrency: 2 }
    );
    await Promise.all([queue.enqueue(job("a")), queue.enqueue(job("b")), queue.enqueue(job("c"))]);
    await tick(120);
    await stop();
    assert.equal(maxActive, 2);
  });

  await checkAsync("a handler error is reported and does not stop the worker", async () => {
    const queue = createMemoryRevalidationQueue();
    const errors: string[] = [];
    const handled: string[] = [];
    const stop = queue.start(
      async (item) => {
        if (item.key === "bad") throw new Error("recompute failed");
        handled.push(item.key);
      },
      { concurrency: 1, onError: (err, item) => errors.push(`${item.key}:${(err as Error).message}`) }
    );
    await queue.enqueue(job("bad"));
    await queue.enqueue(job("good"));
    await tick();
    await stop();
    assert.deepEqual(errors, ["bad:recompute failed"]);
    assert.deepEqual(handled, ["good"]);
  });

  console.log(`\n=====================================`);
  console.log(`perf-revalidate: ${passed} passed, 0 failed`);
  console.log(`=====================================`);
}

void main();
