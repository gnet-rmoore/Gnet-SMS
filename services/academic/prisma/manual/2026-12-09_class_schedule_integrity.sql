-- Class schedule integrity (bell periods, timetable entries, overrides).
-- Apply AFTER `prisma db push` created the new columns/tables and BEFORE
-- enabling the new save flow. Idempotent: safe to re-run.
--
-- Order:
--   1. columns + backfill
--   2. CHECK constraints (NOT VALID -> VALIDATE)
--   3. data cleanup (see report query at the end)
--   4. exclusion constraints (fails loudly while overlaps exist)

CREATE EXTENSION IF NOT EXISTS btree_gist;

-- ---------------------------------------------------------------------------
-- 1. Columns (Prisma db push normally creates these; keep for older DBs)
-- ---------------------------------------------------------------------------
ALTER TABLE academic."BellSchedule"
  ADD COLUMN IF NOT EXISTS "daysOfWeek" int[] NOT NULL DEFAULT ARRAY[1,2,3,4,5],
  ADD COLUMN IF NOT EXISTS "revision" int NOT NULL DEFAULT 0;

ALTER TABLE academic."SchedulePeriod"
  ADD COLUMN IF NOT EXISTS "periodType" text NOT NULL DEFAULT 'LESSON',
  ADD COLUMN IF NOT EXISTS "isInstructional" boolean NOT NULL DEFAULT true;

ALTER TABLE academic."TimetableEntry"
  ADD COLUMN IF NOT EXISTS "status" text NOT NULL DEFAULT 'PUBLISHED',
  ADD COLUMN IF NOT EXISTS "version" int NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS "startMinute" int NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "endMinute" int NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "overrideCodes" text[] NOT NULL DEFAULT '{}';

-- Minutes derive from the linked bell period.
UPDATE academic."TimetableEntry" e
SET "startMinute" = split_part(p."startTime", ':', 1)::int * 60 + split_part(p."startTime", ':', 2)::int,
    "endMinute"   = split_part(p."endTime",   ':', 1)::int * 60 + split_part(p."endTime",   ':', 2)::int
FROM academic."SchedulePeriod" p
WHERE p.id = e."schedulePeriodId"
  AND (e."startMinute" = 0 OR e."endMinute" = 0);

-- ---------------------------------------------------------------------------
-- 2. Basic shape checks
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                 WHERE conname = 'timetable_valid_window'
                   AND conrelid = 'academic."TimetableEntry"'::regclass) THEN
    ALTER TABLE academic."TimetableEntry"
      ADD CONSTRAINT timetable_valid_window CHECK ("startMinute" < "endMinute") NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                 WHERE conname = 'timetable_valid_dates'
                   AND conrelid = 'academic."TimetableEntry"'::regclass) THEN
    ALTER TABLE academic."TimetableEntry"
      ADD CONSTRAINT timetable_valid_dates
      CHECK ("effectiveFrom" = '' OR "effectiveTo" = '' OR "effectiveFrom" <= "effectiveTo") NOT VALID;
  END IF;
END $$;

ALTER TABLE academic."TimetableEntry" VALIDATE CONSTRAINT timetable_valid_window;
ALTER TABLE academic."TimetableEntry" VALIDATE CONSTRAINT timetable_valid_dates;

-- ---------------------------------------------------------------------------
-- 3. Exclusion constraints (override-aware, deferrable)
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  teacher_overlaps int;
  class_overlaps int;
