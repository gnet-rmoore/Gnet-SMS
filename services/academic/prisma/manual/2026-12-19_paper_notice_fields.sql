-- EP-21: deadline reminders and review-SLA escalation dedupe.
--
-- lastReminderKind/lastReminderAt: which T-24h / T-2h reminder was sent.
-- escalatedAt: when a stale SUBMITTED paper was escalated to reviewers.
--
-- These columns exist so several service replicas running the sweep cannot
-- send the same notice twice (claim with an updateMany before notifying).
--
-- Apply after `npm run db:push` in services/academic:
--   psql "$DATABASE_URL" -f services/academic/prisma/manual/2026-12-19_paper_notice_fields.sql

ALTER TABLE academic."ExamPaperPackage"
  ADD COLUMN IF NOT EXISTS "lastReminderKind" text,
  ADD COLUMN IF NOT EXISTS "lastReminderAt" timestamp(3),
  ADD COLUMN IF NOT EXISTS "escalatedAt" timestamp(3);
