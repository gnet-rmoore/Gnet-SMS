-- Configurable pass/fail grade colors on a grading legend.
-- Safe to apply before `prisma db push`; all DDL is idempotent.

ALTER TABLE "academic"."GradeLegend"
  ADD COLUMN IF NOT EXISTS "passColor" TEXT,
  ADD COLUMN IF NOT EXISTS "failColor" TEXT;
