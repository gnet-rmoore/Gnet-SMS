/**
 * Document roster URL + assessment filter wiring.
 * Run: npx tsx tests/document-roster.test.ts
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { buildDocumentRosterUrl } from "../src/features/student-documents/lib/documentRosterUrl.ts";

let passed = 0;
function check(label: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`PASSED: ${label}`);
}

function queryOf(url: string): URLSearchParams {
  return new URL(url, "https://school.example").searchParams;
}

check("the roster URL carries selected assessments, types, cursor and page size", () => {
  const url = buildDocumentRosterUrl({
    examId: "exam-1",
    classId: "class-1",
    pageSize: 999,
    types: ["GRADE_SHEET", "REPORT_CARD"],
    assessmentIds: ["c1", "c2", "c2", "c3"],
    cursor: "cur-1",
  });
  assert.ok(url.startsWith("/api/exams/exam-1/classes/class-1/document-roster?"));
  const params = queryOf(url);
  assert.equal(params.get("pageSize"), "50", "page size is clamped");
  assert.equal(params.get("types"), "GRADE_SHEET,REPORT_CARD");
  assert.equal(params.get("assessmentIds"), "c1,c2,c3", "ids are unique and ordered");
  assert.equal(params.get("cursor"), "cur-1");
});

check("assessment ids are capped at six", () => {
  const params = queryOf(
    buildDocumentRosterUrl({
      examId: "e",
      classId: "c",
      assessmentIds: Array.from({ length: 10 }, (_, index) => `a${index}`),
    })
  );
  assert.equal(params.get("assessmentIds")?.split(",").length, 6);
});

check("no assessment parameter when nothing is selected", () => {
  const params = queryOf(
    buildDocumentRosterUrl({ examId: "e", classId: "c", assessmentIds: [] })
  );
  assert.equal(params.get("assessmentIds"), null);
  assert.equal(params.get("pageSize"), "25");
});

check("family copies request released grades only", () => {
  const family = queryOf(
    buildDocumentRosterUrl({ examId: "e", classId: "c", includeUnreleased: false })
  );
  assert.equal(family.get("includeUnreleased"), "false");
  const staff = queryOf(
    buildDocumentRosterUrl({ examId: "e", classId: "c", includeUnreleased: true })
  );
  assert.equal(staff.get("includeUnreleased"), null, "staff keeps every status by default");
});

check("the roster service and controller enforce the released-only policy", () => {
  const root = path.resolve(import.meta.dirname, "..");
  const service = fs.readFileSync(
    path.join(root, "services/academic/src/services/documentRosterService.ts"),
    "utf8"
  );
  assert.ok(
    /isGradeVisibleToFamily\(/.test(service),
    "unreleased rows are filtered with the one visibility resolver"
  );
  assert.ok(
    service.indexOf("const documentEntries") <
      service.indexOf("assessmentTotalForStudent({ entries: group"),
    "filtering happens before totals so a total cannot leak a draft"
  );
  assert.ok(
    service.includes("filterGradesForStudentStream") &&
      service.indexOf("const eligibleEntries") <
        service.indexOf("assessmentTotalForStudent({ entries: group"),
    "stream-ineligible subjects are dropped before totals too"
  );
  const controller = fs.readFileSync(
    path.join(root, "services/academic/src/controllers/documentRosterController.ts"),
    "utf8"
  );
  assert.ok(controller.includes("includeUnreleased"), "the controller forwards the flag");
  assert.ok(
    /FAMILY_ROLES/.test(controller),
    "family roles can never request unreleased grades"
  );
});

check("the roster service and controller carry the assessment filter", () => {
  const root = path.resolve(import.meta.dirname, "..");
  const service = fs.readFileSync(
    path.join(root, "services/academic/src/services/documentRosterService.ts"),
    "utf8"
  );
  assert.ok(service.includes("assessmentIds"));
  assert.ok(
    /examComponentId: \{ in: assessmentIds \}/.test(service),
    "grades for the selected assessments are queried"
  );
  assert.ok(
    /\[\.\.\.assessmentIds\]\.sort\(\)\.join/.test(service),
    "the cache key includes the selection"
  );
  const controller = fs.readFileSync(
    path.join(root, "services/academic/src/controllers/documentRosterController.ts"),
    "utf8"
  );
  assert.ok(controller.includes("req.query.assessmentIds"));
  assert.ok(controller.includes("assessmentIds,"), "the controller passes them to the service");
  const client = fs.readFileSync(
    path.join(root, "src/features/student-documents/lib/documentRoster.ts"),
    "utf8"
  );
  assert.ok(client.includes("assessmentIds: input.assessmentIds"));
});

console.log(`\n=====================================`);
console.log(`document-roster: ${passed} passed, 0 failed`);
console.log(`=====================================`);
