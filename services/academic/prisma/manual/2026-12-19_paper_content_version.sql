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
  ADD COLUMN IF NOT EXISTS "concurrentSessionCount" integer NOT NULL DEFAULT 0;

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
