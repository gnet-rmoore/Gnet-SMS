-- Proctor recovery + rapid-guess signals.
--
-- * ExamAttempt.penaltyPoints is deducted from the final score after a
--   two-person approved reset.
-- * ExamAttemptResetRequest records the request and the second approver so
--   neither actor can be lost.
--
-- Apply after `npm run db:push` in services/academic:
--   psql "$DATABASE_URL" -f services/academic/prisma/manual/2026-12-20_attempt_rapid_guess_and_reset.sql

ALTER TABLE academic."ExamAttempt"
  ADD COLUMN IF NOT EXISTS "penaltyPoints" DOUBLE PRECISION NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "reopenedCount" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "rapidGuessCount" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "rapidGuessFlagged" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "violationsResetAt" TIMESTAMP(3);

CREATE TABLE IF NOT EXISTS academic."ExamAttemptResetRequest" (
  "id"            TEXT PRIMARY KEY,
  "schoolId"      TEXT NOT NULL,
  "examId"        TEXT NOT NULL,
  "attemptId"     TEXT NOT NULL,
  "requestedBy"   TEXT NOT NULL,
  "reason"        TEXT NOT NULL,
  "penaltyPoints" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "status"        TEXT NOT NULL DEFAULT 'PENDING',
  "decidedBy"     TEXT,
  "decidedAt"     TIMESTAMP(3),
  "decisionNote"  TEXT,
  "metadata"      TEXT,
  "createdAt"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"     TIMESTAMP(3) NOT NULL
);

CREATE INDEX IF NOT EXISTS "ExamAttemptResetRequest_schoolId_status_createdAt_idx"
  ON academic."ExamAttemptResetRequest" ("schoolId", "status", "createdAt");
CREATE INDEX IF NOT EXISTS "ExamAttemptResetRequest_attemptId_status_idx"
  ON academic."ExamAttemptResetRequest" ("attemptId", "status");
CREATE INDEX IF NOT EXISTS "ExamAttemptResetRequest_examId_status_idx"
  ON academic."ExamAttemptResetRequest" ("examId", "status");

-- At most one pending request per attempt, even under a concurrent double click.
CREATE UNIQUE INDEX IF NOT EXISTS "ExamAttemptResetRequest_one_pending_per_attempt"
  ON academic."ExamAttemptResetRequest" ("attemptId")
  WHERE "status" = 'PENDING';
