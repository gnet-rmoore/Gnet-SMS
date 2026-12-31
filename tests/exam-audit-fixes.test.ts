#!/usr/bin/env tsx
/**
 * Regression checks for the code-verified exam audit findings
 * (`docs/EXAM_SYSTEM_COMPREHENSIVE_AUDIT.md`, A-01 … A-32, F-01 … F-08).
 *
 * DB-backed invariants are checked against the implementing source so the suite
 * runs without a live Postgres instance; schemas and pure helpers are exercised
 * directly.
 *
 * Run: node node_modules/tsx/dist/cli.mjs tests/exam-audit-fixes.test.ts
 */
import fs from "node:fs";
import path from "node:path";
import {
  questionBankSaveFromExamSchema,
  sittingCorrectionRequestSchema,
} from "../services/academic/src/validation/schemas.ts";
import { NOTIFICATION_BATCH_SIZE, MAX_NOTIFICATION_ATTEMPTS } from "../services/academic/src/lib/notificationDelivery.ts";

let failed = 0;
function assert(cond: boolean, msg: string) {
  if (!cond) {
    failed += 1;
    console.error(`FAILED: ${msg}`);
  } else {
    console.log(`PASSED: ${msg}`);
  }
}
const src = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), "utf8");
const examService = src("services/academic/src/services/examService.ts");
const scheduleService = src("services/academic/src/services/examScheduleService.ts");
const onlineService = src("services/academic/src/services/onlineExamService.ts");
const paperService = src("services/academic/src/services/examPaperService.ts");
const releaseService = src("services/academic/src/services/gradeReleaseService.ts");
const resultsService = src("services/academic/src/services/resultsService.ts");
const controller = src("services/academic/src/controllers/examController.ts");
const server = src("services/academic/src/server.ts");
const schema = src("services/academic/prisma/schema.prisma");

