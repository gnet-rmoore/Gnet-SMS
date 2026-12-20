-- A-11: application numbers are unique per school.
--
-- Pre-flight (review before running):
--   SELECT "schoolId", "applicationNumber", count(*)
--   FROM lifecycle."AdmissionApplication"
--   WHERE "applicationNumber" IS NOT NULL
--   GROUP BY 1, 2 HAVING count(*) > 1;
--
-- Duplicates keep the oldest row's number; the others get a suffixed one that
-- still fits the 32-char column.
WITH ranked AS (
  SELECT id, row_number() OVER (
    PARTITION BY "schoolId", "applicationNumber"
    ORDER BY "appliedAt" ASC, id ASC
  ) AS rn
  FROM lifecycle."AdmissionApplication"
  WHERE "applicationNumber" IS NOT NULL
)
UPDATE lifecycle."AdmissionApplication" a
SET "applicationNumber" = left(a."applicationNumber", 24) || '-' || substr(replace(a.id, '-', ''), 1, 7)
FROM ranked r
WHERE a.id = r.id AND r.rn > 1;

CREATE UNIQUE INDEX IF NOT EXISTS "AdmissionApplication_schoolId_applicationNumber_key"
  ON lifecycle."AdmissionApplication" ("schoolId", "applicationNumber");
