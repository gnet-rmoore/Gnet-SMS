-- EP-07 / EP-09: paper content versioning and attempt session binding.
--
-- ExamPaperPackage.contentVersion is the optimistic-lock token for every paper
-- mutation; ExamPaperRevision records the version each revision was written at.
-- ExamAttempt gains the session/fingerprint columns used by the attempt guards.
--
-- Apply after `npm run db:push` in services/academic:
--   psql "$DATABASE_URL" -f services/academic/prisma/manual/2026-12-19_paper_content_version.sql

ALTER TABLE academic."ExamPaperPackage"
  ADD COLUMN IF NOT EXISTS "contentVersion" integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS "approvedContentVersion" integer;

ALTER TABLE academic."ExamPaperRevision"
  ADD COLUMN IF NOT EXISTS "contentVersion" integer,
  ADD COLUMN IF NOT EXISTS "actorRole" text,
  ADD COLUMN IF NOT EXISTS "reason" text,
  ADD COLUMN IF NOT EXISTS "snapshotBytes" integer;

ALTER TABLE academic."ExamAttempt"
  ADD COLUMN IF NOT EXISTS "sessionId" text,
  ADD COLUMN IF NOT EXISTS "startedIp" text,
  ADD COLUMN IF NOT EXISTS "startedUserAgent" text,
  ADD COLUMN IF NOT EXISTS "paperContentVersion" integer,
  ADD COLUMN IF NOT EXISTS "integrityFlagged" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "integrityNote" text,
  ADD COLUMN IF NOT EXISTS "concurrentSessionCount" integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "examScheduleId" text;

-- EP-09 / N-18: the composite unique key on GradeEntry contains nullable
-- columns and Postgres treats NULLs as distinct, so concurrent auto-posts can
-- still insert duplicates for the NULL combinations. These partial indexes
-- close each case. Resolve existing duplicates first (gradebook duplicates
-- report), otherwise index creation fails.
CREATE UNIQUE INDEX IF NOT EXISTS "GradeEntry_online_unique_component"
  ON academic."GradeEntry" ("examId", "studentId", "subjectId", "classId", "examComponentId")
  WHERE "structureColumnId" IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS "GradeEntry_online_unique_column"
  ON academic."GradeEntry" ("examId", "studentId", "subjectId", "classId", "structureColumnId")
  WHERE "examComponentId" IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS "GradeEntry_online_unique_legacy"
  ON academic."GradeEntry" ("examId", "studentId", "subjectId", "classId")
  WHERE "examComponentId" IS NULL AND "structureColumnId" IS NULL;

-- F-01: per-attempt question/choice randomization.
ALTER TABLE academic."Exam"
  ADD COLUMN IF NOT EXISTS "shuffleQuestions" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "shuffleChoices" boolean NOT NULL DEFAULT false;

ALTER TABLE academic."ExamAttempt"
  ADD COLUMN IF NOT EXISTS "shuffleSeed" text,
  ADD COLUMN IF NOT EXISTS "shuffleMode" text;

-- F-03: student score appeals.
CREATE TABLE IF NOT EXISTS academic."ExamScoreAppeal" (
  "id" text PRIMARY KEY,
  "schoolId" text NOT NULL,
  "examId" text NOT NULL,
  "attemptId" text NOT NULL,
  "studentId" text NOT NULL,
  "reason" text NOT NULL,
  "status" text NOT NULL DEFAULT 'PENDING',
  "decisionNote" text,
  "reviewedBy" text,
  "reviewedAt" timestamp(3),
  "rescaledAt" timestamp(3),
  "createdAt" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" timestamp(3) NOT NULL
);
CREATE INDEX IF NOT EXISTS "ExamScoreAppeal_schoolId_status_createdAt_idx"
  ON academic."ExamScoreAppeal" ("schoolId", "status", "createdAt");
CREATE INDEX IF NOT EXISTS "ExamScoreAppeal_attemptId_idx"
  ON academic."ExamScoreAppeal" ("attemptId");
CREATE INDEX IF NOT EXISTS "ExamScoreAppeal_studentId_idx"
  ON academic."ExamScoreAppeal" ("studentId");
