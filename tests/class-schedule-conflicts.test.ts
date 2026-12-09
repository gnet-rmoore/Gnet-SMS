/**
 * Shared scheduling engine: effective ranges, cross-bell overlaps, workload
 * and override matching.
 * Run: npx tsx tests/class-schedule-conflicts.test.ts
 */
import {
  evaluateScheduleConflicts,
  findingKey,
} from "../services/academic/src/lib/scheduling/conflicts.ts";
import {
  DEFAULT_WORKLOAD_PREFS,
  type SchedulingEntry,
} from "../services/academic/src/lib/scheduling/types.ts";
import { evaluateWorkload } from "../services/academic/src/lib/scheduling/workload.ts";
import {
  entriesWithOverrides,
  matchOverrides,
} from "../services/academic/src/lib/scheduling/override.ts";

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
console.log(" CLASS SCHEDULE CONFLICT ENGINE TESTS");
console.log("=========================================\n");

const entry = (over: Partial<SchedulingEntry>): SchedulingEntry => ({
  id: "e",
  classroomId: "c1",
  teacherId: "t1",
  dayOfWeek: 1,
  schedulePeriodId: "p1",
  startTime: "08:00",
  endTime: "08:45",
  effectiveFrom: "",
  effectiveTo: "",
  ...over,
});

const codes = (entries: SchedulingEntry[]) =>
  evaluateScheduleConflicts(entries).map((f) => f.code);

assert(
  codes([
    entry({ id: "a", schedulePeriodId: "p1" }),
    entry({ id: "b", classroomId: "c2", schedulePeriodId: "p2", startTime: "08:30", endTime: "09:15" }),
  ]).includes("TEACHER_OVERLAP"),
  "teacher overlap across different periods (time-based)"
);

assert(
  !codes([
    entry({ id: "a", effectiveFrom: "2026-01-01", effectiveTo: "2026-03-31" }),
    entry({ id: "b", classroomId: "c2", effectiveFrom: "2026-04-01", effectiveTo: "2026-06-30" }),
  ]).includes("TEACHER_OVERLAP"),
  "disjoint effective ranges do not conflict"
);

assert(
  codes([
    entry({ id: "a", bellScheduleId: "bell-1" }),
    entry({ id: "b", classroomId: "c2", bellScheduleId: "bell-2" }),
  ]).includes("TEACHER_OVERLAP"),
  "teacher overlap is caught across bell schedules"
);

assert(
  codes([
    entry({ id: "a", teacherId: "t1", schedulePeriodId: "p1" }),
    entry({ id: "b", teacherId: "t2", schedulePeriodId: "p2", startTime: "08:30", endTime: "09:15" }),
  ]).includes("CLASS_OVERLAP"),
  "class overlap uses time windows, not only the same period id"
);

assert(
  codes([
    entry({ id: "a", teacherId: "t1", studentIds: ["s1"] }),
    entry({ id: "b", teacherId: "t2", classroomId: "c2", studentIds: ["s1", "s2"] }),
  ]).includes("STUDENT_OVERLAP"),
  "student in two classes is flagged"
);

assert(
  codes([
    entry({ id: "a", teacherId: "t1", locationOverride: "Lab 1", roomId: "lab 1" }),
    entry({ id: "b", teacherId: "t2", classroomId: "c2", locationOverride: "Lab 1", roomId: "lab 1" }),
  ]).includes("ROOM_OVERLAP"),
  "room double-booking is flagged"
);

const touching = codes([
  entry({ id: "a", endTime: "08:45" }),
  entry({ id: "b", classroomId: "c2", teacherId: "t2", startTime: "08:45", endTime: "09:30" }),
]);
assert(touching.length === 0, "adjacent periods (end == start) do not conflict");

const duplicate = evaluateScheduleConflicts([
  entry({ id: "a" }),
  entry({ id: "b", teacherId: "t2" }),
]);
assert(duplicate.some((f) => f.code === "DUPLICATE_SLOT" && !f.overrideable), "duplicate slot is non-overridable");

