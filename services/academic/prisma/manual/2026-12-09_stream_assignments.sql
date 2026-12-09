-- Per-class subject stream assignments (Quick Assign) + grade-level seeds.
-- Idempotent: safe to run before `prisma db push`.

ALTER TABLE "academic"."SubjectOffering"
  ADD COLUMN IF NOT EXISTS "streamScope" TEXT NOT NULL DEFAULT 'INHERIT';

CREATE TABLE IF NOT EXISTS "academic"."SubjectClassStreamScope" (
  "id" TEXT NOT NULL,
  "schoolId" TEXT NOT NULL,
  "subjectId" TEXT NOT NULL,
  "classroomId" TEXT NOT NULL,
  "classGroupId" TEXT,
  "streamScope" TEXT NOT NULL DEFAULT 'ALL',
  "source" TEXT NOT NULL DEFAULT 'QUICK_ASSIGN',
  "createdById" TEXT,
  "updatedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SubjectClassStreamScope_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SubjectClassStreamScope_subjectId_fkey"
    FOREIGN KEY ("subjectId") REFERENCES "academic"."Subject"("id")
    ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "SubjectClassStreamScope_subjectId_classroomId_key"
  ON "academic"."SubjectClassStreamScope" ("subjectId", "classroomId");

CREATE INDEX IF NOT EXISTS "SubjectClassStreamScope_schoolId_classroomId_idx"
  ON "academic"."SubjectClassStreamScope" ("schoolId", "classroomId");

CREATE INDEX IF NOT EXISTS "SubjectClassStreamScope_schoolId_classGroupId_idx"
  ON "academic"."SubjectClassStreamScope" ("schoolId", "classGroupId");
