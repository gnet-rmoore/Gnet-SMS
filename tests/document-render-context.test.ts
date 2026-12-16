/**
 * Academic shape -> document render context (Phases 3-8).
 *
 * Golden matrix (template x shape), structure resolution order, historical
 * snapshots, cache, period settings, sentinel/no-dummy-data, import guard and
 * bulk manifest behavior.
 *
 * Run: npx tsx tests/document-render-context.test.ts
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { resolveAcademicShape } from "../src/features/academics-shared/calendar/academicShape.ts";
import {
  buildDocumentRenderContext,
  clearDocumentRenderContextCache,
  reconcilePeriodSettings,
  sampleAcademicShape,
  shapeForPreview,
} from "../src/features/academics-shared/documentTemplates/renderContext.ts";
import {
  GRADE_SHEET_MANIFESTS,
  REPORT_CARD_MANIFESTS,
} from "../src/features/academics-shared/documentTemplates/manifest.ts";
import { deriveGradebookColumnRole } from "../src/features/academics-shared/documentTemplates/columnRoles.ts";
import { templateFamilyFor } from "../src/features/academics-shared/documentTemplates/rolloutFlags.ts";
import { assembleGradeSheetData } from "../src/features/gradesheets/assembleGradeSheet.ts";
import { deriveGradeSheetPeriodSettings, resolveGradeSheetAssessmentPlan } from "../src/features/gradesheets/assessments.ts";
import { assembleReportCardPayload } from "../src/features/report-cards/assembleClient.ts";
import {
  buildBundleManifest,
  resolveStudentRowStatus,
} from "../src/features/student-documents/lib/bundleManifest.ts";

let passed = 0;
function check(label: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`PASSED: ${label}`);
}

const period = (n: number, extra: Record<string, unknown> = {}) => ({
  id: `p${n}`,
  number: n,
  orderIndex: n - 1,
  label: `Period ${n}`,
  shortLabel: `P${n}`,
  ...extra,
});

const twoTerm = resolveAcademicShape({
  patternType: "TWO_TERM",
  periods: [period(1), period(2)],
});
const threeTerm = resolveAcademicShape({
  patternType: "THREE_TERM",
  periods: [period(1), period(2), period(3)],
});
const semester6 = resolveAcademicShape(
  {
    patternType: "SEMESTER",
    periods: [1, 2, 3, 4, 5, 6].map((n) => period(n)),
  },
  { semesterSizes: [3, 3] }
);
const custom5 = resolveAcademicShape({
  patternType: "ROLLING_8_WEEK",
  periods: [1, 2, 3, 4, 5].map((n) => period(n)),
});

const SHAPE_MATRIX = {
  "2-term": { shape: twoTerm, periods: 2, groups: 2 },
  "3-term": { shape: threeTerm, periods: 3, groups: 3 },
  "6-period semester": { shape: semester6, periods: 6, groups: 2 },
  "custom 5": { shape: custom5, periods: 5, groups: 5 },
};

const GRADEBOOK = JSON.stringify([
  { id: "cw", shortCode: "CW", label: "Class Work", weightPct: 40, componentType: "CLASSWORK" },
  { id: "fin", shortCode: "FIN", label: "Final Exam", weightPct: 60, componentType: "FINAL" },
]);

/* ------------------------------------------------------------------ */
/* Golden matrix: every template x every shape, with and without streams */
/* ------------------------------------------------------------------ */
check("every template renders the golden shape matrix with honest compatibility", () => {
  clearDocumentRenderContextCache();
  for (const manifest of [...GRADE_SHEET_MANIFESTS, ...REPORT_CARD_MANIFESTS]) {
    for (const [name, entry] of Object.entries(SHAPE_MATRIX)) {
      const withStreams = buildDocumentRenderContext(
        {
          shape: entry.shape,
          templateKind: manifest.kind,
          templateId: manifest.id,
          gradebookConfig: GRADEBOOK,
          streams: [null, "ARTS", "SCIENCE"],
        },
        { useCache: false }
      );
      assert.equal(
        withStreams.periodColumns.length,
        entry.periods,
        `${manifest.id}/${name}: period columns`
      );
      assert.equal(
        withStreams.groupColumns.length,
        entry.groups,
        `${manifest.id}/${name}: group columns`
      );
      assert.equal(withStreams.streams.length, 3, `${manifest.id}/${name}: one structure per stream`);
      assert.equal(withStreams.yearColumn.periodIds.length, entry.periods);

      // Compatibility is exactly the manifest rule, never optimistic.
      const expectedCompatible =
        manifest.supportedKinds.includes(entry.shape.kind) &&
        entry.periods >= manifest.minPeriods &&
        entry.periods <= manifest.maxPeriods;
      assert.equal(
        withStreams.compatibility.compatible,
        expectedCompatible,
        `${manifest.id}/${name}: compatibility`
      );

      const withoutStreams = buildDocumentRenderContext(
        {
          shape: entry.shape,
          templateKind: manifest.kind,
          templateId: manifest.id,
          gradebookConfig: GRADEBOOK,
        },
        { useCache: false }
      );
      assert.equal(withoutStreams.streams.length, 1, `${manifest.id}/${name}: default stream only`);
      assert.equal(withoutStreams.streams[0].stream, null);
    }
  }
});

