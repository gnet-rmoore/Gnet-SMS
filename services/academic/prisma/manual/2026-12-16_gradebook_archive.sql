-- Gradebook duplicates: restorable archive for deleted gradebook copies.
--
-- Apply after `npm run db:push` in services/academic (the Prisma model creates
-- the table); this script is idempotent and adds the concurrent-safe indexes.
--
--   psql "$DATABASE_URL" -f services/academic/prisma/manual/2026-12-16_gradebook_archive.sql
--
-- CONCURRENTLY cannot run inside a transaction: run it with psql during low traffic.

CREATE TABLE IF NOT EXISTS academic."GradebookArchive" (
  "id"                TEXT PRIMARY KEY,
  "schoolId"          TEXT NOT NULL,
  "originalBatchId"   TEXT NOT NULL,
  "classId"           TEXT NOT NULL,
  "subjectId"         TEXT NOT NULL,
  "assessmentKey"     TEXT NOT NULL,
  "schoolYearId"      TEXT NOT NULL,
  "examId"            TEXT,
  "examComponentId"   TEXT,
  "periodId"          TEXT,
  "teacherId"         TEXT,
  "assessmentTitle"   TEXT,
  "batchStatus"       TEXT,
  "gradeCount"        INTEGER NOT NULL DEFAULT 0,
  "studentCount"      INTEGER NOT NULL DEFAULT 0,
  "columnCount"       INTEGER NOT NULL DEFAULT 0,
  "averagePercent"    DOUBLE PRECISION,
  "statusCounts"      JSONB,
  "lastMarkUpdatedAt" TIMESTAMP(3),
  "submittedAt"       TIMESTAMP(3),
  "reviewedAt"        TIMESTAMP(3),
  "reviewedBy"        TEXT,
  "snapshot"          JSONB NOT NULL,
  "deletedBy"         TEXT NOT NULL,
  "deletedAt"         TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "deleteReason"      TEXT NOT NULL,
  "restoredAt"        TIMESTAMP(3),
  "restoredBy"        TEXT,
  "restoredBatchId"   TEXT,
  "restoreReport"     JSONB
);

CREATE INDEX IF NOT EXISTS "GradebookArchive_schoolId_restoredAt_idx"
  ON academic."GradebookArchive" ("schoolId", "restoredAt");
CREATE INDEX IF NOT EXISTS "GradebookArchive_schoolId_identity_idx"
  ON academic."GradebookArchive" ("schoolId", "classId", "subjectId", "assessmentKey");
CREATE INDEX IF NOT EXISTS "GradebookArchive_originalBatchId_idx"
  ON academic."GradebookArchive" ("originalBatchId");

-- Supports duplicate scans by year without a full batch scan.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "GradeEntry_submissionBatchId_schoolYearId_idx"
  ON academic."GradeEntry" ("submissionBatchId", "schoolYearId");

-- The delete transaction filters both tables by gradeEntryId; PostgreSQL does
-- not index foreign keys automatically, so without these the delete seq-scans
-- the whole history / attempt tables.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "GradeHistory_gradeEntryId_idx"
  ON academic."GradeHistory" ("gradeEntryId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "ExamAttempt_gradeEntryId_idx"
  ON academic."ExamAttempt" ("gradeEntryId");
