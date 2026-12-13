/**
 * Academic Shape - grouping matrix + service/SPA parity.
 * Run: npx tsx tests/academic-shape.test.ts
 */
import assert from "node:assert/strict";
import {
  normalizePatternKind,
  resolveAcademicShape,
  shapeSummary,
} from "../services/academic/src/lib/academicShape.ts";
import {
  normalizePatternKind as normalizeSpa,
  resolveAcademicShape as resolveSpa,
  shapeSummary as summarySpa,
} from "../src/features/academics-shared/calendar/academicShape.ts";

let passed = 0;
function check(label: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`PASSED: ${label}`);
}

const period = (
  n: number,
  over: Partial<{ startDate: string; endDate: string; weightPct: number; orderIndex: number }> = {}
) => ({
  id: `p${n}`,
  number: n,
  label: `Period ${n}`,
  weightPct: 100 / 6,
  ...over,
});

check("semester is normalized from the raw pattern type", () => {
  assert.equal(normalizePatternKind("SEMESTER"), "SEMESTER");
  assert.equal(normalizePatternKind("two_semester"), "SEMESTER");
  assert.equal(normalizePatternKind("THREE_TERM"), "TERM");
  assert.equal(normalizePatternKind("TWO_TERM"), "TERM");
  assert.equal(normalizePatternKind("QUARTERLY"), "CUSTOM");
  assert.equal(normalizePatternKind(null), "CUSTOM");
});

check("term patterns get one group per period", () => {
  const shape = resolveAcademicShape({ patternType: "THREE_TERM", periods: [period(1), period(2), period(3)] });
  assert.equal(shape.kind, "TERM");
  assert.equal(shape.groups.length, 3);
  assert.deepEqual(shape.groups.map((g) => g.periodIds), [["p1"], ["p2"], ["p3"]]);
});

check("custom patterns keep every configured period as its own group", () => {
  const shape = resolveAcademicShape({
    patternType: "ROLLING_8_WEEK",
    periods: [period(1), period(2), period(3), period(4), period(5)],
  });
  assert.equal(shape.kind, "CUSTOM");
  assert.equal(shape.groups.length, 5);
  assert.equal(shape.groups[0].kind, "PERIOD");
});

check("six semester periods split at the biggest date gap (3/3)", () => {
  const shape = resolveAcademicShape({
    patternType: "SEMESTER",
    periods: [
      period(1, { startDate: "2026-09-01", endDate: "2026-10-01" }),
      period(2, { startDate: "2026-10-05", endDate: "2026-11-05" }),
      period(3, { startDate: "2026-11-10", endDate: "2026-12-10" }),
      period(4, { startDate: "2027-02-01", endDate: "2027-03-01" }),
      period(5, { startDate: "2027-03-05", endDate: "2027-04-05" }),
      period(6, { startDate: "2027-04-10", endDate: "2027-05-10" }),
    ],
  });
  assert.equal(shape.groups.length, 2);
  assert.deepEqual(shape.groups[0].periodIds, ["p1", "p2", "p3"]);
  assert.deepEqual(shape.groups[1].periodIds, ["p4", "p5", "p6"]);
});

check("explicit semester sizes win over dates", () => {
  const shape = resolveAcademicShape(
    {
      patternType: "SEMESTER",
      periods: [period(1), period(2), period(3), period(4)],
    },
    { semesterSizes: [1, 3] }
  );
  assert.deepEqual(shape.groups.map((g) => g.periodIds.length), [1, 3]);
});

check("semester without dates splits evenly", () => {
  const shape = resolveAcademicShape({
    patternType: "SEMESTER",
    periods: [period(1), period(2), period(3), period(4), period(5)],
  });
  assert.deepEqual(shape.groups.map((g) => g.periodIds.length), [3, 2]);
});

check("a bad explicit size falls back with a warning", () => {
  const shape = resolveAcademicShape(
    { patternType: "SEMESTER", periods: [period(1), period(2), period(3)] },
    { semesterSizes: [1, 1] }
  );
  assert.ok(shape.warnings.some((w) => w.code === "SEMESTER_SIZES_MISMATCH"));
  assert.deepEqual(shape.groups.map((g) => g.periodIds.length), [2, 1]);
});

check("display order wins and a mismatch is reported", () => {
  const shape = resolveAcademicShape({
    patternType: "TWO_TERM",
    periods: [
      { id: "b", number: 2, orderIndex: 0, label: "Second" },
      { id: "a", number: 1, orderIndex: 1, label: "First" },
    ],
  });
  assert.deepEqual(shape.periods.map((p) => p.id), ["b", "a"]);
  assert.ok(shape.warnings.some((w) => w.code === "PERIOD_ORDER_MISMATCH"));
});

check("weights that do not total 100 are reported, never renormalized", () => {
  const shape = resolveAcademicShape({
    patternType: "TWO_TERM",
    periods: [period(1, { weightPct: 40 }), period(2, { weightPct: 40 })],
  });
  assert.ok(shape.warnings.some((w) => w.code === "PERIOD_WEIGHTS_NOT_100"));
  assert.equal(shape.periods[0].weightPct, 40);
});

check("an empty calendar warns instead of inventing groups", () => {
  const shape = resolveAcademicShape({ patternType: "SEMESTER", periods: [] });
  assert.equal(shape.groups.length, 0);
  assert.ok(shape.warnings.some((w) => w.code === "NO_PERIODS"));
});

check("shape summary is stable", () => {
  const shape = resolveAcademicShape({ patternType: "THREE_TERM", periods: [period(1), period(2), period(3)] });
  assert.deepEqual(shapeSummary(shape), {
    kind: "TERM",
    groupCount: 3,
    periodCount: 3,
    groupLabels: ["Period 1", "Period 2", "Period 3"],
  });
});

check("SPA mirror matches the service for the whole matrix", () => {
  const cases: Array<{ input: any; opts?: any }> = [
    { input: { patternType: "SEMESTER", periods: [period(1), period(2), period(3), period(4), period(5), period(6)] } },
    { input: { patternType: "SEMESTER", periods: [period(1), period(2), period(3)] }, opts: { semesterSizes: [1, 2] } },
    { input: { patternType: "TWO_TERM", periods: [period(1), period(2)] } },
    { input: { patternType: "THREE_TERM", periods: [period(1), period(2), period(3)] } },
    { input: { patternType: "CUSTOM_PLAN", periods: [period(1), period(2)] } },
    { input: { patternType: "SEMESTER", periods: [] } },
    { input: { patternType: "SEMESTER", periods: [period(1, { weightPct: 10 }), period(2, { weightPct: 10 })] } },
  ];
  for (const { input, opts } of cases) {
    assert.deepEqual(resolveSpa(input, opts), resolveAcademicShape(input, opts));
  }
  assert.equal(normalizeSpa("THREE_TERM"), normalizePatternKind("THREE_TERM"));
  assert.deepEqual(
    summarySpa(resolveSpa({ patternType: "THREE_TERM", periods: [period(1)] })),
    shapeSummary(resolveAcademicShape({ patternType: "THREE_TERM", periods: [period(1)] }))
  );
});

console.log(`\n=====================================`);
console.log(`academic-shape: ${passed} passed, 0 failed`);
console.log(`=====================================`);
