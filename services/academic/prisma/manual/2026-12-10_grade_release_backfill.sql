-- Grade release backfill.
-- Run after `prisma db push` has created GradeScopeRelease / GradeAudit and the
-- Exam.releasedAt / releasedById columns.
--
-- Existing `Exam.isGradesReleased = true` rows must get explicit release rows,
-- otherwise the new visibility resolver would hide already-published grades.
-- Component grades of those exams are backfilled too, preserving exactly what
-- families could already see. Grades that were only visible because of the old
-- `examId: null` leak are intentionally NOT backfilled; the school must release
-- their component/period explicitly.

INSERT INTO academic."GradeScopeRelease"
  ("id", "schoolId", "scopeType", "scopeId", "status", "releasedById", "releasedAt", "reason")
SELECT
  gen_random_uuid()::text,
  e."schoolId",
  'EXAM',
  e.id,
  'RELEASED',
  COALESCE(e."releasedById", 'system-backfill'),
  COALESCE(e."releasedAt", now()),
  'Backfilled from Exam.isGradesReleased'
FROM academic."Exam" e
WHERE e."isGradesReleased" = true
  AND NOT EXISTS (
    SELECT 1 FROM academic."GradeScopeRelease" r
    WHERE r."scopeType" = 'EXAM' AND r."scopeId" = e.id AND r."status" = 'RELEASED'
  );

INSERT INTO academic."GradeScopeRelease"
  ("id", "schoolId", "scopeType", "scopeId", "status", "releasedById", "releasedAt", "reason")
SELECT
  gen_random_uuid()::text,
  e."schoolId",
  'COMPONENT',
  e."examComponentId",
  'RELEASED',
  COALESCE(e."releasedById", 'system-backfill'),
  COALESCE(e."releasedAt", now()),
  'Backfilled from Exam.isGradesReleased (component)'
FROM academic."Exam" e
WHERE e."isGradesReleased" = true
  AND e."examComponentId" IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM academic."GradeScopeRelease" r
    WHERE r."scopeType" = 'COMPONENT' AND r."scopeId" = e."examComponentId" AND r."status" = 'RELEASED'
  );

-- Integrity check: released exams without a matching EXAM release row.
-- SELECT e.id, e.title FROM academic."Exam" e
-- WHERE e."isGradesReleased" = true
--   AND NOT EXISTS (SELECT 1 FROM academic."GradeScopeRelease" r
--                   WHERE r."scopeType"='EXAM' AND r."scopeId"=e.id AND r."status"='RELEASED');
