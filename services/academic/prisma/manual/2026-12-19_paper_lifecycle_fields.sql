-- EP-10: withdraw/reopen lifecycle metadata on ExamPaperPackage.
--
-- withdrawnAt:     SUBMITTED -> DRAFT (author/admin withdraws a submission)
-- reopenedAt:      APPROVED  -> RETURNED (admin force or author request)
-- reopenReason:    required reason recorded on reopen
-- overrideReason:  last administrative override (force reopen / forced edit)
--
-- Apply after `npm run db:push` in services/academic:
--   psql "$DATABASE_URL" -f services/academic/prisma/manual/2026-12-19_paper_lifecycle_fields.sql

ALTER TABLE academic."ExamPaperPackage"
  ADD COLUMN IF NOT EXISTS "withdrawnAt" timestamp(3),
  ADD COLUMN IF NOT EXISTS "reopenedAt" timestamp(3),
  ADD COLUMN IF NOT EXISTS "reopenReason" text,
  ADD COLUMN IF NOT EXISTS "overrideReason" text;
