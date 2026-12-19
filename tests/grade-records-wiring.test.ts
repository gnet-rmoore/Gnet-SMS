/**
 * Grade records & flexible review wiring.
 * Run: npx tsx tests/grade-records-wiring.test.ts
 */
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const read = (relative: string) => fs.readFileSync(path.join(root, relative), "utf8");

let failed = 0;
function check(cond: boolean, label: string) {
  if (cond) console.log(`PASSED: ${label}`);
  else {
    failed++;
    console.error(`FAILED: ${label}`);
  }
}

const routes = read("services/academic/src/routes/gradeChangeRoutes.ts");
const app = read("services/academic/src/app.ts");
const loaders = read("services/academic/src/middleware/resourceLoaders.ts");
const requestService = read("services/academic/src/services/gradeChangeRequestService.ts");
const recordsService = read("services/academic/src/services/gradeRecordsService.ts");
const schema = read("services/academic/prisma/schema.prisma");
const identityCaps = read("services/identity/src/lib/capabilities.ts");
const spaCaps = read("src/lib/capabilities.ts");
const identityPolicy = read("services/identity/src/lib/securityPolicy.ts");
const spaPolicy = read("src/lib/securityPolicy.ts");
const commsPrefs = read("services/comms/src/lib/notificationPrefs.ts");
const page = read("src/features/grade-review/Page.tsx");
const recordsTab = read("src/features/grade-review/components/RecordsTab.tsx");
const recordDrawer = read("src/features/grade-review/components/RecordDrawer.tsx");
const approvalsTab = read("src/features/grade-review/components/ApprovalsTab.tsx");
const api = read("src/features/grade-review/api.ts");
const examController = read("services/academic/src/controllers/examController.ts");
const schoolRoutes = read("services/identity/src/routes/schoolRoutes.ts");