check("semester periods keep their configured order and group membership", () => {
  const context = buildDocumentRenderContext({
    shape: semester6,
    templateKind: "REPORT_CARD",
    templateId: "LR_IPREP_SEMESTER_BOOKLET",
    gradebookConfig: GRADEBOOK,
  });
  assert.deepEqual(
    context.groupColumns.map((column) => column.periodIds),
    [
      ["p1", "p2", "p3"],
      ["p4", "p5", "p6"],
    ]
  );
  assert.deepEqual(
    context.periodColumns.map((column) => column.label),
    ["Period 1", "Period 2", "Period 3", "Period 4", "Period 5", "Period 6"]
  );
});

check("a 2-semester x 3-period school derives six period columns and six assessments", () => {
  const calendar = {
    patternType: "SEMESTER",
    periods: [1, 2, 3, 4, 5, 6].map((n) => ({
      id: `p${n}`,
      periodNumber: n,
      label: `Period ${n}`,
      shortCode: `P${n}`,
      examComponents: [
        {
          id: `c${n}`,
          label: `Assessment ${n}`,
          shortCode: `A${n}`,
          componentType: "EXAM",
        },
      ],
    })),
  };
  const context = buildDocumentRenderContext({
    calendar,
    templateKind: "GRADE_SHEET",
    templateId: "TEMPLATE_1",
    gradebookConfig: GRADEBOOK,
  });
  assert.equal(context.periodColumns.length, 6);
  assert.equal(context.groupColumns.length, 2);
  assert.deepEqual(
    context.groupColumns.map((column) => column.periodIds.length),
    [3, 3]
  );
  assert.deepEqual(context.periodSettings, {
    mode: "MULTIPLE",
    assessmentIds: ["c1", "c2", "c3", "c4", "c5", "c6"],
  });
  assert.deepEqual(
    context.periodColumns.map((column) => column.componentIds[0]),
    ["c1", "c2", "c3", "c4", "c5", "c6"]
  );
});

/* ------------------------------------------------------------------ */
/* Structure resolution order: assessment -> stream -> school default */
/* ------------------------------------------------------------------ */
check("structure resolution prefers the assessment override, then the stream, then the school", () => {
  const artsConfig = JSON.stringify({
    version: 2,
    default: [
      { id: "def-cw", shortCode: "CW", label: "Coursework", weightPct: 100, componentType: "CLASSWORK" },
    ],
    tracks: {
      ARTS: [
        { id: "arts-ca", shortCode: "ACA", label: "Arts CA", weightPct: 50, componentType: "CLASSWORK" },
        { id: "arts-ex", shortCode: "AEX", label: "Arts Exam", weightPct: 50, componentType: "EXAM" },
      ],
    },
  });
  const calendar = {
    patternType: "SEMESTER",
    periods: [
      {
        id: "p1",
        periodNumber: 1,
        label: "Semester 1 · Period 1",
        shortCode: "S1P1",
        examComponents: [
          {
            id: "comp-x",
            label: "Custom assessment",
            shortCode: "CX",
            componentType: "EXAM",
            gradebookStructure: JSON.stringify([
              { id: "essay", shortCode: "ESSAY", label: "Essay", weightPct: 100, componentType: "ASSIGNMENT" },
            ]),
            gradebookStructureCustom: true,
          },
        ],
      },
    ],
  };
  const context = buildDocumentRenderContext({
    calendar,
    templateKind: "GRADE_SHEET",
    templateId: "TEMPLATE_1",
    gradebookConfig: artsConfig,
    streams: [null, "ARTS"],
    componentId: "comp-x",
  });
  assert.equal(context.structureFor("ARTS").columns[0].id, "arts-ca");
  assert.equal(context.structureFor(null).columns[0].id, "def-cw");
  assert.equal(context.structureFor(null, "comp-x").source, "assessment");
  assert.equal(context.structureFor(null, "comp-x").columns[0].id, "essay");
  assert.equal(context.structureFor("SCIENCE").columns[0].id, "def-cw");
});