BEGIN
  SELECT count(*) INTO teacher_overlaps
  FROM academic."TimetableEntry" a
  JOIN academic."TimetableEntry" b
    ON a.id < b.id
   AND a."schoolId" = b."schoolId"
   AND a."teacherId" = b."teacherId"
   AND a."dayOfWeek" = b."dayOfWeek"
  WHERE a."status" <> 'ARCHIVED' AND b."status" <> 'ARCHIVED'
    AND NOT ('TEACHER_OVERLAP' = ANY (a."overrideCodes"))
    AND NOT ('TEACHER_OVERLAP' = ANY (b."overrideCodes"))
    AND int4range(a."startMinute", a."endMinute", '[)') && int4range(b."startMinute", b."endMinute", '[)')
    AND daterange(NULLIF(a."effectiveFrom", '')::date, NULLIF(a."effectiveTo", '')::date, '[]')
     && daterange(NULLIF(b."effectiveFrom", '')::date, NULLIF(b."effectiveTo", '')::date, '[]');

  IF teacher_overlaps > 0 THEN
    RAISE EXCEPTION 'Cannot add teacher exclusion constraint: % overlapping teacher rows. Run the cleanup report first.', teacher_overlaps;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                 WHERE conname = 'timetable_teacher_no_overlap'
                   AND conrelid = 'academic."TimetableEntry"'::regclass) THEN
    ALTER TABLE academic."TimetableEntry"
      ADD CONSTRAINT timetable_teacher_no_overlap
      EXCLUDE USING gist (
        "schoolId"  WITH =,
        "teacherId" WITH =,
        "dayOfWeek" WITH =,
        int4range("startMinute", "endMinute", '[)') WITH &&,
        daterange(NULLIF("effectiveFrom", '')::date, NULLIF("effectiveTo", '')::date, '[]') WITH &&
      )
      WHERE ("status" <> 'ARCHIVED' AND NOT ('TEACHER_OVERLAP' = ANY ("overrideCodes")))
      DEFERRABLE INITIALLY IMMEDIATE;
  END IF;

  SELECT count(*) INTO class_overlaps
  FROM academic."TimetableEntry" a
  JOIN academic."TimetableEntry" b
    ON a.id < b.id
   AND a."schoolId" = b."schoolId"
   AND a."classroomId" = b."classroomId"
   AND a."dayOfWeek" = b."dayOfWeek"
  WHERE a."status" <> 'ARCHIVED' AND b."status" <> 'ARCHIVED'
    AND NOT ('CLASS_OVERLAP' = ANY (a."overrideCodes"))
    AND NOT ('CLASS_OVERLAP' = ANY (b."overrideCodes"))
    AND int4range(a."startMinute", a."endMinute", '[)') && int4range(b."startMinute", b."endMinute", '[)')
    AND daterange(NULLIF(a."effectiveFrom", '')::date, NULLIF(a."effectiveTo", '')::date, '[]')
     && daterange(NULLIF(b."effectiveFrom", '')::date, NULLIF(b."effectiveTo", '')::date, '[]');

  IF class_overlaps > 0 THEN
    RAISE EXCEPTION 'Cannot add class exclusion constraint: % overlapping class rows. Run the cleanup report first.', class_overlaps;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                 WHERE conname = 'timetable_class_no_overlap'
                   AND conrelid = 'academic."TimetableEntry"'::regclass) THEN
    ALTER TABLE academic."TimetableEntry"
      ADD CONSTRAINT timetable_class_no_overlap
      EXCLUDE USING gist (
        "schoolId"    WITH =,
        "classroomId" WITH =,
        "dayOfWeek"   WITH =,
        int4range("startMinute", "endMinute", '[)') WITH &&,
        daterange(NULLIF("effectiveFrom", '')::date, NULLIF("effectiveTo", '')::date, '[]') WITH &&
      )
      WHERE ("status" <> 'ARCHIVED' AND NOT ('CLASS_OVERLAP' = ANY ("overrideCodes")))
      DEFERRABLE INITIALLY IMMEDIATE;
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 4. Cleanup report (run and review before the block above can succeed)
-- ---------------------------------------------------------------------------
-- SELECT a."schoolId", a."teacherId", a."dayOfWeek",
--        a.id AS keep_candidate, b.id AS other,
--        a."effectiveFrom", a."effectiveTo", a."schedulePeriodId"
-- FROM academic."TimetableEntry" a
-- JOIN academic."TimetableEntry" b
--   ON a.id < b.id AND a."schoolId" = b."schoolId"
--  AND a."teacherId" = b."teacherId" AND a."dayOfWeek" = b."dayOfWeek"
--  AND int4range(a."startMinute", a."endMinute", '[)') && int4range(b."startMinute", b."endMinute", '[)')
--  AND daterange(NULLIF(a."effectiveFrom", '')::date, NULLIF(a."effectiveTo", '')::date, '[]')
--   && daterange(NULLIF(b."effectiveFrom", '')::date, NULLIF(b."effectiveTo", '')::date, '[]')
-- ORDER BY a."schoolId", a."teacherId", a."dayOfWeek";
--
-- Keep the row with the most linked lesson plans, then the newest updatedAt.
-- Mark the rest ARCHIVED (never delete) and write a ScheduleAudit row.
