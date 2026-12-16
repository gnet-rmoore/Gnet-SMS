/**
 * Gradesheet assemble + registry.
 * Run: npx tsx tests/gradesheet-templates.test.ts
 */
import {
  assembleGradeSheetData,
} from "../src/features/gradesheets/assembleGradeSheet.ts";
import {
  getGradeSheetTemplateDef,
  GRADE_SHEET_TEMPLATES,
  resolveGradeSheetTemplateKey,
} from "../src/features/gradesheets/registry.ts";
import {
  DENSE_SUBJECT_THRESHOLD,
  gradeSheetDensityClass,
  isDenseGradeSheet,
} from "../src/features/gradesheets/density.ts";
import { sampleGradeSheetData } from "../src/features/gradesheets/sampleData.ts";
import {
  academicYearSpan,
  academicYearTitle,
  has,
  isNum,
  prepareSheet,
  resolveAssessments,
  sheetDensityClass,
} from "../src/features/gradesheets/templateHelpers.ts";
import { DEFAULT_GRADE_COLORS } from "../src/lib/gradeLegend.ts";
import {
  parseGradeSheetPeriodSettings,
  resolveGradeSheetAssessments,
  serializeGradeSheetPeriodSettings,
} from "../src/features/gradesheets/assessments.ts";
import {
  parseTemplateCustomizations,
  resolveTemplateCustomization,
  serializeTemplateCustomizations,
} from "../src/features/gradesheets/templateCustomization.ts";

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
console.log(" GRADESHEET TEMPLATES TESTS");
console.log("=========================================\n");

assert(GRADE_SHEET_TEMPLATES.length === 7, "exactly 7 templates");
assert(getGradeSheetTemplateDef("TEMPLATE_1").pageSize === "a4", "classic is A4");
assert(getGradeSheetTemplateDef("TEMPLATE_2").pageSize === "a4", "modern is A4");
assert(getGradeSheetTemplateDef("INTL_STANDARD_TERM").name === "Liberian Term Grade Sheet", "Liberian Term Grade Sheet is in grade sheets");
assert(getGradeSheetTemplateDef("INTL_EXECUTIVE").pageSize === "a4", "Liberian Executive Grade Sheet is A4");
assert(getGradeSheetTemplateDef("HERITAGE_HONOURS").pageSize === "a4", "Heritage Honours is A4");
assert(getGradeSheetTemplateDef("MODERN_TRANSCRIPT").pageSize === "a4", "Modern Transcript is A4");
assert(getGradeSheetTemplateDef("EXAMINATION_REGISTER").pageSize === "a4", "Examination Register is A4");

assert(resolveGradeSheetTemplateKey("TEMPLATE_1") === "TEMPLATE_1", "keep TEMPLATE_1");
assert(resolveGradeSheetTemplateKey("INTL_STANDARD_TERM") === "INTL_STANDARD_TERM", "keep Liberian Term Grade Sheet");
assert(resolveGradeSheetTemplateKey("INTL_EXECUTIVE") === "INTL_EXECUTIVE", "keep Liberian Executive Grade Sheet");
assert(resolveGradeSheetTemplateKey("TEMPLATE_2") === "TEMPLATE_2", "keep TEMPLATE_2");
assert(resolveGradeSheetTemplateKey("HERITAGE_HONOURS") === "HERITAGE_HONOURS", "keep Heritage Honours");
assert(resolveGradeSheetTemplateKey("MODERN_TRANSCRIPT") === "MODERN_TRANSCRIPT", "keep Modern Transcript");
assert(resolveGradeSheetTemplateKey("EXAMINATION_REGISTER") === "EXAMINATION_REGISTER", "keep Examination Register");
assert(resolveGradeSheetTemplateKey("TEMPLATE_3") === "TEMPLATE_1", "removed TEMPLATE_3 → classic");
assert(resolveGradeSheetTemplateKey("TEMPLATE_5") === "TEMPLATE_1", "legacy TEMPLATE_5 → classic");
assert(resolveGradeSheetTemplateKey("TEMPLATE_10") === "TEMPLATE_1", "legacy TEMPLATE_10 → classic");
assert(resolveGradeSheetTemplateKey(null) === "TEMPLATE_1", "null → classic");
assert(resolveGradeSheetTemplateKey("bogus") === "TEMPLATE_1", "unknown → classic");

