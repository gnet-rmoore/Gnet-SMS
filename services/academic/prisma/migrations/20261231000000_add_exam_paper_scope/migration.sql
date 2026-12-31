-- Teacher-selected class and subject on the exam paper and its questions.
-- Mirror the paper's scope onto Exam.classId/Exam.subjectId so student
-- audience scoping and gradebook push keep working without a rewrite.
ALTER TABLE "academic"."ExamPaperPackage"
  ADD COLUMN IF NOT EXISTS "classId" TEXT,
  ADD COLUMN IF NOT EXISTS "subjectId" TEXT;

ALTER TABLE "academic"."ExamQuestion"
  ADD COLUMN IF NOT EXISTS "classId" TEXT,
  ADD COLUMN IF NOT EXISTS "subjectId" TEXT;

-- Backfill existing paper packages from their exam's scope where present.
UPDATE "academic"."ExamPaperPackage" p
SET "classId" = COALESCE(p."classId", e."classId"),
    "subjectId" = COALESCE(p."subjectId", e."subjectId")
FROM "academic"."Exam" e
WHERE p."examId" = e."id"
  AND (p."classId" IS NULL OR p."subjectId" IS NULL);

UPDATE "academic"."ExamQuestion" q
SET "classId" = COALESCE(q."classId", e."classId"),
    "subjectId" = COALESCE(q."subjectId", e."subjectId")
FROM "academic"."Exam" e
WHERE q."examId" = e."id"
  AND (q."classId" IS NULL OR q."subjectId" IS NULL);
