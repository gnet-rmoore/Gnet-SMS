-- Arts/Science streams: optional stream on a classroom.
-- Safe to apply before `prisma db push`; all DDL is idempotent.

ALTER TABLE "classroom"."Classroom"
  ADD COLUMN IF NOT EXISTS "stream" TEXT;

CREATE INDEX IF NOT EXISTS "Classroom_schoolId_stream_idx"
  ON "classroom"."Classroom" ("schoolId", "stream");
