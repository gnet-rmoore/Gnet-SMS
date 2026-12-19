/**
 * EP-14: revision snapshot retention policy.
 * Run: npm run test:revision-retention
 */
import { selectExpiredRevisions } from "../services/academic/src/lib/revisionRetention.ts";

let failed = 0;
function assert(cond: boolean, msg: string) {
  if (!cond) {
    console.error(`FAILED: ${msg}`);
    failed += 1;
  } else {
    console.log(`PASSED: ${msg}`);
  }
}

const now = new Date("2026-12-19T00:00:00Z");
const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000);

console.log("=========================================");
console.log(" REVISION RETENTION TESTS");
console.log("=========================================\n");

const rows = [
  { id: "recent", action: "UPDATE", createdAt: daysAgo(10) },
  { id: "old-update", action: "UPDATE", createdAt: daysAgo(400) },
  { id: "old-submit", action: "SUBMIT", createdAt: daysAgo(400) },
  { id: "ancient-submit", action: "SUBMIT", createdAt: daysAgo(800) },
  { id: "protected-old", action: "UPDATE", createdAt: daysAgo(900) },
  { id: "undateable", action: "UPDATE", createdAt: "not-a-date" },
];

const expired = selectExpiredRevisions(rows, {
  now,
  retentionDays: 365,
  protectedIds: new Set(["protected-old"]),
});

assert(!expired.includes("recent"), "rows inside the window are kept");
assert(expired.includes("old-update"), "old non-critical rows are deleted");
assert(!expired.includes("old-submit"), "critical rows survive 2x the window");
assert(expired.includes("ancient-submit"), "critical rows past 2x are deleted");
assert(!expired.includes("protected-old"), "protected newest rows are kept");
assert(!expired.includes("undateable"), "rows with an invalid date are kept");

const noProtection = selectExpiredRevisions([rows[4]], {
  now,
  retentionDays: 365,
});
assert(noProtection.includes("protected-old"), "protection is opt-in");

const customCritical = selectExpiredRevisions(
  [{ id: "s", action: "APPROVE", createdAt: daysAgo(400) }],
  { now, retentionDays: 100, criticalRetentionDays: 200 }
);
assert(customCritical.includes("s"), "criticalRetentionDays is honored");

if (failed > 0) {
  console.error(`\n${failed} revision-retention check(s) failed`);
  process.exit(1);
}
console.log("\nAll revision-retention checks passed");
