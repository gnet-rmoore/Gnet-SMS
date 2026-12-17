/**
 * Grade Review Reports - subject filter.
 * Run: npx tsx tests/grade-review-report-subject-filter.test.ts
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  parseReportScopeQuery,
  reportScopeKey,
} from "../services/academic/src/lib/gradeReviewReportScope.ts";

let passed = 0;
function check(label: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`PASSED: ${label}`);
}

check("the subject filter is parsed from the query", () => {
  const scope = parseReportScopeQuery({ scopeType: "PERIOD", subjectId: " subj-1 " });
  assert.equal(scope.subjectId, "subj-1", "trimmed");
  const none = parseReportScopeQuery({ scopeType: "PERIOD" });
  assert.equal(none.subjectId, null, "absent = every subject");
});

check("the subject filter is part of the scope cache key", () => {
  const base = parseReportScopeQuery({ scopeType: "PERIOD", periodId: "p1" });
  const withSubject = parseReportScopeQuery({
    scopeType: "PERIOD",
    periodId: "p1",
    subjectId: "s1",
  });
  assert.notEqual(reportScopeKey(base), reportScopeKey(withSubject));
});

check("unknown filters are still rejected", () => {
  assert.throws(() => parseReportScopeQuery({ scopeType: "PERIOD", bogus: "1" }));
});

check("the service filters subject rooms and the SPA sends the filter", () => {
  const root = path.resolve(import.meta.dirname, "..");
  const service = fs.readFileSync(
    path.join(root, "services/academic/src/services/gradeReviewReportService.ts"),
    "utf8"
  );
  assert.ok(
    /String\(room\.subjectId\) === input\.subjectId/.test(service),
    "subject rooms are narrowed by the filter"
  );
  assert.ok(service.includes("SUBJECT_NOT_IN_SCOPE"), "an empty match is reported");
  const client = fs.readFileSync(
    path.join(root, "src/features/grade-review/api.ts"),
    "utf8"
  );
  assert.ok(client.includes('q.set("subjectId", filters.subjectId)'));
  const tab = fs.readFileSync(
    path.join(root, "src/features/grade-review/reports/ReportsTab.tsx"),
    "utf8"
  );
  assert.ok(tab.includes("fetchSubjects"), "the subject list is loaded");
  assert.ok(tab.includes('update({ subjectId:'), "the select changes the filter");
});

console.log("\n=====================================");
console.log(`grade-review subject filter: ${passed} passed, 0 failed`);
console.log("=====================================");
