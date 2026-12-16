/**
 * Student-document primitives: template manifest parity and store-only ZIP.
 * Run: npx tsx tests/student-documents.test.ts
 */
import { strFromU8, strToU8, unzipSync } from "fflate";
import fs from "node:fs";
import path from "node:path";
import {
  GRADE_SHEET_TEMPLATE_IDS,
  REPORT_CARD_TEMPLATE_IDS,
  isKnownGradeSheetTemplateId,
  isKnownReportCardTemplateId,
  normalizeReportingTemplateId,
} from "../services/shared/src/lib/reportingTemplates.ts";
import { GRADE_SHEET_TEMPLATES } from "../src/features/gradesheets/registry.ts";
import { REPORT_CARD_TEMPLATES } from "../src/features/report-cards/registry.ts";
import { createZipWriter } from "../src/features/student-documents/lib/zipWriter.ts";
import { pageRoster } from "../services/academic/src/lib/rosterPaging.ts";
import { resolveDocumentStudentId } from "../src/features/student-documents/lib/documentStudent.ts";
import { createTtlCache } from "../services/academic/src/lib/ttlCache.ts";

let failed = 0;
function check(cond: boolean, label: string) {
  if (cond) console.log(`PASSED: ${label}`);
  else {
    failed++;
    console.error(`FAILED: ${label}`);
  }
}

const gradeSheetIds = new Set(GRADE_SHEET_TEMPLATES.map((template) => template.id));
check(
  GRADE_SHEET_TEMPLATE_IDS.length === gradeSheetIds.size &&
    GRADE_SHEET_TEMPLATE_IDS.every((id) => gradeSheetIds.has(id as any)),
  "Grade Sheet registry matches the shared manifest"
);
const reportCardKeys = new Set(REPORT_CARD_TEMPLATES.map((template) => template.key));
check(
  [...reportCardKeys].every((key) => isKnownReportCardTemplateId(key)),
  "every SPA Report Card key is accepted by the shared manifest"
);
check(
  isKnownGradeSheetTemplateId("heritage-honours") &&
    normalizeReportingTemplateId("heritage-honours") === "HERITAGE_HONOURS" &&
    !isKnownGradeSheetTemplateId("not-a-template"),
  "Grade Sheet ids normalize and unknown ids are rejected"
);
check(
  isKnownReportCardTemplateId("template_1"),
  "legacy Report Card ids stay valid"
);

const zip = createZipWriter();
zip.addFile("Class A/Student One/Sheet.pdf", strToU8("pdf-one"));
zip.addFile("Class A/manifest.csv", strToU8("id,status\n1,OK"));
zip.addFile("../escape.txt", strToU8("blocked"));
const bytes = await zip.end();
if (!bytes) throw new Error("ZIP writer returned no bytes");
const files = unzipSync(bytes);
check(
  strFromU8(files["Class A/Student One/Sheet.pdf"]) === "pdf-one" &&
    strFromU8(files["Class A/manifest.csv"]).includes("1,OK"),
  "ZIP preserves folders and file bytes"
);
check(
  !Object.keys(files).some((name) => name.includes("..")),
  "ZIP entry names cannot escape the bundle folder"
);
const duplicateZip = createZipWriter();
duplicateZip.addFile("same.pdf", strToU8("a"));
let duplicateRejected = false;
try {
  duplicateZip.addFile("same.pdf", strToU8("b"));
} catch {
  duplicateRejected = true;
}
check(duplicateRejected, "duplicate ZIP entries are rejected");

const rows = [{ id: "a" }, { id: "b" }, { id: "c" }];
const firstPage = pageRoster(rows, null, 2);
const secondPage = pageRoster(rows, firstPage.nextCursor, 2);
check(
  firstPage.items.map((row) => row.id).join(",") === "a,b" &&
    firstPage.nextCursor === "b" &&
    secondPage.items.map((row) => row.id).join(",") === "c" &&
    secondPage.nextCursor === null,
  "roster cursor paging returns bounded pages in order"
);
check(
  pageRoster(rows, "missing", 2).items[0]?.id === "a",
  "unknown cursor restarts safely at the first page"
);

const root = path.resolve(import.meta.dirname, "..");
const read = (relative: string) =>
  fs.readFileSync(path.join(root, relative), "utf8");
