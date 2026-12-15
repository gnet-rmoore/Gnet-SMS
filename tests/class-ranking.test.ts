/**
 * Class ranking core.
 * Run: npx tsx tests/class-ranking.test.ts
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  classRankLabel,
  computeClassRanking,
  normalizeRankAverage,
} from "../src/features/gradesheets/classRanking.ts";
import { assembleGradeSheetData } from "../src/features/gradesheets/assembleGradeSheet.ts";
import { buildRosterGradeSheets } from "../src/features/gradesheets/documentSheet.ts";
import { prepareSheet } from "../src/features/gradesheets/templateHelpers.ts";

let passed = 0;
function check(label: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`PASSED: ${label}`);
}

const entry = (studentId: string, average: number | null, name?: string) => ({
  studentId,
  average,
  name,
});

check("ranks by average, highest first", () => {
  const ranking = computeClassRanking([
    entry("a", 72),
    entry("b", 91),
    entry("c", 84),
  ]);
  assert.equal(ranking.size, 3);
  assert.deepEqual(
    ranking.ranked.map((row) => [row.studentId, row.rank]),
    [
      ["b", 1],
      ["c", 2],
      ["a", 3],
    ]
  );
  assert.equal(ranking.byStudent.get("a")?.rank, 3);
});

check("competition ties: 1, 2, 2, 4", () => {
  const ranking = computeClassRanking([
    entry("a", 90),
    entry("b", 85),
    entry("c", 85),
    entry("d", 80),
  ]);
  assert.deepEqual(
    ranking.ranked.map((row) => row.rank),
    [1, 2, 2, 4]
  );
  assert.equal(ranking.byStudent.get("b")?.tiedWith, 2);
  assert.equal(ranking.byStudent.get("a")?.tiedWith, 1);
});

check("dense ties: 1, 2, 2, 3", () => {
  const ranking = computeClassRanking(
    [entry("a", 90), entry("b", 85), entry("c", 85), entry("d", 80)],
    { tieMode: "dense" }
  );
  assert.deepEqual(
    ranking.ranked.map((row) => row.rank),
    [1, 2, 2, 3]
  );
});

check("compares at the displayed precision", () => {
  // Both display as 90.0, so they must share a rank.
  assert.equal(normalizeRankAverage(89.95), 90);
  assert.equal(normalizeRankAverage(89.96), 90);
  const ranking = computeClassRanking([entry("a", 89.95), entry("b", 89.96)]);
  assert.equal(ranking.byStudent.get("a")?.rank, 1);
  assert.equal(ranking.byStudent.get("b")?.rank, 1);
  // 89.94 still displays 89.9 and ranks below.
  const split = computeClassRanking([entry("a", 89.94), entry("b", 89.96)]);
  assert.equal(split.byStudent.get("a")?.rank, 2);
  assert.equal(split.byStudent.get("b")?.rank, 1);
});

check("missing and invalid averages are excluded, never ranked as zero", () => {
  const ranking = computeClassRanking([
    entry("a", null),
    entry("b", Number.NaN),
    entry("c", Number.POSITIVE_INFINITY),
    entry("d", 50),
  ]);
  assert.equal(ranking.size, 1);
  assert.equal(ranking.excluded, 3);
  assert.equal(ranking.ranked[0].studentId, "d");
  assert.equal(ranking.byStudent.get("a"), undefined);
});

check("duplicate student ids collapse to the best average", () => {
  const ranking = computeClassRanking([
    entry("a", 60),
    entry("a", 88),
    entry("b", 70),
  ]);
  assert.equal(ranking.size, 2);
  assert.equal(ranking.byStudent.get("a")?.average, 88);
  assert.equal(ranking.byStudent.get("a")?.rank, 1);
});

check("tie order is deterministic by name then id", () => {
  const ranking = computeClassRanking([
    entry("z", 80, "Zoe"),
    entry("a", 80, "Amos"),
    entry("m", 80, "Amos"),
  ]);
  assert.deepEqual(
    ranking.ranked.map((row) => row.studentId),
    ["a", "m", "z"]
  );
});

check("an empty or all-missing class has no rank", () => {
  assert.equal(computeClassRanking([]).size, 0);
  const missing = computeClassRanking([entry("a", null)]);
  assert.equal(missing.size, 0);
  assert.equal(missing.byStudent.size, 0);
});

check("rank labels are stable", () => {
  assert.equal(classRankLabel({ rank: 3, size: 40 }), "3 of 40");
  assert.equal(classRankLabel({ rank: 2, size: null }), "2");
  assert.equal(classRankLabel({ rank: null, size: 40 }), null);
  assert.equal(classRankLabel(null), null);
});

check("a large class stays correct at the boundaries", () => {
  const entries = Array.from({ length: 500 }, (_, index) =>
    entry(`s${index}`, index % 7 === 0 ? 100 : 100 - index / 10)
  );
  const ranking = computeClassRanking(entries);
  assert.equal(ranking.size, 500);
  assert.equal(ranking.ranked[0].rank, 1);
  // The top group is every 100-scoring student, tied at rank 1.
  const topGroup = ranking.ranked.filter((row) => row.average === 100);
  assert.ok(topGroup.every((row) => row.rank === 1));
  assert.equal(ranking.byStudent.get("s0")?.tiedWith, topGroup.length);
});

check("the sheet parses '3 of 40' into rank, size and label", () => {
  const data = assembleGradeSheetData({
    studentName: "Learner",
    examTitle: "Midterm",
    examDate: "2026-03-01T00:00:00.000Z",
    school: { name: "Test Academy" },
    grades: [],
    classPosition: "3 of 40",
  });
  assert.equal(data.summary.rank, 3);
  assert.equal(data.summary.classSize, 40);
  assert.equal(data.summary.rankLabel, "3 of 40");
  const prepared = prepareSheet(data);
  assert.ok(
    prepared.kpis.some((kpi) => kpi.key === "position" && kpi.value === "3 of 40"),
    "templates receive the position KPI"
  );
});

check("roster ranking matches each printed sheet average", () => {
  const grade = (score: number) => ({
    id: `g-${score}`,
    score,
    subject: { id: "m", name: "Mathematics", code: "MTH" },
    examComponentId: "c1",
    examId: "exam-1",
    examComponent: { id: "c1", shortCode: "CW", label: "Class Work" },
    classroom: { id: "room-1", name: "Grade 10 A" },
  });
  const roster = [
    { id: "a", name: "Ada", grades: [grade(90)] },
    { id: "b", name: "Ben", grades: [grade(80)] },
    { id: "c", name: "Cara", grades: [grade(80)] },
    { id: "d", name: "Dan", grades: [] },
  ];
  const { ranking, sheets } = buildRosterGradeSheets({
    roster,
    examId: "exam-1",
    exam: {
      id: "exam-1",
      title: "Midterm",
      startDate: "2026-03-01T00:00:00.000Z",
      examComponent: { label: "Midterm" },
    },
    school: {
      name: "Test Academy",
      gradebookConfig: JSON.stringify([
        { id: "cw", shortCode: "CW", label: "Class Work", weightPct: 100, componentType: "CLASSWORK" },
      ]),
    },
    legends: null,
  });
  assert.equal(ranking.size, 3, "ungraded learner is excluded");
  assert.equal(ranking.byStudent.get("a")?.rank, 1);
  assert.equal(ranking.byStudent.get("b")?.rank, 2);
  assert.equal(ranking.byStudent.get("c")?.rank, 2);
  assert.equal(sheets.has("d"), false);
  for (const studentId of ["a", "b", "c"]) {
    const sheet = sheets.get(studentId)!;
    const rank = ranking.byStudent.get(studentId)!;
    assert.equal(sheet.data.summary.average, rank.average, "rank uses the printed average");
    assert.equal(sheet.data.summary.rank, rank.rank);
    assert.equal(sheet.data.summary.classSize, 3);
    assert.equal(sheet.data.summary.rankLabel, `${rank.rank} of 3`);
  }
});

check("every grade sheet template surfaces the class rank", () => {
  const root = path.resolve(import.meta.dirname, "..");
  const templates = [
    "LedgerReport.tsx",
    "MasteryBarsReport.tsx",
    "HeritageHonoursReport.tsx",
    "ModernTranscriptReport.tsx",
    "ExaminationRegisterReport.tsx",
    "AcademicSummaryGradeSheet.tsx",
  ];
  for (const file of templates) {
    const source = fs.readFileSync(
      path.join(root, "src/features/gradesheets/components", file),
      "utf8"
    );
    assert.ok(
      /summary\.rank|rankLabel|p\.kpis|classPosition|<Kpis/.test(source),
      `${file} renders the class rank`
    );
  }
});

check("every selected assessment prints as its own column", () => {
  const grades = ["c1", "c2", "c3"].map((componentId, index) => ({
    id: `g${index}`,
    score: 70 + index * 5,
    subject: { id: "m", name: "Mathematics", code: "MTH" },
    examComponentId: componentId,
    examId: "exam-1",
    examComponent: {
      id: componentId,
      shortCode: `A${index + 1}`,
      label: `Assessment ${index + 1}`,
    },
    classroom: { id: "room-1", name: "Grade 10 A" },
  }));
  const base = {
    roster: [{ id: "a", name: "Ada", grades }],
    examId: "exam-1",
    exam: { id: "exam-1", title: "Midterm" },
    school: {
      name: "Test Academy",
      gradebookConfig: JSON.stringify([
        { id: "cw", shortCode: "CW", label: "Class Work", weightPct: 100, componentType: "CLASSWORK" },
      ]),
    },
  };
  const all = buildRosterGradeSheets({
    ...base,
    periodSettings: { mode: "MULTIPLE", assessmentIds: ["c1", "c2", "c3"] },
  });
  assert.deepEqual(
    all.sheets.get("a")!.data.assessments?.map((assessment) => assessment.id),
    ["c1", "c2", "c3"],
    "three selected periods -> three columns"
  );
  const subset = buildRosterGradeSheets({
    ...base,
    periodSettings: { mode: "MULTIPLE", assessmentIds: ["c1", "c3"] },
  });
  assert.deepEqual(
    subset.sheets.get("a")!.data.assessments?.map((assessment) => assessment.id),
    ["c1", "c3"],
    "deselected periods do not print"
  );
});

console.log(`\n=====================================`);
console.log(`class-ranking: ${passed} passed, 0 failed`);
console.log(`=====================================`);
