-- ExamAnswer.questionId: ON DELETE CASCADE -> NO ACTION
--
-- Why: replacing an exam's question set deletes rows that answers cascade on.
-- The application now refuses to edit/restore questions once ANY attempt exists
-- (onlineExamService.assertQuestionsEditable, examPaperService.restoreRevision),
-- and NO ACTION is the database backstop so a future code path cannot silently
-- erase historical answers.
--
-- NO ACTION (not RESTRICT) is deliberate: NO ACTION is checked at the end of
-- the statement, so deleting an Exam can still cascade through both
-- ExamAttempt -> ExamAnswer and ExamQuestion in one statement. RESTRICT would
-- abort mid-cascade.
--
-- Pre-check (must return 0):
--   SELECT count(*) FROM academic."ExamAnswer" a
--   LEFT JOIN academic."ExamQuestion" q ON q.id = a."questionId"
--   WHERE q.id IS NULL;
--
-- Apply after `npm run db:push` in services/academic:
--   psql "$DATABASE_URL" -f services/academic/prisma/manual/2026-12-19_exam_answer_fk_no_action.sql

ALTER TABLE academic."ExamAnswer"
  DROP CONSTRAINT IF EXISTS "ExamAnswer_questionId_fkey";

ALTER TABLE academic."ExamAnswer"
  ADD CONSTRAINT "ExamAnswer_questionId_fkey"
  FOREIGN KEY ("questionId") REFERENCES academic."ExamQuestion"("id")
  ON DELETE NO ACTION ON UPDATE CASCADE;
