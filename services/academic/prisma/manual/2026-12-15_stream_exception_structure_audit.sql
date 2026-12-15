-- Stream subject exception: read-only structure audit.
--
-- Context: SubjectClassStreamScope.allowAllStudents keeps the subject's
-- Arts/Science gradebook structure and only widens the student roster. Older
-- entries may have been written against the visiting student's track, so they
-- point at a structureColumnId that is not part of the assigned stream.
--
-- This script CHANGES NOTHING. It is safe to run in production at any time.
-- Review the output, then decide whether an entry needs a manual remap from
-- Grade Records. No automatic backfill is performed: moving a mark between
-- structure columns can overwrite another mark and is a human decision.
--
--   psql "$DATABASE_URL" -f services/academic/prisma/manual/2026-12-15_stream_exception_structure_audit.sql
--
-- Requires 2026-12-14_stream_subject_exception.sql to be applied first.

\echo '1. Active all-students exceptions'
SELECT
  sc."schoolId",
  sc."subjectId",
  sc."classroomId",
  sc."classGroupId",
  sc."streamScope" AS assigned_structure,
  sc."source",
  sc."exceptionReason",
  sc."updatedAt"
FROM academic."SubjectClassStreamScope" sc
WHERE sc."allowAllStudents" = true
ORDER BY sc."schoolId", sc."subjectId", sc."classroomId";

\echo '2. Stored marks per structure column for exception subjects'
\echo '   Compare structureColumnId with the assigned_structure track.'
SELECT
  sc."schoolId",
  sc."subjectId",
  sc."classroomId" AS assignment_classroom,
  sc."streamScope" AS assigned_structure,
  ge."classId",
  ge."examComponentId",
  ge."structureColumnId",
  count(*) AS entries,
  count(DISTINCT ge."studentId") AS students,
  min(ge."updatedAt") AS first_seen,
  max(ge."updatedAt") AS last_seen
FROM academic."SubjectClassStreamScope" sc
JOIN academic."GradeEntry" ge
  ON ge."subjectId" = sc."subjectId"
 AND (ge."classId" = sc."classroomId" OR ge."classId" = sc."classGroupId")
WHERE sc."allowAllStudents" = true
GROUP BY 1, 2, 3, 4, 5, 6, 7
ORDER BY sc."schoolId", sc."subjectId", ge."structureColumnId";

\echo '3. Exception rows that violate the intended invariants (must be empty)'
SELECT
  sc."id",
  sc."schoolId",
  sc."subjectId",
  sc."classroomId",
  sc."streamScope",
  sc."allowAllStudents",
  sc."exceptionReason"
FROM academic."SubjectClassStreamScope" sc
WHERE sc."allowAllStudents" = true
  AND (
    sc."streamScope" NOT IN ('ARTS', 'SCIENCE')
    OR sc."exceptionReason" IS NULL
    OR btrim(sc."exceptionReason") = ''
  );

\echo '4. Orphan exceptions: the subject no longer exists (must be empty)'
SELECT sc."id", sc."subjectId", sc."classroomId"
FROM academic."SubjectClassStreamScope" sc
LEFT JOIN academic."Subject" s ON s."id" = sc."subjectId"
WHERE sc."allowAllStudents" = true
  AND s."id" IS NULL;
