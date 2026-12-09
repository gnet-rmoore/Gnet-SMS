-- Per-class stream policy: INHERIT | ON | OFF.
-- Idempotent: safe to run before `prisma db push`.

ALTER TABLE "classroom"."Classroom"
  ADD COLUMN IF NOT EXISTS "streamPolicy" TEXT NOT NULL DEFAULT 'INHERIT';
