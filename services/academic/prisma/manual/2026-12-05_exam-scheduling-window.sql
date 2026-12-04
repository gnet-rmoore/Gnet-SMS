-- Exam scheduling availability window (explicit). Safe/idempotent.
ALTER TABLE IF EXISTS "academic"."Exam"
  ADD COLUMN IF NOT EXISTS "schedulingWindowStartAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "schedulingWindowEndAt" TIMESTAMP(3);
