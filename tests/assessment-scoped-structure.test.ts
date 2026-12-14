/**
 * Assessment-scoped gradebook structure and migration rules.
 * Run: npx tsx tests/assessment-scoped-structure.test.ts
 */
import {
  columnAppliesToAssessment,
  filterColumnsForAssessment,
  parseGradebookDocument as parseSpaDocument,
  resolveGradebookCategories as resolveSpaCategories,
} from "../src/lib/gradebookConfig.ts";
import { resolveGradebookCategories as resolveAcademicCategories } from "../services/academic/src/lib/assessmentStructure.ts";
import {
  classifyScopeMigration,
  gradeSlotKey,
  removedColumnScopes,
  scopeApplies,
} from "../services/academic/src/lib/assessmentColumnScope.ts";

let failed = 0;
function check(cond: boolean, label: string) {
  if (cond) console.log(`PASSED: ${label}`);
  else {
    failed++;
    console.error(`FAILED: ${label}`);
  }
}

const hw = { id: "hw", shortCode: "HW", label: "Homework", weightPct: 40, maxScore: 10 };
const fin = { ...hw, id: "fin", shortCode: "FIN", label: "Final", appliesTo: ["FINAL"] };
const mid = { ...hw, id: "mid", shortCode: "MID", label: "Midterm", appliesTo: ["MIDTERM"] };
const shared = { ...hw, id: "part", shortCode: "PART", label: "Participation" };

check(
  columnAppliesToAssessment(mid, { componentType: "MIDTERM" }) &&
    !columnAppliesToAssessment(mid, { componentType: "FINAL" }),
  "a scoped column only matches its assessment"
);
check(
  columnAppliesToAssessment(shared, { componentType: "FINAL" }) &&
    columnAppliesToAssessment(shared, { componentType: "MIDTERM" }),
  "an unscoped column matches every assessment"
);
check(
  columnAppliesToAssessment(mid, null),
  "no assessment context keeps all columns"
);
check(
  columnAppliesToAssessment(
    { ...mid, appliesTo: ["MID"] },
    { componentType: "EXAM", shortCode: "MID" }
  ),
  "the short code also matches when the type is generic"
);
check(
  filterColumnsForAssessment([mid, shared], { componentType: "FINAL" })
    .map((column) => column.id)
    .join(",") === "part",
  "filtering keeps only Final + unscoped columns"
);
check(
  filterColumnsForAssessment([mid], { componentType: "FINAL" })
    .map((column) => column.id)
    .join(",") === "mid",
  "fallback never returns an empty structure"
);

const document = JSON.stringify({
  version: 2,
  default: [mid, fin, shared],
  tracks: { ARTS: [{ ...mid, id: "mid-arts" }] },
});
check(
  resolveSpaCategories(document, null, { componentType: "MIDTERM" })
    .map((column) => column.id)
    .join(",") === "mid,part",
  "SPA resolver applies the scope"
);
check(
  resolveAcademicCategories(document, null, { componentType: "MIDTERM" })
    .map((column) => column.id)
    .join(",") === "mid,part",
  "academic resolver matches the SPA"
);
const roundTrip = parseSpaDocument(document);
check(
  roundTrip.default.some((column) => column.appliesTo?.includes("MIDTERM")),
  "the parser preserves appliesTo"
);

const before = {
  default: [{ id: "midterm" }],
  tracks: {},
};
const after = {
  default: [{ id: "midterm", appliesTo: ["MIDTERM"] }],
  tracks: {},
};
const removed = removedColumnScopes(before, after);
check(
  removed.length === 1 && removed[0].columnId === "midterm",
  "narrowing a legacy unscoped column is detected as a scope change"
);
check(
  scopeApplies([], ["MIDTERM"]) &&
    !scopeApplies(["MIDTERM"], ["FINAL"]) &&
    scopeApplies(["MIDTERM"], ["MIDTERM"]),
  "empty scope means every assessment; explicit scope filters"
);
check(
  removedColumnScopes(after, before).length === 1,
  "widening back is also a scope change"
);

const base = {
  toColumnId: "final-exam",
  assessmentKey: "FINAL",
  targetExists: true,
  targetMaxScore: 50,
  score: 40,
  targetOccupied: false,
  released: false,
};
check(classifyScopeMigration({ ...base, toColumnId: null }).reason === "NO_MAPPING", "no mapping skips");
check(classifyScopeMigration({ ...base, assessmentKey: null }).reason === "UNCLASSIFIED", "unclassified skips");
check(
  classifyScopeMigration({ ...base, released: true, targetOccupied: true }).reason === "GRADES_RELEASED",
  "release wins over every other skip"
);
check(
  classifyScopeMigration({ ...base, targetExists: false }).reason === "TARGET_NOT_IN_STRUCTURE",
  "missing target skips"
);
check(
  classifyScopeMigration({ ...base, targetOccupied: true }).reason === "TARGET_OCCUPIED",
  "occupied target is never overwritten"
);
check(
  classifyScopeMigration({ ...base, score: 60 }).reason === "SCORE_EXCEEDS_TARGET_MAX",
  "over-max score skips by default"
);
const clamped = classifyScopeMigration({ ...base, score: 60, clamp: true });
check(
  clamped.action === "CLAMP_AND_MIGRATE" && clamped.score === 50,
  "clamp is explicit and caps to the target max"
);
check(classifyScopeMigration(base).action === "MIGRATE", "a valid row migrates");

check(
  gradeSlotKey(
    { studentId: "s", subjectId: "sub", classId: "c", examId: "e1", examComponentId: "comp" },
    "col"
  ) !==
    gradeSlotKey(
      { studentId: "s", subjectId: "sub", classId: "c", examId: "e2", examComponentId: "comp" },
      "col"
    ),
  "the slot key includes the exam id"
);

console.log("");
if (failed) {
  console.error(`${failed} assessment-scope assertion(s) failed`);
  process.exit(1);
}
console.log("All assessment-scope checks passed");