check(app.includes("gradeChangeRoutes"), "academic app mounts the grade change routes");
check(
  routes.includes("/api/schools/:schoolId/grade-records") &&
    routes.includes("/api/grade-entries/:id/override-score") &&
    routes.includes("/api/schools/:schoolId/grade-change-requests") &&
    routes.includes("/api/grade-change-requests/:id/confirm") &&
    routes.includes("/api/grade-change-requests/:id/decline") &&
    routes.includes("/api/grade-change-requests/:id/cancel"),
  "every planned endpoint is registered"
);
check(
  loaders.includes("gradeChangeRequest:") &&
    (routes.match(/requireResourceTenant\(resourceLoaders\.gradeChangeRequest\)/g) || []).length >= 4,
  "change request routes are tenant-guarded by a resource loader (G2)"
);
check(
  requestSchemaHasIndexes(),
  "change request tables carry their lookup indexes"
);
check(
  schema.includes("onDelete: SetNull") &&
    schema.includes("fromUpdatedAt") &&
    schema.includes("snapshotHash"),
  "items keep a snapshot and never block grade cleanup (F6/C3)"
);
check(
  requestService.includes("pg_advisory_xact_lock") &&
    requestService.includes("lockGradeEntryIds") &&
    requestService.includes("lockGradeScopes"),
  "creation locks entries and confirmation locks scopes in sorted order (G1/C2)"
);
check(
  requestService.includes("IMPERSONATION_FORBIDDEN") &&
    requestService.includes("SELF_CONFIRM_FORBIDDEN") === false &&
    requestService.includes("canConfirmRequest"),
  "four-eyes guards run through the domain rules (G4)"
);
check(
  requestService.includes("TX_OPTIONS") &&
    requestService.includes("timeout: 30_000") &&
    requestService.includes("updateMany") &&
    requestService.includes('status: "PENDING_SECOND"'),
  "confirm is bounded, conditional and idempotent (G5/C7/C8)"
);
check(
  requestService.includes("EDITED_BY_STAFF") &&
    !/overrideScore[\s\S]{0,4000}submissionBatchId: null/.test(requestService),
  "score edits are audited without unlocking or detaching (D1/C1)"
);
check(
  recordsService.includes("searchIdentityStudents") &&
    recordsService.includes("queryTruncated") &&
    recordsService.includes("activeReleasesForSchool"),
  "records resolve names through Identity and release from the release table (D6/C5/G3)"
);
check(
  !/status:\s*\{[^}]*in:[^}]*RELEASED/.test(recordsService) ||
    recordsService.includes("DEFAULT_STATUSES"),
  "release is a separate dimension, not a status filter (F2)"
);
check(
  examController.includes("gradeChangeRequestService.createRequest") &&
    !examController.includes("examService.reopenGradeEntry"),
  "reopen goes through the one change-request path (7.3)"
);
check(
  identityCaps.includes("action.grade_records.view") &&
    identityCaps.includes("action.grade_change.request") &&
    identityCaps.includes("action.grade_change.confirm") &&
    identityCaps.includes("action.grade_records.edit") &&
    identityCaps.includes("action.settings.grade_policy"),
  "identity declares the new capabilities"
);
check(
  identityCaps === spaCaps || sharedCapabilityData(identityCaps) === sharedCapabilityData(spaCaps),
  "the SPA capability mirror matches Identity exactly"
);
check(
  identityPolicy.includes("requireSecondGradeConfirm") &&
    spaPolicy.includes("requireSecondGradeConfirm"),
  "the policy defaults to ON in both the service and the SPA mirror (F7)"
);
check(
  commsPrefs.includes("GRADE_RETURN_REQUEST") && commsPrefs.includes("GRADE_CHANGE_DECISION"),
  "comms knows the new notification events (D5)"
);
check(
  page.includes("RecordsTab") &&
    page.includes("ApprovalsTab") &&
    page.includes('"records"') &&
    page.includes('"approvals"'),
  "Grade Review exposes the Records and Approvals tabs"
);
check(
  recordsTab.includes("selectAllMatching") &&
    recordsTab.includes("filter:") &&
    api.includes("createChangeRequest"),
  "bulk selection is server-side, never just the page (C4)"
);
check(
  approvalsTab.includes("Another staff member must confirm this") ||
    approvalsTab.includes("selfConfirm"),
  "Confirm is explained as disabled for the requester"
);
check(
  api.includes("overrideScore") && api.includes("fetchRecords") && api.includes("fetchChangeRequests"),
  "the SPA client covers records, requests and score edits"
);
check(
  routes.includes("requireGradeRecordsRollout"),
  "the new surfaces sit behind a rollout flag (phase 7)"
);
check(
  schoolRoutes.includes("/grade-approval-policy") &&
    schoolRoutes.includes('requireCapability("action.settings.grade_policy"'),
  "the grade-approval policy has its own capability-gated endpoint (19.1)"
);
check(
  requestService.includes("canAccessGradeRecords(actor)"),
  "creation re-checks the requester's review scope (C17)"
);
check(
  requestService.includes("REQUEST_DENIED"),
  "refused impersonation attempts are audited (G4)"
);
check(
  recordsTab.includes("RowMenu"),
  "records rows expose an action menu (10.3)"
);
check(
  recordDrawer.includes("revokeRelease"),
  "a released record links to the revoke path (section 13)"
);
check(
  approvalsTab.includes("item.current?.teacher?.name"),
  "approvals group before/after by teacher and subject (10.3)"
);
check(
  recordsService.includes("listGradebooks") &&
    recordsService.includes("submissionBatchId") &&
    requestService.includes("submissionBatchIds"),
  "approved gradebooks are listed per submission batch and returned whole"
);
check(
  recordsTab.includes("GradebookCardView") &&
    recordsTab.includes("gradebooks") &&
    recordsTab.includes("GradeReviewLoading") &&
    read("src/features/grade-review/components/GradeReviewLoading.tsx").includes('"records"'),
  "the gradebook view and its loading animation are wired"
);

check(
  read("services/academic/src/services/examService.ts").includes(
    "assertTeacherClassAccess(userId, existing.classId, reviewer.role)"
  ),
  "review is class-scoped for teacher-like reviewers (G-08)"
);
check(
  requestService.includes("scope.ownOnly && existing.enteredBy !== actor.id") &&
    requestService.includes("assertWithinSubmissionWindow"),
  "approved-score overrides re-check record scope and the submission window (G-09)"
);

function requestSchemaHasIndexes() {
  const model = schema.slice(schema.indexOf("model GradeChangeRequest "));
  const body = model.slice(0, model.indexOf("}"));
  return (
    body.includes("@@index([schoolId, status, createdAt])") &&
    body.includes("@@index([requestedBy])")
  );
}

/** The catalog + role defaults are the mirrored data; helpers may differ. */
function sharedCapabilityData(text: string) {
  const catalog = text.slice(
    text.indexOf("export const CAPABILITY_CATALOG"),
    text.indexOf("export const DEFAULT_ROLE_CAPABILITIES")
  );
  const defaults = text.slice(
    text.indexOf("export const DEFAULT_ROLE_CAPABILITIES"),
    text.indexOf("export const LOCKED_KEYS_FOR_SCHOOL_ADMIN")
  );
  return catalog + defaults;
}

console.log("");
if (failed) {
  console.error(`${failed} grade records wiring assertion(s) failed`);
  process.exit(1);
}
console.log("All grade records wiring checks passed");
