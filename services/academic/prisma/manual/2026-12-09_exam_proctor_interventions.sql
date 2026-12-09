-- Persist proctor warnings/flags so the live board and the record agree.
-- Idempotent: safe to run before `prisma db push`.

ALTER TABLE "academic"."ExamAttempt"
  ADD COLUMN IF NOT EXISTS "warningCount" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "flagged" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "flagNote" TEXT;
