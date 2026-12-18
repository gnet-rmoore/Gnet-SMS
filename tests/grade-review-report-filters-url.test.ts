/**
 * Grade Review Reports - URL filter state and saved views.
 * Run: npx tsx tests/grade-review-report-filters-url.test.ts
 */
import assert from "node:assert/strict";
import {
  activeReportFilterChips,
  clearReportFilter,
  DEFAULT_REPORT_FILTERS,
  parseReportFilters,
  resetReportFilters,
  writeReportFilters,
} from "../src/features/grade-review/reports/lib/reportFiltersUrl.ts";
import {
  parseSavedViews,
  removeSavedView,
  sameReportFilters,
  serializeSavedViews,
  upsertSavedView,
} from "../src/features/grade-review/reports/lib/savedReportViews.ts";

let passed = 0;
function check(label: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`PASSED: ${label}`);
}

check("empty query means the documented defaults", () => {
  const filters = parseReportFilters(new URLSearchParams());
  assert.equal(filters.scopeType, "PERIOD");
  assert.equal(filters.statusMode, "PROVISIONAL");
  assert.equal(filters.topN, 10);
  assert.equal(filters.page, 1);
  assert.equal(filters.pageSize, 25);
  assert.equal(filters.subjectId, null);
});

check("filters round-trip through the URL", () => {
  const filters = {
    ...DEFAULT_REPORT_FILTERS,
    scopeType: "COMPONENT" as const,
    periodId: "p1",
    examComponentId: "c1",
    classId: "k1",
    gradeLevelId: "g1",
    divisionId: "d1",
    subjectId: "s1",
    teacherId: "t1",
    minSubjects: 5,
    attendanceMin: 90,
    stream: "ARTS" as const,
    gender: "FEMALE" as const,
    statusMode: "OFFICIAL" as const,
    auditFilter: "ZERO_ONLY",
    includeInactive: true,
    topN: 20,
    page: 3,
    pageSize: 50,
  };
  const params = writeReportFilters(new URLSearchParams(), filters);
  const parsed = parseReportFilters(params);
  for (const [key, value] of Object.entries(filters)) {
    assert.deepEqual((parsed as Record<string, unknown>)[key], value, key);
  }
});

check("writing keeps unrelated query parameters", () => {
  const params = writeReportFilters(new URLSearchParams("tab=reports"), {
    ...DEFAULT_REPORT_FILTERS,
    subjectId: "s1",
  });
  assert.equal(params.get("tab"), "reports");
  assert.equal(params.get("subjectId"), "s1");
  // Removing the filter removes the key.
  const cleared = writeReportFilters(params, { ...DEFAULT_REPORT_FILTERS });
  assert.equal(cleared.get("subjectId"), null);
  assert.equal(cleared.get("tab"), "reports");
});

check("invalid enum values are sanitized, numbers clamped", () => {
  const filters = parseReportFilters(
    new URLSearchParams(
      "scopeType=BOGUS&stream=bogus&gender=x&statusMode=weird&topN=999&page=0&pageSize=9999"
    )
  );
  assert.equal(filters.scopeType, "PERIOD");
  assert.equal(filters.stream, null);
  assert.equal(filters.gender, null);
  assert.equal(filters.statusMode, "PROVISIONAL");
  assert.equal(filters.topN, 50);
  assert.equal(filters.page, 1);
  assert.equal(filters.pageSize, 100);
  // Case does not matter for known values.
  assert.equal(parseReportFilters(new URLSearchParams("stream=arts")).stream, "ARTS");
});

check("a zero attendance minimum survives the round-trip", () => {
  const params = writeReportFilters(new URLSearchParams(), {
    ...DEFAULT_REPORT_FILTERS,
    attendanceMin: 0,
  });
  assert.equal(params.get("attendanceMin"), "0", "zero is a value, not 'empty'");
  assert.equal(parseReportFilters(params).attendanceMin, 0);
});

check("chips list every non-default filter and nothing else", () => {
  assert.equal(activeReportFilterChips(DEFAULT_REPORT_FILTERS).length, 0);
  const chips = activeReportFilterChips({
    ...DEFAULT_REPORT_FILTERS,
    subjectId: "s1",
    statusMode: "OFFICIAL",
  });
  assert.deepEqual(
    chips.map((chip) => chip.key),
    ["subjectId", "statusMode"]
  );
});

check("clearing one filter keeps the rest (and resets paging)", () => {
  const filters = {
    ...DEFAULT_REPORT_FILTERS,
    subjectId: "s1",
    classId: "k1",
    page: 4,
  };
  const cleared = clearReportFilter(filters, "subjectId");
  assert.equal(cleared.subjectId, null);
  assert.equal(cleared.classId, "k1");
  assert.equal(cleared.page, 1);
  assert.equal(resetReportFilters().subjectId, null);
});

check("saved views: tolerant parse, upsert, remove", () => {
  assert.deepEqual(parseSavedViews(null), []);
  assert.deepEqual(parseSavedViews("not json"), []);
  assert.deepEqual(parseSavedViews('{"nope":1}'), []);
  const views = parseSavedViews(
    serializeSavedViews([
      { id: "v1", name: "Math official", filters: { ...DEFAULT_REPORT_FILTERS, subjectId: "s1" } },
    ])
  );
  assert.equal(views.length, 1);
  const added = upsertSavedView(views, {
    id: "v2",
    name: "Arts",
    filters: { ...DEFAULT_REPORT_FILTERS, stream: "ARTS" },
  });
  assert.equal(added.length, 2);
  const replaced = upsertSavedView(added, {
    id: "v1",
    name: "Math provisional",
    filters: DEFAULT_REPORT_FILTERS,
  });
  assert.equal(replaced.length, 2);
  assert.equal(replaced[0].name, "Math provisional");
  assert.equal(removeSavedView(replaced, "v2").length, 1);
});

check("saved view comparison ignores paging", () => {
  assert.ok(
    sameReportFilters(
      { ...DEFAULT_REPORT_FILTERS, page: 3 },
      { ...DEFAULT_REPORT_FILTERS, page: 9 }
    )
  );
  assert.ok(!sameReportFilters(DEFAULT_REPORT_FILTERS, { ...DEFAULT_REPORT_FILTERS, subjectId: "s" }));
});

console.log("\n=====================================");
console.log(`report filters URL: ${passed} passed, 0 failed`);
console.log("=====================================");
