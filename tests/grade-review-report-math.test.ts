/**
 * Grade Review report math (pure).
 * Run: npx tsx tests/grade-review-report-math.test.ts
 */
import {
  applyPassPolicy,
  classifyAudit,
  doublePromotionPath,
  honorBandFor,
  nextGradeLevelIn,
  normalizeGender,
  orderGradeLadder,
  pct,
  rankGroups,
  summarizeStudentOutcomes,
} from "../services/academic/src/lib/gradeReviewReportMath.ts";
import { letterFromScales, scaleForScore } from "../services/academic/src/lib/resultsSummaryMath.ts";

let failed = 0;
function check(cond: boolean, label: string) {
  if (cond) console.log(`PASSED: ${label}`);
  else {
    failed++;
    console.error(`FAILED: ${label}`);
  }
}

check(pct(1, 4) === 25, "pct rounds to one decimal");
check(pct(0, 0) === 0, "empty denominator is 0, not NaN");
check(normalizeGender("M") === "MALE" && normalizeGender("f") === "FEMALE", "gender aliases normalize");
check(normalizeGender("") === "UNKNOWN", "missing gender is unknown");
check(
  normalizeGender("  mAlE  ") === "MALE" &&
    normalizeGender("F\u200b") === "FEMALE" &&
    normalizeGender("girl") === "FEMALE",
  "gender tolerates whitespace, zero-width characters and word aliases"
);
check(normalizeGender("N/A") === "UNKNOWN", "unrecognized gender stays unknown");

const outcomes = summarizeStudentOutcomes([
  { studentId: "s1", subjectId: "math", componentId: "exam", weightPct: 50, percent: 80 },
  { studentId: "s1", subjectId: "math", componentId: "ca", weightPct: 50, percent: 60 },
  { studentId: "s1", subjectId: "eng", componentId: "exam", weightPct: 100, percent: 90 },
  { studentId: "s2", subjectId: "math", componentId: "exam", weightPct: 100, percent: 40 },
]);
const s1 = outcomes.get("s1")!;
check(s1.subjectAverages.math === 70, "component weights produce the subject average");
check(s1.overallAverage === 80, "overall average is the mean of subject averages");
check(s1.subjectsGraded === 2, "subject count is tracked");
const equalWeighted = summarizeStudentOutcomes([
  { studentId: "s1", subjectId: "math", componentId: "exam", weightPct: 80, percent: 90 },
  { studentId: "s1", subjectId: "math", componentId: "ca", weightPct: 20, percent: 50 },
]);
check(
  equalWeighted.get("s1")?.subjectAverages.math === 70,
  "assessments average equally - (90 + 50) / 2 = 70 - never by weightPct"
);
const policy = applyPassPolicy(outcomes, 60, "OVERALL");
check(policy.get("s1")?.passed === true && policy.get("s2")?.passed === false, "pass policy uses the threshold");

const allSubjects = applyPassPolicy(outcomes, 75, "ALL_SUBJECTS");
check(allSubjects.get("s1")?.passed === false, "all-subjects policy fails on the lowest subject");

