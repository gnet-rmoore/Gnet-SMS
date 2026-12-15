/**
 * Roster pagination collector.
 * Run: npx tsx tests/roster-collection.test.ts
 */
import assert from "node:assert/strict";
import { collectRosterPages } from "../src/features/student-documents/lib/rosterCollection.ts";

let passed = 0;
async function check(label: string, fn: () => Promise<void> | void) {
  await fn();
  passed += 1;
  console.log(`PASSED: ${label}`);
}

await check("accumulates every page in order and reports the raw first page", async () => {
  const pages: Record<string, any> = {
    root: { items: [{ id: "a" }, { id: "b" }], page: { nextCursor: "c1" }, exam: { id: "e" } },
    c1: { items: [{ id: "c" }], page: { nextCursor: null } },
  };
  let seenFirst: any = null;
  const result = await collectRosterPages<{ id: string }>({
    fetchPage: async (cursor) => pages[cursor ?? "root"],
    onPage: (page, index) => {
      if (index === 0) seenFirst = page;
    },
  });
  assert.deepEqual(result.items.map((item) => item.id), ["a", "b", "c"]);
  assert.equal(result.pages, 2);
  assert.equal(result.truncated, false);
  assert.equal(result.stalled, false);
  assert.equal(seenFirst?.exam?.id, "e");
});

await check("a repeated cursor stops and reports truncation instead of looping", async () => {
  let calls = 0;
  const result = await collectRosterPages<{ id: string }>({
    fetchPage: async () => {
      calls += 1;
      return { items: [{ id: `s${calls}` }], page: { nextCursor: "same" } };
    },
  });
  assert.equal(result.stalled, true);
  assert.equal(result.truncated, true);
  assert.equal(result.pages, 1);
  assert.equal(calls, 2, "fetched the repeated page once more, then stopped");
});

await check("the page guard reports truncation when more pages remain", async () => {
  let calls = 0;
  const result = await collectRosterPages<{ id: string }>({
    fetchPage: async () => {
      calls += 1;
      return { items: [{ id: `p${calls}` }], page: { nextCursor: `c${calls}` } };
    },
    maxPages: 3,
  });
  assert.equal(result.pages, 3);
  assert.equal(result.truncated, true);
  assert.equal(result.items.length, 3);
});

await check("a final page without a cursor is complete", async () => {
  const result = await collectRosterPages<{ id: string }>({
    fetchPage: async () => ({ items: [{ id: "only" }], page: { nextCursor: null } }),
  });
  assert.equal(result.pages, 1);
  assert.equal(result.truncated, false);
  assert.deepEqual(result.items, [{ id: "only" }]);
});

await check("a null page is tolerated", async () => {
  const result = await collectRosterPages<{ id: string }>({
    fetchPage: async () => null,
  });
  assert.deepEqual(result.items, []);
  assert.equal(result.truncated, false);
  assert.equal(result.pages, 1);
});

console.log(`\n=====================================`);
console.log(`roster-collection: ${passed} passed, 0 failed`);
console.log(`=====================================`);

