-- Canonical exam venues, per-sitting venue allocations, and admit-card lifecycle.
-- Safe to apply before `prisma db push`; all DDL is idempotent.

CREATE TABLE IF NOT EXISTS "academic"."ExamVenue" (
  "id" TEXT NOT NULL,
  "schoolId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "capacity" INTEGER NOT NULL,
  "isActive" BOOLEAN NOT NULL DEFAULT TRUE,
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ExamVenue_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "ExamVenue_schoolId_name_key"
  ON "academic"."ExamVenue" ("schoolId", "name");
CREATE INDEX IF NOT EXISTS "ExamVenue_schoolId_isActive_idx"
  ON "academic"."ExamVenue" ("schoolId", "isActive");

CREATE TABLE IF NOT EXISTS "academic"."ExamScheduleVenue" (
  "id" TEXT NOT NULL,
  "schoolId" TEXT NOT NULL,
  "examScheduleId" TEXT NOT NULL,
  "venueId" TEXT NOT NULL,
  "capacity" INTEGER NOT NULL,
  CONSTRAINT "ExamScheduleVenue_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ExamScheduleVenue_examScheduleId_fkey"
    FOREIGN KEY ("examScheduleId") REFERENCES "academic"."ExamSchedule"("id")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ExamScheduleVenue_venueId_fkey"
    FOREIGN KEY ("venueId") REFERENCES "academic"."ExamVenue"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "ExamScheduleVenue_examScheduleId_venueId_key"
  ON "academic"."ExamScheduleVenue" ("examScheduleId", "venueId");
CREATE INDEX IF NOT EXISTS "ExamScheduleVenue_schoolId_venueId_idx"
  ON "academic"."ExamScheduleVenue" ("schoolId", "venueId");

ALTER TABLE IF EXISTS "academic"."ExamSeatAllocation"
  ADD COLUMN IF NOT EXISTS "examScheduleId" TEXT,
  ADD COLUMN IF NOT EXISTS "scheduleVenueId" TEXT,
  ADD COLUMN IF NOT EXISTS "admitCardCode" TEXT,
  ADD COLUMN IF NOT EXISTS "status" TEXT NOT NULL DEFAULT 'ALLOCATED',
  ADD COLUMN IF NOT EXISTS "issuedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "issuedById" TEXT,
  ADD COLUMN IF NOT EXISTS "checkedInAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "checkedInById" TEXT,
  ADD COLUMN IF NOT EXISTS "revokedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "revokedById" TEXT,
  ADD COLUMN IF NOT EXISTS "revokeReason" TEXT,
  ADD COLUMN IF NOT EXISTS "clearanceCheckedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "clearancePolicyVersion" TEXT,
  ADD COLUMN IF NOT EXISTS "clearanceOutstanding" DOUBLE PRECISION;

ALTER TABLE IF EXISTS "academic"."ExamSeatAllocation"
  DROP CONSTRAINT IF EXISTS "ExamSeatAllocation_examId_studentId_key";
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'ExamSeatAllocation_examScheduleId_fkey'
      AND conrelid = '"academic"."ExamSeatAllocation"'::regclass
  ) THEN
    ALTER TABLE "academic"."ExamSeatAllocation"
      ADD CONSTRAINT "ExamSeatAllocation_examScheduleId_fkey"
        FOREIGN KEY ("examScheduleId") REFERENCES "academic"."ExamSchedule"("id")
        ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'ExamSeatAllocation_scheduleVenueId_fkey'
      AND conrelid = '"academic"."ExamSeatAllocation"'::regclass
  ) THEN
    ALTER TABLE "academic"."ExamSeatAllocation"
      ADD CONSTRAINT "ExamSeatAllocation_scheduleVenueId_fkey"
        FOREIGN KEY ("scheduleVenueId") REFERENCES "academic"."ExamScheduleVenue"("id")
        ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS "ExamSeatAllocation_examScheduleId_studentId_key"
  ON "academic"."ExamSeatAllocation" ("examScheduleId", "studentId");
CREATE UNIQUE INDEX IF NOT EXISTS "ExamSeatAllocation_scheduleVenueId_seatNumber_key"
  ON "academic"."ExamSeatAllocation" ("scheduleVenueId", "seatNumber");
CREATE UNIQUE INDEX IF NOT EXISTS "ExamSeatAllocation_admitCardCode_key"
  ON "academic"."ExamSeatAllocation" ("admitCardCode");
CREATE INDEX IF NOT EXISTS "ExamSeatAllocation_examScheduleId_status_idx"
  ON "academic"."ExamSeatAllocation" ("examScheduleId", "status");

CREATE TABLE IF NOT EXISTS "academic"."ExamAdmissionAudit" (
  "id" TEXT NOT NULL,
  "schoolId" TEXT NOT NULL,
  "examId" TEXT NOT NULL,
  "examScheduleId" TEXT NOT NULL,
  "allocationId" TEXT,
  "studentId" TEXT,
  "actorId" TEXT NOT NULL,
  "action" TEXT NOT NULL,
  "reason" TEXT,
  "clearanceCheckedAt" TIMESTAMP(3),
  "clearancePolicyVersion" TEXT,
  "metadata" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ExamAdmissionAudit_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ExamAdmissionAudit_examId_fkey"
    FOREIGN KEY ("examId") REFERENCES "academic"."Exam"("id")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ExamAdmissionAudit_examScheduleId_fkey"
    FOREIGN KEY ("examScheduleId") REFERENCES "academic"."ExamSchedule"("id")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ExamAdmissionAudit_allocationId_fkey"
    FOREIGN KEY ("allocationId") REFERENCES "academic"."ExamSeatAllocation"("id")
    ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "ExamAdmissionAudit_schoolId_examScheduleId_createdAt_idx"
  ON "academic"."ExamAdmissionAudit" ("schoolId", "examScheduleId", "createdAt");
CREATE INDEX IF NOT EXISTS "ExamAdmissionAudit_allocationId_createdAt_idx"
  ON "academic"."ExamAdmissionAudit" ("allocationId", "createdAt");
