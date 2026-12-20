/**
 * Grade Review report cache (R-01): fixed TTL, no extension on read.
 * Run: npx tsx tests/report-cache.test.ts
 */
import { createReportCache } from "../services/academic/src/lib/reportCache.ts";

let failed = 0;
function check(cond: boolean, label: string) {
  if (cond) console.log(`PASSED: ${label}`);
  else {
    failed++;
    console.error(`FAILED: ${label}`);
  }
}

console.log("=========================================");
console.log(" REPORT CACHE TESTS");
console.log("=========================================\n");

let now = 1_000;
const cache = createReportCache<string>({
  ttlMs: 60_000,
  maxEntries: 2,
  now: () => now,
});

cache.set("s1:a", "one");
now += 30_000;
check(cache.get("s1:a") === "one", "a hit inside the TTL returns the value");

now += 40_000; // 70s after the write: the 30s read must not have extended it
check(cache.get("s1:a") === null, "reads never extend the TTL (no sliding window)");

cache.set("s1:b", "b");
cache.set("s2:c", "c");
cache.set("s1:d", "d"); // cap is 2 -> oldest (s1:b) evicted
check(cache.size === 2, "the cache is capped");
check(cache.get("s1:b") === null && cache.get("s2:c") === "c", "the oldest entry is evicted first");

check(
  cache.invalidateSchool("s1") === 1 && cache.get("s2:c") === "c",
  "invalidation drops only the school's entries"
);

cache.set("s3:e", "e");
now += 61_000;
check(cache.get("s3:e") === null, "expired entries are dropped");

if (failed) {
  console.error(`\n${failed} report-cache assertion(s) failed`);
  process.exit(1);
}
console.log("\nAll report cache tests passed.");
