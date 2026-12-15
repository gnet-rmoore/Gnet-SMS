/**
 * Performance cache runtime - Phase 2.
 * Run: npx tsx tests/perf-cache.test.ts
 */
import assert from "node:assert/strict";
import {
  createPerfRuntime,
  type PerfRedis,
} from "../services/shared/src/lib/perfCache.ts";
import type { PerfPolicy } from "../services/shared/src/lib/perfCacheCore.ts";

let passed = 0;
const pending: Array<Promise<unknown>> = [];
function check(label: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`PASSED: ${label}`);
}
async function checkAsync(label: string, fn: () => Promise<void>) {
  await fn();
  passed += 1;
  console.log(`PASSED: ${label}`);
}

let time = 1_000_000;
const now = () => time;
const tick = async () => {
  await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => setTimeout(resolve, 0));
};

function fakeRedis() {
  const store = new Map<string, { value: string; expiresAt: number | null }>();
  const stats = { gets: 0, sets: 0, incrs: 0, mgets: 0, fail: false };
  const live = (key: string) => {
    const row = store.get(key);
    if (!row) return null;
    if (row.expiresAt !== null && row.expiresAt <= now()) {
      store.delete(key);
      return null;
    }
    return row.value;
  };
  const redis: PerfRedis = {
    async get(key) {
      stats.gets += 1;
      if (stats.fail) throw new Error("redis down");
      return live(key);
    },
    async mget(keys) {
      stats.mgets += 1;
      if (stats.fail) throw new Error("redis down");
      return keys.map(live);
    },
    async set(key, value, opts) {
      stats.sets += 1;
      if (stats.fail) throw new Error("redis down");
      if (opts?.onlyIfAbsent && live(key) !== null) return false;
      store.set(key, {
        value,
        expiresAt: opts?.ttlMs ? now() + opts.ttlMs : null,
      });
      return true;
    },
    async incr(key) {
      stats.incrs += 1;
      if (stats.fail) throw new Error("redis down");
      const next = Number(live(key) || 0) + 1;
      store.set(key, { value: String(next), expiresAt: null });
      return next;
    },
  };
  return { redis, stats, store };
}

const policy = (over: Partial<PerfPolicy>): PerfPolicy => ({
  route: "GET /api/things",
  mode: "cache",
  ttlSeconds: 60,
  scope: "tenant",
  tags: ["grades"],
  keyFields: ["page"],
  maxBytes: 1024,
  ...over,
});

const setup = (policies: PerfPolicy[] = [policy({})]) => {
  const fake = fakeRedis();
  const runtime = createPerfRuntime({
    service: "academic",
    registry: policies,
    redis: fake.redis,
    now,
    logger: { warn: () => undefined },
  });
  return { ...fake, runtime };
};

