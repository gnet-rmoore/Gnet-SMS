/**
 * School-timezone wall-clock math (S-17).
 * Run: npx tsx tests/zoned-time.test.ts
 */
import {
  nextZonedMidnight,
  safeTimeZone,
  zonedDateKey,
  zonedParts,
  zonedTimeToUtc,
} from "../services/academic/src/lib/zonedTime.ts";
import { generateExamSlotCandidates } from "../services/academic/src/lib/examSchedule.ts";
import { evaluateCalendarConflicts } from "../services/academic/src/lib/examSchedulingRules.ts";

let failed = 0;
function check(cond: boolean, label: string) {
  if (cond) console.log(`PASSED: ${label}`);
  else {
    failed++;
    console.error(`FAILED: ${label}`);
  }
}

console.log("=========================================");
console.log(" ZONED TIME TESTS");
console.log("=========================================\n");

const kolkataMorning = zonedTimeToUtc(
  { year: 2026, month: 2, day: 10, hour: 8, minute: 0 },
  "Asia/Kolkata"
);
check(
  kolkataMorning.toISOString() === "2026-02-10T02:30:00.000Z",
  "08:00 in a half-hour offset zone converts correctly (Asia/Kolkata)"
);

const nyWinter = zonedTimeToUtc(
  { year: 2026, month: 1, day: 15, hour: 8, minute: 0 },
  "America/New_York"
);
const nySummer = zonedTimeToUtc(
  { year: 2026, month: 7, day: 15, hour: 8, minute: 0 },
  "America/New_York"
);
check(
  nyWinter.toISOString() === "2026-01-15T13:00:00.000Z" &&
    nySummer.toISOString() === "2026-07-15T12:00:00.000Z",
  "DST offsets are applied per date (New York winter/summer)"
);

check(
  zonedDateKey(new Date("2026-01-01T01:00:00Z"), "America/Los_Angeles") === "2025-12-31",
  "the calendar date is the school's date, not the server's"
);
check(safeTimeZone("Not/AZone") === "UTC", "an invalid zone falls back to UTC");
check(safeTimeZone(null) === "UTC", "a missing zone falls back to UTC");

const dstMidnight = zonedTimeToUtc(
  { year: 2026, month: 3, day: 8, hour: 0, minute: 0 },
  "America/New_York"
);
const nextMidnight = nextZonedMidnight(dstMidnight, "America/New_York");
check(
  nextMidnight.getTime() - dstMidnight.getTime() === 23 * 60 * 60 * 1000,
  "the day after the DST start is 23 hours long, not 24"
);

// The auto-scheduler proposes a bell-period start as school wall-clock time.
const rangeStart = zonedTimeToUtc(
  { year: 2026, month: 2, day: 10, hour: 0, minute: 0 },
  "Asia/Kolkata"
);
const rangeEnd = zonedTimeToUtc(
  { year: 2026, month: 2, day: 11, hour: 0, minute: 0 },
  "Asia/Kolkata"
);
const candidates = generateExamSlotCandidates({
  rangeStart,
  rangeEnd,
  durationMinutes: 60,
  periods: [{ id: "p1", startTime: "08:00", orderIndex: 1 }],
  timeZone: "Asia/Kolkata",
});
const first = candidates[0];
const firstParts = first ? zonedParts(first.startAt, "Asia/Kolkata") : null;
check(
  Boolean(first) &&
    firstParts?.hour === 8 &&
    firstParts?.minute === 0 &&
    first.dayKey === "2026-02-10",
  "a 08:00 bell period is proposed at 08:00 school time with the school day key"
);

// Calendar rules evaluate the sitting in the school zone: 08:00 Kolkata is
// inside 07:00-15:00 school hours even though it is 02:30 UTC.
const calendarConflicts = evaluateCalendarConflicts({
  startAt: kolkataMorning,
  endAt: new Date(kolkataMorning.getTime() + 60 * 60 * 1000),
  schoolDays: [{ dayOfWeek: 2, startMinutes: 7 * 60, endMinutes: 15 * 60 }],
  holidays: [{ date: "2026-02-10", type: "public", title: "Local holiday" }],
  timeZone: "Asia/Kolkata",
});
check(
  !calendarConflicts.some((conflict) => conflict.code === "OUTSIDE_SCHOOL_HOURS"),
  "school hours are compared in the school timezone"
);
check(
  calendarConflicts.some((conflict) => conflict.code === "HOLIDAY"),
  "the holiday lookup uses the school's calendar date"
);

if (failed) {
  console.error(`\n${failed} zoned-time assertion(s) failed`);
  process.exit(1);
}
console.log("\nAll zoned time tests passed.");