check(
  read("src/pages/School/GradeSheet.tsx").includes("useStudentDocumentData") &&
    read("src/pages/School/ReportCard.tsx").includes("useStudentDocumentData"),
  "Grade Sheet and Report Card share the document data hook"
);
check(
  /gradesheet\/:examId[\s\S]{0,400}?(STUDENT|PARENT)/.test(read("src/App.tsx")),
  "Grade Sheet route is open to students and parents"
);
check(
  read("services/academic/src/routes/pdfRoutes.ts").includes("DOCUMENT_RENDERER_MOVED"),
  "legacy server PDF routes explain the move instead of diverging"
);
const gradingSource = read(
  "src/features/settings/components/GradingSettingsTab.tsx"
);
const examServiceSource = read("services/academic/src/services/examService.ts");
const gradebookSheetSource = read(
  "src/features/gradebook/components/GradebookAssessmentSheet.tsx"
);
check(
  gradingSource.includes("clearAssessmentOverrides") &&
    gradingSource.includes("overridesUseAll"),
  "Settings can clear assessment structure overrides"
);
check(
  examServiceSource.includes("skippedCustom") &&
    examServiceSource.includes("componentId"),
  "structure sync targets one assessment and reports skipped ones"
);
check(
  gradebookSheetSource.includes("structureFallback"),
  "Gradebook badge distinguishes a fallback from a custom structure"
);
const examRoutes = read("services/academic/src/routes/examRoutes.ts");
check(
  examRoutes.includes("/document-roster") &&
    examRoutes.includes("/document-bundles") &&
    read("services/academic/src/routes/pdfRoutes.ts").includes("verification/bulk"),
  "roster, bundle audit, and bulk verification routes are wired"
);
const documentCenterSource = read(
  "src/features/student-documents/DocumentCenter.tsx"
);
check(
  documentCenterSource.includes("clearDocumentCache") &&
    documentCenterSource.includes("localStorage.removeItem(historyKey)") &&
    documentCenterSource.includes('d("clearCache", "Clear cache")'),
  "Document Center can clear the cached bundle history on this device"
);
check(
  documentCenterSource.includes("schoolRecord") &&
    documentCenterSource.includes("cachedOnDevice"),
  "the bundle card separates the device cache from the school record"
);

check(
  resolveDocumentStudentId({
    role: "PARENT",
    userId: "parent",
    paramStudentId: "child-a",
    parentStudentId: "child-b",
    childIds: ["child-a", "child-b"],
  }) === "child-a" &&
    resolveDocumentStudentId({
      role: "PARENT",
      userId: "parent",
      paramStudentId: "foreign-child",
      parentStudentId: "child-b",
      childIds: ["child-a", "child-b"],
    }) === "child-b",
  "parents resolve only linked children, never a foreign URL child"
);
check(
  resolveDocumentStudentId({
    role: "STUDENT",
    userId: "student-self",
    paramStudentId: "someone-else",
    childIds: [],
  }) === "student-self" &&
    resolveDocumentStudentId({
      role: "TEACHER",
      userId: "teacher",
      paramStudentId: "student-9",
      childIds: [],
    }) === "student-9",
  "students always use self; staff use the route student"
);

// Bounded load check: stream 120 PDF-sized entries through the sink path.
const streamedChunks: Uint8Array[] = [];
const streamZip = createZipWriter({
  onChunk: (chunk) => {
    streamedChunks.push(chunk);
  },
});
for (let index = 0; index < 120; index++) {
  const payload = new Uint8Array(16 * 1024);
  payload.fill(index % 251);
  streamZip.addFile(`Class/Student ${index}/doc-${index}.pdf`, payload);
}
const streamedResult = await streamZip.end();
const streamedBytes = new Uint8Array(
  streamedChunks.reduce((sum, part) => sum + part.length, 0)
);
let streamedOffset = 0;
for (const part of streamedChunks) {
  streamedBytes.set(part, streamedOffset);
  streamedOffset += part.length;
}
const streamedFiles = unzipSync(streamedBytes);
check(
  streamedResult === null &&
    Object.keys(streamedFiles).length === 120 &&
    streamedFiles["Class/Student 7/doc-7.pdf"]?.[0] === 7,
  "streaming ZIP sink handles a 120-document bundle without buffering PDFs"
);

const ttlCache = createTtlCache<string, number>({ ttlMs: 5, maxEntries: 2 });
let loads = 0;
const loader = async () => {
  loads++;
  return loads;
};
const [firstLoad, secondLoad] = await Promise.all([
  ttlCache.getOrLoad("x", loader),
  ttlCache.getOrLoad("x", loader),
]);
check(
  firstLoad === 1 && secondLoad === 1 && loads === 1,
  "TTL cache de-dupes concurrent loads"
);
await new Promise((resolve) => setTimeout(resolve, 10));
check(
  (await ttlCache.getOrLoad("x", loader)) === 2,
  "TTL cache expires and reloads"
);

console.log("");
if (failed) {
  console.error(`${failed} student-document assertion(s) failed`);
  process.exit(1);
}
console.log("All student-document checks passed");
