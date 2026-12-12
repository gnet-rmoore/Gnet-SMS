-- Row-level tenant isolation for the academic schema (S6).
--
-- SAFE TO APPLY BEFORE THE APPLICATION ROLLOUT: every policy is permissive
-- while `app.school_id` is unset, so behavior is unchanged until callers set it.
--
-- Rollout:
--   1. Apply this file as the database owner (sms).
--   2. In each request transaction, run:
--        SET LOCAL app.school_id = '<schoolId>';
--      (Prisma: `await tx.$executeRawUnsafe("SELECT set_config('app.school_id', $1, true)", schoolId)`)
--   3. Once every tenant-scoped query sets it, remove the `IS NULL` escape
--      clause below to enforce isolation strictly.
--
-- The service roles are not table owners, so RLS applies to them (the `sms`
-- owner bypasses it unless FORCE ROW LEVEL SECURITY is enabled).

DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT c.table_name
    FROM information_schema.columns c
    JOIN information_schema.tables t
      ON t.table_schema = c.table_schema AND t.table_name = c.table_name
    WHERE c.table_schema = 'academic'
      AND c.column_name = 'schoolId'
      AND t.table_type = 'BASE TABLE'
  LOOP
    EXECUTE format('ALTER TABLE academic.%I ENABLE ROW LEVEL SECURITY', r.table_name);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON academic.%I', r.table_name);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON academic.%I '
      'USING (current_setting(''app.school_id'', true) IS NULL '
      '       OR "schoolId" = current_setting(''app.school_id'', true)) '
      'WITH CHECK (current_setting(''app.school_id'', true) IS NULL '
      '       OR "schoolId" = current_setting(''app.school_id'', true))',
      r.table_name
    );
  END LOOP;
END $$;
