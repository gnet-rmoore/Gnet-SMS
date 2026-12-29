-- Add syllabus/curriculum template type and template data (additive, safe)
ALTER TABLE "academic"."SyllabusPlan"
  ADD COLUMN IF NOT EXISTS "templateType" TEXT NOT NULL DEFAULT 'GNET_DEFAULT',
  ADD COLUMN IF NOT EXISTS "templateData" TEXT;
