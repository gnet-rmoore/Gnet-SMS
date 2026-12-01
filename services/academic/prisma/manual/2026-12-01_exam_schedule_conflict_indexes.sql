-- Production-safe indexes for exam-sitting conflict checks (room + invigilator).
--
-- The academic schema is managed with `prisma db push` (see
-- services/academic/service-entrypoint.sh), which creates indexes
-- NON-concurrently and can lock writes on a large table. Apply this manually
-- during a low-traffic window so `prisma db push` finds the indexes already in
-- place.
--
-- CREATE INDEX CONCURRENTLY cannot run inside a transaction, so run this file
-- on its own (psql -f ...), not wrapped in BEGIN/COMMIT.
--
-- Idempotent: safe to re-run.

CREATE INDEX CONCURRENTLY IF NOT EXISTS "ExamSchedule_schoolId_room_startAt_idx"
  ON "academic"."ExamSchedule" ("schoolId", "room", "startAt");

CREATE INDEX CONCURRENTLY IF NOT EXISTS "ExamSchedule_schoolId_invigilatorId_startAt_idx"
  ON "academic"."ExamSchedule" ("schoolId", "invigilatorId", "startAt");
