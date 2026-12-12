-- Grade Review queue performance indexes.
-- Run during low traffic: CONCURRENTLY cannot run inside a transaction.
--
--   psql "$DATABASE_URL" -f services/academic/prisma/manual/2026-12-12_grade_review_indexes.sql
--
-- 1) Pending batches: EXISTS (entry.status = 'SUBMITTED') per batch.
-- 2) Legacy orphan rows and per-assessment totals: school + status + batch.
-- 3) Reviewer queue ordering: school + submittedAt DESC.

CREATE INDEX CONCURRENTLY IF NOT EXISTS "GradeEntry_submissionBatchId_status_idx"
  ON academic."GradeEntry" ("submissionBatchId", "status");

CREATE INDEX CONCURRENTLY IF NOT EXISTS "GradeEntry_schoolId_status_submissionBatchId_idx"
  ON academic."GradeEntry" ("schoolId", "status", "submissionBatchId");

CREATE INDEX CONCURRENTLY IF NOT EXISTS "GradeSubmissionBatch_schoolId_submittedAt_idx"
  ON academic."GradeSubmissionBatch" ("schoolId", "submittedAt" DESC);