check("role derivation reports unknown columns and never guesses from a code", () => {
  assert.equal(
    deriveGradebookColumnRole({ id: "a", componentType: "EXAM" }).role,
    "EXAM"
  );
  assert.equal(
    deriveGradebookColumnRole({ id: "b", componentType: "QUIZ" }).role,
    "CA"
  );
  const unknown = deriveGradebookColumnRole({ id: "c", label: "Mystery" });
  assert.equal(unknown.role, null);
  assert.equal(unknown.warning?.code, "UNKNOWN_ROLE");
});

/* ------------------------------------------------------------------ */
/* Historical snapshots + shape change warning */
/* ------------------------------------------------------------------ */
check("a historical snapshot wins over a changed live calendar", () => {
  const snapshot = resolveAcademicShape({
    patternType: "SEMESTER",
    periods: [period(1), period(2)],
  });
  const context = buildDocumentRenderContext({
    calendar: {
      patternType: "SEMESTER",
      updatedAt: "2026-06-01T00:00:00.000Z",
      periods: [period(1), period(2), period(3)],
    },
    shapeSnapshot: snapshot,
    gradesEnteredAt: "2026-05-01T00:00:00.000Z",
    templateKind: "GRADE_SHEET",
    templateId: "TEMPLATE_1",
  });
  assert.equal(context.shape.periods.length, 2);
  assert.ok(context.warnings.some((warning) => warning.code === "SHAPE_SNAPSHOT"));
  assert.ok(!context.warnings.some((warning) => warning.code === "SHAPE_CHANGED"));
});

check("without a snapshot, a calendar changed after grades warns SHAPE_CHANGED", () => {
  const context = buildDocumentRenderContext({
    calendar: {
      patternType: "THREE_TERM",
      updatedAt: "2026-06-01T00:00:00.000Z",
      periods: [period(1), period(2), period(3)],
    },
    gradesEnteredAt: "2026-05-01T00:00:00.000Z",
    templateKind: "REPORT_CARD",
    templateId: "INTL_WISTERIA_GREEN",
  });
  assert.ok(context.warnings.some((warning) => warning.code === "SHAPE_CHANGED"));
});

/* ------------------------------------------------------------------ */
/* Cache */
/* ------------------------------------------------------------------ */
check("context cache reuses a result and clears explicitly", () => {
  clearDocumentRenderContextCache();
  const input = {
    shape: threeTerm,
    templateKind: "GRADE_SHEET" as const,
    templateId: "TEMPLATE_1",
    gradebookConfig: GRADEBOOK,
    schoolId: "school-1",
    yearId: "year-1",
  };
  const first = buildDocumentRenderContext(input);
  const second = buildDocumentRenderContext(input);
  assert.equal(first, second, "same object inside the TTL");
  clearDocumentRenderContextCache();
  const third = buildDocumentRenderContext(input);
  assert.notEqual(first, third, "explicit invalidation rebuilds");
});

/* ------------------------------------------------------------------ */
/* Phase 7: gradeSheetPeriodSettings derivation */
/* ------------------------------------------------------------------ */
check("assessment columns derive from the calendar shape", () => {
  assert.deepEqual(deriveGradeSheetPeriodSettings([]), {
    mode: "SINGLE",
    assessmentIds: [],
  });
  assert.deepEqual(
    deriveGradeSheetPeriodSettings([{ id: "c1" }, { id: "c2" }, { id: "c3" }]),
    { mode: "MULTIPLE", assessmentIds: ["c1", "c2", "c3"] }
  );
  const capped = deriveGradeSheetPeriodSettings(
    Array.from({ length: 10 }, (_, index) => ({ id: `c${index}` }))
  );
  assert.equal(capped.assessmentIds.length, 6, "capped at six columns");
});

