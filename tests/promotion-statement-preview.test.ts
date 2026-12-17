/**
 * Promotion Statement document preview: selection helpers + wiring.
 * Run: npx tsx tests/promotion-statement-preview.test.ts
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  filterStudentsByStream,
  neighbourId,
  parsePreviewKind,
  parsePreviewSelection,
  previewParams,
} from "../src/features/promotion-statement/lib/previewSelection.ts";

let passed = 0;
function check(label: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`PASSED: ${label}`);
}

const root = path.resolve(import.meta.dirname, "..");
const read = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8");

check("unknown or missing document kind defaults to the Grade Sheet", () => {
  assert.equal(parsePreviewKind(null), "GRADE_SHEET");
  assert.equal(parsePreviewKind("gradesheet"), "GRADE_SHEET");
  assert.equal(parsePreviewKind("REPORT_CARD"), "REPORT_CARD");
  assert.equal(parsePreviewKind("report_card"), "REPORT_CARD");
});

check("the selection round-trips through the URL", () => {
  const params = new URLSearchParams(
    "view=preview&kind=REPORT_CARD&examId=e1&classId=c1&studentId=s1"
  );
  const selection = parsePreviewSelection(params);
  assert.equal(selection.examId, "e1");
  assert.equal(selection.classId, "c1");
  assert.equal(selection.studentId, "s1");
  assert.equal(selection.kind, "REPORT_CARD");
  const next = previewParams(params, { studentId: "s2" });
  assert.equal(next.get("view"), "preview");
  assert.equal(next.get("studentId"), "s2");
  assert.equal(next.get("kind"), "REPORT_CARD");
});

check("an empty patch value removes the key instead of writing it blank", () => {
  const params = new URLSearchParams("view=preview&examId=e1&studentId=s1");
  const next = previewParams(params, { studentId: "" });
  assert.equal(next.get("studentId"), null);
  assert.equal(next.get("examId"), "e1");
  assert.equal(next.get("view"), "preview");
});

check("stream filtering keeps only the chosen stream", () => {
  const students = [
    { id: "a", stream: "ARTS" },
    { id: "b", stream: "SCIENCE" },
    { id: "c", stream: null },
  ];
  assert.deepEqual(filterStudentsByStream(students, "ARTS").map((s) => s.id), ["a"]);
  assert.deepEqual(
    filterStudentsByStream(students, "SCIENCE").map((s) => s.id),
    ["b"]
  );
  assert.equal(filterStudentsByStream(students, "").length, 3);
});

check("prev/next clamps at both ends and recovers from an unknown id", () => {
  const ids = ["a", "b", "c"];
  assert.equal(neighbourId(ids, "a", -1), "a");
  assert.equal(neighbourId(ids, "b", 1), "c");
  assert.equal(neighbourId(ids, "c", 1), "c");
  assert.equal(neighbourId(ids, "missing", 1), "a");
  assert.equal(neighbourId([], "a", 1), null);
});

check("the preview tab is gated to School Admin, Principal and VPI", () => {
  const page = read("src/features/promotion-statement/Page.tsx");
  assert.ok(
    /DOCUMENT_PREVIEW_ROLES = \["SCHOOL_ADMIN", "PRINCIPAL", "VPI"\]/.test(page),
    "explicit role list"
  );
  assert.ok(page.includes("hasPlanAccess(entitlements, \"report_cards\")"));
  assert.ok(page.includes('raw === "preview"'), "deep link is parsed");
  assert.ok(page.includes("parsePreviewSelection(params)"));
});

check("the preview shows the same stable verification QR as the printed sheet", () => {
  const preview = read("src/features/student-documents/components/DocumentPreview.tsx");
  assert.ok(
    preview.includes("/gradesheet/verification"),
    "uses the stable issue-or-fetch endpoint"
  );
  assert.ok(preview.includes("QRCode.toDataURL"), "renders the QR in-app");
  assert.ok(
    preview.includes("verificationKeyFor"),
    "caches the code per learner and assessment set"
  );
});

check("preview and generation share the same builders", () => {
  const preview = read("src/features/student-documents/components/DocumentPreview.tsx");
  const center = read("src/features/student-documents/DocumentCenter.tsx");
  assert.ok(preview.includes("buildRosterGradeSheets"));
  assert.ok(preview.includes("buildReportCardTemplateProps"));
  assert.ok(center.includes("buildRosterGradeSheets"));
  assert.ok(center.includes("reportCardGradeScope"));
  assert.ok(center.includes("useDocumentScopeOptions"));
  assert.ok(center.includes("useDocumentScopePlan"));
});

console.log("\n=====================================");
console.log(`promotion-statement preview: ${passed} passed, 0 failed`);
console.log("=====================================");
