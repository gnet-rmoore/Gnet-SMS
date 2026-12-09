/**
 * Auto-fill solver invariants.
 * Run: npx tsx tests/class-schedule-solver.test.ts
 */
import {
  solveTimetable,
  type SolverInput,
  type SolverPeriod,
  type SolverRequirement,
} from "../services/academic/src/lib/scheduling/solver.ts";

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
console.log(" CLASS SCHEDULE SOLVER TESTS");
console.log("=========================================\n");

const periods: SolverPeriod[] = [
  { id: "p1", startTime: "08:00", endTime: "08:45", orderIndex: 0, isInstructional: true },
  { id: "p2", startTime: "08:50", endTime: "09:35", orderIndex: 1, isInstructional: true },
  { id: "p3", startTime: "09:40", endTime: "10:25", orderIndex: 2, isInstructional: true },
  { id: "p4", startTime: "10:40", endTime: "11:25", orderIndex: 3, isInstructional: true },
  { id: "lunch", startTime: "11:30", endTime: "12:00", orderIndex: 4, isInstructional: false },
  { id: "p5", startTime: "12:05", endTime: "12:50", orderIndex: 5, isInstructional: true },
];

const teachers = [
  { id: "t1", name: "Teacher One" },
  { id: "t2", name: "Teacher Two" },
];

const requirement = (over: Partial<SolverRequirement>): SolverRequirement => ({
  id: "r",
  classroomId: "c1",
  subjectId: "math",
  teacherId: "t1",
  periodsPerWeek: 1,
  ...over,
});

const input = (over: Partial<SolverInput>): SolverInput => ({
  periods,
  teachers,
  requirements: [],
  entries: [],
  gridDays: [1],
  nodeLimit: 20_000,
  seed: 7,
  ...over,
});

const noHardConflicts = (result: ReturnType<typeof solveTimetable>) => {
  const teacherSlots = new Set<string>();
  const classSlots = new Set<string>();
  for (const a of result.assignments) {
    for (const period of [a.schedulePeriodId, a.secondPeriodId].filter(Boolean) as string[]) {
      const t = `${a.teacherId}|${a.dayOfWeek}|${period}`;
      const c = `${a.classroomId}|${a.dayOfWeek}|${period}`;
      if (teacherSlots.has(t) || classSlots.has(c)) return false;
      teacherSlots.add(t);
      classSlots.add(c);
    }
  }
  return true;
};

const basic = solveTimetable(
  input({ gridDays: [1, 2, 3, 4, 5], requirements: [requirement({ periodsPerWeek: 3 })] })
);
assert(basic.assignments.length === 3, "places all three demanded lessons");
assert(basic.unplaced.length === 0 && basic.solved, "reports a complete solution");
assert(noHardConflicts(basic), "no teacher or class overlaps");
assert(
  !basic.assignments.some((a) => a.schedulePeriodId === "lunch"),
  "never schedules during a non-instructional period"
);

const shared = solveTimetable(
  input({
    requirements: [
      requirement({ id: "a", classroomId: "c1", periodsPerWeek: 2 }),
      requirement({ id: "b", classroomId: "c2", periodsPerWeek: 2 }),
    ],
    teachers: [{ id: "t1", name: "Only" }],
  })
);
assert(shared.assignments.length === 4, "one teacher can cover four free slots");
assert(noHardConflicts(shared), "shared teacher is never double-booked");

const overload = solveTimetable(
  input({
    requirements: [
      requirement({ id: "a", classroomId: "c1", periodsPerWeek: 3 }),
      requirement({ id: "b", classroomId: "c2", periodsPerWeek: 3 }),
    ],
    teachers: [{ id: "t1", name: "Only" }],
    prefs: { maxLessonsPerDay: 5 },
  })
);
assert(overload.assignments.length <= 5, "daily teacher cap is respected");
assert(noHardConflicts(overload), "overload case still has no hard conflicts");

const blocked = solveTimetable(
  input({
    requirements: [requirement({ periodsPerWeek: 1 })],
    entries: [{ classroomId: "c9", teacherId: "t1", dayOfWeek: 1, schedulePeriodId: "p1" }],
  })
);
assert(
  !blocked.assignments.some((a) => a.schedulePeriodId === "p1"),
  "existing bookings block the teacher slot"
);

const double = solveTimetable(
  input({ requirements: [requirement({ periodsPerWeek: 2, doublePeriods: 1 })] })
);
assert(double.assignments.length === 1, "a double period is one assignment");
assert(Boolean(double.assignments[0]?.secondPeriodId), "double period has a second slot");
const order = new Map(periods.map((p) => [p.id, p.orderIndex]));
assert(
  order.get(double.assignments[0].secondPeriodId!) ===
    order.get(double.assignments[0].schedulePeriodId)! + 1,
  "double period is adjacent"
);
assert(
  double.assignments[0].schedulePeriodId !== "lunch" &&
    double.assignments[0].secondPeriodId !== "lunch",
  "double period never crosses a break"
);

const a = solveTimetable(input({ requirements: [requirement({ periodsPerWeek: 3 })] }));
const b = solveTimetable(input({ requirements: [requirement({ periodsPerWeek: 3 })] }));
assert(
  JSON.stringify(a.assignments) === JSON.stringify(b.assignments),
  "same seed and node limit produce the same result"
);

const limited = solveTimetable(
  input({ requirements: [requirement({ periodsPerWeek: 4 })], nodeLimit: 1 })
);
assert(limited.stoppedBy === "NODE_LIMIT", "node limit is reported");

console.log("\n=========================================");
if (failed) {
  console.error(` ${failed} assertion(s) failed`);
  process.exit(1);
}
console.log(" All class schedule solver tests passed");
console.log("=========================================\n");
