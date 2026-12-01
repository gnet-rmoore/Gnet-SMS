ALTER TABLE "identity"."School" ADD COLUMN IF NOT EXISTS "identityNumberGeneration" TEXT;

DO $$
BEGIN
  CREATE TYPE "identity"."IdentityNumberKind" AS ENUM ('STUDENT', 'STAFF');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS "identity"."IdentityNumberCounter" (
  "id" TEXT NOT NULL,
  "schoolId" TEXT NOT NULL,
  "kind" "identity"."IdentityNumberKind" NOT NULL,
  "nextValue" INTEGER NOT NULL,
  "lastIssued" TEXT,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "IdentityNumberCounter_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "IdentityNumberCounter_schoolId_kind_key"
  ON "identity"."IdentityNumberCounter" ("schoolId", "kind");
CREATE INDEX IF NOT EXISTS "IdentityNumberCounter_schoolId_idx"
  ON "identity"."IdentityNumberCounter" ("schoolId");

ALTER TABLE "identity"."IdentityNumberCounter" DROP CONSTRAINT IF EXISTS "IdentityNumberCounter_schoolId_fkey";
ALTER TABLE "identity"."IdentityNumberCounter" ADD CONSTRAINT "IdentityNumberCounter_schoolId_fkey"
  FOREIGN KEY ("schoolId") REFERENCES "identity"."School"("id") ON DELETE CASCADE ON UPDATE CASCADE;

WITH existing AS (
  SELECT
    u."schoolId",
    MAX(
      CASE
        WHEN length(regexp_replace(u."studentIdNumber", '\D', '', 'g')) <= 18
        THEN regexp_replace(u."studentIdNumber", '\D', '', 'g')::bigint
      END
    ) AS max_numeric
  FROM "identity"."User" u
  WHERE u."studentIdNumber" ~ '^\d+$'
  GROUP BY u."schoolId"
)
INSERT INTO "identity"."IdentityNumberCounter" ("id", "schoolId", "kind", "nextValue", "updatedAt")
SELECT
  'student:' || s."schoolId",
  s."schoolId",
  'STUDENT'::"identity"."IdentityNumberKind",
  LEAST(GREATEST(s."next", COALESCE(e.max_numeric, 99999) + 1), 2147483547),
  NOW()
FROM "identity"."StudentIdCounter" s
LEFT JOIN existing e ON e."schoolId" = s."schoolId"
ON CONFLICT DO NOTHING;

WITH existing AS (
  SELECT
    u."schoolId",
    MAX(
      CASE
        WHEN length(regexp_replace(u."studentIdNumber", '\D', '', 'g')) <= 18
        THEN regexp_replace(u."studentIdNumber", '\D', '', 'g')::bigint
      END
    ) AS max_numeric
  FROM "identity"."User" u
  WHERE u."role" = 'STUDENT'
    AND u."schoolId" IS NOT NULL
    AND u."studentIdNumber" ~ '^\d+$'
  GROUP BY u."schoolId"
)
INSERT INTO "identity"."IdentityNumberCounter" ("id", "schoolId", "kind", "nextValue", "updatedAt")
SELECT
  'student:' || e."schoolId",
  e."schoolId",
  'STUDENT'::"identity"."IdentityNumberKind",
  LEAST(GREATEST(100000, COALESCE(e.max_numeric, 99999) + 1), 2147483547),
  NOW()
FROM existing e
ON CONFLICT DO NOTHING;

WITH existing AS (
  SELECT
    u."schoolId",
    MAX(
      CASE
        WHEN length(regexp_replace(u."employeeId", '\D', '', 'g')) <= 18
        THEN regexp_replace(u."employeeId", '\D', '', 'g')::bigint
      END
    ) AS max_numeric
  FROM "identity"."User" u
  WHERE u."schoolId" IS NOT NULL
    AND u."employeeId" IS NOT NULL
    AND regexp_replace(u."employeeId", '\D', '', 'g') ~ '^\d+$'
  GROUP BY u."schoolId"
)
INSERT INTO "identity"."IdentityNumberCounter" ("id", "schoolId", "kind", "nextValue", "updatedAt")
SELECT
  'staff:' || s."id",
  s."id",
  'STAFF'::"identity"."IdentityNumberKind",
  LEAST(GREATEST(COALESCE(e.max_numeric, 0) + 1, 1), 2147483547),
  NOW()
FROM "identity"."School" s
LEFT JOIN existing e ON e."schoolId" = s."id"
ON CONFLICT DO NOTHING;
