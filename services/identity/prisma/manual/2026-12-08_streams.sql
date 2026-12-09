-- Arts/Science streams: student stream + school enforcement flag.
-- Safe to apply before `prisma db push`; all DDL is idempotent.

ALTER TABLE "identity"."School"
  ADD COLUMN IF NOT EXISTS "streamEnforcement" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "identity"."User"
  ADD COLUMN IF NOT EXISTS "stream" TEXT;

CREATE INDEX IF NOT EXISTS "User_schoolId_role_stream_idx"
  ON "identity"."User" ("schoolId", "role", "stream");