const data = assembleGradeSheetData({
  studentName: "Ada Lovelace",
  examTitle: "Midterm",
  examDate: "2026-03-01T00:00:00.000Z",
  school: {
    name: "Test Academy",
    address: "Monrovia",
    gradebookConfig: JSON.stringify([
      { shortCode: "CW", label: "Class Work", weightPct: 30, isActive: true },
      { shortCode: "FIN", label: "Final", weightPct: 70, isActive: true },
    ]),
  },
  grades: [
    {
      score: 24,
      subject: { name: "Math", code: "MATH" },
      classroom: { name: "9A" },
      examComponent: { shortCode: "CW" },
    },
    {
      score: 60,
      subject: { name: "Math", code: "MATH" },
      classroom: { name: "9A" },
      examComponent: { shortCode: "FIN" },
    },
    {
      score: 80,
      subject: { name: "English", code: "ENG" },
      classroom: { name: "9A" },
      examComponent: { shortCode: "FIN" },
    },
  ],
  gradeLegends: [
    {
      category: "CLASS",
      scales: [
        { minScore: 90, maxScore: 100, gradeLetter: "A", gpaPoints: 4, remark: "Excellent" },
        { minScore: 70, maxScore: 89, gradeLetter: "B", gpaPoints: 3, remark: "Good" },
        { minScore: 0, maxScore: 69, gradeLetter: "C", gpaPoints: 2, remark: "Fair" },
      ],
    },
  ],
});

assert(data.subjects.length === 2, "two subjects assembled");
assert(
  data.subjects.map((s) => s.name).join(",") === "English,Math",
  `subjects print alphabetically (${data.subjects.map((s) => s.name).join(",")})`
);
assert(data.school.watermarkOpacity === 0.08, "watermark defaults to a faint opacity");
const watermark = (value: number | null) =>
  assembleGradeSheetData({
    studentName: "Ada",
    examTitle: "Midterm",
    examDate: "2026-03-01T00:00:00.000Z",
    school: { name: "Test Academy", gradeSheetWatermarkOpacity: value },
    grades: [],
  }).school.watermarkOpacity;
assert(watermark(25) === 0.25, "watermark follows the school percent");
assert(watermark(0) === 0, "0% hides the watermark");
assert(watermark(250) === 1, "watermark percent is clamped");
assert(watermark(null) === 0.08, "unset watermark keeps the default");
const watermarkSize = (value: number | null) =>
  assembleGradeSheetData({
    studentName: "Ada",
    examTitle: "Midterm",
    examDate: "2026-03-01T00:00:00.000Z",
    school: { name: "Test Academy", gradeSheetWatermarkSize: value },
    grades: [],
  }).school.watermarkSize;
assert(watermarkSize(null) === 72, "unset watermark size keeps the default");
assert(watermarkSize(50) === 50, "watermark size follows the school percent");
assert(watermarkSize(5) === 10, "watermark size is clamped to its minimum");
assert(watermarkSize(500) === 100, "watermark size is clamped to its maximum");

