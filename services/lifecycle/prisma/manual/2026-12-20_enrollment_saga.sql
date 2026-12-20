-- A-07: resumable enrollment saga.
--
-- A conditional claim flips an enrollable application to ENROLLING and stores
-- the previous status plus the idempotency key. A retry with the same key
-- resumes the (idempotent) identity/seat steps; `reconcile-enrolling` reverts
-- rows stuck in ENROLLING for longer than the configured window.
--
-- "enrollmentClassroomId" is written BEFORE a seat is claimed and cleared on
-- success, so a crashed attempt can always release the seat it may hold.
--
-- Note: services/lifecycle/service-entrypoint.sh runs `prisma db push` at
-- container start, so a normal deploy applies these columns automatically.
-- This file is for environments that manage schema changes by hand.
--
-- Additive and idempotent.
ALTER TABLE "lifecycle"."AdmissionApplication"
  ADD COLUMN IF NOT EXISTS "enrollmentStartedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "enrollmentFromStatus" TEXT,
  ADD COLUMN IF NOT EXISTS "enrollmentKey" TEXT,
  ADD COLUMN IF NOT EXISTS "enrollmentClassroomId" TEXT,
  ADD COLUMN IF NOT EXISTS "enrollmentSeatClaimed" BOOLEAN,
  ADD COLUMN IF NOT EXISTS "enrollmentSeatWasMember" BOOLEAN,
  ADD COLUMN IF NOT EXISTS "enrollmentHeartbeatAt" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "AdmissionApplication_status_enrollmentStartedAt_idx"
  ON "lifecycle"."AdmissionApplication" ("status", "enrollmentStartedAt");