check("stored ids that no longer resolve are honoured but flagged", () => {
  const shapeComponent = (id: string) => ({
    id,
    periodId: "p1",
    periodIndex: 0,
    groupId: null,
    groupIndex: null,
    label: "Midterm",
    shortCode: "MID",
    componentType: "EXAM",
    maxScore: 100,
    weightPct: 50,
    isGraded: true,
    startDate: null,
    endDate: null,
    deadline: null,
    gradebookStructure: null,
    gradebookStructureCustom: false,
  });
  const components = [shapeComponent("c1")];
  const plan = reconcilePeriodSettings(
    JSON.stringify({ mode: "MULTIPLE", assessmentIds: ["c1", "old-year-id"] }),
    components
  );
  assert.deepEqual(plan.settings.assessmentIds, ["c1", "old-year-id"]);
  assert.deepEqual(plan.staleIds, ["old-year-id"]);
  assert.ok(plan.warnings.some((warning) => warning.code === "STALE_ASSESSMENT_ID"));
});

check("an explicit SINGLE choice is honoured; only an unset setting is derived", () => {
  const components = [
    { id: "c1" },
    { id: "c2" },
  ] as Parameters<typeof reconcilePeriodSettings>[1];
  const unset = reconcilePeriodSettings(null, components);
  assert.deepEqual(unset.settings, { mode: "MULTIPLE", assessmentIds: ["c1", "c2"] });
  const explicitSingle = reconcilePeriodSettings(
    JSON.stringify({ mode: "SINGLE", assessmentIds: [] }),
    components
  );
  assert.equal(explicitSingle.settings.mode, "SINGLE");
  assert.deepEqual(explicitSingle.settings.assessmentIds, []);
});

check("the six-column cap prefers assessments that still exist", () => {
  const calendar = {
    periods: [
      { id: "p1", label: "Period 1", examComponents: [{ id: "c1", label: "One" }] },
      { id: "p2", label: "Period 2", examComponents: [{ id: "c2", label: "Two" }] },
    ],
  };
  const plan = resolveGradeSheetAssessmentPlan({
    settings: {
      mode: "MULTIPLE",
      assessmentIds: ["stale1", "c1", "stale2", "c2", "stale3", "stale4", "stale5"],
    },
    calendar,
    grades: [],
  });
  assert.equal(plan.assessments.length, 6);
  const ids = plan.assessments.map((assessment) => assessment.id);
  assert.ok(ids.includes("c1") && ids.includes("c2"), "real ids survive the cap");
  assert.ok(plan.warnings.some((warning) => warning.code === "ASSESSMENT_CAP"));

  // Bulk generation with an explicit selection prints exactly that selection.
  const explicit = resolveGradeSheetAssessmentPlan({
    settings: { mode: "MULTIPLE", assessmentIds: ["c2"] },
    calendar,
    currentAssessmentId: "c1",
    grades: [],
    includeCurrent: false,
  });
  assert.deepEqual(
    explicit.assessments.map((assessment) => assessment.id),
    ["c2"]
  );
});

/* ------------------------------------------------------------------ */
/* Sentinel test: no dummy data in generated content */
/* ------------------------------------------------------------------ */
check("grade sheets print sentinels and no sample identities", () => {
  const data = assembleGradeSheetData({
    studentName: "ZZ_STUDENT_ZZ",
    examTitle: "ZZ_EXAM_ZZ",
    examDate: "2026-05-01T00:00:00.000Z",
    school: {
      name: "ZZ_SCHOOL_ZZ",
      address: "ZZ_ADDRESS_ZZ",
      gradebookConfig: GRADEBOOK,
    },
    grades: [
      {
        score: 77,
        subject: { name: "ZZ_SUBJECT_ZZ", code: "ZZS" },
        examComponent: {
          shortCode: "FIN",
          componentType: "EXAM",
          label: "ZZ_COMPONENT_ZZ",
        },
      },
    ],
  });
  const text = JSON.stringify(data);
  assert.ok(text.includes("ZZ_STUDENT_ZZ"));
  assert.ok(text.includes("ZZ_SCHOOL_ZZ"));
  assert.ok(text.includes("ZZ_EXAM_ZZ"));
  assert.ok(!/Sample Learner|Current School|Current Examination|PREVIEW-0001|Ada Lovelace|Test Academy/.test(text));
});

