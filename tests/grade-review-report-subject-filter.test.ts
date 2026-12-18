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
import { rankGroups } from "../services/academic/src/lib/gradeReviewReportMath.ts";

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

check("a single-subject learner can rank when the report is subject-scoped", () => {
  const rows = [
    { id: "a", overallAverage: 91, subjectsGraded: 1 },
    { id: "b", overallAverage: 78, subjectsGraded: 1 },
  ];
  assert.equal(
    rankGroups(rows, () => "ALL", { minSubjects: 3 }).get("ALL")?.length ?? 0,
    0,
    "the 3-subject rule empties the best-student list"
  );
  assert.deepEqual(
    rankGroups(rows, () => "ALL", { minSubjects: 1 }).get("ALL")?.map((row) => row.id),
    ["a", "b"],
    "one subject is enough for a subject report"
  );
});

check("qualifications, rosters and promotion follow the subject report", () => {
  const root = path.resolve(import.meta.dirname, "..");
  const service = fs.readFileSync(
    path.join(root, "services/academic/src/services/gradeReviewReportService.ts"),
    "utf8"
  );
  assert.ok(/minSubjects: context\.minSubjects/.test(service), "performers use the scaled minimum");
  assert.ok(service.includes("subjectsGraded >= context.minSubjects"), "honor roll uses it");
  assert.ok(service.includes("context.reportRosterIds.size"), "pass/fail roster is scoped");
  assert.ok(
    /for \(const id of context\.reportRosterIds\)/.test(service),
    "breakdown rosters are scoped"
  );
  assert.ok(
    /!input\.subjectId \|\| scopedRoomIds\.has\(entry\.classId\)/.test(service),
    "raw entries follow the subject filter"
  );
  assert.ok(
    /!input\.subjectId \|\| scopedRoomIds\.has\(batch\.classId\)/.test(service),
    "submission batches follow the subject filter"
  );
  assert.ok(
    service.includes("classMemberIds.has(dimension.studentId)"),
    "the class roster includes the learners of the class's rooms"
  );
  assert.ok(
    service.includes("if (context.subjectScoped) return [];"),
    "a promotion is never recommended from one subject"
  );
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
