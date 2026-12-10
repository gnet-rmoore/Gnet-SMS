/**
 * Timezone-naive form values → absolute instants.
 * Run: npx tsx tests/date-time-boundary.test.ts
 */
import { toIsoEndOfDay, toIsoInstant } from "../src/lib/dateTime.ts";

let failed = 0;
function assert(cond: boolean, msg: string) {
  if (!cond) {
    console.error(`FAILED: ${msg}`);
    failed++;
  } else {
    console.log(`PASSED: ${msg}`);
  }
}

console.log("=========================================");
console.log(" DATE TIME BOUNDARY TESTS");
console.log("=========================================\n");

assert(toIsoInstant("") === undefined, "empty is undefined");
assert(toIsoInstant(null) === undefined, "null is undefined");
assert(toIsoInstant("not-a-date") === undefined, "invalid is undefined");

const local = "2026-12-10T14:30";
const instant = toIsoInstant(local)!;
const parsed = new Date(instant);
assert(
  parsed.getHours() === 14 && parsed.getMinutes() === 30,
  "datetime-local keeps the browser-local wall clock"
);

const endOfDay = toIsoEndOfDay("2026-12-10")!;
const end = new Date(endOfDay);
assert(
  end.getFullYear() === 2026 && end.getMonth() === 11 && end.getDate() === 10 && end.getHours() === 23,
  "date-only deadline becomes the end of that local day"
);

assert(
  new Date(toIsoInstant("2026-12-10")!).getHours() === 0,
  "date-only instant is local midnight"
);

console.log("\n=========================================");
if (failed) {
  console.error(` ${failed} assertion(s) failed`);
  process.exit(1);
}
console.log(" All date time boundary tests passed");
console.log("=========================================\n");