check("report cards print sentinels and no sample identities", () => {
  const payload = assembleReportCardPayload({
    templateKey: "INTL_IPREP_PROGRESS_CLASSIC",
    school: { name: "ZZ_SCHOOL_ZZ" },
    student: {
      id: "ZZ_ID_ZZ",
      name: "ZZ_STUDENT_ZZ",
      classLabel: "ZZ_CLASS_ZZ",
      gradeLevelLabel: "ZZ_LEVEL_ZZ",
    },
    grades: [
      {
        id: "g1",
        score: 88,
        subject: { id: "m", name: "ZZ_SUBJECT_ZZ", code: "ZZS" },
        examComponent: { shortCode: "ZZ_COMPONENT_ZZ", label: "ZZ_COMPONENT_ZZ" },
      },
    ],
  });
  const text = JSON.stringify(payload);
  assert.ok(text.includes("ZZ_STUDENT_ZZ"));
  assert.ok(!/Sample Learner|Current School|Ada Lovelace|Test Academy/.test(text));
});

check("missing fields render a dash with a warning, never a plausible fake", () => {
  const data = assembleGradeSheetData({
    studentName: "",
    examTitle: "",
    examDate: "",
    school: null,
    grades: [],
  });
  assert.equal(data.school.name, "—");
  assert.equal(data.term.examName, "—");
  assert.equal(data.student.name, "—");
  assert.match(
    data.term.issueDate,
    /^\d{2} [A-Z][a-z]{2} \d{4}$/,
    "issued date is the real generation date, never a dash or the exam date"
  );
  assert.ok(data.warnings?.some((warning) => warning.code === "MISSING_SCHOOL_NAME"));
  assert.ok(data.warnings?.some((warning) => warning.code === "MISSING_ASSESSMENT_LABEL"));
});

check("the issued date is the document date, never the exam start date", () => {
  const withOverride = assembleGradeSheetData({
    studentName: "Learner",
    examTitle: "Midterm",
    examDate: "2020-01-01T12:00:00.000Z",
    issuedOn: "2026-05-01T12:00:00.000Z",
    school: { name: "Test Academy" },
    grades: [],
  });
  assert.equal(withOverride.term.issueDate, "01 May 2026");
  assert.equal(withOverride.issuedOn, "01 May 2026");

  const withoutOverride = assembleGradeSheetData({
    studentName: "Learner",
    examTitle: "Midterm",
    examDate: "2020-01-01T12:00:00.000Z",
    school: { name: "Test Academy" },
    grades: [],
  });
  assert.notEqual(
    withoutOverride.term.issueDate,
    "01 Jan 2020",
    "the exam start date is never printed as the issue date"
  );
});

check("a subject with no marks stays blank: no zero average, no invented remark", () => {
  const data = assembleGradeSheetData({
    studentName: "ZZ_STUDENT_ZZ",
    examTitle: "ZZ_EXAM_ZZ",
    examDate: "2026-05-01T00:00:00.000Z",
    school: { name: "ZZ_SCHOOL_ZZ" },
    grades: [
      {
        score: null,
        subject: { name: "ZZ_SUBJECT_ZZ", code: "ZZS" },
      },
    ],
    gradeLegends: [
      {
        category: "CLASS",
        scales: [{ minScore: 0, maxScore: 100, gradeLetter: "F", remark: "Failing" }],
      },
    ],
  });
  assert.equal(data.subjects[0].total, null);
  assert.equal(data.subjects[0].remark, null, "no failing remark for a missing total");
  assert.equal(data.summary.average, null, "missing totals never average as zero");
  assert.equal(data.summary.maxTotal, 0);
});