const customizations = parseTemplateCustomizations(
  JSON.stringify({
    MODERN_TRANSCRIPT: { watermarkOpacity: 15, watermarkSize: 55 },
    "": { watermarkOpacity: 5 },
    TEMPLATE_1: { watermarkOpacity: 500, watermarkSize: 5 },
  })
);
assert(
  customizations.MODERN_TRANSCRIPT?.watermarkOpacity === 15 &&
    customizations.MODERN_TRANSCRIPT?.watermarkSize === 55,
  "per-template customization is parsed"
);
assert(!customizations[""], "blank template ids are dropped");
assert(
  customizations.TEMPLATE_1?.watermarkOpacity === 100 &&
    customizations.TEMPLATE_1?.watermarkSize === 10,
  "customization values are clamped"
);
assert(
  resolveTemplateCustomization(customizations, "modern_transcript").watermarkSize === 55,
  "template lookup is case-insensitive"
);
assert(
  resolveTemplateCustomization(customizations, "HERITAGE_HONOURS").watermarkSize === undefined,
  "templates without an entry keep the school default"
);
assert(
  Object.keys(parseTemplateCustomizations("{bad json")).length === 0,
  "malformed customization JSON falls back to empty"
);
assert(
  parseTemplateCustomizations({
    MODERN_TRANSCRIPT: { watermarkOpacity: null, watermarkSize: true },
  }).MODERN_TRANSCRIPT === undefined,
  "null/boolean customization values are ignored, not coerced to zero"
);
assert(serializeTemplateCustomizations({}) === null, "empty customization serializes to null");
assert(
  academicYearTitle("2025-2026 Term Plan") === "2025-2026 Academic Year" &&
    academicYearTitle("2025-2026") === "2025-2026 Academic Year" &&
    academicYearTitle("2025") === "2025 Academic Year" &&
    academicYearTitle("Academic Year 2025-2026") === "2025-2026 Academic Year" &&
    academicYearTitle("Term Plan") === "Term Plan" &&
    academicYearTitle("—") === "—",
  "the masthead year label never keeps the calendar's plan name"
);
assert(
  academicYearSpan("2025-2026 Term Plan") === "2025-2026" &&
    academicYearSpan("2025") === "2025",
  "the year span strips the calendar name without the suffix"
);
const math = data.subjects.find((s) => s.name === "Math");
assert(!!math, "math row present");
assert(math!.ca === 24, `math CA from CW (${math!.ca})`);
assert(math!.exam === 60, `math exam from FIN (${math!.exam})`);
// weighted: 24*0.3 + 60*0.7 = 7.2 + 42 = 49.2
assert(math!.obtained === 49.2, `math weighted avg (${math!.obtained})`);
assert(math!.classAvg === null, "no invented class avg");
assert(data.summary.rank === null && data.summary.rankLabel === "—", "no invented rank");
assert(data.attendance === null, "no invented attendance");
assert(data.school.crestInitials === "TA", `crest initials (${data.school.crestInitials})`);
assert(
  data.legend.length === 3 && data.legend[0].letter === "A",
  "legend bands come from the legend scales"
);
assert(
  data.gradeColors.pass === DEFAULT_GRADE_COLORS.pass &&
    data.gradeColors.fail === DEFAULT_GRADE_COLORS.fail,
  "grade colors default when the legend has none"
);
assert(data.passThreshold === 60, "pass threshold defaults to 60");

const colored = assembleGradeSheetData({
  studentName: "Ada Lovelace",
  examTitle: "Midterm",
  examDate: "2026-03-01T00:00:00.000Z",
  school: { name: "Test Academy" },
  grades: [],
  gradeLegends: [
    {
      category: "CLASS",
      passColor: "#00aa00",
      failColor: "#bb0000",
      scales: [
        { minScore: 60, maxScore: 100, gradeLetter: "P", remark: "Pass" },
        { minScore: 0, maxScore: 59, gradeLetter: "F", remark: "Fail" },
      ],
    },
  ],
});
assert(
  colored.gradeColors.pass === "#00aa00" && colored.gradeColors.fail === "#bb0000",
  "legend colors reach the grade sheet"
);
assert(colored.passThreshold === 60, "pass threshold follows the legend");
assert(colored.legend.length === 2, "legend bands follow the legend scales");

// A decimal mark must not land in one band for GRADE and another for
// REMARK/GPA: every legend-derived field comes from the same band.
const legendConsistent = assembleGradeSheetData({
  studentName: "Ada Lovelace",
  examTitle: "Midterm",
  examDate: "2026-03-01T00:00:00.000Z",
  school: {
    name: "Test Academy",
    gradebookConfig: JSON.stringify([
      { shortCode: "CW", label: "Class Work", weightPct: 100 },
    ]),
  },
  grades: [
    {
      score: 89.6,
      subject: { name: "Math", code: "MATH" },
      examComponent: { shortCode: "CW" },
    },
  ],
  gradeLegends: [
    {
      category: "CLASS",
      scales: [
        { minScore: 90, maxScore: 100, gradeLetter: "A", gpaPoints: 4, remark: "Excellent" },
        { minScore: 70, maxScore: 89, gradeLetter: "B", gpaPoints: 3, remark: "Good" },
        { minScore: 0, maxScore: 69, gradeLetter: "C", gpaPoints: 2, remark: "Fair" },
      ],
    },
  ],
});
const legendRow = legendConsistent.subjects[0];
// 89.6 has no exact integer band, so it rounds to the A band - and grade,
// remark and GPA must all come from that same A band (previously the letter
// said A while the remark/GPA came from B).
assert(
  legendRow.letter === "A" && legendRow.remark === "Excellent",
  `grade and remark share one legend band (${legendRow.letter}, ${legendRow.remark})`
);
assert(
  legendConsistent.summary.gpa === 4,
  `GPA comes from the same legend band (${legendConsistent.summary.gpa})`
);

