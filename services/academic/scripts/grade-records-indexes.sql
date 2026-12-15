-- Grade records indexes on the (large, hot) GradeEntry table.
--
-- Prisma `db push` builds indexes with a regular CREATE INDEX, which blocks
-- writes on GradeEntry while it runs. On production, create them CONCURRENTLY
-- first (they carry the exact names Prisma would generate, so the later push
-- is a no-op).
--
-- Run as a role that can create indexes, outside a transaction
-- (CREATE INDEX CONCURRENTLY cannot run inside one), ideally in a low-traffic
-- window anyway because of the IO cost.

CREATE INDEX CONCURRENTLY IF NOT EXISTS "GradeEntry_schoolId_status_updatedAt_idx"
  ON "academic"."GradeEntry" ("schoolId", "status", "updatedAt");

CREATE INDEX CONCURRENTLY IF NOT EXISTS "GradeEntry_schoolId_enteredBy_status_idx"
  ON "academic"."GradeEntry" ("schoolId", "enteredBy", "status");

CREATE INDEX CONCURRENTLY IF NOT EXISTS "GradeEntry_schoolId_examComponentId_classId_studentId_idx"
  ON "academic"."GradeEntry" ("schoolId", "examComponentId", "classId", "studentId");

CREATE INDEX CONCURRENTLY IF NOT EXISTS "GradeEntry_schoolId_updatedAt_idx"
  ON "academic"."GradeEntry" ("schoolId", "updatedAt");

-- Verify (each should report indisvalid = true):
-- SELECT indexrelid::regclass, indisvalid FROM pg_index
-- WHERE indexrelid::regclass::text LIKE 'GradeEntry_%'
-- ORDER BY 1;