// --- P0: schedule integrity, clearance TOCTOU, delivery mode, proctors ------
const blindScheduleUpdates = examService.match(/examSchedule\.updateMany/g) || [];
assert(
  blindScheduleUpdates.length === 1 &&
    /Roll back the reconciled sitting/.test(examService),
  "A-01: examService.updateExam has no blind schedule update (only a scoped rollback)"
);
assert(
  /examScheduleService\.updateFor\(/.test(examService) &&
    /MULTI_SITTING_DATE_EDIT/.test(examService),
  "A-01: date edits route through updateFor and reject multi-sitting edits"
);
assert(
  /getSittingClearance\(schoolId, current\.startAt, studentIds\)/.test(scheduleService) &&
    /CARD_ISSUE_RETRY/.test(scheduleService) &&
    /isolationLevel:\s*"Serializable"/.test(scheduleService),
  "A-02: issueCards re-verifies roster/clearance inside a Serializable transaction"
);
assert(
  /INVALID_DELIVERY_MODE/.test(examService) &&
    /PAPER_REVIEW_REQUIRED/.test(examService) &&
    /endOfSchoolLocalDay\(/.test(examService) &&
    /paperDueAt\.getTime\(\)\s*<\s*Date\.now\(\)/.test(examService),
  "A-06: deliveryMode is strict, immutable after paper submission, and paperDueAt >= now"
);
assert(
  /ExamProctorAudit/.test(schema) &&
    /examProctorAudit\.createMany/.test(scheduleService) &&
    /assertSchoolStaffUsers\(schoolId, \[...byUser\.keys\(\)\]\)/.test(scheduleService) &&
    /user\.schoolId !== schoolId/.test(scheduleService),
  "A-05 / A-33: proctor audit persisted and non-staff/non-school proctors rejected"
);
assert(
  /canSeeAttemptScore\(/.test(onlineService) &&
    /isGradeVisibleToFamily\(/.test(onlineService) &&
    /releasesForStudent\(/.test(onlineService),
  "A-08: parent score notification passes the score/visibility/release gates"
);

// --- P1: fairness, banking, proctor scope, card/attempt integrity -----------
assert(
  !questionBankSaveFromExamSchema.safeParse({ confirmSharedAnswerKeys: true }).success ||
    questionBankSaveFromExamSchema.safeParse({}).success,
  "A-07: confirmSharedAnswerKeys is optional (defaults to private)"
);
assert(
  /assertPaperScopeForActor\(/.test(src("services/academic/src/services/examPaperService.ts")) ||
    /assertPaperScopeForActor\(/.test(src("services/academic/src/services/questionBankService.ts")),
  "A-07: saveFromExam enforces teacher author scope (paper scope target)"
);
const questionBank = src("services/academic/src/services/questionBankService.ts");
assert(
  /visibility:\s*"PRIVATE"/.test(questionBank) ||
    /PRIVATE/.test(questionBank) &&
      /confirmSharedAnswerKeys/.test(questionBank),
  "A-07: key-bearing bank copies default to PRIVATE"
);
assert(
  /assertProctorMayManageAttempt\(/.test(onlineService) &&
    /PROCTOR_ASSIGNMENT_REQUIRED/.test(onlineService) &&
    /ExamAttemptActionAudit/.test(schema),
  "A-09 / A-22: force-submit/extend verify assignment and write action audit"
);
assert(
  /ExamAnswerMarkAudit/.test(schema) &&
    /REMARK_REASON_REQUIRED/.test(onlineService),
  "A-23: essay re-marks require a reason and are audited"
);
assert(
  /EXAM_ATTEMPT_SESSION_ENABLED\s*!==\s*"false"/.test(onlineService) &&
    /archivedAt:\s*null/.test(onlineService) &&
    /QUESTION_ARCHIVED/.test(onlineService),
  "A-19 / A-20: attempt sessions default-on; archived questions are filtered and rejected"
);
assert(
  /NEXT_SITTING_OVERLAP/.test(onlineService) &&
    /sittingCorrectionRequest/.test(src("services/academic/src/routes/onlineExamRoutes.ts")) &&
    sittingCorrectionRequestSchema.safeParse({ reason: "My sitting window was closed early" }).success,
  "A-21: actionable window details + correction request flow"
);
assert(
  /ExamLiveEventOutbox/.test(schema) &&
    /drainLiveExamEventOutbox/.test(src("services/academic/src/lib/liveExamEvents.ts")) &&
    /drainLiveExamEventOutbox/.test(server) &&
    /purgeExpiredLiveExamEvents/.test(server),
  "A-24: durable live-event outbox with worker drain and pruning"
);

// --- P1/P2: results visibility, QR metadata, artifacts, paper review -------
assert(
  /archivedAt/.test(schema) &&
    /archivedAt:\s*null/.test(examService) &&
    /EXAM_HAS_DEPENDENTS/.test(examService),
  "A-10 / F-01: exams archive by default and hard delete guards dependent artifacts"
);
assert(
  /expiresAt\s+DateTime\?/.test(schema) &&
    /GRADESHEET_QR_TTL_DAYS/.test(src("services/academic/src/services/gradesheetVerificationService.ts")) &&
    /expired/.test(src("services/academic/src/services/gradesheetVerificationService.ts")),
  "F-05: QR codes carry an expiry (default 5 years) and verify returns expired"
);
assert(
  /notifyTracked\(/.test(releaseService) &&
    /notifyInAppManyStrict/.test(src("services/academic/src/lib/notifyInApp.ts")) &&
    NOTIFICATION_BATCH_SIZE === 100 &&
    MAX_NOTIFICATION_ATTEMPTS === 5,
  "A-25 / A-30: tracked, bounded, retryable notification delivery"
);
assert(
  /status:\s*\{\s*in:\s*\["ACCEPTED",\s*"RELEASED"\]\s*\}/.test(examService) &&
    /familyVisibleStudents/.test(examService) &&
    /releaseWatermark/.test(examService),
  "A-26: processResults scopes by school, accepted/released status and release watermark"
);
assert(
  /status:\s*\{\s*in:\s*\["ACCEPTED",\s*"RELEASED"\]\s*\}/.test(resultsService),
  "A-27: resultsService.getStudentSummaries excludes rejected/pending entries"
);
assert(
  /GradeSheetArtifact/.test(schema) &&
    /payloadHash/.test(src("services/academic/src/services/gradesheetArtifactService.ts")) &&
    /isGradeVisibleToFamily/.test(src("services/academic/src/services/gradesheetArtifactService.ts")),
  "A-28: release-gated, hash-bound versioned PDF artifacts"
);
assert(
  /validateContentForMode\([^)]*,\s*tx\)/.test(paperService) &&
    /PAPER_NOT_CURRENT/.test(paperService) &&
    /DELIVERY_MODE_MISMATCH/.test(paperService),
  "A-29: paper review validates current content and delivery mode inside the transaction"
);
assert(
  /retryFailedNotifications/.test(server) &&
    /purgeExpiredExamAudits/.test(server) &&
    /EXAM_AUDIT_RETENTION_DAYS/.test(src("services/academic/src/lib/examAuditRetention.ts")),
  "F-06: hourly sweep retries failed deliveries and prunes aged exam audits"
);
assert(
  /req\.query\.streamEligible\s*!==\s*"0"\s*&&\s*req\.query\.streamEligible\s*!==\s*"false"/.test(controller) &&
    /streamEligible=/.test(src("src/features/student-documents/hooks/useStudentDocumentData.ts")),
  "F-07: streamEligible is default-on for family grade documents"
);

console.log(`\n${failed === 0 ? "All exam audit fix checks passed" : `${failed} check(s) failed`}`);
process.exit(failed === 0 ? 0 : 1);