check("a report-card period column averages its component marks", () => {
  const shape = resolveAcademicShape({
    patternType: "SEMESTER",
    periods: [
      { id: "p1", number: 1, label: "Period 1" },
      { id: "p2", number: 2, label: "Period 2" },
    ],
  });
  const payload = assembleReportCardPayload({
    templateKey: "INTL_IPREP_PROGRESS_CLASSIC",
    school: { name: "IPREP" },
    student: { id: "s1", name: "Learner", classLabel: "10", gradeLevelLabel: "10" },
    shape,
    calendar: {
      patternType: "SEMESTER",
      periods: [
        {
          id: "p1",
          label: "Period 1",
          examComponents: [
            { id: "c1", label: "CA" },
            { id: "c2", label: "Exam" },
          ],
        },
        { id: "p2", label: "Period 2", examComponents: [{ id: "c3", label: "CA" }] },
      ],
    },
    grades: [
      { id: "g1", score: 80, subject: { id: "m", name: "Math", code: "MTH" }, examComponent: { id: "c1" } },
      { id: "g2", score: 90, subject: { id: "m", name: "Math", code: "MTH" }, examComponent: { id: "c2" } },
      { id: "g3", score: 70, subject: { id: "m", name: "Math", code: "MTH" }, examComponent: { id: "c3" } },
    ],
  });
  assert.equal(payload.subjects[0].cells.SEM1_P1.score, 85, "mean of 80 and 90");
  assert.equal(payload.subjects[0].cells.SEM2_P2.score, 70);
});

check("stream structures are ignored when stream enforcement is off", () => {
  const artsConfig = JSON.stringify({
    version: 2,
    default: [{ id: "def-cw", shortCode: "CW", label: "Coursework", weightPct: 100, componentType: "CLASSWORK" }],
    tracks: {
      ARTS: [{ id: "arts-ca", shortCode: "ACA", label: "Arts CA", weightPct: 100, componentType: "CLASSWORK" }],
    },
  });
  const context = buildDocumentRenderContext({
    shape: threeTerm,
    templateKind: "GRADE_SHEET",
    templateId: "TEMPLATE_1",
    gradebookConfig: artsConfig,
    streams: [null, "ARTS"],
    streamEnforcement: false,
  });
  assert.equal(context.structureFor("ARTS").columns[0].id, "def-cw");
});

check("duplicate calendar component ids are reported", () => {
  const context = buildDocumentRenderContext({
    calendar: {
      patternType: "SEMESTER",
      periods: [
        { id: "p1", periodNumber: 1, label: "P1", examComponents: [{ id: "dup", label: "A" }] },
        { id: "p2", periodNumber: 2, label: "P2", examComponents: [{ id: "dup", label: "B" }] },
      ],
    },
    templateKind: "GRADE_SHEET",
    templateId: "TEMPLATE_1",
    gradebookConfig: GRADEBOOK,
  });
  assert.ok(context.warnings.some((warning) => warning.code === "DUPLICATE_COMPONENT_ID"));
});

/* ------------------------------------------------------------------ */
/* Import guard: generation entry points never import preview fixtures */
/* ------------------------------------------------------------------ */
check("generation entry points do not import sample or preview data", () => {
  const root = path.resolve(import.meta.dirname, "..");
  const read = (relative: string) => fs.readFileSync(path.join(root, relative), "utf8");
  const generationEntries = [
    "src/features/student-documents/DocumentCenter.tsx",
    "src/features/student-documents/lib/renderDocument.tsx",
    "src/pages/School/GradeSheet.tsx",
    "src/pages/School/ReportCard.tsx",
  ];
  for (const file of generationEntries) {
    const source = read(file);
    assert.ok(
      !/sampleData|sampleGradeSheetData|TemplatePreviewRenderer|SAMPLE_TRANSCRIPT_RECORDS/.test(source),
      `${file} must not import sample/preview data`
    );
  }
});

check("template code has no hard-coded semester column constants", () => {
  const root = path.resolve(import.meta.dirname, "..");
  const matrix = fs.readFileSync(
    path.join(root, "src/features/report-cards/components/pages/GradesMatrixPage.tsx"),
    "utf8"
  );
  assert.ok(!/SEM1_COLS|SEM2_COLS/.test(matrix));
  const assemble = fs.readFileSync(
    path.join(root, "src/features/gradesheets/assembleGradeSheet.ts"),
    "utf8"
  );
  assert.ok(!/scores\["CA"\] \?\? scores\["CW"\]/.test(assemble));
});

