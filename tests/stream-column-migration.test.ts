/**
 * Stream gradebook column migration planner.
 * Run: npx tsx tests/stream-column-migration.test.ts
 */
import {
  matchStreamColumns,
  planStreamColumnMigration,
  type StreamMigrationGradeRow,
} from "../services/academic/src/lib/streamColumnMigration.ts";

let failed = 0;
function check(cond: boolean, label: string) {
  if (cond) console.log(`PASSED: ${label}`);
  else {
    failed++;
    console.error(`FAILED: ${label}`);
  }
}

const targetColumns = [
  { id: "hw-new", shortCode: "HW", componentType: "HOMEWORK" },
  { id: "qz-new", shortCode: "QZ", componentType: "QUIZ" },
  { id: "exam-new", shortCode: "EXAM", componentType: "EXAM" },
];

const matched = matchStreamColumns({
  orphanColumnIds: ["hw-science", "QZ", "lab-science", "exam"],
  targetColumns,
  stream: "SCIENCE",
});
check(
  matched.mappings.some((m) => m.fromColumnId === "hw-science" && m.toColumnId === "hw-new"),
  "stream suffix is stripped when matching"
);
check(
  matched.mappings.some((m) => m.fromColumnId === "QZ" && m.toColumnId === "qz-new"),
  "exact code matches"
);
check(
  matched.mappings.some((m) => m.fromColumnId === "exam" && m.toColumnId === "exam-new"),
  "lowercase old id matches"
);
check(matched.unmappedColumnIds.includes("lab-science"), "unmatched id is reported");

const ambiguous = matchStreamColumns({
  orphanColumnIds: ["hw-science"],
  targetColumns: [
    { id: "hw-a", shortCode: "HW" },
    { id: "hw-b", shortCode: "HW" },
  ],
  stream: "SCIENCE",
});
check(
  ambiguous.ambiguousColumnIds.includes("hw-science") && !ambiguous.mappings.length,
  "duplicate target codes are ambiguous, never guessed"
);

const row = (overrides: Partial<StreamMigrationGradeRow>): StreamMigrationGradeRow => ({
  id: "entry-1",
  studentId: "student-1",
  examId: null,
  subjectId: "subject-1",
  classId: "class-1",
  examComponentId: "component-1",
  structureColumnId: "hw-old",
  score: 8,
  status: "DRAFT",
  ...overrides,
});

const plan = planStreamColumnMigration({
  entries: [
    row({ id: "arts-ok", studentId: "arts-student" }),
    row({ id: "science-ok", studentId: "science-student" }),
    row({ id: "unassigned", studentId: "no-stream" }),
    row({ id: "science-conflict", studentId: "science-conflict" }),
    row({ id: "other-stream", studentId: "arts-student", structureColumnId: "qz-old" }),
  ],
  targetRows: [
    row({ id: "existing-target", studentId: "science-conflict", structureColumnId: "hw-new" }),
  ],
  studentStreams: new Map([
    ["arts-student", "ARTS"],
    ["science-student", "SCIENCE"],
    ["science-conflict", "SCIENCE"],
    ["no-stream", null],
  ]),
  stream: "SCIENCE",
  mappings: [
    { fromColumnId: "hw-old", toColumnId: "hw-new" },
    { fromColumnId: "qz-old", toColumnId: "qz-new" },
  ],
});
check(plan.total === 5, "total counts every entry on a mapped source column");
check(plan.eligible === 2, "eligible counts only in-stream entries by default");
check(plan.migratable.length === 1 && plan.migratable[0].id === "science-ok", "only in-stream, conflict-free entries move");
check(plan.conflicts === 1, "occupied target slot is a conflict");
check(plan.otherStream === 2, "other stream entries stay untouched");
check(plan.unassigned === 1, "unassigned student stays untouched");

const cleanupPlan = planStreamColumnMigration({
  entries: [
    row({ id: "arts", studentId: "arts-student" }),
    row({ id: "science", studentId: "science-student" }),
    row({ id: "none", studentId: "no-stream" }),
    row({ id: "conflict", studentId: "science-conflict" }),
  ],
  targetRows: [
    row({ id: "existing", studentId: "science-conflict", structureColumnId: "hw-new" }),
  ],
  studentStreams: new Map([
    ["arts-student", "ARTS"],
    ["science-student", "SCIENCE"],
    ["science-conflict", "SCIENCE"],
    ["no-stream", null],
  ]),
  stream: "SCIENCE",
  mappings: [{ fromColumnId: "hw-old", toColumnId: "hw-new" }],
  includeAllStudents: true,
});
check(cleanupPlan.eligible === 4, "explicit cleanup includes every student category");
check(
  cleanupPlan.migratable.length === 3 && cleanupPlan.conflicts === 1,
  "cleanup still never overwrites an occupied target slot"
);

const duplicateTarget = planStreamColumnMigration({
  entries: [
    row({ id: "a", studentId: "science-1", structureColumnId: "old-a" }),
    row({ id: "b", studentId: "science-1", structureColumnId: "old-b" }),
  ],
  targetRows: [],
  studentStreams: new Map([["science-1", "SCIENCE"]]),
  stream: "SCIENCE",
  mappings: [
    { fromColumnId: "old-a", toColumnId: "new" },
    { fromColumnId: "old-b", toColumnId: "new" },
  ],
});
check(
  duplicateTarget.migratable.length === 1 && duplicateTarget.conflicts === 1,
  "two source columns cannot both claim the same target slot"
);

console.log("");
if (failed) {
  console.error(`${failed} stream-column migration assertion(s) failed`);
  process.exit(1);
}
console.log("All stream-column migration checks passed");