const auditEmpty = classifyAudit({
  expectedCells: 8,
  scoredCells: 0,
  missingCells: 8,
  zeroCells: 0,
  draftOnly: false,
  hasInvalid: false,
  hasOrphan: false,
  hasDuplicate: false,
});
check(
  auditEmpty.classification === "NO_GRADES" && auditEmpty.completeness === "NONE",
  "no numeric scores is NO_GRADES"
);
const auditZero = classifyAudit({
  expectedCells: 8,
  scoredCells: 3,
  missingCells: 5,
  zeroCells: 3,
  draftOnly: false,
  hasInvalid: false,
  hasOrphan: false,
  hasDuplicate: false,
});
check(
  auditZero.classification === "ZERO_ONLY" &&
    auditZero.zeroProfile === "ALL" &&
    auditZero.completeness === "PARTIAL",
  "all-zero stays ZERO_ONLY while completeness remains PARTIAL"
);
const auditMixed = classifyAudit({
  expectedCells: 8,
  scoredCells: 4,
  missingCells: 4,
  zeroCells: 1,
  draftOnly: false,
  hasInvalid: false,
  hasOrphan: false,
  hasDuplicate: false,
});
check(
  auditMixed.classification === "PARTIAL" && auditMixed.zeroProfile === "SOME",
  "partial with one zero keeps PARTIAL and SOME"
);
const auditInvalid = classifyAudit({
  expectedCells: 8,
  scoredCells: 4,
  missingCells: 4,
  zeroCells: 1,
  draftOnly: false,
  hasInvalid: true,
  hasOrphan: false,
  hasDuplicate: false,
});
check(auditInvalid.classification === "INVALID", "invalid data wins the primary label");
const auditScoped = classifyAudit({
  expectedCells: 8,
  scoredCells: 4,
  missingCells: 4,
  zeroCells: 1,
  draftOnly: false,
  hasInvalid: false,
  hasOrphan: false,
  hasDuplicate: false,
  hasOutOfScope: true,
});
check(
  auditScoped.flags.includes("OUT_OF_SCOPE_COLUMN") &&
    !auditScoped.flags.includes("ORPHAN_COLUMN") &&
    auditScoped.classification === "PARTIAL",
  "out-of-scope columns are flagged separately from orphans"
);

const ranked = rankGroups(
  [
    { id: "a", overallAverage: 90, subjectsGraded: 4 },
    { id: "b", overallAverage: 90, subjectsGraded: 4 },
    { id: "c", overallAverage: 80, subjectsGraded: 4 },
    { id: "d", overallAverage: 70, subjectsGraded: 1 },
  ],
  () => "all",
  { minSubjects: 3, topN: 1 }
);
check(
  ranked.get("all")?.map((row) => row.id).join(",") === "a,b",
  "dense ties are kept at the topN cutoff"
);

check(honorBandFor(92, 85) === "PRINCIPALS_LIST", "principal's list band");
check(honorBandFor(86, 75) === "HONOR_ROLL", "honor roll band");
check(honorBandFor(81, 70) === "MERIT", "merit band uses the lowest subject");
check(honorBandFor(79, 79) === "NEAR_MISS", "near miss is separate");

// Overlapping legend bands must resolve to the higher band on a boundary.
const scales = [
  { minScore: 0, maxScore: 60, gradeLetter: "F", remark: "Fail" },
  { minScore: 60, maxScore: 70, gradeLetter: "D", remark: "Pass" },
  { minScore: 70, maxScore: 80, gradeLetter: "C", remark: "Pass" },
];
check(letterFromScales(60, scales) === "D", "a boundary score resolves to the higher band");
check(letterFromScales(59.9, scales) === "F", "below the boundary keeps the lower band");
check(letterFromScales(80, scales) === "C", "the top boundary still resolves");

const rankedTies = rankGroups(
  [
    { id: "b", name: "Bob", overallAverage: 90, subjectsGraded: 4 },
    { id: "a", name: "Ada", overallAverage: 90, subjectsGraded: 4 },
  ],
  () => "all",
  { tieBreak: (a, b) => a.name.localeCompare(b.name) }
);
check(rankedTies.get("all")?.[0]?.id === "a", "ties break deterministically by the comparator");

const auditUnattached = classifyAudit({
  expectedCells: 2,
  scoredCells: 1,
  missingCells: 1,
  zeroCells: 0,
  draftOnly: false,
  hasInvalid: false,
  hasOrphan: false,
  hasDuplicate: false,
  hasUnattached: true,
});
check(
  auditUnattached.flags.includes("UNATTACHED_ENTRY"),
  "entries without an assessment are flagged, not hidden"
);

