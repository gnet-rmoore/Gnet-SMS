-- Append-only audit tables (S13).
--
-- Audit and history rows must never be rewritten or deleted by the service
-- roles. The roles are named after their schema (see docker/postgres/
-- init-schemas.sql); the database owner (sms) keeps administrative access.
-- Run as the database owner after migrations. Idempotent.
--
-- Deliberately an explicit allowlist: several tables with "Audit"/"History"/
-- "Log" in their name are operational (ParentPhoneLogin, ParentPhoneLoginRequest)
-- or are legitimately removed when a school is deleted (RoleChangeAudit,
-- SystemLog, MailDeliveryLog), so revoking there would break real flows.
-- Every table below was checked to have no UPDATE/DELETE in the codebase.
--
-- Services keep INSERT + SELECT on these tables.

DO $$
DECLARE
  target record;
BEGIN
  FOR target IN
    SELECT *
    FROM (VALUES
      ('academic', 'GradeAudit'),
      ('academic', 'GradeHistory'),
      ('academic', 'ScheduleAudit'),
      ('academic', 'ExamAdmissionAudit'),
      ('ops', 'SecurityLog')
    ) AS t(schema_name, table_name)
  LOOP
    EXECUTE format(
      'REVOKE UPDATE, DELETE ON %I.%I FROM %I',
      target.schema_name, target.table_name, target.schema_name
    );
  END LOOP;
END $$;