async function main() {
  await checkAsync("miss computes and stores, then hits", async () => {
    const { runtime, stats } = setup();
    let calls = 0;
    const compute = async () => {
      calls += 1;
      return { items: [1, 2] };
    };
    const request = {
      method: "GET",
      path: "/api/things",
      query: { page: "1" },
      schoolId: "s1",
      user: { capabilities: ["a"] },
    };
    assert.deepEqual(await runtime.wrap({ ...request, compute }), { items: [1, 2] });
    assert.deepEqual(await runtime.wrap({ ...request, compute }), { items: [1, 2] });
    assert.equal(calls, 1);
    assert.equal(stats.sets, 1);
  });

  await checkAsync("an unknown query param bypasses the cache", async () => {
    const { runtime, stats } = setup();
    let calls = 0;
    const compute = async () => {
      calls += 1;
      return { ok: true };
    };
    const request = {
      method: "GET",
      path: "/api/things",
      query: { page: "1", surprise: "x" },
      schoolId: "s1",
      user: { capabilities: ["a"] },
    };
    await runtime.wrap({ ...request, compute });
    await runtime.wrap({ ...request, compute });
    assert.equal(calls, 2);
    assert.equal(stats.sets, 0);
  });

  await checkAsync("a no-store route never touches Redis", async () => {
    const { runtime, stats } = setup([policy({ mode: "no-store" })]);
    let calls = 0;
    const request = {
      method: "GET",
      path: "/api/things",
      query: {},
      schoolId: "s1",
      user: { capabilities: ["a"] },
    };
    await runtime.wrap({ ...request, compute: async () => ++calls });
    await runtime.wrap({ ...request, compute: async () => ++calls });
    assert.equal(calls, 2);
    assert.equal(stats.gets + stats.sets + stats.mgets, 0);
  });

  await checkAsync("entries are never served across scopes", async () => {
    const { runtime } = setup();
    let calls = 0;
    const compute = async () => {
      calls += 1;
      return { who: calls };
    };
    const base = { method: "GET", path: "/api/things", query: { page: "1" }, schoolId: "s1" };
    await runtime.wrap({ ...base, user: { capabilities: ["a"] }, compute });
    await runtime.wrap({ ...base, user: { capabilities: ["b"] }, compute });
    assert.equal(calls, 2);
  });

  await checkAsync("invalidating a tag makes the next read a miss", async () => {
    const { runtime } = setup();
    let calls = 0;
    const compute = async () => {
      calls += 1;
      return { n: calls };
    };
    const request = {
      method: "GET",
      path: "/api/things",
      query: { page: "1" },
      schoolId: "s1",
      user: { capabilities: ["a"] },
    };
    await runtime.wrap({ ...request, compute });
    await runtime.wrap({ ...request, compute });
    assert.equal(calls, 1);
    await runtime.invalidate(["grades"]);
    await runtime.wrap({ ...request, compute });
    assert.equal(calls, 2);
  });

  await checkAsync("Redis failures fail open and open the breaker", async () => {
    const { runtime, stats } = setup();
    stats.fail = true;
    let calls = 0;
    const request = {
      method: "GET",
      path: "/api/things",
      query: { page: "1" },
      schoolId: "s1",
      user: { capabilities: ["a"] },
    };
    for (let i = 0; i < 4; i += 1) {
      assert.deepEqual(await runtime.wrap({ ...request, compute: async () => ++calls }), calls);
    }
    assert.equal(calls, 4);
    assert.ok(runtime.breakerState().openUntil > now(), "breaker opened");
    const getsWhileOpen = stats.gets;
    await runtime.wrap({ ...request, compute: async () => ++calls });
    assert.equal(stats.gets, getsWhileOpen, "no Redis calls while the breaker is open");
    time += 31_000;
    stats.fail = false;
    await runtime.wrap({ ...request, compute: async () => ++calls });
    assert.equal(calls, 6);
  });

  await checkAsync("stale entries are served and revalidated once", async () => {
    const { runtime } = setup([policy({ mode: "swr", ttlSeconds: 10, staleSeconds: 4 })]);
    let calls = 0;
    const request = {
      method: "GET",
      path: "/api/things",
      query: { page: "1" },
      schoolId: "s1",
      user: { capabilities: ["a"] },
    };
    const compute = async () => {
      calls += 1;
      return { n: calls };
    };
    const first = await runtime.wrap({ ...request, compute });
    assert.deepEqual(first, { n: 1 });
    time += 7_000; // past staleAt, before expiry
    const stale = await runtime.wrap({ ...request, compute });
    assert.deepEqual(stale, { n: 1 }, "stale payload returned immediately");
    await tick();
    assert.equal(calls, 2, "background revalidation ran");
    const fresh = await runtime.wrap({ ...request, compute });
    assert.deepEqual(fresh, { n: 2 }, "revalidated entry is served");
  });

  await checkAsync("empty payloads are not cached unless allowed", async () => {
    const { runtime } = setup();
    let calls = 0;
    const request = {
      method: "GET",
      path: "/api/things",
      query: {},
      schoolId: "s1",
      user: { capabilities: ["a"] },
    };
    const empty = async () => {
      calls += 1;
      return [];
    };
    await runtime.wrap({ ...request, compute: empty });
    await runtime.wrap({ ...request, compute: empty });
    assert.equal(calls, 2);

    const allowed = setup([policy({ cacheEmpty: true })]);
    let allowedCalls = 0;
    const computeAllowed = async () => {
      allowedCalls += 1;
      return [];
    };
    await allowed.runtime.wrap({ ...request, compute: computeAllowed });
    await allowed.runtime.wrap({ ...request, compute: computeAllowed });
    assert.equal(allowedCalls, 1);
  });

  await checkAsync("non-serializable payloads are served but not cached", async () => {
    const { runtime } = setup();
    let calls = 0;
    const request = {
      method: "GET",
      path: "/api/things",
      query: {},
      schoolId: "s1",
      user: { capabilities: ["a"] },
    };
    const compute = async () => {
      calls += 1;
      return { big: BigInt(calls) };
    };
    await runtime.wrap({ ...request, compute });
    await runtime.wrap({ ...request, compute });
    assert.equal(calls, 2);
  });

  await checkAsync("a throwing compute is never cached", async () => {
    const { runtime } = setup();
    let calls = 0;
    const request = {
      method: "GET",
      path: "/api/things",
      query: {},
      schoolId: "s1",
      user: { capabilities: ["a"] },
    };
    const failing = async () => {
      calls += 1;
      throw new Error("boom");
    };
    await assert.rejects(() => runtime.wrap({ ...request, compute: failing }));
    await assert.rejects(() => runtime.wrap({ ...request, compute: failing }));
    assert.equal(calls, 2);
  });

  console.log(`\n=====================================`);
  console.log(`perf-cache: ${passed} passed, 0 failed`);
  console.log(`=====================================`);
}

void main();