assert(!isDenseGradeSheet(9), "9 subjects not dense");
assert(isDenseGradeSheet(10), "10 subjects dense");
assert(isDenseGradeSheet(17), "17 subjects dense");
assert(DENSE_SUBJECT_THRESHOLD === 10, "dense threshold is 10");
assert(gradeSheetDensityClass(17) === "gs-dense", "density class for 17");
assert(gradeSheetDensityClass(5) === "", "no density class for 5");

assert(sheetDensityClass(9, 2) === "", "small sheet: no density class");
assert(sheetDensityClass(10, 2) === "gs-dense", "10 subjects: dense");
assert(sheetDensityClass(10, 5) === "gs-dense gs-wide", "wide table adds gs-wide");
assert(sheetDensityClass(5, 6) === "", "a short list with many columns stays comfortable");
assert(sheetDensityClass(14, 5) === "gs-dense gs-wide gs-ultra", "long wide table adds gs-ultra");
assert(sheetDensityClass(20, 2) === "gs-dense gs-ultra", "20 subjects adds gs-ultra");
assert(
  isNum(0) && !isNum(NaN) && !isNum(Infinity) && !isNum(null) && !isNum("88"),
  "isNum accepts only finite numbers"
);
assert(
  has("Pass") && !has("  ") && !has("—") && !has("NaN") && !has("undefined") && !has(null),
  "has rejects empty and placeholder strings"
);

const sample = sampleGradeSheetData();
assert(sample.subjects.length === 17, `sample preview has 17 subjects (${sample.subjects.length})`);
assert(isDenseGradeSheet(sample.subjects.length), "sample triggers dense layout");
assert((sample.assessments || []).length === 2, "sample preview carries assessment columns");
assert(
  sample.subjects.every((s) => s.assessmentTotals && Object.keys(s.assessmentTotals).length === 2),
  "sample subjects carry assessment totals"
);

// ---- Assessment totals: structure-driven, totals only ----
const structure = JSON.stringify([
  { id: "cw", shortCode: "CW", label: "Class Work", weightPct: 30, maxScore: 100 },
  { id: "exam", shortCode: "EXAM", label: "Exam", weightPct: 70, componentType: "EXAM", maxScore: 50 },
]);
const comp = { gradebookStructure: structure, gradebookStructureCustom: true };

const assessed = assembleGradeSheetData({
  studentName: "Ada Lovelace",
  examTitle: "Term 1",
  examDate: "2026-03-01T00:00:00.000Z",
  assessments: [
    { id: "comp-1", label: "Term 1 · Midterm", shortLabel: "T1·MID" },
    { id: "comp-2", label: "Term 1 · Final", shortLabel: "T1·FIN" },
  ],
  school: { name: "Test Academy" },
  grades: [
    // comp-1: CW 80/100, EXAM 40/50 -> both normalize to 80%
    { examComponentId: "comp-1", structureColumnId: "cw", score: 80, subject: { name: "Math", code: "MATH" }, examComponent: comp },
    { examComponentId: "comp-1", structureColumnId: "exam", score: 40, subject: { name: "Math", code: "MATH" }, examComponent: comp },
    // comp-2: legacy percent entry (no structure column) must stay 90, not clamp to 100
    { examComponentId: "comp-2", structureColumnId: null, score: 90, subject: { name: "Math", code: "MATH" }, examComponent: comp },
    // comp-1: second classroom, same structure column -> averaged raw score ((60+80)/2 = 70)
    { examComponentId: "comp-1", structureColumnId: "cw", score: 60, subject: { name: "Math", code: "MATH" }, examComponent: comp },
  ],
});

const mathAssessed = assessed.subjects.find((s) => s.name === "Math")!;
assert(
  mathAssessed.assessmentTotals?.["comp-1"] === 77,
  `comp-1 total normalizes points and averages classrooms (${mathAssessed.assessmentTotals?.["comp-1"]})`
);
assert(
  mathAssessed.assessmentTotals?.["comp-2"] === 90,
  `legacy percent entry is not double-normalized (${mathAssessed.assessmentTotals?.["comp-2"]})`
);
assert(mathAssessed.total === 83.5, `subject total averages assessments (${mathAssessed.total})`);