const overridden = evaluateScheduleConflicts([
  entry({ id: "a", overrideCodes: ["TEACHER_OVERLAP"] }),
  entry({ id: "b", classroomId: "c2", overrideCodes: ["TEACHER_OVERLAP"] }),
]);
assert(
  overridden.some((f) => f.code === "TEACHER_OVERLAP" && f.overridden),
  "a fully overridden conflict is marked but still reported"
);

const keyA = findingKey(evaluateScheduleConflicts([entry({ id: "a" }), entry({ id: "b", classroomId: "c2" })])[0]);
const keyB = findingKey(evaluateScheduleConflicts([entry({ id: "b", classroomId: "c2" }), entry({ id: "a" })])[0]);
assert(keyA === keyB, "findingKey is independent of entry order");

const periods = [
  { id: "p1", startTime: "08:00", endTime: "08:45", orderIndex: 0 },
  { id: "p2", startTime: "08:45", endTime: "09:30", orderIndex: 1 },
  { id: "p3", startTime: "09:30", endTime: "10:15", orderIndex: 2 },
  { id: "p4", startTime: "10:30", endTime: "11:15", orderIndex: 3 },
  { id: "lunch", startTime: "11:15", endTime: "12:00", orderIndex: 4 },
  { id: "p5", startTime: "12:00", endTime: "12:45", orderIndex: 5 },
];

const workload = evaluateWorkload(
  [
    entry({ id: "w1", schedulePeriodId: "p1" }),
    entry({ id: "w2", schedulePeriodId: "p2" }),
    entry({ id: "w3", schedulePeriodId: "p3" }),
    entry({ id: "w4", schedulePeriodId: "p4" }),
    // Teaches through the lunch window, so there is no free 30-minute gap.
    entry({ id: "w5", schedulePeriodId: "p5" }),
  ],
  periods,
  { t1: { maxConsecutive: 2, maxLessonsPerDay: 3, lunchStartMinute: 720, lunchMinutes: 30 } },
  DEFAULT_WORKLOAD_PREFS
);
assert(workload.some((f) => f.code === "LONG_STREAK"), "per-teacher streak cap is used");
assert(workload.some((f) => f.code === "DAILY_OVERLOAD"), "per-teacher daily load cap is used");
assert(workload.some((f) => f.code === "NO_REST_AFTER"), "back-to-back rest warning");
assert(workload.some((f) => f.code === "NO_LUNCH_BREAK"), "lunch break warning");

const findings = evaluateScheduleConflicts([
  entry({ id: "a" }),
  entry({ id: "b", classroomId: "c2" }),
]);
const target = findings.find((f) => f.code === "TEACHER_OVERLAP")!;
const key = findingKey(target);
const matched = matchOverrides(findings, [{ code: "TEACHER_OVERLAP", findingKey: key, reason: "Shared lab rotation" }]);
assert(matched.matched.length === 1 && matched.rejected.length === 0, "override matches its finding");
assert(
  matchOverrides(findings, [{ code: "TEACHER_OVERLAP", findingKey: key, reason: "short" }]).rejected.length === 1,
  "short override reason is rejected"
);
assert(
  matchOverrides(findings, [{ code: "CLASS_OVERLAP", findingKey: key, reason: "Shared lab rotation" }]).rejected.length === 1,
  "override code must match the finding"
);
assert(
  matchOverrides(findings, [{ code: "TEACHER_OVERLAP", findingKey: "nope", reason: "Shared lab rotation" }]).rejected.length === 1,
  "unknown finding key is rejected"
);

const marked = entriesWithOverrides(
  [entry({ id: "a" }), entry({ id: "b", classroomId: "c2" })],
  matched.matched
);
assert(
  marked.every((e) => (e.overrideCodes || []).includes("TEACHER_OVERLAP")),
  "both involved rows get the override code"
);

console.log("\n=========================================");
if (failed) {
  console.error(` ${failed} assertion(s) failed`);
  process.exit(1);
}
console.log(" All class schedule conflict engine tests passed");
console.log("=========================================\n");
