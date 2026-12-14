-- Stream subject exception (SubjectClassStreamScope.allowAllStudents).
-- Additive and idempotent: no backfill, no behaviour change until a school
-- opts in. Run in a low-traffic window; ADD COLUMN takes a brief
-- ACCESS EXCLUSIVE lock even with a constant default.

SET lock_timeout = '5s';

ALTER TABLE academic."SubjectClassStreamScope"
  ADD COLUMN IF NOT EXISTS "allowAllStudents" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "exceptionReason" text;

-- Defense in depth: the API validates, the DB guarantees.
ALTER TABLE academic."SubjectClassStreamScope"
  DROP CONSTRAINT IF EXISTS "SubjectClassStreamScope_exception_requires_stream";
ALTER TABLE academic."SubjectClassStreamScope"
  ADD CONSTRAINT "SubjectClassStreamScope_exception_requires_stream"
  CHECK (
    NOT "allowAllStudents"
    OR (
      "streamScope" IN ('ARTS', 'SCIENCE')
      AND "exceptionReason" IS NOT NULL
      AND btrim("exceptionReason") <> ''
    )
  );