// The footer repeats the average for every assessment column, not just the
// overall total, so each printed column is summarised on the sheet.
const preparedAssessed = prepareSheet(assessed);
assert(
  preparedAssessed.assessmentAverages.length === 2 &&
    preparedAssessed.assessmentAverages[0] === 77 &&
    preparedAssessed.assessmentAverages[1] === 90,
  `footer averages every assessment column (${preparedAssessed.assessmentAverages.join(", ")})`
);

// ---- Assessment settings parsing ----
assert(parseGradeSheetPeriodSettings(null).mode === "SINGLE", "missing settings default to SINGLE");
assert(parseGradeSheetPeriodSettings("{bad json").mode === "SINGLE", "invalid JSON falls back to SINGLE");
assert(
  parseGradeSheetPeriodSettings(JSON.stringify({ mode: "MULTIPLE", assessmentIds: [] })).mode === "SINGLE",
  "MULTIPLE with no ids falls back to SINGLE"
);
const multi = parseGradeSheetPeriodSettings(
  JSON.stringify({ mode: "MULTIPLE", assessmentIds: ["a", "a", "b"] })
);
assert(multi.mode === "MULTIPLE" && multi.assessmentIds.join(",") === "a,b", "MULTIPLE ids deduped");
assert(
  parseGradeSheetPeriodSettings(
    JSON.stringify({ mode: "MULTIPLE", assessmentIds: Array.from({ length: 30 }, (_, i) => `id-${i}`) })
  ).assessmentIds.length === 6,
  "assessment ids capped at 6"
);
assert(
  JSON.parse(serializeGradeSheetPeriodSettings({ mode: "SINGLE", assessmentIds: ["a"] })).assessmentIds.length === 0,
  "SINGLE serializes with no ids"
);

const calendar = {
  periods: [
    {
      id: "p1",
      label: "Term 1",
      shortCode: "T1",
      examComponents: [{ id: "comp-1", label: "Midterm", shortCode: "MID" }],
    },
  ],
};
const resolvedSingle = resolveGradeSheetAssessments({
  settings: { mode: "SINGLE", assessmentIds: [] },
  calendar,
  currentAssessmentId: "comp-1",
  grades: [],
});
assert(
  resolvedSingle.length === 1 &&
    resolvedSingle[0].shortLabel === "Midterm" &&
    resolvedSingle[0].periodLabel === "Term 1",
  "SINGLE resolves the viewed assessment by its own label, with the term kept separately"
);

const twoComponentCalendar = {
  periods: [
    {
      id: "p1",
      label: "Term 1",
      shortCode: "T1",
      examComponents: [
        { id: "comp-1", label: "Midterm", shortCode: "MID" },
        { id: "comp-2", label: "Final", shortCode: "FIN" },
      ],
    },
  ],
};
const unknownCurrent = resolveGradeSheetAssessments({
  settings: { mode: "SINGLE", assessmentIds: [] },
  calendar: twoComponentCalendar,
  currentAssessmentId: "raw-exam-id",
  grades: [],
});
assert(
  unknownCurrent.map((a) => a.id).join(",") === "comp-1,comp-2",
  "an unlabellable current id falls back to every calendar assessment (no dummy column)"
);

const keepEmptyColumns = resolveAssessments({
  ...sample,
  assessments: [
    { id: "col-mid", label: "Midterm", shortLabel: "Midterm" },
    { id: "col-fin", label: "Finals", shortLabel: "Finals" },
  ],
});
assert(
  keepEmptyColumns.length === 2 &&
    keepEmptyColumns.map((a) => a.id).join(",") === "col-mid,col-fin",
  "planned assessment columns print even when a learner has no mark (Midterm AND Finals)"
);

const resolvedMulti = resolveGradeSheetAssessments({
  settings: { mode: "MULTIPLE", assessmentIds: ["comp-2"] },
  calendar,
  currentAssessmentId: "comp-1",
  grades: [],
});
assert(resolvedMulti.map((a) => a.id).join(",") === "comp-2,comp-1", "MULTIPLE appends the current assessment when missing");
assert(resolvedMulti[1].label === "Midterm", "calendar label wins for known components");
assert(resolvedMulti[0].label === "Assessment", "unknown assessment degrades gracefully");

console.log("\n=========================================");
if (failed > 0) {
  console.error(`${failed} test(s) failed`);
  process.exit(1);
}
console.log("All gradesheet template tests passed");
