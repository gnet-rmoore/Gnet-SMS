-- EP-04 Stage B: soft-delete (archive) exam questions.
--
-- Why: replacing an exam's question set used to DELETE rows that historical
-- ExamAnswer rows point at. Stage A blocks the edit while any attempt exists;
-- this column lets an audited admin override retire the old questions without
-- destroying answers, and lets results pages keep rendering them.
--
-- Live surfaces (paper editor, attempt start/resume, autosave, preview,
-- proctor counts) filter `archivedAt IS NULL`. Historical results include
-- archived rows when the attempt has an answer for them.
--
-- Apply after `npm run db:push` in services/academic:
--   psql "$DATABASE_URL" -f services/academic/prisma/manual/2026-12-19_exam_question_archive.sql

ALTER TABLE academic."ExamQuestion"
  ADD COLUMN IF NOT EXISTS "archivedAt" timestamp(3);

CREATE INDEX IF NOT EXISTS "ExamQuestion_examId_archivedAt_idx"
  ON academic."ExamQuestion" ("examId", "archivedAt");
