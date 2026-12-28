-- Add school-selected lesson plan format/template.
ALTER TABLE "identity"."School"
ADD COLUMN IF NOT EXISTS "lessonPlanTemplate" TEXT NOT NULL DEFAULT 'GNET_DEFAULT';
