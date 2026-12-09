-- Arts/Science streams: which students may take a subject.
-- ALL (default) keeps existing behavior. Safe to apply before `prisma db push`.

ALTER TABLE "academic"."Subject"
  ADD COLUMN IF NOT EXISTS "streamScope" TEXT NOT NULL DEFAULT 'ALL';
