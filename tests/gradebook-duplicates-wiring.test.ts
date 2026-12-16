/**
 * Gradebook duplicates - wiring.
 * Run: npx tsx tests/gradebook-duplicates-wiring.test.ts
 */
import fs from "node:fs";
import path from "node:path";
import { createAssert } from "./helpers/assert.ts";

const { assert, summary } = createAssert();

console.log("=========================================");
console.log(" GRADEBOOK DUPLICATES - WIRING");
console.log("=========================================\n");

const root = path.resolve(import.meta.dirname, "..");
const read = (file: string) => fs.readFileSync(path.join(root, file), "utf8");

const routes = read("services/academic/src/routes/gradebookDuplicatesRoutes.ts");
const controller = read("services/academic/src/controllers/gradebookDuplicatesController.ts");
const service = read("services/academic/src/services/gradebookDuplicatesService.ts");
const helpers = read("services/academic/src/lib/gradebookDuplicates.ts");
const batchLib = read("services/academic/src/lib/submissionBatch.ts");
const rosterService = read("services/academic/src/services/documentRosterService.ts");
const schema = read("services/academic/prisma/schema.prisma");
const sql = read("services/academic/prisma/manual/2026-12-16_gradebook_archive.sql");
const app = read("services/academic/src/app.ts");
const page = read("src/features/grade-review/Page.tsx");
const api = read("src/features/grade-review/api.ts");
const tab = read("src/features/grade-review/components/DuplicatesTab.tsx");
const deleteModal = read("src/features/grade-review/components/DeleteGradebookModal.tsx");

/* ------------------------------ backend ------------------------------ */

assert(
  routes.includes("/api/schools/:schoolId/grade-review/duplicates") &&
    routes.includes("/batches/:batchId/delete") &&
    routes.includes("/archives/:archiveId/restore"),
  "the three duplicate endpoints are registered"
);
assert(
  routes.includes('requireExamCapability("action.grade_review.decide"'),
  "the list requires the review capability (teachers hold records-view)"
);
assert(
  (routes.match(/requireExamCapability\("action\.grade_records\.edit"/g) || []).length === 2,
  "delete and restore require the records-edit capability"
);
assert(
  routes.includes("requireDuplicatesRollout") && routes.includes("requireTenant"),
  "the routes are tenant-scoped and behind the rollout flag"
);
assert(app.includes("gradebookDuplicatesRoutes"), "the router is mounted");

assert(
  controller.includes("err?.status") && !controller.includes("next(err)"),
  "the controller maps service errors to 4xx instead of relying on the 500 handler"
);

assert(
  service.includes("lockGradeScopes") && service.includes("assertScopeNotReleased"),
  "delete serializes with release/review through the shared scope locks"
);
assert(service.includes("FOR UPDATE"), "delete row-locks the batch and its entries");
assert(
  service.includes("$transaction") && service.includes("TX_OPTIONS"),
  "delete and restore run in a bounded transaction"
);
assert(
  service.includes("gradebookArchive.create") && service.includes("gradeAudit.create"),
  "delete writes the archive and the audit row"
);
assert(
  service.includes("syncSubmissionBatchStatus(batchId, undefined, tx"),
  "restore syncs the batch status inside the transaction"
);
assert(
  service.includes("where: { id: archiveId, restoredAt: null }"),
  "the archive is claimed conditionally (double restore cannot win twice)"
);
assert(
  service.includes("RESTORE_CONFLICT_RACE") && service.includes('err?.code === "P2002"'),
  "a concurrent mark created during restore is reported, not a 500"
);
assert(
  service.includes("GRADES_RELEASED") && service.includes("PENDING_CHANGE_REQUEST"),
  "released gradebooks and pending requests are blocked"
);

const archiveSelect =
  service.match(/const ARCHIVE_SUMMARY_SELECT = \{[\s\S]*?\} as const;/)?.[0] || "";
assert(archiveSelect.length > 0, "the archive summary select exists");
assert(
  !archiveSelect.includes("snapshot"),
  "the list never selects the (large) snapshot JSONB"
);

assert(
  batchLib.includes("client: SubmissionBatchClient = prisma"),
  "syncSubmissionBatchStatus accepts a transaction client"
);
assert(
  rosterService.includes("export function invalidateDocumentRosterCache"),
  "the roster cache can be invalidated after delete/restore"
);

assert(
  schema.includes("model GradebookArchive") &&
    schema.includes("@@schema(\"academic\")"),
  "the archive model lives in the academic schema"
);
for (const column of [
  "originalBatchId",
  "assessmentKey",
  "statusCounts",
  "restoreReport",
]) {
  assert(sql.includes(`"${column}"`), `the manual SQL has the ${column} column`);
}
assert(
  sql.includes("GradeHistory_gradeEntryId_idx") &&
    sql.includes("ExamAttempt_gradeEntryId_idx"),
  "the migration indexes the delete lookups"
);
assert(
  helpers.includes("toJsonSafe") &&
    helpers.includes("intentionally stricter than the database constraint"),
  "the helpers convert Dates for JSON and document the logical slot key"
);

/* ------------------------------ frontend ------------------------------ */

assert(
  page.includes('"duplicates"') && page.includes("<DuplicatesTab"),
  "Grade Review renders the Duplicates tab"
);
assert(
  page.includes('"grade-review", "duplicates", "summary"'),
  "the tab badge uses the duplicates summary query"
);
assert(
  api.includes("fetchDuplicates") &&
    api.includes("deleteDuplicateGradebook") &&
    api.includes("restoreDuplicateGradebook"),
  "the API client exposes list/delete/restore"
);
assert(
  tab.includes("gradeReviewApi.fetchDuplicates") &&
    tab.includes("gradeReviewApi.deleteDuplicateGradebook") &&
    tab.includes("gradeReviewApi.restoreDuplicateGradebook"),
  "the tab calls all three endpoints"
);
assert(
  tab.includes("notifyGradeDataChanged") &&
    tab.includes('invalidateQueries({ queryKey: ["grade-records"] })'),
  "mutations invalidate the grade caches"
);
assert(
  deleteModal.includes("MIN_REASON = 10") && deleteModal.includes("trimmed.length >= MIN_REASON"),
  "the delete modal requires a reason"
);
assert(
  tab.includes('t("gradeReview.duplicates.title"') &&
    page.includes('t("gradeReview.tabs.duplicates"'),
  "new strings use the existing defaultValue pattern (no locale parity churn)"
);

summary("gradebook-duplicates-wiring");