/* ------------------------------------------------------------------ */
/* Bulk generation: one failure never discards the rest */
/* ------------------------------------------------------------------ */
check("one incomplete student is FAILED while the rest still generate", () => {
  const rows = [
    {
      studentId: "s1",
      studentName: "One",
      gradeSheet: "Merged PDF",
      status: resolveStudentRowStatus({ studentErrors: [], gradeSheet: "Merged PDF" }),
    },
    {
      studentId: "s2",
      studentName: "Two",
      error: "Grade Sheet: no grades for this exam",
      status: resolveStudentRowStatus({
        studentErrors: ["Grade Sheet: no grades for this exam"],
      }),
    },
    {
      studentId: "s3",
      studentName: "Three",
      reportCard: "Merged PDF",
      error: "Report Card: one page failed",
      status: resolveStudentRowStatus({
        studentErrors: ["Report Card: one page failed"],
        reportCard: "Merged PDF",
      }),
    },
  ];
  assert.equal(rows[0].status, "OK");
  assert.equal(rows[1].status, "FAILED");
  assert.equal(rows[2].status, "PARTIAL");
  const csv = buildBundleManifest(rows);
  const lines = csv.split("\r\n");
  assert.equal(lines.length, 4, "header + every attempted student");
  assert.ok(lines.some((line) => line.includes("s1")));
  assert.ok(lines.some((line) => line.includes("s2") && line.includes("FAILED")));
  assert.ok(lines.some((line) => line.includes("s3") && line.includes("PARTIAL")));
});

/* ------------------------------------------------------------------ */
/* Phase 8: rollout flags per template family */
/* ------------------------------------------------------------------ */
check("template family flags default on and can gate one family", () => {
  assert.equal(templateFamilyFor("GRADE_SHEET", "TEMPLATE_1"), "GRADE_SHEET");
  assert.equal(templateFamilyFor("REPORT_CARD", "LR_IPREP_SEMESTER_BOOKLET"), "REPORT_CARD_IPREP");
  assert.equal(templateFamilyFor("REPORT_CARD", "INTL_WISTERIA_GREEN"), "REPORT_CARD_INTERNATIONAL");

  const on = buildDocumentRenderContext(
    {
      shape: threeTerm,
      templateKind: "REPORT_CARD",
      templateId: "INTL_WISTERIA_GREEN",
    },
    { useCache: false }
  );
  assert.equal(on.templateFamily, "REPORT_CARD_INTERNATIONAL");
  assert.equal(on.familyEnabled, true);

  const off = buildDocumentRenderContext(
    {
      shape: threeTerm,
      templateKind: "REPORT_CARD",
      templateId: "INTL_WISTERIA_GREEN",
      flags: { REPORT_CARD_INTERNATIONAL: false },
    },
    { useCache: false }
  );
  assert.equal(off.familyEnabled, false);
  assert.ok(
    off.warnings.some((warning) => warning.code === "TEMPLATE_FAMILY_DISABLED")
  );
});

/* ------------------------------------------------------------------ */
/* Preview falls back to the documented sample shape only when needed */
/* ------------------------------------------------------------------ */
check("preview shape falls back to 2 semesters x 3 periods without a school", () => {
  const sample = sampleAcademicShape("SEMESTER");
  assert.equal(sample.periods.length, 6);
  assert.equal(sample.groups.length, 2);
  assert.deepEqual(sample.groups.map((group) => group.periodIds.length), [3, 3]);
  assert.equal(sampleAcademicShape("TERM").groups.length, 3);
  assert.equal(sampleAcademicShape("CUSTOM").groups.length, 5);
});

check("the preview switcher re-interprets real periods without inventing them", () => {
  const asTerm = shapeForPreview(semester6, "TERM");
  assert.equal(asTerm.periods.length, 6, "same real periods");
  assert.equal(asTerm.groups.length, 6, "one term group per period");
  const asCustom = shapeForPreview(semester6, "CUSTOM");
  assert.equal(asCustom.groups.length, 6);
});

console.log(`\n=====================================`);
console.log(`document-render-context: ${passed} passed, 0 failed`);
console.log(`=====================================`);