// --- Grade ladder: double promotion skips exactly one grade ----------------
const ladder = [
  { id: "g6", name: "Grade 6", sortOrder: 6 },
  { id: "g4", name: "Grade 4", sortOrder: 4 },
  { id: "g7", name: "Grade 7", sortOrder: 7 },
  { id: "g5", name: "Grade 5", sortOrder: 5 },
];
check(
  orderGradeLadder(ladder)
    .map((level) => level.id)
    .join(",") === "g4,g5,g6,g7",
  "the grade ladder orders by sortOrder"
);
const pathG4 = doublePromotionPath(ladder, "g4");
check(pathG4.next?.id === "g5", "normal promotion is the next grade");
check(pathG4.proposed?.id === "g6", "double promotion skips one grade (Grade 4 → Grade 6)");
check(
  doublePromotionPath(ladder, "g7").proposed === null,
  "there is no double-promotion target past the top grade"
);
check(
  doublePromotionPath(ladder, "missing").current === null &&
    doublePromotionPath(ladder, "missing").proposed === null,
  "an unknown grade resolves to nothing"
);
const linked = doublePromotionPath(
  ladder.map((level) => (level.id === "g5" ? { ...level, nextGradeLevelId: "g7" } : level)),
  "g4"
);
check(
  linked.next?.id === "g5" && linked.proposed?.id === "g7",
  "an explicit next-grade link is followed for both steps"
);
check(
  nextGradeLevelIn(orderGradeLadder(ladder), "g6")?.id === "g7",
  "nextGradeLevelIn walks the ordered ladder"
);

// Property: a percentage is never negative and never above 100 (R-03).
let pctInRange = true;
for (let i = 0; i < 200; i += 1) {
  const numerator = Math.floor(Math.random() * 400) - 50;
  const denominator = Math.floor(Math.random() * 300) - 20;
  const value = pct(numerator, denominator);
  if (!(value >= 0 && value <= 100)) {
    pctInRange = false;
    console.error(`  pct(${numerator}, ${denominator}) = ${value}`);
  }
}
check(pctInRange, "pct stays within 0..100 for arbitrary inputs (property test)");
check(pct(3, 2) === 100, "pct clamps a numerator above the denominator");
check(pct(-1, 10) === 0, "pct clamps a negative numerator");
check(pct(1, 0) === 0, "pct is 0 for an empty denominator");

// R-05: overlapping legend bands resolve to the highest min, deterministically.
const overlapping = [
  { minScore: 90, maxScore: 100, gradeLetter: "A", gpaPoints: 4 },
  { minScore: 80, maxScore: 90, gradeLetter: "B", gpaPoints: 3 },
  { minScore: 70, maxScore: 80, gradeLetter: "C", gpaPoints: 2 },
  { minScore: 0, maxScore: 70, gradeLetter: "F", gpaPoints: 0 },
];
check(letterFromScales(90, overlapping) === "A", "boundary 90 resolves to the higher band");
check(letterFromScales(80, overlapping) === "B", "boundary 80 resolves to the higher band");
check(
  scaleForScore(80, overlapping)?.gpaPoints === 3,
  "the gpa band follows the same highest-min rule"
);
check(
  scaleForScore(50, [...overlapping].reverse())?.gradeLetter === "F",
  "scale order never changes the chosen band"
);
check(scaleForScore(101, overlapping) === null, "a score outside every band is null");

// R-06: cell counts drive completeness; duplicates never fake COMPLETE.
const auditBase = {
  expectedCells: 4,
  scoredCells: 4,
  missingCells: 0,
  zeroCells: 0,
  draftOnly: false,
  hasInvalid: false,
  hasOrphan: false,
  hasDuplicate: false,
};
check(
  classifyAudit({ ...auditBase, hasDuplicate: true }).classification === "INVALID",
  "a duplicate slot invalidates the audit"
);
check(
  classifyAudit(auditBase).completeness === "COMPLETE",
  "complete only when every expected cell is scored"
);
check(
  classifyAudit({ ...auditBase, scoredCells: 3, missingCells: 1 }).completeness === "PARTIAL",
  "a missing cell is PARTIAL, never COMPLETE"
);

console.log("");
if (failed) {
  console.error(`${failed} grade-review report math assertion(s) failed`);
  process.exit(1);
}
console.log("All grade-review report math checks passed");
