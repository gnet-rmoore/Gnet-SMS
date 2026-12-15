/**
 * Performance invalidation outbox - Phase 3.
 * Run: npx tsx tests/perf-invalidation.test.ts
 */
import assert from "node:assert/strict";
import {
  drainInvalidationOutbox,
  mergeTags,
  perfTags,
  retryDelayMs,
  type OutboxRow,
  type OutboxStore,
} from "../services/shared/src/lib/perfInvalidation.ts";

let passed = 0;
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

function memoryStore(rows: OutboxRow[]) {
  const state = {
    rows: rows.map((row) => ({ ...row })),
    acknowledged: [] as string[],
    dead: [] as Array<{ id: string; error: string }>,
  };
  const store: OutboxStore = {
    async claimDue(now, limit) {
      return state.rows
        .filter((row) => row.dueAt <= now)
        .sort((a, b) => a.dueAt - b.dueAt)
        .slice(0, limit)
        .map((row) => ({ ...row }));
    },
    async acknowledge(ids) {
      state.acknowledged.push(...ids);
      state.rows = state.rows.filter((row) => !ids.includes(row.id));
    },
    async reschedule(id, opts) {
      const row = state.rows.find((item) => item.id === id)!;
      row.attempts = opts.attempts;
      row.dueAt = opts.dueAt;
    },
    async deadLetter(id, error) {
      state.dead.push({ id, error });
      state.rows = state.rows.filter((row) => row.id !== id);
    },
  };
  return { store, state };
}

async function main() {
  check("tags are canonical and deduplicated", () => {
    const merged = mergeTags(
      [perfTags.grades("s1"), perfTags.people("s1")],
      [perfTags.grades("s1"), null]
    );
    assert.deepEqual(merged, ["school:s1:grades", "school:s1:people"]);
    assert.equal(perfTags.student("st1"), "student:st1");
    assert.equal(perfTags.exam("e1"), "exam:e1");
  });

  check("backoff grows exponentially and caps", () => {
    assert.equal(retryDelayMs(1), 1000);
    assert.equal(retryDelayMs(2), 2000);
    assert.equal(retryDelayMs(3), 4000);
    assert.equal(retryDelayMs(20), 5 * 60_000);
  });

  await checkAsync("due rows are invalidated and acknowledged", async () => {
    const { store, state } = memoryStore([
      { id: "a", tags: ["t1"], attempts: 0, dueAt: 10 },
      { id: "b", tags: ["t2"], attempts: 0, dueAt: 20 },
      { id: "c", tags: ["t3"], attempts: 0, dueAt: 999 },
    ]);
    const seen: string[][] = [];
    const result = await drainInvalidationOutbox({
      store,
      now: 30,
      invalidate: async (tags) => {
        seen.push(tags);
      },
    });
    assert.deepEqual(result, { invalidated: 2, retried: 0, dead: 0 });
    assert.deepEqual(seen, [["t1"], ["t2"]]);
    assert.deepEqual(state.acknowledged.sort(), ["a", "b"]);
    assert.equal(state.rows.length, 1, "not-yet-due row stays");
  });

  await checkAsync("a failed invalidation is rescheduled, not lost", async () => {
    const { store, state } = memoryStore([{ id: "a", tags: ["t1"], attempts: 0, dueAt: 0 }]);
    const result = await drainInvalidationOutbox({
      store,
      now: 1_000,
      invalidate: async () => {
        throw new Error("redis down");
      },
    });
    assert.deepEqual(result, { invalidated: 0, retried: 1, dead: 0 });
    assert.equal(state.acknowledged.length, 0);
    assert.equal(state.rows[0].attempts, 1);
    assert.equal(state.rows[0].dueAt, 1_000 + 1000);
  });

  await checkAsync("one failing row does not block the others", async () => {
    const { store, state } = memoryStore([
      { id: "a", tags: ["bad"], attempts: 0, dueAt: 0 },
      { id: "b", tags: ["good"], attempts: 0, dueAt: 0 },
    ]);
    const result = await drainInvalidationOutbox({
      store,
      now: 0,
      invalidate: async (tags) => {
        if (tags.includes("bad")) throw new Error("nope");
      },
    });
    assert.deepEqual(result, { invalidated: 1, retried: 1, dead: 0 });
    assert.deepEqual(state.acknowledged, ["b"]);
  });

  await checkAsync("rows are dead-lettered after max attempts", async () => {
    const { store, state } = memoryStore([{ id: "a", tags: ["t1"], attempts: 4, dueAt: 0 }]);
    const result = await drainInvalidationOutbox({
      store,
      now: 0,
      maxAttempts: 5,
      invalidate: async () => {
        throw new Error("still down");
      },
    });
    assert.deepEqual(result, { invalidated: 0, retried: 0, dead: 1 });
    assert.equal(state.dead[0].id, "a");
    assert.equal(state.rows.length, 0);
  });

  await checkAsync("an empty outbox is a cheap no-op", async () => {
    const { store } = memoryStore([]);
    const result = await drainInvalidationOutbox({ store, now: 0, invalidate: async () => undefined });
    assert.deepEqual(result, { invalidated: 0, retried: 0, dead: 0 });
  });

  console.log(`\n=====================================`);
  console.log(`perf-invalidation: ${passed} passed, 0 failed`);
  console.log(`=====================================`);
}

void main();
