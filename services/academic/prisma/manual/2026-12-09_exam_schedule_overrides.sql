-- Reasoned, auditable overrides of blocking exam-schedule conflicts.
-- Idempotent: safe to run before `prisma db push`.

ALTER TABLE "academic"."ExamSchedule"
  ADD COLUMN IF NOT EXISTS "overrideReason" TEXT,
  ADD COLUMN IF NOT EXISTS "overriddenById" TEXT,
  ADD COLUMN IF NOT EXISTS "overriddenAt" TIMESTAMP(3);

CREATE TABLE IF NOT EXISTS "academic"."ExamScheduleOverride" (
  "id" TEXT NOT NULL,
  "schoolId" TEXT NOT NULL,
  "examScheduleId" TEXT NOT NULL,
  "conflictCode" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "createdById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ExamScheduleOverride_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ExamScheduleOverride_examScheduleId_fkey"
    FOREIGN KEY ("examScheduleId") REFERENCES "academic"."ExamSchedule"("id")
    ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "ExamScheduleOverride_schoolId_examScheduleId_idx"
  ON "academic"."ExamScheduleOverride" ("schoolId", "examScheduleId");
