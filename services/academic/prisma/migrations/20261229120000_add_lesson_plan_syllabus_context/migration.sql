-- Add denormalized syllabus context to lesson plans (additive, safe).
ALTER TABLE "academic"."LessonPlan"
  ADD COLUMN IF NOT EXISTS "syllabusTitle" TEXT,
  ADD COLUMN IF NOT EXISTS "syllabusUnitIndex" INTEGER,
  ADD COLUMN IF NOT EXISTS "syllabusUnitLabel" TEXT;

CREATE INDEX IF NOT EXISTS "LessonPlan_schoolId_syllabusPlanId_syllabusUnitIndex_idx"
  ON "academic"."LessonPlan" ("schoolId", "syllabusPlanId", "syllabusUnitIndex");
